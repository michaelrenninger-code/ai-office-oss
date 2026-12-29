import { randomUUID } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  sourceDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import { OfficeOutputs } from '../../client/pages/settings/office-outputs.js';
import { OfficeSource } from '../../client/pages/settings/office-source.js';
import { OfficeSteps } from '../../client/pages/settings/office-steps.js';
import { officeSettings } from '../../server/providers/crm/office-b-settings.js';
import {
  describeFlowChanges,
  proposalChoiceQuery,
} from '../../server/providers/crm/office-flow-contract.js';
import { flowChanges } from '../../server/providers/crm/office-flow-proposal.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';

// Treat added schema fields as a change to the parity contract. Each is
// deliberately classified by the user-facing path that owns its mutation.
const flowFields = {
  guided: [
    'name',
    'agent',
    'instructions',
    'documentSkill',
    'start',
    'event',
    'goals',
    'sourceSettings.fileSource',
    'sourceSettings.akLabel',
    'sourceSettings.akView',
    'sourceSettings.akChat',
    'sourceSettings.origin',
    'sourceSettings.view',
    'sourceSettings.secondary',
    'sourceSettings.depth',
    'sourceSettings.readTables',
    'sourceSettings.parts',
    'sourceSettings.before',
    'sourceSettings.after',
    'sourceSettings.time',
    'sourceSettings.repeat',
    'sourceSettings.wait',
    'sourceSettings.logic',
    'sourceSettings.conditions',
    'sourceSettings.filter',
    'sourceSettings.except',
    'outputSettings.format',
    'outputSettings.write',
    'outputSettings.file',
    'outputSettings.folder',
    'outputSettings.communication',
    'outputSettings.recipient',
    'outputSettings.task',
    'outputSettings.owner',
    'outputSettings.transfer',
    'outputSettings.subset',
    'outputSettings.payload',
    'outputSettings.review',
    'steps[].type',
    'steps[].instruction',
    'steps[].skills',
    'steps[].scope',
    'steps[].agent',
    'steps[].model',
    'steps[].action',
    'steps[].pdf',
    'steps[].rule',
    'steps[].yes',
    'steps[].no',
    'steps[].many',
    'steps[].unknown',
    'steps[].days',
    'steps[].stop',
    'steps[].after',
  ],
  native: [
    'profileId',
    'profileName',
    'kind',
    'ruleIds',
    'recipe.id',
    'recipe.prompts',
    'recipe.groups[].name',
    'recipe.groups[].members',
    'recipe.groups[].shared',
    'recipe.sources[].id',
    'recipe.sources[].name',
    'recipe.sources[].text',
    'recipe.sources[].read',
    'recipe.sources[].version',
    'recipe.values',
    'sourceSettings.companyCountries',
    'steps[].id',
  ],
  boundSettings: [
    'businessCheck.requireReleaseDate',
    'sourceSettings.offerMinimumCents',
  ],
  serverManaged: [
    'businessCheck.id',
    'businessCheck.version',
    'agentStamp',
    'knowledgeStamp',
    'agentSlot',
    'ruleStamp',
    'steps[].agentSlot',
    'outputSettings.transferSlot',
  ],
  // The dialog has no equivalent structured field editor for these records.
  structured: [
    'sourceSettings.formulaFields[].tableId',
    'sourceSettings.formulaFields[].fieldId',
    'sourceSettings.formulaFields[].recordId',
    'steps[].resultRules.categories',
    'steps[].resultRules.fields',
    'steps[].routes.next',
    'steps[].routes.yes',
    'steps[].routes.no',
    'steps[].routes.many',
    'steps[].routes.unknown',
    'steps[].routes.onSignal',

    'sourceSettings.trigger.event',
    'sourceSettings.trigger.tenantId',
    'sourceSettings.trigger.owner',
    'sourceSettings.trigger.sourceId',
    'sourceSettings.trigger.date',
    'sourceSettings.trigger.zone',
    'sourceSettings.trigger.dst',
    'mapping[].source',
    'mapping[].table',
    'mapping[].field',
    'mapping[].sourceBinding.table',
    'mapping[].sourceBinding.field',
    'mapping[].sourceBinding.type',
    'mapping[].binding.table',
    'mapping[].binding.field',
    'mapping[].binding.type',
  ],
};

function schemaLeaves(
  schema: z.core.JSONSchema.BaseSchema,
  prefix = '',
): string[] {
  if (schema.properties) {
    return Object.entries(schema.properties).flatMap(([key, child]) =>
      typeof child === 'boolean'
        ? []
        : schemaLeaves(child, prefix ? prefix + '.' + key : key),
    );
  }
  if (
    schema.items &&
    !Array.isArray(schema.items) &&
    typeof schema.items !== 'boolean'
  ) {
    const inner = schemaLeaves(schema.items, prefix + '[]');
    if (inner.some((path) => path !== prefix + '[]')) return inner;
  }
  const variants = schema.oneOf ?? schema.anyOf;
  if (variants)
    return variants.flatMap((variant) => schemaLeaves(variant, prefix));
  return [prefix];
}

const sorted = (paths: Iterable<string>) => [...new Set(paths)].sort();
const profileId = randomUUID();
const flowId = randomUUID();
const rules = ['Eindeutiger Treffer', 'Antwort erhalten'] as const;
const outputKinds = ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'] as const;
function makeDraft(event: string, rule: (typeof rules)[number]) {
  return flowDefinition.parse({
    name: 'Synthetische Vertragsprüfung',
    profileId,
    profileName: 'Prüfmandat',
    kind: 'workflow',
    start: event ? 'both' : 'manual',
    event,
    instructions: 'Nur erlaubte Belege prüfen',
    goals: outputKinds,
    mapping: [
      { source: 'Quellspalte', table: 'Zieltabelle', field: 'Zielspalte' },
    ],
    steps: [
      step('Agent', 'Prüfen', 'Synthetische Rolle'),
      { ...step('Entscheidung', 'Fortsetzen'), rule },
      step('Warten', 'Nachweis abwarten'),
      step('Rückfrage', 'Angaben prüfen'),
      step('Zielaktion', 'Anzeigen'),
    ],
  });
}

const persistedPath = (path: string) =>
  path.replace(/^steps\.[^.]+\./u, 'steps[].');

function nativePaths(
  markup: string,
  prefix: string,
  definition: ReturnType<typeof makeDraft>,
) {
  return [
    ...markup.matchAll(
      /data-r9-control="F7\.field\.([^"]+)"|data-r9-control="F7\.(mode9)"/gu,
    ),
  ].map(([, control, mode]) => {
    const field = control ?? mode;
    const step = /^steps\.(\d+)\.(.+)$/u.exec(field);
    if (step)
      return 'steps.' + definition.steps![Number(step[1])].id + '.' + step[2];
    const aliases: Record<string, string> = {
      mode9: 'start',
      source: 'event',
      outputs: 'goals',
      name: 'name',
    };
    if (aliases[field]) return aliases[field];
    return prefix + field;
  });
}

function fullSchema(definition: ReturnType<typeof makeDraft>) {
  return describeFlowChanges(
    flowChanges,
    definition,
    { flowId, expectedRevision: 1, profileRevision: 1, role: 'Eigentümer' },
    undefined,
    undefined,
    proposalChoiceQuery.parse({}),
    null,
    [],
    [],
    'inventory',
  );
}

describe('B7-P · Feld- und Aktionsinventar', () => {
  it('ordnet jeden gespeicherten Ablaufpfad einmal einer fachlichen Zuständigkeit zu', () => {
    const classified = Object.values(flowFields).flat();
    const persisted = schemaLeaves(
      z.toJSONSchema(flowDefinition, { io: 'input' }),
    );
    expect(new Set(classified).size).toBe(classified.length);
    expect(sorted(persisted)).toEqual([...classified].sort());
  });

  it('erfasst alle geführten Einzelfelder und die sichtbaren nativen Bedienelemente', () => {
    const structured = new Set<string>();
    const guided = new Set<string>();
    const native = new Set<string>();
    const additions = new Set<string>();
    const omissions = new Set<string>();
    for (const [event, rule, origin] of [
      ['', rules[0], 'Tabelle'],
      ['Auswahl', rules[0], 'Tabelle'],
      ['Datei', rules[0], 'Dokument'],
      ['CRM-Änderung', rules[0], 'Kunde'],
      ['Zeitplan', rules[0], 'Termin'],
      ['Antwort fehlt', rules[1], 'E-Mail'],
    ] as const) {
      const base = makeDraft(event, rule);
      const definition = flowDefinition.parse({
        ...base,
        sourceSettings: {
          ...sourceDefaults,
          origin,
          secondary: true,
        },
      });
      const schema = fullSchema(definition);
      const proposal = officeSettings(schema, {
        flowId,
        expectedRevision: 1,
        definition,
      });
      const noop = () => {};
      const manual = new Set([
        ...nativePaths(
          renderToStaticMarkup(
            createElement(OfficeSource, {
              d: definition,
              patch: noop,
              tables: [{ name: 'crmCompanies', read: ['name'], update: [] }],
              custom: [],
            }),
          ),
          'sourceSettings.',
          definition,
        ),
        ...nativePaths(
          renderToStaticMarkup(
            createElement(OfficeOutputs, {
              d: definition,
              patch: noop,
              agents: ['Andere Rolle'],
            }),
          ),
          'outputSettings.',
          definition,
        ),
        ...nativePaths(
          renderToStaticMarkup(
            createElement(OfficeSteps, {
              d: definition,
              update: noop,
              agents: ['Synthetische Rolle'],
            }),
          ),
          '',
          definition,
        ),
      ]);
      for (const f of proposal.fields) if (f.structured) structured.add(f.path);
      const paths = new Set(
        proposal.fields.filter((f) => !f.structured).map(({ path }) => path),
      );
      for (const path of paths) {
        guided.add(persistedPath(path));
        if (!manual.has(path)) additions.add(persistedPath(path));
      }
      for (const path of manual) {
        native.add(persistedPath(path));
        if (!paths.has(path)) omissions.add(persistedPath(path));
      }
    }
    const legacy = { ...makeDraft('', rules[0]), steps: undefined };
    const legacyCatalog = officeSettings(fullSchema(legacy), {
      flowId,
      expectedRevision: 1,
      definition: legacy,
    });
    expect(legacyCatalog.fields.some(({ path }) => path === 'agent')).toBe(
      true,
    );
    expect(sorted(structured)).toEqual([
      'addSteps',
      'mapping',
      'moveSteps',
      'sourceSettings.trigger',
    ]);
    expect(sorted(guided)).toEqual(
      sorted([
        ...flowFields.guided.filter((path) => path !== 'agent'),
        'removeSteps',
      ]),
    );
    expect(sorted(native)).toEqual(
      sorted(
        flowFields.guided.filter(
          (path) => !['agent', 'instructions', 'documentSkill'].includes(path),
        ),
      ),
    );
    expect(sorted(additions)).toEqual(
      sorted([
        'instructions',
        'documentSkill',
        'removeSteps',
        'sourceSettings.origin',
        'sourceSettings.view',
        'sourceSettings.secondary',
        'sourceSettings.depth',
      ]),
    );
    expect(sorted(omissions)).toEqual([]);
  });

  it('B7-P04 bietet im geführten Zeitplan nur die Wiederholungen des nativen Editors an', () => {
    const definition = makeDraft('Zeitplan', rules[0]);
    const native = renderToStaticMarkup(
      createElement(OfficeSource, {
        d: definition,
        patch: () => {},
        tables: [],
        custom: [],
      }),
    );
    const options = [...native.matchAll(/data-v="repeat\|([^"]+)"/gu)].map(
      ([, value]) => value,
    );
    expect(options).toEqual([
      'Einmalig',
      'Werktags',
      'Wöchentlich',
      'Täglich',
      'Monatlich',
    ]);
    const schema = fullSchema(definition);
    const guide = officeSettings(schema, {
      flowId,
      expectedRevision: 1,
      definition,
    });
    expect(
      guide.fields.find(({ path }) => path === 'sourceSettings.repeat')
        ?.options,
    ).toEqual(options);
    // Legacy values remain readable; they are not offered as a fresh choice.
    const legacy = flowDefinition.parse({
      ...definition,
      sourceSettings: { ...sourceDefaults, repeat: 'Eigenes Intervall' },
    });
    expect(legacy.sourceSettings?.repeat).toBe('Eigenes Intervall');
  });

  it('führt typisierte Strukturaktionen auf und hält Betrieb und serververwaltete Werte gesperrt', () => {
    const definition = makeDraft('', rules[0]);
    const schema = fullSchema(definition);
    const fields = officeSettings(schema, {
      flowId,
      expectedRevision: 1,
      definition,
    });
    const meta = schema['x-office-flow'];
    expect(sorted(meta.exclusions.serverManaged)).toEqual(
      sorted(flowFields.serverManaged),
    );
    expect(meta.operations).toEqual({
      readChoices: 'review',
      propose: 'review',
      check: 'synthetic-preview',
      save: 'personal-confirmation-with-proof',
      release: 'unavailable',
      execute: 'unavailable',
    });
    expect(
      meta.capabilities
        .filter(({ mode }) => mode === 'locked')
        .map(({ path }) => path),
    ).toEqual(['profileId', 'profileName', 'kind']);
    expect(
      Object.keys(schema.properties ?? {})
        .filter((key) => /Steps$|[mM]apping/.test(key))
        .sort(),
    ).toEqual([
      'addSteps',
      'mapping',
      'moveSteps',
      'removeMappings',
      'removeSteps',
    ]);
    expect(fields.fields.map(({ key }) => key)).toContain('removeSteps');
    expect(
      sorted(
        fields.fields.flatMap((f) => (f.structured ? [f.structured.kind] : [])),
      ),
    ).toEqual(['addSteps', 'mapping', 'moveSteps']);
    expect(fields.fields.some((f) => f.key === 'trigger')).toBe(false);
    expect(
      flowChanges.safeParse({
        name: definition.name,
        tenantId: 'invented-mandate',
        costLimit: 99,
        activate: true,
      }).success,
    ).toBe(false);
  });
});
