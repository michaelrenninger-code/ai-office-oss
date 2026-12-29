import { chooseTransferValue } from './helpers/transfer-select.js';
import '@testing-library/jest-dom/vitest';
import { renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferOption } from './helpers/transfer-select.js';
import { it, expect, vi } from 'vitest';
import type { Profile, ProfileReview } from '../../client/c-contract.js';
import { ProfilePlanFields } from '../../client/pages/profile-preview/ProfilePlanSteps.js';
import { useState } from 'react';
import {
  usePlanSteps,
  type ColumnEdits,
} from '../../client/pages/profile-preview/use-plan-steps.js';
import { profileDialogText } from '../../client/pages/profile-preview/profile-dialog-text.js';

it('retains compatible units and binds reordered renamed choices, defaults and table changes by ID', async () => {
  const user = userEvent.setup();
  const label = { active: true, icon: 'neutral', color: 'copper' };
  const profile: Profile = {
    ...label,
    id: '',
    name: 'Museum',
    revision: 0,
    scope: 'allowed',
    draft: true,
    companies: [],
    accounts: [],
    contacts: [],
    domains: [],
    excluded: [],
    labels: [
      { ...label, kind: 'area', id: 'a', name: 'Leihstellen', related: [] },
      { ...label, kind: 'area', id: 'b', name: 'Sammlung', related: [] },
      { ...label, kind: 'field', id: 'f', name: 'Artikel', related: ['a'] },
      { ...label, kind: 'field', id: 'g', name: 'Gewicht', related: ['b'] },
      { ...label, kind: 'field', id: 'h', name: 'Standort', related: ['b'] },
    ],
  };
  const measure = {
    version: 1 as const,
    original: 'kg' as const,
    display: 't' as const,
    precision: 3,
  };
  const review: ProfileReview = {
    proof: 'old',
    context: 'ctx',
    columns: [
      {
        id: 'f',
        area: 'a',
        type: 'Auswahlliste',
        settings: {
          items: [
            { id: 'one', label: 'Leinen', initial: true },
            { id: 'two', label: 'Wolle', initial: false },
          ],
        },
      },
      {
        id: 'g',
        area: 'b',
        type: 'Ganzzahl',
        settings: { fieldEN: 'Weight', measure },
      },
      { id: 'h', area: 'b', type: 'Text' },
    ],
  };
  const check = vi.fn(
    async (
      value: Profile,
      context: string,
      columns: ProfileReview['columns'],
    ) => ({ profile: value, review: { columns, context, proof: 'new' } }),
  );
  function Harness() {
    const [edits, setEdits] = useState<ColumnEdits>({
      types: {},
      settings: {},
    });
    const steps = usePlanSteps(profile, check, edits);
    return (
      <>
        <button type='button' onClick={() => steps.start(review)}>
          Begin
        </button>
        <ProfilePlanFields
          columns={steps.columns}
          profile={profile}
          edit={(id, type) =>
            setEdits((prev) => ({
              ...prev,
              types: { ...prev.types, [id]: type },
            }))
          }
          setSettings={(id, settings) =>
            setEdits((prev) => ({
              ...prev,
              settings: { ...prev.settings, [id]: settings },
            }))
          }
          words={profileDialogText('de-DE')}
          disabled={false}
        />
        <button type='button' onClick={() => void steps.validate()}>
          Review
        </button>
        <output>{steps.current?.review.proof}</output>
      </>
    );
  }
  await renderWithApp(<Harness />, {
    locale: 'de-DE',
    strictTranslations: false,
  });
  const button = (name: string) => screen.getByRole('button', { name });
  await user.click(button('Begin'));
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: /Sammlung → Gewicht/ }),
    'Dezimalzahl',
  );
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: /Sammlung → Standort/ }),
    'Beziehung',
  );
  await user.click(button('Felddetails · Standort'));
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Zieltabelle' }),
    'a',
  );
  await user.click(button('Felddetails · Artikel'));
  fireEvent.change(screen.getByLabelText('Optionsname 2'), {
    target: { value: ' Reine Wolle ' },
  });
  await user.click(screen.getAllByRole('button', { name: 'Nach oben' })[1]);
  await user.click(
    screen.getByRole('checkbox', { name: 'Vorgabe · Reine Wolle' }),
  );
  await user.click(button('Review'));
  expect(await screen.findByText('new')).toBeVisible();
  expect(check.mock.calls[0][2]).toEqual([
    {
      id: 'f',
      area: 'a',
      type: 'Auswahlliste',
      settings: {
        items: [
          { id: 'two', label: 'Reine Wolle', initial: true },
          { id: 'one', label: 'Leinen', initial: false },
        ],
      },
    },
    {
      id: 'g',
      area: 'b',
      type: 'Dezimalzahl',
      settings: { fieldEN: 'Weight', measure },
    },
    { id: 'h', area: 'b', type: 'Beziehung', settings: { relationId: 'a' } },
  ]);
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: /Sammlung → Gewicht/ }),
    'Datum',
  );
  expect(screen.queryByText('new')).toBeNull();
  await user.click(button('Review'));
  expect(check.mock.calls[1][2][1].settings).toEqual({ fieldEN: 'Weight' });
});
