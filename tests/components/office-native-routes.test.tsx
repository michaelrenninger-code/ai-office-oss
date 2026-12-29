import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferValue,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { useState } from 'react';
import { it, expect } from 'vitest';
import deDE from '../../client/locales/de-DE.js';
import {
  fresh,
  step,
  type Definition,
  type FlowStep,
} from '../../client/pages/settings/office-draft.js';
import { OfficeSteps } from '../../client/pages/settings/office-steps.js';
import {
  initialRoutes,
  routedStep,
} from '../../client/pages/settings/office-sequence.js';
import { validStoredGraph } from '../../server/providers/crm/office-routing.js';
import {
  officeSteps,
  officeStepTypes,
  simulateSteps,
} from '../../server/providers/crm/office-steps.js';

function setup() {
  const agent = {
    ...step('Agent', 'Abgleich', 'Prüfer'),
    action: 'Lesen',
    agentSlot: 'aa11aa11aa11',
  };
  const decision = {
    ...step('Entscheidung', 'Anzahl'),
    scope: ['Wert', 'Mailtext', 'Anhang', 'Beleg'],
    no: 'Weiter',
    many: 'Weiter',
    unknown: 'Rückfrage',
  };
  const wait = step('Warten', 'Frist');
  const ask = step('Rückfrage', 'Fehlender Beleg');
  const end = step('Zielaktion', 'Anzeigen');
  const d = {
    ...fresh('workflow').definition,
    steps: [agent, decision, wait, ask, end],
  };
  return { d, agent, decision, wait, ask, end };
}
const button = (name: string) => screen.getByRole('button', { name });
it('builds a forward graph in the shared editor and inserts only into the selected branch', async () => {
  const { d, wait, ask, end, decision } = setup();
  const user = userEvent.setup();
  const select = (name: string) => screen.getByRole('combobox', { name });
  const choose = (name: string, id: string) =>
    chooseTransferValue(user, select(name), id);
  let current: FlowStep[] = d.steps;
  function Editor() {
    const [rows, setRows] = useState(current);
    return (
      <OfficeSteps
        d={{ ...d, steps: rows }}
        designer
        agents={['Prüfer']}
        update={(next) => {
          current = next!;
          setRows(current);
        }}
      />
    );
  }
  await renderWithApp(<Editor />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
  });
  await user.click(button('Schrittziele festlegen'));
  await user.click(button('2 · Entscheidung'));
  const yes = select('Ja');
  const menu = await openTransferSelect(user, yes);
  expect(
    menu.getAllByRole('option').map((option) => option.dataset.value),
  ).toEqual([wait.id, ask.id, end.id]);
  expect(
    menu.queryByRole('option', { name: /2 · Anzahl|1 · Abgleich/ }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  expect(yes).toHaveFocus();
  await choose('Ja', end.id);
  await choose('Nein', ask.id);
  const optional = await openTransferSelect(user, select('Unklar'));
  expect(optional.getByRole('option', { name: 'Ohne Ziel' })).toHaveAttribute(
    'data-value',
    '',
  );
  await user.keyboard('{Escape}');
  await choose('Unklar', ask.id);
  expect(current[1].routes).toEqual({
    yes: end.id,
    no: ask.id,
    many: wait.id,
    unknown: ask.id,
  });
  await choose('Unklar', '');
  await user.click(button('Schritt einfügen · Ja'));
  const added = current[2];
  expect(added.type).toBe('Regel');
  expect(added.scope).toEqual(['Wert']);
  expect(current[1].routes).toEqual({
    yes: added.id,
    no: ask.id,
    many: wait.id,
  });
  expect(added.routes).toEqual({ next: end.id });
  expect(current[1].id).toBe(decision.id);
  const inserted = within(
    document.querySelector<HTMLElement>('[data-step-id="' + added.id + '"]')!,
  );
  expect(inserted.getByRole('button', { name: '3 · Regel' })).toHaveFocus();
  await user.click(inserted.getByRole('button', { name: /Art.*Regel/ }));
  const kinds = within(inserted.getByRole('group', { name: 'Art' }));
  expect(kinds.getAllByRole('button').map((b) => b.textContent)).toEqual(
    officeStepTypes('workflow'),
  );
  await user.click(kinds.getByRole('button', { name: 'Warten' }));
  expect(current[2].routes).toEqual({ next: end.id });
  expect(screen.getByRole('alert')).toBeTruthy();
  await choose('Bei Signal', end.id);
  await user.click(inserted.getByRole('button', { name: /Art.*Warten/ }));
  await user.click(kinds.getByRole('button', { name: 'Regel' }));
  expect(current[2].routes).toEqual({ next: end.id });
  await user.click(button('4 · Warten'));
  await choose('Bei Signal', end.id);
  expect(current[3].routes).toEqual({ next: ask.id, onSignal: end.id });
  const steps = officeSteps.parse(current);
  expect(validStoredGraph({ ...d, steps })).toBe(true);
  const trial = (matches: number, elapsed = 0) =>
    simulateSteps(steps, { matches, elapsed, signal: 'Keines' });
  expect(trial(1)).toBeUndefined();
  expect(trial(0)).toContain('Fehlender Beleg');
  expect(trial(2)).toContain('Wartezeit offen');
  expect(trial(2, 2)).toContain('Fehlender Beleg');
  expect(
    simulateSteps(steps, {
      matches: 2,
      elapsed: 0,
      signal: 'Fachliche Antwort',
    }),
  ).toBeUndefined();
  await user.click(button('Entfernen'));
  expect(screen.getByRole('alert')).toBeTruthy();
  await user.click(button('2 · Entscheidung'));
  await choose('Mehrere Treffer', ask.id);
  expect(validStoredGraph({ ...d, steps: officeSteps.parse(current) })).toBe(
    true,
  );
  const previous = current;
  await user.click(button('Zur linearen Reihenfolge'));
  expect(button('Abbrechen')).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(button('Zur linearen Reihenfolge')).toHaveFocus();
  expect(current).toBe(previous);
  await user.click(button('Zur linearen Reihenfolge'));
  await user.click(button('Abbrechen'));
  expect(current).toBe(previous);
  await user.click(button('Zur linearen Reihenfolge'));
  await user.click(button('Schrittziele entfernen'));
  expect(current.every((row) => !row.routes)).toBe(true);
  expect(current.map((row) => row.id)).toEqual(previous.map((row) => row.id));
  expect(button('Schrittziele festlegen')).toHaveFocus();
});
it('limits step kinds and graph creation to eligible read-only manual workflows', () => {
  const { d, agent } = setup();
  const types = [
    'Regel',
    'Agent',
    'Entscheidung',
    'Rückfrage',
    'Warten',
    'Zielaktion',
  ];
  for (const kind of ['workflow', 'chat'])
    expect(officeStepTypes(kind)).toEqual(types);
  expect(officeStepTypes('automation')).toEqual(
    types.filter((t) => t !== 'Agent'),
  );
  const blocked: Partial<Definition>[] = [
    { kind: 'chat' },
    { kind: 'automation' },
    { start: 'dialog' },
    { goals: ['O1', 'O2'] },
    ...[
      { action: 'Vorschlag' },
      { pdf: true },
      { skills: [] },
      { scope: ['Schlüssel'] },
    ].map((patch) => ({
      steps: [{ ...agent, ...patch }, ...d.steps.slice(1)],
    })),
  ];
  for (const patch of blocked)
    expect(initialRoutes({ ...d, ...patch })).toBeUndefined();
  const rows = initialRoutes(d)!;
  expect(
    routedStep({ ...rows[1], rule: 'Antwort erhalten', no: 'Stopp' }).routes,
  ).toEqual({ yes: rows[2].id });
  expect(routedStep({ ...rows[2], stop: 'Nie' }).routes).toEqual({
    next: rows[3].id,
  });
  expect(routedStep({ ...rows[2], after: 'Stopp' }).routes).toEqual({
    onSignal: rows[3].id,
  });
  expect(routedStep({ ...rows[2], type: 'Zielaktion' }).routes).toBeUndefined();
});
