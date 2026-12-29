import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { FormulaReport } from '../../client/pages/settings/office-formula-report.js';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../client/components/crm/api.js', () => ({ useCrmApi: () => api }));

it('returns from a nested exact value without closing the report or reloading a long-named result', async () => {
  const name = 'SynthetischeGesamtmengeMitLangerBezeichnung'.repeat(5);
  api.mockResolvedValue({
    data: {
      profileId: 'profile',
      revision: 3,
      count: 1,
      groups: [{ unit: 't', count: 1 }],
      canExport: false,
      rows: [
        {
          tableId: 'table',
          tableName: 'Business records',
          fieldId: 'field',
          fieldName: name,
          result: {
            ok: true,
            value: '0.667',
            unit: 't',
            rounded: true,
            numerator: '2',
            denominator: '3',
          },
        },
      ],
    },
  });
  const user = userEvent.setup();
  render(
    <FormulaReport
      locale='en-US'
      profileId='profile'
      tableId='table'
      revision={3}
      fieldIds={['field']}
    />,
  );
  const report = screen.getByRole('button', { name: 'Formula report' });
  await user.click(report);
  await user.click(screen.getByRole('button', { name: 'Run report' }));
  const results = await screen.findByRole('region', {
    name: 'Formula results',
  });
  expect(within(results).getByText(name)).toBeVisible();
  expect(within(results).getByText('Results: 1')).toHaveFocus();
  const exact = within(results).getByRole('button', { name: 'Exact value' });
  await user.click(exact);
  expect(within(results).getByText('2/3 t')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(exact).toHaveFocus();
  expect(exact).toHaveAttribute('aria-expanded', 'false');
  expect(report).toHaveAttribute('aria-expanded', 'true');
  await user.keyboard('{Escape}');
  expect(report).toHaveFocus();
  expect(report).toHaveAttribute('aria-expanded', 'false');
  expect(api).toHaveBeenCalledOnce();
});
