import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { sourceDefaults } from '../../client/pages/settings/office-draft.js';
import { begin, sections } from '../../client/pages/settings/office-recipe.js';
import { templates } from '../../client/pages/settings/office-templates.js';
import { resolveOfficeNativeTarget } from '../../server/providers/crm/office-b-capabilities.js';
import { officeSettings } from '../../server/providers/crm/office-b-settings.js';
import {
  describeFlowChanges,
  proposalChoiceQuery,
} from '../../server/providers/crm/office-flow-contract.js';
import { flowChanges } from '../../server/providers/crm/office-flow-proposal.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { officeStepDefaults } from '../../server/providers/crm/office-steps.js';

const flowId = randomUUID();
const profileId = randomUUID();
const stepId = randomUUID();
const context = 'synthetic-current-catalog';
const rights = (
  role = 'Team',
  actions = 'Tabelle lesen, Mailtext, Anhänge, Wissen, Freigeben',
) => ({
  value: { 'Rolle der Testperson': role, 'Aktionen je Profil': actions },
});
const recipe = begin(templates[1].groups[0].entries[0]);
const base = flowDefinition.parse({
  name: 'Synthetische Prüfung',
  profileId,
  profileName: 'Prüfprofil',
  kind: 'workflow',
  start: 'manual',
  event: '',
  mapping: [],
  goals: ['O1'],
  instructions: 'Eingaben prüfen',
  steps: [
    {
      ...officeStepDefaults(),
      id: stepId,
      type: 'Agent',
      agent: 'Prüfagent',
      instruction: 'Prüfen',
    },
    {
      ...officeStepDefaults(),
      id: randomUUID(),
      type: 'Zielaktion',
      instruction: 'Lesen',
    },
  ],
  sourceSettings: {
    ...sourceDefaults,
    origin: 'Tabelle',
    readTables: ['crm:crmCompanies'],
  },
});
const nativeRecipe = flowDefinition.parse({
  ...base,
  recipe: { ...recipe, values: { ...recipe.values, startKind: 'E-Mail' } },
});

function catalog(
  definition = base,
  expectedRevision = 1,
  grant = rights(),
  companyCountryReadable = false,
) {
  const subject = { flowId, expectedRevision, definition };
  const raw = describeFlowChanges(
    flowChanges,
    definition,
    {
      flowId,
      expectedRevision,
      profileRevision: expectedRevision,
      role: grant.value['Rolle der Testperson'],
    },
    grant,
    undefined,
    proposalChoiceQuery.parse({}),
    null,
    [],
    [],
    context,
    { companyCountryReadable },
  );
  return { raw, subject, projected: officeSettings(raw, subject) };
}

it('maps all 17 native schema paths across their existing contexts', () => {
  const initial = catalog(nativeRecipe, 0);
  const saved = catalog(base, 1, rights(), true);
  const visible = [
    ...initial.projected.capabilities,
    ...saved.projected.capabilities,
  ];
  const native = new Set(
    visible.flatMap(({ path, target }) => (target ? [path] : [])),
  );
  const current = initial.raw['x-office-flow'].capabilities.filter(
    ({ path }) => path !== 'documentSkill',
  );
  expect([...native].sort()).toEqual(current.map(({ path }) => path).sort());
  expect(native.size).toBe(17);
  expect(initial.projected.capabilities).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: 'recipe.groups[].members',
        target: {
          surface: 'recipe',
          section: 'senders',
          control: 'contactsOpen',
          selection: 'addressGroup',
        },
      }),
      expect.objectContaining({
        path: 'recipe.sources[].read',
        target: {
          surface: 'recipe',
          section: 'knowledgeText',
          control: 'knowledgeAccess',
          selection: 'recipeSource',
        },
      }),
    ]),
  );
  expect(saved.projected.capabilities).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: 'ruleIds',
        target: {
          surface: 'flow',
          section: 'instructions',
          control: 'office-flow-rules',
          selection: 'rule',
        },
      }),
      expect.objectContaining({
        path: 'sourceSettings.companyCountries',
        target: {
          surface: 'countryReview',
          section: 'source',
          control: 'countrySelection',
        },
      }),
    ]),
  );
  expect(
    saved.projected.capabilities.some(
      ({ path }) => path === 'profileId' || path === 'kind',
    ),
  ).toBe(false);
  expect(flowChanges.safeParse({ recipe }).success).toBe(false);
});

it('requires the catalog subject and a current, unambiguous native choice', () => {
  const { raw, subject } = catalog();
  const current = resolveOfficeNativeTarget(raw, subject, {
    path: 'steps[].id',
    context,
    selectionId: stepId,
  });
  expect(current).toMatchObject({
    selectionId: stepId,
    target: { surface: 'flow', section: 'steps', control: 'step' },
  });
  expect(
    resolveOfficeNativeTarget(raw, subject, {
      path: 'steps[].id',
      context,
      selectionId: randomUUID(),
    }),
  ).toBeUndefined();
  expect(
    resolveOfficeNativeTarget(
      raw,
      { ...subject, expectedRevision: 2 },
      { path: 'ruleIds', context },
    ),
  ).toBeUndefined();
  expect(
    resolveOfficeNativeTarget(
      raw,
      { ...subject, definition: { ...base, profileId: randomUUID() } },
      { path: 'ruleIds', context },
    ),
  ).toBeUndefined();
  expect(
    resolveOfficeNativeTarget(raw, subject, {
      path: 'ruleIds',
      context: 'old-context',
    }),
  ).toBeUndefined();
  expect(
    resolveOfficeNativeTarget(
      raw,
      subject,
      { path: 'ruleIds', context, selectionId: 'approved-rule' },
      { rule: ['approved-rule', 'approved-rule'] },
    ),
  ).toBeUndefined();
  expect(
    resolveOfficeNativeTarget(
      raw,
      subject,
      { path: 'ruleIds', context, selectionId: 'approved-rule' },
      { rule: ['approved-rule'] },
    )?.selectionId,
  ).toBe('approved-rule');
  expect(
    resolveOfficeNativeTarget(raw, subject, { path: 'profileId', context }),
  ).toBeUndefined();
  const capability = raw['x-office-flow'].capabilities.find(
    ({ path }) => path === 'ruleIds',
  );
  if (!capability?.target) throw new Error('Expected the native rule target');
  capability.target = { ...capability.target, control: '#different-form' };
  expect(
    resolveOfficeNativeTarget(raw, subject, { path: 'ruleIds', context }),
  ).toBeUndefined();
  expect(
    officeSettings(raw, subject).capabilities.some(
      ({ path }) => path === 'ruleIds',
    ),
  ).toBe(false);
});

it('checks real recipe subsections and rejects replaced or out-of-scope sources', () => {
  const { raw, subject } = catalog(nativeRecipe);
  const recipeFields = sections(nativeRecipe.kind, {
    ...recipe,
    values: { ...recipe.values, startKind: 'E-Mail' },
  }).flatMap(([, keys]) => keys);
  expect(
    resolveOfficeNativeTarget(
      raw,
      subject,
      { path: 'recipe.values', context, selectionId: 'mailEvent' },
      { recipeField: recipeFields },
    )?.selectionId,
  ).toBe('mailEvent');
  expect(
    resolveOfficeNativeTarget(
      raw,
      subject,
      { path: 'recipe.values', context, selectionId: 'interval' },
      { recipeField: recipeFields },
    ),
  ).toBeUndefined();
  const pickedSource = randomUUID();
  const source = {
    path: 'recipe.sources[].text',
    context,
    selectionId: pickedSource,
  };
  const choices = { recipeSource: [{ id: pickedSource, version: 3 }] };
  expect(
    resolveOfficeNativeTarget(raw, subject, source, choices),
  ).toBeUndefined();
  expect(
    resolveOfficeNativeTarget(
      raw,
      subject,
      { ...source, selectionVersion: 2 },
      choices,
    ),
  ).toBeUndefined();
  expect(
    resolveOfficeNativeTarget(
      raw,
      subject,
      { ...source, selectionVersion: 3 },
      { recipeSource: [] },
    ),
  ).toBeUndefined();
  expect(
    resolveOfficeNativeTarget(
      raw,
      subject,
      { ...source, selectionVersion: 3 },
      choices,
    ),
  ).toMatchObject({ selectionVersion: 3, target: { control: 'replace' } });
  const noKnowledge = catalog(nativeRecipe, 1, rights('Team', 'Tabelle lesen'));
  expect(
    noKnowledge.projected.capabilities.some(
      ({ path }) =>
        path.startsWith('recipe.sources[]') ||
        path.startsWith('recipe.groups[]'),
    ),
  ).toBe(false);
});

it('offers the separate country review only for a saved eligible definition with the current grants', () => {
  const path = 'sourceSettings.companyCountries';
  for (const denied of [
    catalog(),
    catalog(base, 0, rights(), true),
    catalog(base, 1, rights('Leser'), true),
    catalog(base, 1, rights('Team', 'Tabelle lesen'), true),
    catalog(
      flowDefinition.parse({ ...base, goals: ['O5'] }),
      1,
      rights(),
      true,
    ),
  ])
    expect(
      resolveOfficeNativeTarget(denied.raw, denied.subject, { path, context }),
    ).toBeUndefined();
  const allowed = catalog(base, 1, rights(), true);
  expect(
    resolveOfficeNativeTarget(allowed.raw, allowed.subject, { path, context })
      ?.target.surface,
  ).toBe('countryReview');
  expect(
    flowChanges.safeParse({ sourceSettings: { companyCountries: ['DE'] } })
      .success,
  ).toBe(false);
});
