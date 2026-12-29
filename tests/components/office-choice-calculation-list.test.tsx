import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { CalculationList } from '../../client/pages/settings/office-calculation-list.js';
import type { Version } from '../../client/pages/settings/office-draft.js';
import type { CheckId } from '../../server/providers/crm/office-check-contract.js';

function version(
  check: CheckId,
  title: string,
  profile: string,
  revision = 1,
  suffix = '',
): Version {
  return {
    active: true,
    flowId: check + suffix,
    sequence: revision,
    revision,
    definition: {
      businessCheck: { id: check, version: 1 },
      name: title,
      profileId: profile,
      profileName: profile,
      kind: 'workflow',
      start: 'manual',
      event: '',
      instructions: '',
      goals: ['O1'],
      mapping: [],
    },
  };
}

const cases = [
  version('demometal-employer', 'Arbeitgeberwechsel', 'DEMOMETAL'),
  version('demometal-project', 'Zeichnung Nord', 'DEMOMETAL'),
  version('demometal-follow-up', 'Wiedervorlage', 'DEMOMETAL'),
  version('demometal-potenzial', 'Firmenpotenzial', 'DEMOMETAL'),
  version('akquise-ruecklauf', 'Akquise-Rücklauf', 'Vertrieb'),
  version('np-calloff', 'Abrufmengen', 'DEMOPOLY'),
  version('np-visit-change', 'Terminänderung', 'DEMOPOLY'),
  version('np-batch', 'Zeugnis prüfen', 'DEMOPOLY'),
  version('np-antwort', 'Angebotsvergleich', 'DEMOPOLY'),
];

it('opens all nine workflows on one page and hands off the exact demometal-project trigger and version', async () => {
  const user = userEvent.setup();
  const select = vi.fn();
  render(<CalculationList versions={cases} language='de-DE' select={select} />);
  const disclosure = screen.getByRole('button', {
    name: 'Geschäftsabläufe · 9',
  });
  expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  await user.tab();
  expect(disclosure).toHaveFocus();
  await user.keyboard('{Enter}');
  const search = screen.getByRole('searchbox', {
    name: 'Ablauf oder Arbeitsprofil suchen',
  });
  expect(search).toHaveFocus();
  expect(
    within(screen.getByRole('list', { name: 'Geschäftsabläufe' })).getAllByRole(
      'listitem',
    ),
  ).toHaveLength(9);

  await user.type(search, '  nord demometal ');
  expect(search).toHaveFocus();
  expect(screen.getByRole('status')).toHaveTextContent('1 von 9 Abläufen');
  await user.tab();
  expect(screen.getByRole('button', { name: 'Suche löschen' })).toHaveFocus();
  await user.tab();
  const trigger = screen.getByRole('button', {
    name: 'Zeichnung Nord DEMOMETAL · V1',
  });
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute('data-calculate', 'demometal-project');
  await user.keyboard('{Enter}');
  expect(select).toHaveBeenCalledExactlyOnceWith(cases[1], trigger);
  expect(search).toHaveValue('  nord demometal ');

  await user.keyboard('{Escape}');
  expect(search).toHaveFocus();
  expect(search).toHaveValue('');
  await user.keyboard('{Escape}');
  expect(disclosure).toHaveFocus();
  expect(disclosure).toHaveAttribute('aria-expanded', 'false');
});

it('paginates many workflow versions and keeps the np-batch revision distinguishable after filtering', async () => {
  const user = userEvent.setup();
  const select = vi.fn();
  const newer = version('np-batch', 'Zeugnis prüfen', 'DEMOPOLY', 2, '-B');
  const related = version('np-batch', 'Zeugnis prüfen', 'DEMOMETAL', 3, '-C');
  const flows = [...cases, newer, related];
  render(<CalculationList versions={flows} language='de-DE' select={select} />);
  await user.click(
    screen.getByRole('button', { name: 'Geschäftsabläufe · 11' }),
  );
  const search = screen.getByRole('searchbox');
  expect(screen.getByRole('status')).toHaveTextContent('1–9 von 11');
  await user.click(screen.getByRole('button', { name: 'Weiter' }));
  expect(screen.getByRole('list', { name: 'Geschäftsabläufe' })).toHaveFocus();
  expect(screen.getByRole('status')).toHaveTextContent('10–11 von 11');

  await user.type(search, 'prufen DEMOPOLY');
  expect(screen.getByRole('status')).toHaveTextContent('2 von 11 Abläufen');
  expect(screen.getByText(/Fassung 1/u)).toBeVisible();
  expect(screen.getByText(/Fassung 2/u)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Zeugnis prüfen DEMOMETAL · V3' }),
  ).toBeNull();
  const trigger = screen.getByRole('button', {
    name: 'Zeugnis prüfen DEMOPOLY · V2',
  });
  await user.click(trigger);
  expect(select).toHaveBeenCalledExactlyOnceWith(newer, trigger);
});

it('moves focus to search when a workflow is withdrawn without choosing a nearby result', async () => {
  const user = userEvent.setup();
  const select = vi.fn();
  const initial = (
    <CalculationList versions={cases} language='en-US' select={select} />
  );
  const { rerender } = render(initial);
  await user.click(
    screen.getByRole('button', { name: 'Business workflows · 9' }),
  );
  const trigger = screen.getByRole('button', {
    name: 'Zeichnung Nord DEMOMETAL · V1',
  });
  trigger.focus();
  expect(trigger).toHaveFocus();
  rerender(
    <CalculationList
      versions={cases.filter((entry) => entry.flowId !== 'demometal-project')}
      language='en-US'
      select={select}
    />,
  );
  expect(
    screen.queryByRole('button', { name: 'Zeichnung Nord DEMOMETAL · V1' }),
  ).toBeNull();
  const search = screen.getByRole('searchbox', {
    name: 'Search workflows or profiles',
  });
  expect(search).toHaveFocus();
  await user.type(search, 'Nord');
  expect(screen.getByRole('status')).toHaveTextContent('No matching workflow.');
  expect(select).not.toHaveBeenCalled();
});
