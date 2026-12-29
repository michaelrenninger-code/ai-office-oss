import { renderWithApp } from '@nocobase/app-testing/client';
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';

import type { Label, ProfilePlanResult } from '../../client/c-contract.js';
import { editorText } from '../../client/locales/c-editor.js';
import { ProfilePlanner } from '../../client/pages/profile-preview/ProfilePlanner.js';

type Plan = Exclude<ProfilePlanResult, { status: 'blocked' }>;
type Choice = Plan['choices'][number];

const label = (
  id: string,
  name: string,
  kind: Label['kind'],
  related: string[] = [],
): Label => ({
  id,
  name,
  kind,
  related,
  active: true,
  icon: 'neutral',
  color: 'copper',
});

function proposal(): Choice {
  const area = label('area-a', 'Material', 'area');
  const fields = Array.from({ length: 32 }, (_, index) =>
    label('field-' + index, 'Merkmal ' + (index + 1), 'field', [area.id]),
  );
  return {
    label: 'Materialentwurf',
    consequence: 'Eine Datenart mit allen Merkmalen',
    profile: {
      id: '',
      revision: 0,
      scope: 'scope',
      name: 'Material',
      draft: true,
      color: 'copper',
      icon: 'neutral',
      labels: [area, ...fields],
      accounts: [],
      companies: [],
      contacts: [],
      tasks: [],
      domains: [],
      excluded: [],
    },
    parts: [
      { areaId: area.id, fieldIds: fields.slice(0, 31).map(({ id }) => id) },
      { areaId: area.id, fieldIds: [fields[31].id] },
    ],
    review: {
      context: 'synthetic-context',
      proof: 'synthetic-proof',
      columns: fields.map(({ id }, index) => ({
        id,
        area: area.id,
        type: index === 31 ? 'Datum' : 'Text',
      })),
    },
  };
}

async function setup(result: Plan) {
  const develop = vi.fn(async () => result);
  const start = vi.fn();
  const user = userEvent.setup();
  function Fixture() {
    const [goal, setGoal] = useState('Material mit den 32 Merkmalen');
    return (
      <ProfilePlanner
        scope={{ id: 'scope', name: 'Mandat' }}
        develop={develop}
        start={start}
        goal={goal}
        setGoal={setGoal}
        t={editorText('de-DE')}
        language='de-DE'
        disabled={false}
      />
    );
  }
  await renderWithApp(<Fixture />, { locale: 'de-DE' });
  await user.click(
    screen.getByRole('button', { name: 'Profil mit KI entwerfen' }),
  );
  return { user, develop, start };
}

it('shows the remaining field in a second part of the same area and transfers the full draft once', async () => {
  const choice = proposal();
  const { user, start } = await setup({ status: 'preview', choices: [choice] });
  const plan = within(
    await screen.findByRole('region', {
      name: 'Teilvorschauen des Gesamtentwurfs',
    }),
  );
  expect(plan.getByText('Gesamtumfang').nextElementSibling).toHaveTextContent(
    '32 Felder',
  );
  expect(
    plan.getByText('Erste Teilvorschau').nextElementSibling,
  ).toHaveTextContent('31 Felder');
  expect(
    plan.getByText('In der ersten Vorschau fehlend').nextElementSibling,
  ).toHaveTextContent('1 Feld');
  const first = plan.getByRole('button', {
    name: 'Teil 1 · Material · 31 Felder',
  });
  const second = plan.getByRole('button', {
    name: 'Teil 2 · Material · 1 Feld',
  });
  expect(plan.queryByRole('button', { name: 'Merkmal 32' })).toBeNull();
  await user.click(first);
  expect(plan.getByRole('button', { name: 'Merkmal 31' })).toBeVisible();
  await user.click(second);
  const field = plan.getByRole('button', { name: 'Merkmal 32' });
  field.focus();
  await user.keyboard('{Enter}');
  expect(plan.getByText('Material → Merkmal 32 · Datum')).toBeVisible();
  expect(
    screen.queryByRole('button', {
      name: 'Entwurf Schritt für Schritt bearbeiten',
    }),
  ).toBeNull();
  expect(start).not.toHaveBeenCalled();

  await user.click(plan.getByRole('button', { name: 'Gesamtentwurf prüfen' }));
  expect(plan.getByText('Gesamtentwurf geprüft')).toBeVisible();
  const transfer = screen.getByRole('button', {
    name: 'Entwurf Schritt für Schritt bearbeiten',
  });
  fireEvent.click(transfer);
  fireEvent.click(transfer);
  expect(start).toHaveBeenCalledExactlyOnceWith(choice);
});

it.each([
  [
    'fehlender Teil',
    (choice: Choice) => {
      choice.parts?.pop();
    },
  ],
  [
    'doppelte Feld-ID',
    (choice: Choice) => {
      choice.parts![1].fieldIds[0] = 'field-0';
    },
  ],
  [
    'unbekannte Feld-ID',
    (choice: Choice) => {
      choice.parts![1].fieldIds[0] = 'unknown';
    },
  ],
  [
    'unbekannte Gebiets-ID',
    (choice: Choice) => {
      choice.parts![1].areaId = 'unknown';
    },
  ],
  [
    'abweichende Spaltenbeziehung',
    (choice: Choice) => {
      choice.profile.labels.push(
        label('other-area', 'Zweiter Bereich', 'area'),
      );
      choice.parts![1].areaId = 'other-area';
    },
  ],
  [
    'zu großer Teil',
    (choice: Choice) => {
      choice.parts![0].fieldIds.push(choice.parts![1].fieldIds[0]);
    },
  ],
  [
    'fehlende Teilemetadaten',
    (choice: Choice) => {
      delete choice.parts;
    },
  ],
  [
    'fehlende Label-ID',
    (choice: Choice) => {
      choice.profile.labels[1].id = '';
    },
  ],
  [
    'doppelte Label-ID',
    (choice: Choice) => {
      choice.profile.labels[32].id = 'field-0';
    },
  ],
] as const)('blocks a malformed plan with %s', async (_title, breakPlan) => {
  const choice = proposal();
  breakPlan(choice);
  const { start } = await setup({ status: 'preview', choices: [choice] });
  const plan = within(
    await screen.findByRole('region', {
      name: 'Teilvorschauen des Gesamtentwurfs',
    }),
  );
  expect(plan.getByRole('alert')).toHaveTextContent(
    'Die Teilvorschauen passen nicht zum Gesamtentwurf',
  );
  expect(
    plan.getByRole('button', { name: 'Gesamtentwurf prüfen' }),
  ).toBeDisabled();
  expect(
    screen.queryByRole('button', {
      name: 'Entwurf Schritt für Schritt bearbeiten',
    }),
  ).toBeNull();
  expect(start).not.toHaveBeenCalled();
});

it('keeps an empty area as a distinct part and repeats the overall review after a choice correction', async () => {
  const first = proposal();
  first.profile.labels.push(label('area-empty', 'Leeres Gebiet', 'area'));
  first.parts?.push({ areaId: 'area-empty', fieldIds: [] });
  const second = { ...proposal(), label: 'Zweite Wahl' };
  const { user, start } = await setup({
    status: 'question',
    question: 'Welche Variante passt?',
    reason: 'Danach werden alle Teile gemeinsam geprüft.',
    choices: [first, second],
  });
  await user.click(await screen.findByRole('button', { name: first.label }));
  await user.click(
    screen.getByRole('button', { name: 'Teil 3 · Leeres Gebiet · 0 Felder' }),
  );
  expect(screen.getByText('Dieses Gebiet enthält keine Felder.')).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'Gesamtentwurf prüfen' }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Auswahl ändern · ' + first.label }),
  );
  expect(screen.getByRole('button', { name: first.label })).toHaveFocus();
  await user.click(screen.getByRole('button', { name: second.label }));
  expect(
    screen.getByRole('button', { name: 'Auswahl ändern · ' + second.label }),
  ).toHaveFocus();
  expect(
    screen.queryByRole('button', {
      name: 'Entwurf Schritt für Schritt bearbeiten',
    }),
  ).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Gesamtentwurf prüfen' }),
  ).toBeEnabled();
  expect(start).not.toHaveBeenCalled();
});

function compactProposal(): Choice {
  const full = proposal();
  const { parts: _parts, ...choice } = full;
  choice.profile.labels = choice.profile.labels.slice(0, 3);
  choice.review.columns = choice.review.columns.slice(0, 2);
  return choice;
}

it.each([
  (choice: Choice) => {
    choice.review.columns[1].id = choice.review.columns[0].id;
  },
  (choice: Choice) => {
    choice.review.columns[1].area = 'foreign-area';
  },
  (choice: Choice) => {
    choice.review.columns[1].type = 'unknown';
  },
  (choice: Choice) => {
    choice.review.columns.pop();
  },
])(
  'blocks compact plans whose field descriptions cannot be resolved',
  async (change) => {
    const choice = compactProposal();
    change(choice);
    const { start } = await setup({ status: 'preview', choices: [choice] });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Kein gültiger Entwurf/,
    );
    expect(
      screen.queryByRole('button', {
        name: 'Entwurf Schritt für Schritt bearbeiten',
      }),
    ).toBeNull();
    expect(start).not.toHaveBeenCalled();
  },
);

it('cancels the old request and clears its preview when the mandate changes', async () => {
  const original = compactProposal();
  const replacement = compactProposal();
  replacement.profile.scope = 'other';
  replacement.profile.name = 'Ersatzprofil';
  const deferred = Promise.withResolvers<Plan>();
  const develop = vi
    .fn<
      NonNullable<
        import('../../client/c-contract.js').OfficeClient['developProfile']
      >
    >()
    .mockReturnValueOnce(deferred.promise)
    .mockResolvedValueOnce({ status: 'preview', choices: [replacement] });
  const start = vi.fn();
  const user = userEvent.setup();
  function Fixture() {
    const [scope, setScope] = useState('scope');
    const [goal, setGoal] = useState('Material erfassen');
    return (
      <>
        <button type='button' onClick={() => setScope('other')}>
          Anderes Mandat
        </button>
        <ProfilePlanner
          scope={{ id: scope, name: scope }}
          develop={develop}
          start={start}
          goal={goal}
          setGoal={setGoal}
          t={editorText('de-DE')}
          language='de-DE'
          disabled={false}
        />
      </>
    );
  }
  await renderWithApp(<Fixture />, { locale: 'de-DE' });
  const request = () =>
    screen.getByRole('button', { name: 'Profil mit KI entwerfen' });
  await user.click(request());
  await user.click(screen.getByRole('button', { name: 'Anderes Mandat' }));
  expect(develop.mock.calls[0][3]?.aborted).toBe(true);
  await act(async () =>
    deferred.resolve({ status: 'preview', choices: [original] }),
  );
  expect(
    screen.queryByRole('button', {
      name: 'Entwurf Schritt für Schritt bearbeiten',
    }),
  ).toBeNull();
  await user.click(request());
  expect(await screen.findByText('Ersatzprofil')).toBeVisible();
  await user.click(
    screen.getByRole('button', {
      name: 'Entwurf Schritt für Schritt bearbeiten',
    }),
  );
  expect(start).toHaveBeenCalledExactlyOnceWith(replacement);
});
