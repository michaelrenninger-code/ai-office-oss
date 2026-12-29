import { expect, it } from 'vitest';
import {
  approvedVersion,
  currentControl,
  changedControlFields,
  visibleDefinition,
} from '../../client/pages/settings/office-control-values.js';
import type {
  Definition,
  Version,
} from '../../client/pages/settings/office-draft.js';

const saved: Version = {
  flowId: 'abc',
  revision: 3,
  definition: {
    name: 'North',
    profileName: 'A',
    kind: 'workflow',
    profileId: 'a',
    start: 'manual',
    event: '',
    goals: ['O1'],
    mapping: [],
    instructions: 'Draft',
  },
};
const approved = { ...saved, active: true, revision: 2 };
it('requires a single matching approved version within the same profile and kind', () => {
  expect(approvedVersion(saved, 2, [saved, approved])).toBe(approved);
  for (const rows of [
    [],
    [approved, approved],
    [{ ...approved, archived: true }],
    [{ ...approved, active: false }],
    [{ ...approved, flowId: 'other' }],
    [
      {
        ...approved,
        definition: { ...approved.definition, profileId: 'other' },
      },
    ],
    [
      {
        ...approved,
        definition: { ...approved.definition, kind: 'chat' as const },
      },
    ],
  ]) {
    expect(approvedVersion(saved, 2, rows)).toBeUndefined();
  }
  expect(
    approvedVersion(saved, 3, [{ ...saved, active: true }]),
  ).toBeUndefined();
});
it('compares removed, empty, zero and false settings in ordered steps, hiding binding stamps and unreadable text', () => {
  const d = {
    ...saved.definition,
    agentStamp: 'internal',
    recipe: {
      id: 'local',
      values: {},
      sources: [
        {
          id: 'secret-ref',
          name: 'Source',
          read: false,
          version: 1,
          text: 'unavailable body',
        },
      ],
    },
    steps: [
      {
        id: 'private-step',
        routes: { yes: 'final-step' },
        days: 0,
        pdf: false,
      },
      { id: 'final-step', instruction: 'Done' },
    ],
  } as Definition;
  const visible = JSON.stringify(visibleDefinition(d, 'en'));
  expect(visible).toContain('Step 2');
  expect(visible).not.toMatch(
    /internal|unavailable body|secret-ref|private-step|final-step/,
  );
  const changes = changedControlFields(
    d,
    { ...d, agentStamp: 'other', steps: [], instructions: '' },
    'en',
  );
  expect(changes.map((row) => row.saved)).toEqual(
    expect.arrayContaining(['0', 'No', 'Step 2', 'Done', 'Draft']),
  );
  expect(changes.map((row) => row.approved)).toEqual(
    expect.arrayContaining(['Unset', 'Empty', 'Empty list']),
  );
  expect(
    changedControlFields(d, { ...d, ruleStamp: 'unrelated' }, 'en'),
  ).toEqual([]);
});

it('E-3.07 refuses missing, stale or contradictory effective state', () => {
  const state = {
    revision: 3,
    launch: 'inactive',
    modelBinding: 'notConfigured',
    agents: [],
    sources: [],
    limitations: [],
  } as const;
  const control = {
    profileRevision: 6,
    saved: { ...state, agents: [], sources: [], limitations: [] },
    active: {
      ...state,
      revision: 2,
      launch: 'blocked' as const,
      agents: [],
      sources: [],
      limitations: [],
    },
  };
  const history = [saved, approved];
  expect(currentControl(saved, history, 6, control)).toBe(true);
  expect(currentControl(saved, history, 6)).toBe(false);
  expect(currentControl(saved, history, 7, control)).toBe(false);
  expect(
    currentControl(saved, history, 6, { ...control, active: undefined }),
  ).toBe(false);
  expect(
    currentControl(saved, history, 6, {
      ...control,
      saved: { ...control.saved, launch: 'active' },
    }),
  ).toBe(false);
  for (const rows of [
    [saved],
    [...history, approved],
    [...history, { ...saved, revision: 4 }],
    [saved, { ...approved, active: false }],
  ])
    expect(currentControl(saved, rows, 6, control)).toBe(false);
});
