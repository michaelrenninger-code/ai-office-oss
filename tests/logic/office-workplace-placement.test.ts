import { expect, it } from 'vitest';
import {
  calculationVersions,
  workplaceVersions,
} from '../../client/pages/settings/office-start-options.js';
import type { Version } from '../../client/pages/settings/office-draft.js';
import {
  checkBindings,
  type CheckId,
} from '../../server/providers/crm/office-check-contract.js';
import type { Workplace } from '../../client/locales/office-workplace.js';
const views = {
  companies: '9',
  mail: '5',
  calendar: '12',
  calloffs: '17',
  documents: '18',
} as const;
function version(akView: string): Version {
  return {
    flowId: 'workflow',
    revision: 4,
    sequence: 2,
    active: true,
    definition: {
      name: 'Renamed',
      profileId: 'a',
      kind: 'workflow',
      goals: ['O1'],
      start: 'manual',
      sourceSettings: { akView, akChat: true, origin: 'Tabelle' },
    },
  } as Version;
}
for (const [place, view] of Object.entries(views)) {
  it(
    'uses the saved source view for an editable display-only definition in ' +
      place,
    () => {
      const v = version(view);
      const resolve = (versions: Version[]) =>
        workplaceVersions(versions, place as Workplace, 'a');
      expect(resolve([v])).toEqual([v]);
      expect(resolve([v, { ...v, revision: 6 }])).toEqual([]);
      expect(resolve([v, { ...v, revision: 6, active: false }])).toEqual([v]);
      expect(workplaceVersions([v], place as Workplace, 'b')).toEqual([]);
      for (const patch of [
        { active: false },
        { archived: true },
        { knowledgeReview: true },
        { launchBlocked: true },
        { sequence: 0 },
      ])
        expect(resolve([{ ...v, ...patch }])).toEqual([]);
      for (const change of [
        { goals: ['O2'] },
        { goals: ['O1', 'O4'] },
        { start: 'event' },
        { sourceSettings: { ...v.definition.sourceSettings!, akView: '16' } },
        {
          sourceSettings: {
            ...v.definition.sourceSettings!,
            companyCountries: ['DE'],
          },
        },
      ])
        expect(
          resolve([{ ...v, definition: { ...v.definition, ...change } }]),
        ).toEqual([]);
    },
  );
}
it('keeps the original source for all check bindings and rejects misplaced namesakes', () => {
  for (const id of Object.keys(checkBindings) as CheckId[]) {
    const [kind, akView, origin] = checkBindings[id];
    const v = version(akView);
    Object.assign(v.definition, {
      kind,
      start: kind === 'chat' ? 'dialog' : 'manual',
      businessCheck: { id, version: 1 },
    });
    v.definition.sourceSettings!.origin = origin;
    const matches = () =>
      Object.keys(views).filter(
        (place) => workplaceVersions([v], place as Workplace).length,
      );
    expect(calculationVersions([v], 'a')).toEqual([v]);
    expect(calculationVersions([v], 'b')).toEqual([]);
    expect(
      calculationVersions([v, { ...v, revision: v.revision + 1 }]),
    ).toEqual([]);
    expect(calculationVersions([{ ...v, launchBlocked: true }])).toEqual([]);
    expect(calculationVersions([{ ...v, archived: true }])).toEqual([]);
    expect(calculationVersions([{ ...v, active: false }])).toEqual([]);
    expect(
      calculationVersions([
        { ...v, definition: { ...v.definition, goals: ['O2'] } },
      ]),
    ).toEqual([]);
    expect(matches()).toEqual([
      Object.keys(views).find((p) => views[p as keyof typeof views] === akView),
    ]);
    expect(workplaceVersions([v], 'today')).toHaveLength(
      id === 'akquise-ruecklauf' ? 1 : 0,
    );
    expect(workplaceVersions([v], 'acquisition')).toHaveLength(
      ['demometal-potenzial', 'akquise-ruecklauf'].includes(id) ? 1 : 0,
    );
    v.definition.sourceSettings!.akView = akView === '9' ? '5' : '9';
    expect(matches()).toEqual([]);
    expect(calculationVersions([v])).toEqual([]);
  }
});

it('omits unsupported saved definitions without losing valid neighbors', () => {
  const valid = version('9');
  for (const change of [
    { goals: undefined },
    { businessCheck: { id: 'demometal-potenzial', version: 2 } },
    { businessCheck: { id: 'unknown', version: 1 } },
  ]) {
    const stale = version('9');
    stale.flowId = 'older';
    Object.assign(stale.definition, change);
    expect(workplaceVersions([stale, valid], 'companies', 'a')).toEqual([
      valid,
    ]);
  }
});
