import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TaskLinkChips } from '../../client/components/crm/task-links.js';
import type { Data } from '../../client/components/crm/api.js';
import { crmEn } from '../../client/locales/crm/index.js';

const state = vi.hoisted(() => ({
  api: vi.fn(),
  leadRead: true,
  dealRead: false,
  scope: 'original',
}));

vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<typeof import('../../client/components/crm/api.js')>()),
  useCrmApi: () => state.api,
  useCrmScopeKey: () => ['crm', 'rep', state.scope],
  useMetadata: () => ({
    data: {
      permissions: {
        leads: { read: state.leadRead },
        companies: { read: true },
        opportunities: { read: state.dealRead },
      },
      users: [],
    },
  }),
  useCrmText: () => ({
    language: 'en-US',
    text: (key: string) => key.split('.').reduce<unknown>(
      (value, part) => (value as Record<string, unknown>)[part],
      crmEn,
    ),
  }),
}));

function Fixture({ onChange, names }: { onChange: (changes: Data) => void; names: Record<string, string> }) {
  const [values, setValues] = useState<Data>({});
  return (
    <TaskLinkChips
      input={values}
      names={names}
      onChange={(changes) => {
        onChange(changes);
        setValues((current) => ({ ...current, ...changes }));
      }}
    />
  );
}

function show(names: Record<string, string> = {}) {
  const onChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={client}>
      <Fixture onChange={onChange} names={names} />
    </QueryClientProvider>
  );
  const view = render(tree());
  return { onChange, rerender: () => view.rerender(tree()) };
}

beforeEach(() => {
  state.scope = 'original';
  state.leadRead = true;
  state.dealRead = false;
  state.api.mockReset();
  state.api.mockImplementation(async (path: string) => ({
    // Simulate overlapping legacy identifiers in two independent record types.
    data: path.includes('q=') ? [] : [{
      id: 'key-7',
      name: path.startsWith('leads?') ? 'Alpha' : 'Beta',
    }],
    meta: { titles: {} },
  }));
});

it('supports keyboard selection and keeps lead and company choices distinct', async () => {
  const user = userEvent.setup();
  const { onChange } = show();
  expect(state.api).not.toHaveBeenCalled();
  const chip = screen.getByRole('button', { name: 'Record' });
  chip.focus();
  await user.keyboard('{Enter}');
  const input = screen.getByRole('textbox', { name: crmEn.taskQuick.searchRecords });
  expect(input).toHaveFocus();
  const lead = await screen.findByRole('button', { name: 'Alpha' });
  await user.keyboard('{ArrowDown}');
  expect(lead).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(onChange).toHaveBeenLastCalledWith({
    leadId: 'key-7', companyId: null, opportunityId: null,
  });
  const chosen = screen.getByRole('button', { name: 'Alpha' });
  expect(chosen).toHaveFocus();

  await user.keyboard('{Enter}');
  const company = await screen.findByRole('button', { name: 'Beta' });
  expect(company).toHaveAttribute('aria-pressed', 'false');
  await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
  expect(onChange).toHaveBeenLastCalledWith({
    leadId: null, companyId: 'key-7', opportunityId: null,
  });
  expect(state.api.mock.calls.every(([path]) => !String(path).startsWith('opportunities?'))).toBe(true);
});

it('hides the previous results while search settles and clears labels when the grant changes', async () => {
  const user = userEvent.setup();
  const { onChange, rerender } = show();
  await user.click(screen.getByRole('button', { name: 'Record' }));
  await screen.findByRole('button', { name: 'Alpha' });
  const input = screen.getByRole('textbox', { name: crmEn.taskQuick.searchRecords });
  await user.type(input, 'no match');
  expect(screen.queryByRole('button', { name: 'Alpha' })).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent(crmEn.globalSearch.searching);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(crmEn.globalSearch.noResults));
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'Record' }));
  await user.click(await screen.findByRole('button', { name: 'Alpha' }));
  state.leadRead = false;
  state.scope = 'changed';
  rerender();
  expect(screen.queryByRole('button', { name: 'Alpha' })).toBeNull();
  await user.click(screen.getByRole('button', { name: crmEn.taskQuick.clear }));
  expect(onChange).toHaveBeenLastCalledWith({
    leadId: null, companyId: null, opportunityId: null,
  });
  expect(screen.getByRole('button', { name: 'Record' })).toHaveFocus();
});

it('uses the company title from the opportunity results when a preselected record shares its identifier', async () => {
  state.dealRead = true;
  state.api.mockImplementation(async (path: string) => path.startsWith('opportunities?')
    ? { data: [{ id: 'opp-1', companyId: 'key-7', name: 'Renewal' }], meta: { titles: { 'key-7': 'Beta' } } }
    : { data: [], meta: { titles: {} } });
  const { onChange } = show({ 'key-7': 'Alpha' });
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Record' }));
  await user.click(await screen.findByRole('button', { name: 'Beta / Renewal' }));
  expect(onChange).toHaveBeenLastCalledWith({ leadId: null, companyId: 'key-7', opportunityId: 'opp-1' });
  expect(screen.getByRole('button', { name: 'Beta / Renewal' })).toHaveFocus();
});
