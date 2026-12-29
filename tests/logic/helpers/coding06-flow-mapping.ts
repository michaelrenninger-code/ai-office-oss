import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildCoding06FieldInventory } from './coding06-field-inventory.js';
import { buildCoding06UiInventory } from './coding06-ui-inventory.js';

type Anchor = { file: string; pattern: RegExp };
type Picker = { file: string; tag: string; prop: string; equals: string };
type Binding = {
  field: string;
  paths: string[];
  source: Anchor[];
  ui: Picker[];
  schema?: string;
};
type Row = {
  title: string;
  kind: 'structure' | 'mapping' | 'separate-runtime';
  bindings: Binding[];
  source?: Anchor[];
  notes?: string[];
  open?: string[];
};

const provider = 'server/providers/crm/';
const client = 'client/pages/settings/';
const flows = provider + 'office-flows.ts';
const editor = client + 'office-flows.tsx';
const sources = client + 'office-source.tsx';
const steps = client + 'office-steps.tsx';
const outputs = client + 'office-outputs.tsx';
const recipes = client + 'office-recipe.ts';
const groups = client + 'office-recipe-groups.tsx';
const library = client + 'office-recipe-sources.tsx';
const routes = 'server/routes/workspace.ts';
const migration =
  'database/main/migrations/202612180001_office_flow_versions.ts';
const options = client + 'office-mapping-options.ts';
const mapping = client + 'office-mapping.tsx';
const saveSchema = flows + '#saveFlow';
const historySchema = flows + '#flowVersion';

const anchor = (file: string, pattern: RegExp): Anchor => ({ file, pattern });
const control = (
  file: string,
  tag: string,
  prop: string,
  equals: string,
): Picker => ({
  file,
  tag,
  prop,
  equals,
});
const id = (file: string, tag: string, value: string) =>
  control(file, tag, 'data-control-id', value);
const definition = (path: string) => '$.definition.' + path;

function field(
  field: string,
  paths: string[],
  source: Anchor[] = [],
  ui: Picker[] = [],
  schema = saveSchema,
): Binding {
  return { field, paths, source, ui, schema };
}

function dynamicField(
  key: string,
  path: string,
  call: string,
  picker: Picker,
): Binding {
  return field(
    key,
    [definition(path + key)],
    [anchor(picker.file, new RegExp(`\\b${call}\\(\\s*'${key}'`, 'u'))],
    [picker],
  );
}

const sourcePick = control(sources, 'Button', 'aria-pressed', 'on');
const sourceText = control(
  sources,
  'ValidatedInput',
  'value',
  "k === 'name' ? d.name : config[k] || ''",
);
const sourceCheck = control(sources, 'Switch', 'checked', 'config[k]');
const stepPick = control(steps, 'Button', 'aria-pressed', 'selected');
const outputPick = control(outputs, 'Button', 'aria-pressed', 'on');
const outputText = control(outputs, 'Input', 'value', 'options[k]');
const keep = id(editor, 'Button', 'keep');
function outputField(channel: string, key: string, picker = outputPick) {
  const binding = dynamicField(
    key,
    'outputSettings.',
    picker === outputText ? 'text' : 'pick',
    picker,
  );
  return {
    ...binding,
    source: [
      anchor(outputs, new RegExp(`goal === '${channel}' &&`, 'u')),
      ...binding.source,
    ],
  };
}

const goals = field(
  'goals',
  [definition('goals'), definition('goals[]')],
  [
    anchor(outputs, /pick\('outputs',/u),
    anchor(outputs, /k === 'outputs' \? d\.goals/u),
  ],
  [outputPick],
);

const rows: Record<string, Row> = {
  'E-2.01': {
    title: 'Vertiefung zu R03–R08 und E05–E10',
    kind: 'structure',
    bindings: [],
    source: [
      anchor(
        'docs/ai-office/T05-T06-CAPABILITIES.md',
        /^# T05 and T06 capability checks/mu,
      ),
      anchor(
        'docs/ai-office/B6-PARITY.md',
        /^# B6 · Abgleich der Ablaufeinstellungen/mu,
      ),
    ],
  },
  'E-2.02': {
    title: 'Speicher- und Kontrollpfade',
    kind: 'structure',
    bindings: [],
    source: ['', '/audit', '/checkRevision', '/state', '/trial'].map((suffix) =>
      anchor(routes, new RegExp(`'/systemSettings/officeFlows${suffix}'`, 'u')),
    ),
  },
  'E-2.03': {
    title: 'Speicherhülle und Versionsbezug',
    kind: 'mapping',
    bindings: [
      field(
        'flowId',
        ['$.flowId'],
        [
          anchor(editor, /flowId: item\.flowId/u),
          anchor(flows, /\.where\('flowId', '=', flowId\)/u),
          anchor(migration, /\.string\('flowId'/u),
        ],
        [keep],
      ),
      field(
        'expectedRevision',
        ['$.expectedRevision'],
        [
          anchor(editor, /expectedRevision: item\.revision/u),
          anchor(
            flows,
            /Number\(previous\?\.revision \?\? 0\) !== expectedRevision/u,
          ),
          anchor(flows, /revision: expectedRevision \+ 1/u),
          anchor(migration, /\.integer\('revision'/u),
        ],
        [keep],
      ),
      field(
        'definition',
        ['$.definition'],
        [
          anchor(editor, /definition: d\s*\}/u),
          anchor(
            editor,
            /api<\{ data: Version \}>\(path, 'POST', snapshot, key, signal\)/u,
          ),
          anchor(routes, /apiValidator\('json', saveFlow\)/u),
          anchor(flows, /\.insertInto\('officeFlowVersions'\)/u),
          anchor(flows, /definition: JSON\.stringify\(entry\.definition\)/u),
          anchor(migration, /\.json\('definition'/u),
        ],
        [keep],
      ),
      field(
        'profileId',
        [definition('profileId')],
        [
          anchor(editor, /v\.definition\.profileId = target\.id/u),
          anchor(flows, /prior\.profileId !== definition\.profileId/u),
          anchor(flows, /definition: JSON\.stringify\(entry\.definition\)/u),
        ],
      ),
    ],
    notes: [
      'expectedRevision prüft den Vorgänger und erzeugt revision. profileId liegt in definition.',
    ],
  },
  'E-2.04': {
    title: 'Start, Auslöser und Quellen',
    kind: 'mapping',
    bindings: [
      field(
        'start',
        [definition('start')],
        [],
        [control(sources, 'Button', 'aria-pressed', 'd.start === start')],
      ),
      field(
        'event',
        [definition('event')],
        [anchor(sources, /pick\('source',/u)],
        [control(sources, 'Input', 'value', 'event')],
      ),
      field(
        'sourceSettings',
        [definition('sourceSettings')],
        [
          anchor(
            sources,
            /patch\(\{ sourceSettings: \{ \.\.\.config, \.\.\.value \} \}\)/u,
          ),
        ],
      ),
      ...[
        'origin',
        'view',
        'depth',
        'readTables',
        'parts',
        'logic',
        'conditions',
        'akView',
        'repeat',
      ].map((key) => dynamicField(key, 'sourceSettings.', 'pick', sourcePick)),
      ...[
        'akLabel',
        'time',
        'wait',
        'fileSource',
        'before',
        'after',
        'filter',
        'except',
      ].map((key) => dynamicField(key, 'sourceSettings.', 'text', sourceText)),
      ...['secondary', 'akChat'].map((key) =>
        dynamicField(key, 'sourceSettings.', 'checkbox', sourceCheck),
      ),
      field(
        'trigger',
        [
          definition('sourceSettings.trigger'),
          definition('sourceSettings.trigger.event'),
        ],
        [
          anchor(
            client + 'office-trigger-settings.tsx',
            /onChange\(\{\s*trigger:/u,
          ),
          anchor(flows, /trigger\.event === definition\.event/u),
        ],
        [
          control(
            client + 'office-trigger-settings.tsx',
            'Input',
            'value',
            'config.zone',
          ),
        ],
      ),
      field(
        'companyCountries',
        [
          definition('sourceSettings.companyCountries'),
          definition('sourceSettings.companyCountries[]'),
        ],
        [
          anchor(
            client + 'office-filter-review.tsx',
            /source\.companyCountries/u,
          ),
          anchor(
            'server/routes/office-flow-proposal.ts',
            /apiValidator\('json', countryDialogInput\)/u,
          ),
          anchor(flows, /!sameCompanyCountrySelection\(/u),
        ],
      ),
    ],
    open: [
      'Der Länderpfad ist gesondert geprüft. Eine vollständige Zuordnung des Länder-Dialogs zu sämtlichen Bedienzuständen bleibt offen.',
    ],
  },
  'E-2.05': {
    title: 'Rezept, Gruppen, Werte und Wiederherstellung',
    kind: 'mapping',
    bindings: [
      field(
        'recipe.id',
        [definition('recipe.id')],
        [
          anchor(recipes, /return \{ id: entry\.id, values, groups \}/u),
          anchor(recipes, /recipe: r,/u),
        ],
      ),
      field(
        'groups',
        ['groups', 'groups[].name'].map((s) => definition('recipe.' + s)),
        [],
        [control(groups, 'Input', 'value', 'edit.name')],
      ),
      field(
        'members',
        ['groups[].members', 'groups[].members[]'].map((s) =>
          definition('recipe.' + s),
        ),
        [anchor(groups, /members,/u)],
        [control(groups, 'Input', 'value', 'edit.text')],
      ),
      field(
        'shared',
        [definition('recipe.groups[].shared')],
        [],
        [id(groups, 'Button', 'shareGroup')],
      ),
      field(
        'values',
        ['values', 'values{key}', 'values{*}'].map((s) =>
          definition('recipe.' + s),
        ),
        [
          anchor(
            recipes,
            /const values: Recipe\['values'\] = Object\.fromEntries/u,
          ),
          anchor(library, /values: \{ \.\.\.v, prompt: history\[view\] \}/u),
        ],
        [id(library, 'Button', 'takeVersion')],
      ),
      field(
        'prompt history',
        ['prompts', 'prompts[]'].map((s) => definition('recipe.' + s)),
        [anchor(library, /prompts: \[\.\.\.history, prompt\]/u)],
        [
          id(library, 'Button', 'version'),
          id(library, 'Button', 'takeVersion'),
        ],
      ),
      field(
        'versioned sources',
        [
          'sources',
          ...['id', 'name', 'text', 'read', 'version'].map(
            (s) => 'sources[].' + s,
          ),
        ].map((s) => definition('recipe.' + s)),
        [
          anchor(library, /previous\.version \+ Number\(changed\)/u),
          anchor(
            provider + 'office-native-bindings.ts',
            /source\.version < current\.version/u,
          ),
        ],
        [
          control(library, 'Input', 'value', 'edit.name'),
          control(library, 'Textarea', 'value', 'edit.text'),
          id(library, 'Button', 'sourceRead'),
        ],
      ),
      field(
        'restore',
        [],
        [
          anchor(editor, /structuredClone\(v\.definition\)/u),
          anchor(
            editor,
            /edit\(v, v\.revision === latestRevision \? undefined : 'restore'\)/u,
          ),
        ],
        [id(editor, 'Button', 'restore')],
      ),
    ],
    open: [
      'Prompt-Schnappschüsse sind geordnete Texte in der Ablaufrevision. Eigene Versionsfelder haben die Textquellen. Die Gruppenmarkierung shared belegt keine Zugriffsfreigabe.',
    ],
  },
  'E-2.06': {
    title: 'Anweisungen, Regeln und Schritte',
    kind: 'mapping',
    bindings: [
      field(
        'instructions',
        [definition('instructions')],
        [],
        [control(editor, 'Textarea', 'value', 'd.instructions')],
      ),
      field(
        'ruleIds',
        [definition('ruleIds'), definition('ruleIds[]')],
        [anchor(editor, /ruleStamp:\s*undefined/u)],
        [
          control(
            client + 'office-flow-rules.tsx',
            'Checkbox',
            'checked',
            'ids.includes(r.id)',
          ),
        ],
      ),
      field(
        'ruleStamp',
        [definition('ruleStamp')],
        [anchor(flows, /definition\.ruleStamp = \(await trialRules/u)],
      ),
      field('steps', [definition('steps')], [anchor(editor, /<OfficeSteps/u)]),
      field(
        'id',
        [definition('steps[].id')],
        [anchor(client + 'office-draft.ts', /id: createUuid\(\)/u)],
      ),
      ...[
        'type',
        'rule',
        'yes',
        'no',
        'many',
        'unknown',
        'stop',
        'after',
        'model',
        'action',
        'scope',
        'skills',
      ].map((key) => dynamicField(key, 'steps[].', 'picker', stepPick)),
      field(
        'instruction',
        [definition('steps[].instruction')],
        [],
        [control(steps, 'Textarea', 'value', 's.instruction')],
      ),
      field(
        'days',
        [definition('steps[].days')],
        [],
        [control(steps, 'ValidatedInput', 'value', "s.days || ''")],
      ),
      field(
        'pdf',
        [definition('steps[].pdf')],
        [],
        [control(steps, 'Checkbox', 'checked', 's.pdf')],
      ),
      field(
        'resultRules',
        [definition('steps[].resultRules')],
        [],
        [control(steps, 'ResultSettings', 'value', 's.resultRules')],
      ),
      field(
        'routes',
        [
          'routes',
          ...['next', 'yes', 'no', 'many', 'unknown', 'onSignal'].map(
            (s) => 'routes.' + s,
          ),
        ].map((s) => definition('steps[].' + s)),
        [anchor(flows, /\.refine\(validStoredGraph\)/u)],
        [
          control(
            client + 'office-step-routes.tsx',
            'OfficeSelect',
            'value',
            "current ?? ''",
          ),
        ],
      ),
      field(
        'agentSlot',
        [definition('steps[].agentSlot')],
        [anchor(steps, /change\(\{\s*agent:\s*v,\s*agentSlot:\s*id\s*\}\)/u)],
        [stepPick],
      ),
    ],
    open: [
      'Einige Picker sind mehrfach verwendet. Die Fundstellen zeigen den gemeinsamen Renderer und den Feldaufruf. Werte und Guard-Auswertung einzelner Berechtigungszustände sind hier offen.',
    ],
  },
  'E-2.07': {
    title: 'Sechs Ergebnisarten',
    kind: 'structure',
    bindings: [goals],
  },
  'E-2.08': {
    title: 'O1–O6 Ergebnisse und O01–O04 historische Leitungsstellen',
    kind: 'structure',
    bindings: [goals],
    source: [
      anchor(
        'docs/ai-office/PLAN27-DELIVERY.md',
        /^## O01–O04 · Recovery and release/mu,
      ),
    ],
  },
  'E-2.09': {
    title: 'O1 Ausgabeformat',
    kind: 'mapping',
    bindings: [outputField('O1', 'format')],
  },
  'E-2.10': {
    title: 'O2 Schreiben und Feldzuordnung',
    kind: 'mapping',
    bindings: [
      outputField('O2', 'write'),
      field(
        'mapping',
        [
          'mapping',
          ...['source', 'table', 'field'].map((p) => 'mapping[].' + p),
        ].map(definition),
        [
          anchor(
            flows,
            /value\.goals\.includes\('O2'\) === Boolean\(value\.mapping\.length\)/u,
          ),
        ],
        [control(mapping, 'OfficeSelect', 'value', "selected?.id ?? ''")],
      ),
      ...['sourceBinding', 'binding'].map((key) =>
        field(
          key,
          ['', '.table', '.field', '.type'].map((suffix) =>
            definition('mapping[].' + key + suffix),
          ),
          [
            anchor(mapping, /menu\.change\(side, value, m, tableId\)/u),
            anchor(options, new RegExp(`\\b${key}: option\\?\\.ref`, 'u')),
          ],
          [control(mapping, 'OfficeSelect', 'value', "selected?.id ?? ''")],
        ),
      ),
    ],
  },
  'E-2.11': {
    title: 'O3 Dokument',
    kind: 'mapping',
    bindings: [
      field(
        'documentSkill',
        [definition('documentSkill')],
        [anchor(flows, /flowDocumentSkillChoices/u)],
        [control(editor, 'OfficeSelect', 'value', "d.documentSkill ?? ''")],
      ),
      outputField('O3', 'file'),
      outputField('O3', 'folder', outputText),
    ],
  },
  'E-2.12': {
    title: 'O4 Kommunikation',
    kind: 'mapping',
    bindings: [
      outputField('O4', 'communication'),
      outputField('O4', 'recipient', outputText),
    ],
  },
  'E-2.13': {
    title: 'O5 Aufgabe',
    kind: 'mapping',
    bindings: [
      outputField('O5', 'task', outputText),
      outputField('O5', 'owner'),
    ],
  },
  'E-2.14': {
    title: 'O6 Übergabekonfiguration',
    kind: 'mapping',
    bindings: [
      outputField('O6', 'transfer'),
      field(
        'transferSlot',
        [definition('outputSettings.transferSlot')],
        [anchor(outputs, /transferSlot: caption \? value : undefined/u)],
        [outputPick],
      ),
      outputField('O6', 'subset'),
      outputField('O6', 'payload'),
      field('payload items', [definition('outputSettings.payload[]')]),
    ],
  },
  'E-2.15': {
    title: 'Übergabeprobe und geschützte Lesewege',
    kind: 'separate-runtime',
    bindings: [
      field(
        'stored revision',
        ['$.flowId', '$.revision', '$.definition', definition('profileId')],
        [
          anchor(flows, /export async function listOfficeFlows/u),
          anchor(flows, /\.where\('ownerId', '=', actor\.id\)/u),
          anchor(
            flows,
            /flowVersion\.parse\(\{ \.\.\.row, definition: jsonValue\(row\.definition\) \}\)/u,
          ),
          anchor(
            flows,
            /\.filter\(\(v\) => visible\(v\.definition\.profileId\)\)/u,
          ),
        ],
        [],
        historySchema,
      ),
    ],
    source: [
      anchor(
        provider + 'office-editor-check.ts',
        /export function transferAgent/u,
      ),
      anchor(provider + 'office-editor-check.ts', /scope: target\.payload/u),
      anchor(
        provider + 'office-trials.ts',
        /d\.goals\.includes\('O6'\) && !transferVerified/u,
      ),
      anchor(provider + 'office-trials.ts', /await profilePermits\(/u),
      anchor(
        'tests/logic/office-flow-proposal-api.test.ts',
        /D2 O6 shares the reviewed recipient between form and dialog and consumes a handoff once/u,
      ),
    ],
    open: [
      'Statisch sind die Eintrittspunkte und eine vorhandene API-Probe zugeordnet. Dieser Export prüft keine Berechtigung, Übergabeausführung oder Lesesicht zur Laufzeit.',
    ],
  },
};

export function buildCoding06FlowMapping() {
  const runtime = buildCoding06FieldInventory();
  const ui = buildCoding06UiInventory();
  const sites = [...ui.controls, ...ui.components];
  const files = new Map<string, string>();
  function resolveSource(ref: Anchor) {
    if (!files.has(ref.file)) {
      try {
        files.set(
          ref.file,
          readFileSync(
            new URL('../../../' + ref.file, import.meta.url),
            'utf8',
          ),
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        files.set(ref.file, '');
      }
    }
    const source = files.get(ref.file) ?? '';
    const match = ref.pattern.exec(source);
    if (!match)
      return {
        file: ref.file,
        pattern: ref.pattern.source,
        status: 'unresolved' as const,
      };
    return {
      file: ref.file,
      line: source.slice(0, match.index).split('\n').length,
      excerpt: match[0],
      status: 'resolved' as const,
    };
  }
  function resolveControl(selector: Picker) {
    const matches = sites.filter((site) => {
      const prop = site.props[selector.prop];
      return (
        site.file === selector.file &&
        site.tag === selector.tag &&
        (prop?.value === selector.equals || prop?.text === selector.equals)
      );
    });
    const unique = [
      ...new Map(matches.map((site) => [site.path, site])).values(),
    ];
    return {
      ...selector,
      status: unique.length ? ('resolved' as const) : ('unresolved' as const),
      sites: unique.map(({ file, line, column, path, component, guards }) => ({
        file,
        line,
        column,
        path,
        component,
        guards,
      })),
    };
  }
  function resolveBinding(binding: Binding) {
    const schema = binding.schema ?? saveSchema;
    return {
      field: binding.field,
      runtime: binding.paths.map((path) => {
        const matches = runtime.fields.filter(
          (item) => item.schema === schema && item.path === path,
        );
        return {
          schema,
          path,
          status: matches.length
            ? ('resolved' as const)
            : ('unresolved' as const),
          fields: matches.map(
            ({ type, presence, variants, values, origins }) => ({
              type,
              presence,
              variants,
              values,
              origins,
            }),
          ),
        };
      }),
      source: binding.source.map(resolveSource),
      ui: binding.ui.map(resolveControl),
    };
  }
  return {
    version: 1 as const,
    scope: 'static-schema-and-source' as const,
    rows: runtime.appendix
      .filter(({ section }) => section === 'E-2')
      .map(({ id, references }) => {
        const row = rows[id];
        return {
          id,
          references,
          uiReferences:
            ui.appendix.find((item) => item.id === id)?.references ?? [],
          title: row?.title,
          kind: row?.kind ?? ('unmapped' as const),
          bindings: row?.bindings.map(resolveBinding) ?? [],
          source: row?.source?.map(resolveSource) ?? [],
          notes: row?.notes ?? [],
          open: row?.open ?? (row ? [] : ['Zuordnung fehlt.']),
        };
      }),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.stdout.write(
    JSON.stringify(buildCoding06FlowMapping(), null, 2) + '\n',
  );
}
