import userEvent from '@testing-library/user-event';
import { fixture } from '../logic/acquisition-fixture.js';
import { ApiClientError } from '@nocobase/app-client';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  cleanup,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ImportPanel } from '../../client/pages/settings/acquisition-import-panel';
const request = vi.hoisted(() => vi.fn());
vi.mock('@nocobase/app-client', async (original) => ({
  ...(await original<typeof import('@nocobase/app-client')>()),
  useApiClient: () => ({ request }),
}));
vi.mock('#components/crm/api', () => ({
  fieldLabelKey: (_entity: string, field: string) => field,
  useCrmText: () => ({
    text: (
      key: string,
      values?: { events?: number; people?: number; current?: string },
    ) =>
      key === 'importExcludedEvents'
        ? key + ' ' + values?.events + ' ' + values?.people
        : key === 'importDifference'
          ? String(values?.current)
          : key,
    language: 'en',
  }),
}));
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  request.mockReset();
});
const plan = { token: 'a'.repeat(64), enabled: true, conflicts: [] };
const mount = (user = 'one') =>
  render(
    <ImportPanel
      user={user}
      mandate='test'
      programIndustries={[]}
      refresh={vi.fn()}
      onClose={vi.fn()}
    />,
  );
function choose(label = 'Synthetic private name') {
  const file = {
    size: 50,
    text: async () =>
      JSON.stringify({
        version: 1,
        mandate: 'test',
        programIndustries: [],
        label,
        companies: [
          {
            externalId: 'id',
            name: 'Synthetic',
            industry: '',
            contacts: [],
            facts: [],
          },
        ],
      }),
  };
  fireEvent.change(screen.getByLabelText('importFile'), {
    target: { files: [file] },
  });
}
it('serializes button and form submission, guards closing only while sending, recovers across remount and isolates accounts', async () => {
  request.mockResolvedValueOnce({ data: plan });
  const first = mount();
  choose();
  const button = await screen.findByText('importConfirm');
  let reject!: () => void;
  request.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = () => fail(new Error('offline'));
      }),
  );
  fireEvent.click(button);
  fireEvent.submit(button.closest('form')!);
  fireEvent.click(button);
  expect(request).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('importClose').hasAttribute('disabled')).toBe(
    true,
  );
  reject();
  await screen.findByText('importUnknown');
  expect(screen.getByLabelText('importClose').hasAttribute('disabled')).toBe(
    false,
  );
  expect(JSON.stringify(sessionStorage)).not.toContain(
    'Synthetic private name',
  );
  first.unmount();
  const other = mount('two');
  expect(screen.queryByText('importUnknown')).toBeNull();
  other.unmount();
  mount();
  choose('changed');
  fireEvent.click(await screen.findByText('importRetry'));
  await screen.findByText('importOriginal');
  expect(request).toHaveBeenCalledTimes(2);
  request.mockResolvedValueOnce({ data: { ...plan, committed: true } });
  choose();
  await waitFor(() => expect(screen.queryByText('importOriginal')).toBeNull());
  fireEvent.click(await screen.findByText('importRetry'));
  await screen.findByText('importSuccess');
  const [, original, retry] = request.mock.calls;
  expect(retry[0].headers).toEqual(original[0].headers);
  expect(retry[0].json).toEqual(original[0].json);
  expect(retry[0].signal).toBeInstanceOf(AbortSignal);
});
it('requires a new review after selecting a candidate and excluding another company', async () => {
  const row = {
    source: 'table',
    code: 'ambiguous',
    externalId: '1',
    contacts: [],
    issues: [],
    differences: [],
    candidates: [
      { id: 'one', name: 'A' },
      { id: 'two', name: 'A' },
    ],
  };
  request
    .mockResolvedValueOnce({
      data: {
        ...plan,
        conflicts: ['collision'],
        rows: [row, { ...row, externalId: '2', code: 'new', candidates: [] }],
      },
    })
    .mockResolvedValueOnce({ data: { ...plan, token: 'b'.repeat(64) } });
  const first = mount();
  fireEvent.change(screen.getByLabelText('importPaste'), {
    target: { value: 'externalId,name\n1,A\n2,B' },
  });
  fireEvent.click(screen.getByText('importCheck'));
  await userEvent.click(await screen.findByRole('combobox'));
  await userEvent.click(await screen.findByRole('option', { name: 'A · two' }));
  fireEvent.click(screen.getAllByRole('checkbox')[1]);
  expect(screen.queryByText('importConfirm')).toBeNull();
  fireEvent.click(screen.getByText('importRecheck'));
  await screen.findByText('importConfirm');
  const input = request.mock.calls[1][0].json;
  expect(input.action).toBe('preview');
  expect(input.bundle.companies).toMatchObject([
    { externalId: '1', companyId: 'two' },
  ]);

  request.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByText('importConfirm'));
  await screen.findByText('importUnknown');
  const sent = request.mock.calls[2][0];
  expect(JSON.stringify(sessionStorage)).not.toContain('two');
  first.unmount();
  mount();
  request.mockResolvedValueOnce({ data: { ...plan, committed: true } });
  fireEvent.change(screen.getByLabelText('importPaste'), {
    target: { value: 'externalId,name\n1,A\n2,B' },
  });
  fireEvent.click(screen.getByText('importCheck'));
  fireEvent.click(await screen.findByText('importRetry'));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  expect(request.mock.calls[3][0].json).toEqual(sent.json);
  expect(request.mock.calls[3][0].headers).toEqual(sent.headers);
  await screen.findByText('importSuccess');
});
it('sends a new confirmation only after reviewing a stale target', async () => {
  request
    .mockResolvedValueOnce({ data: plan })
    .mockRejectedValueOnce(
      new ApiClientError('conflict', {
        status: 409,
        method: 'POST',
        url: '/workspace/acquisition/import',
      }),
    )
    .mockResolvedValueOnce({ data: { ...plan, token: 'b'.repeat(64) } })
    .mockResolvedValueOnce({ data: { ...plan, committed: true } });
  mount();
  choose();
  fireEvent.click(await screen.findByText('importConfirm'));
  await screen.findByText('importChanged');
  expect(request.mock.calls.map(([r]) => r.json.action)).toEqual([
    'preview',
    'commit',
    'preview',
  ]);
  fireEvent.click(screen.getByText('importConfirm'));
  await screen.findByText('importSuccess');
  expect(request.mock.calls[3][0].json.confirmation).toBe('b'.repeat(64));
  expect(request.mock.calls[3][0].headers).not.toEqual(
    request.mock.calls[1][0].headers,
  );
});
it('focuses the refreshed review on changed rows without losing approved assignments', async () => {
  const bundle = fixture('changed');
  bundle.mandate = 'test';
  bundle.programIndustries = [];
  bundle.events = [];
  bundle.companies[0].facts = [];
  const rows = bundle.companies.map((company, index) => {
    company.companyId = 'crm-' + index;
    return {
      externalId: company.externalId,
      companyId: company.companyId,
      code: 'linked',
      source: 'Synthetic',
      differences: [],
      issues: [],
      candidates: [],
      contacts: [],
    };
  });
  const previous = {
    ...plan,
    rows: [
      rows[0],
      {
        ...rows[1],
        differences: [
          { field: 'country', current: 'Private country', incoming: 'CH' },
        ],
      },
    ],
  };
  request
    .mockResolvedValueOnce({ data: previous })
    .mockRejectedValueOnce(
      new ApiClientError('conflict', {
        status: 409,
        method: 'POST',
        url: '/workspace/acquisition/import',
      }),
    )
    .mockResolvedValueOnce({ data: { ...plan, token: 'b'.repeat(64), rows } })
    .mockResolvedValueOnce({ data: { ...plan, committed: true } });
  mount();
  fireEvent.change(screen.getByLabelText('importFile'), {
    target: { files: [{ size: 50, text: async () => JSON.stringify(bundle) }] },
  });
  await screen.findByText(/Private country/);
  fireEvent.click(await screen.findByText('importConfirm'));
  await screen.findByText('importChanged');
  expect(screen.queryByText(/Private country/)).toBeNull();
  expect(screen.queryByText(bundle.companies[0].name)).toBeNull();
  expect(screen.getByText(bundle.companies[1].name)).toBeTruthy();
  expect(request.mock.calls.map(([r]) => r.json.action)).toEqual([
    'preview',
    'commit',
    'preview',
  ]);
  fireEvent.click(
    screen.getByRole('button', { name: 'Only changed rows (1)' }),
  );
  expect(screen.getByText(bundle.companies[0].name)).toBeTruthy();
  fireEvent.click(screen.getByText('importConfirm'));
  await screen.findByText('importSuccess');
  expect(request.mock.calls[3][0].json).toMatchObject({
    confirmation: 'b'.repeat(64),
    bundle: { companies: rows.map(({ companyId }) => ({ companyId })) },
  });
});

it('aborts on timeout and sends exactly the frozen operation again', async () => {
  request
    .mockResolvedValueOnce({ data: plan })
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce({ data: { ...plan, committed: true } });
  mount();
  choose();
  const button = await screen.findByText('importConfirm');
  vi.useFakeTimers();
  try {
    fireEvent.click(button);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30001);
    });
    expect(request.mock.calls[1][0].signal.aborted).toBe(true);
    expect(screen.getByText('importUnknown')).toBeTruthy();
    fireEvent.click(screen.getByText('importRetry'));
  } finally {
    vi.useRealTimers();
  }
  await screen.findByText('importSuccess');
  const [, first, retry] = request.mock.calls;
  expect(retry[0].json).toEqual(first[0].json);
  expect(retry[0].headers).toEqual(first[0].headers);
});

it.each([false, true])(
  'clears a refused preview and retains only an unresolved operation (recovering %s)',
  async (recovering) => {
    request.mockResolvedValueOnce({ data: plan });
    if (recovering) request.mockRejectedValueOnce(new Error('offline'));
    request.mockRejectedValueOnce(
      new ApiClientError('forbidden', {
        status: 403,
        method: 'POST',
        url: '/workspace/acquisition/import',
      }),
    );
    mount();
    choose();
    fireEvent.click(await screen.findByText('importConfirm'));
    if (recovering) {
      await screen.findByText('importUnknown');
      fireEvent.click(screen.getByText('importRetry'));
    }
    await screen.findByText('errors.forbidden');
    expect(screen.queryByText('importCounts')).toBeNull();
    expect(screen.queryByText('importConfirm')).toBeNull();
    expect(screen.queryByText('importDownload')).toBeNull();
    expect(JSON.stringify(sessionStorage)).not.toContain(
      'Synthetic private name',
    );
    if (!recovering) {
      expect(screen.queryByText('importRetry')).toBeNull();
      expect(JSON.stringify(sessionStorage)).not.toContain(plan.token);
      return;
    }
    expect(screen.getByText('importUnknown')).toBeTruthy();
    request.mockResolvedValueOnce({ data: { ...plan, committed: true } });
    fireEvent.click(screen.getByText('importRetry'));
    await screen.findByText('importSuccess');
    const [, initial, denied, recovered] = request.mock.calls;
    for (const [retry] of [denied, recovered]) {
      expect(retry.headers).toEqual(initial[0].headers);
      expect(retry.json).toEqual(initial[0].json);
    }
    expect(JSON.stringify(sessionStorage)).not.toContain(plan.token);
  },
);

it('shows a permission refusal instead of inviting confirmation after a failed target refresh', async () => {
  const refusal = (status: number) =>
    new ApiClientError('refused', {
      status,
      method: 'POST',
      url: '/workspace/acquisition/import',
    });
  request
    .mockResolvedValueOnce({ data: plan })
    .mockRejectedValueOnce(refusal(409))
    .mockRejectedValueOnce(refusal(403));
  mount();
  choose();
  fireEvent.click(await screen.findByText('importConfirm'));
  await screen.findByText('errors.forbidden');
  expect(screen.queryByText('importChanged')).toBeNull();
  expect(screen.queryByText('importConfirm')).toBeNull();
  expect(JSON.stringify(sessionStorage)).not.toContain(plan.token);
});

it('rechecks a selected company without an ambiguous event or its participants', async () => {
  const bundle = fixture('duplicate');
  bundle.mandate = 'test';
  bundle.companies[1].contacts.push({
    ...bundle.companies[0].contacts[0],
    name: 'Other person',
  });
  const rows = bundle.companies.map((c) => ({
    source: 'synthetic',
    externalId: c.externalId,
    code: 'blocked',
    candidates: [],
    differences: [],
    issues: [],
    contacts: [],
  }));
  request
    .mockResolvedValueOnce({
      data: { ...plan, rows, conflicts: ['duplicate'] },
    })
    .mockResolvedValueOnce({ data: { ...plan, token: 'b'.repeat(64) } })
    .mockResolvedValueOnce({ data: { ...plan, committed: true } });
  mount();
  fireEvent.change(screen.getByLabelText('importPaste'), {
    target: { value: JSON.stringify(bundle) },
  });
  fireEvent.click(screen.getByText('importCheck'));
  const checkboxes = await screen.findAllByRole('checkbox');
  expect(screen.queryByText(/importExcludedEvents/)).toBeNull();
  fireEvent.click(checkboxes[1]);
  expect(screen.getByText('importExcludedEvents 1 1')).toBeTruthy();
  fireEvent.click(checkboxes[1]);
  expect(screen.queryByText(/importExcludedEvents/)).toBeNull();
  fireEvent.click(checkboxes[1]);
  fireEvent.click(screen.getByText('importRecheck'));
  fireEvent.click(await screen.findByText('importConfirm'));
  await screen.findByText('importSuccess');
  const [original, reviewed, confirmed] = request.mock.calls.map(
    ([r]) => r.json,
  );
  expect(original.bundle.events).toHaveLength(1);
  expect(reviewed.bundle.events).toEqual([]);
  expect(reviewed.bundle.companies).toEqual([bundle.companies[0]]);
  expect(confirmed.bundle).toEqual(reviewed.bundle);
  expect(confirmed.confirmation).toBe('b'.repeat(64));
});

it('allows an explicit wrong target to be cleared and reviewed again without losing source identities', async () => {
  const bundle = fixture('wrong');
  bundle.mandate = 'test';
  bundle.programIndustries = [];
  bundle.companies[0].companyId = 'wrong-company';
  bundle.companies[0].contacts[0].contactId = 'wrong-contact';
  const row = {
    source: 'table',
    code: 'blocked',
    externalId: 'wrong',
    contacts: [{ externalId: 'Pwrong', code: 'blocked', candidates: [] }],
    issues: [],
    differences: [],
    candidates: [],
  };
  request
    .mockResolvedValueOnce({
      data: {
        ...plan,
        conflicts: [
          'PROGRAM_INDUSTRIES_MISMATCH',
          'SOURCE_INDUSTRY_MISMATCH:wrong',
        ],
        rows: [{ ...row, issues: ['SOURCE_INDUSTRY_MISMATCH:wrong'] }],
      },
    })
    .mockResolvedValueOnce({ data: plan });
  mount();
  fireEvent.change(screen.getByLabelText('importPaste'), {
    target: { value: JSON.stringify(bundle) },
  });
  fireEvent.click(screen.getByText('importCheck'));
  await userEvent.click(
    await screen.findByRole('button', { name: 'importBlocked' }),
  );
  await screen.findByText('importProgramMismatch');
  expect(
    screen.getAllByText('wrong · importSourceIndustryMismatch'),
  ).toHaveLength(2);
  const reset = screen.getAllByRole('button', { name: /importClearLink/ });
  expect(reset).toHaveLength(2);
  fireEvent.click(reset[1]);
  fireEvent.click(reset[0]);
  expect(screen.queryByText('importConfirm')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('importRecheck'));
  await screen.findByText('importConfirm');
  const next = request.mock.calls[1][0].json;
  expect(next.action).toBe('preview');
  delete bundle.companies[0].companyId;
  delete bundle.companies[0].contacts[0].contactId;
  expect(next.bundle).toEqual(bundle);
});

it('discards a file still being read when the account leaves the import', async () => {
  const view = mount();
  let finish!: (value: string) => void;
  const pending = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const file = { size: 50, name: 'companies.csv', text: () => pending };
  fireEvent.change(screen.getByLabelText('importFile'), {
    target: { files: [file] },
  });
  view.unmount();
  mount('two');
  await act(async () => finish('externalId,name\nid,Synthetic'));
  expect(request).not.toHaveBeenCalled();
});

it('cancels the preview request on leaving the import', async () => {
  request.mockImplementationOnce(() => new Promise(() => {}));
  const view = mount();
  choose();
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  const { signal } = request.mock.calls[0][0];
  expect(signal.aborted).toBe(false);
  view.unmount();
  expect(signal.aborted).toBe(true);
});

it('reports full session storage before sending a confirmation', async () => {
  request.mockResolvedValueOnce({ data: plan });
  mount();
  choose();
  const confirm = await screen.findByText('importConfirm');
  const storage = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
  try {
    fireEvent.click(confirm);
    await screen.findByText('importStorage');
    expect(request).toHaveBeenCalledOnce();
  } finally {
    storage.mockRestore();
  }
});

it('reviews only unresolved rows across pages without changing the source positions or the other selections', async () => {
  const rows = Array.from({ length: 42 }, (_, i) => ({
    externalId: String(i),
    source: 'table',
    code: i === 22 ? 'ambiguous' : i === 41 ? 'blocked' : 'new',
    contacts: [],
    issues: [],
    differences: [],
    candidates: i === 22 ? [{ name: 'Existing', id: 'chosen' }] : [],
  }));
  request
    .mockResolvedValueOnce({ data: { ...plan, rows, conflicts: ['check'] } })
    .mockResolvedValueOnce({ data: { ...plan, token: 'b'.repeat(64) } });
  mount();
  fireEvent.change(screen.getByLabelText('importPaste'), {
    target: {
      value:
        'externalId,name\n' +
        rows.map((r) => r.externalId + ',Firm-' + r.externalId).join('\n'),
    },
  });
  fireEvent.click(screen.getByText('importCheck'));
  fireEvent.click(await screen.findByText('importNext'));
  const filter = screen.getByRole('button', { name: 'importIssuesOnly (2)' });
  fireEvent.click(filter);
  expect(screen.queryByText('importRecheck')).toBeNull();
  expect(screen.queryByText('importNext')).toBeNull();
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  await userEvent.click(screen.getByRole('combobox'));
  await userEvent.click(
    await screen.findByRole('option', { name: 'Existing · chosen' }),
  );
  fireEvent.click(screen.getAllByRole('checkbox')[1]);
  fireEvent.click(filter);
  expect(screen.getByText('Firm-0')).toBeTruthy();
  fireEvent.click(screen.getByText('importNext'));
  expect(screen.getByRole('combobox').getAttribute('data-value')).toBe(
    'chosen',
  );
  fireEvent.click(screen.getByText('importNext'));
  expect(screen.getAllByRole('checkbox')[1].getAttribute('aria-checked')).toBe(
    'false',
  );
  fireEvent.click(screen.getByText('importRecheck'));
  await screen.findByText('importConfirm');
  const sent = request.mock.calls[1][0].json.bundle.companies;
  expect(sent).toHaveLength(41);
  expect(sent[0].companyId).toBeUndefined();
  expect(sent[22]).toMatchObject({ externalId: '22', companyId: 'chosen' });
  expect(sent.at(-1).externalId).toBe('40');
});

it('allows a known CRM ID beyond the candidate limit only through a fresh preview', async () => {
  const row = {
    externalId: 'id',
    code: 'ambiguous',
    source: 'table',
    issues: [],
    contacts: [],
    differences: [],
    moreCandidates: true,
    candidates: [
      { id: 'one', name: 'Synthetic', city: 'Berlin', country: 'DE' },
    ],
  };
  request
    .mockResolvedValueOnce({
      data: { ...plan, rows: [row], conflicts: ['collision'] },
    })
    .mockResolvedValueOnce({ data: plan });
  mount();
  choose();
  const list = await screen.findByRole('combobox', { name: 'Synthetic · id' });
  await userEvent.click(list);
  await userEvent.click(
    await screen.findByRole('option', {
      name: 'Synthetic · Berlin · DE · one',
    }),
  );
  const input = screen.getByLabelText(/importOtherTarget/);
  expect((input as HTMLInputElement).value).toBe('one');
  fireEvent.change(input, { target: { value: ' outside ' } });
  expect(list.getAttribute('data-value')).toBe('');
  expect(screen.queryByText('importConfirm')).toBeNull();
  fireEvent.click(screen.getByText('importRecheck'));
  await screen.findByText('importConfirm');
  expect(request.mock.calls[1][0].json).toMatchObject({
    action: 'preview',
    bundle: { companies: [{ externalId: 'id', companyId: 'outside' }] },
  });
});
