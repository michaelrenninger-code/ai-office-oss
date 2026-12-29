import { readFileSync } from 'node:fs';
import { profileDialogText } from '../../../client/pages/profile-preview/profile-dialog-text.js';
import {
  columnInput,
  columnSettings,
  fieldType,
} from '../../../server/providers/crm/c-profile-columns.js';
import {
  buildCoding06FieldInventory,
  inventorySchemas,
} from './coding06-field-inventory.js';
import { buildCoding06UiInventory } from './coding06-ui-inventory.js';

const crm = 'server/providers/crm/';
const pages = 'client/pages/profile-preview/';
const profile = `${crm}c-profile.ts`;
const amendment = `${crm}c-profile-amendment.ts`;
const model = `${crm}office-profile.ts`;
const columns = `${crm}c-profile-columns.ts`;
const planner = `${crm}c-profile-planner.ts`;
const route = 'server/routes/c-workspace.ts';

export function buildCoding06ProfileMapping() {
  const uiInventory = buildCoding06UiInventory();
  const fieldInventory = buildCoding06FieldInventory();
  const extraFields = inventorySchemas(
    Object.entries({ columnInput, columnSettings, fieldType }).map(
      ([name, schema]) => ({
        file: columns,
        name,
        scope: 'related',
        schema,
      }),
    ),
  );
  const fields = [...fieldInventory.fields, ...extraFields.fields];
  const files = new Map<string, string[]>();

  function source(file: string, anchor: string) {
    let lines = files.get(file);
    if (!lines) {
      lines = readFileSync(
        new URL(`../../../${file}`, import.meta.url),
        'utf8',
      ).split('\n');
      files.set(file, lines);
    }
    const locations = lines.flatMap((line, index) => {
      const column = line.indexOf(anchor);
      return column < 0 ? [] : [{ line: index + 1, column: column + 1 }];
    });
    if (!locations.length)
      throw new Error(`Missing source evidence ${file}: ${anchor}`);
    return { kind: 'source' as const, file, anchor, locations };
  }

  function schema(file: string, name: string, ...paths: string[]) {
    const root = `${file}#${name}`;
    return paths.map((path) => {
      const matches = fields.filter(
        (field) => field.schema === root && field.path === path,
      );
      if (!matches.length)
        throw new Error(`Missing schema evidence ${root} ${path}`);
      return {
        kind: 'schema' as const,
        file,
        root,
        path,
        definitions: matches.map(({ type, presence, variants, values }) => ({
          type,
          presence,
          variants,
          values,
        })),
      };
    });
  }

  function ui(module: string, tag: string, prop: string, expression: string) {
    const file = `${pages}${module}.tsx`;
    const site = uiInventory.components.find((row) => {
      const hint = row.props[prop];
      return (
        row.file === file &&
        row.tag === tag &&
        (hint?.text === expression || hint?.value === expression)
      );
    });
    if (!site)
      throw new Error(
        `Missing UI evidence ${file} ${tag}.${prop}=${expression}`,
      );
    const { path, line, column, origin } = site;
    return {
      kind: 'ui' as const,
      file,
      tag,
      prop,
      expression,
      path,
      line,
      column,
      origin,
    };
  }

  function contract(symbol: string, ...names: string[]) {
    const file = 'client/c-contract.ts';
    const declaration = uiInventory.contracts.find(
      (row) => row.file === file && row.symbol === symbol,
    );
    return names.map((name) => {
      const member = declaration?.members.find((row) => row.name === name);
      if (!member)
        throw new Error(`Missing contract evidence ${symbol}.${name}`);
      return {
        kind: 'contract' as const,
        file,
        symbol,
        member: name,
        line: member.line,
      };
    });
  }

  type Evidence =
    | ReturnType<typeof source | typeof ui>
    | ReturnType<typeof schema | typeof contract>[number];
  function mapped(id: string, statement: string, ...evidence: Evidence[]) {
    if (!evidence.length) throw new Error(`Missing evidence for ${id}`);
    return { id, statement, status: 'mapped' as const, evidence };
  }
  function open(
    id: string,
    statement: string,
    reason: string,
    ...evidence: Evidence[]
  ) {
    return { id, statement, status: 'open' as const, reason, evidence };
  }
  type Facet = ReturnType<typeof mapped | typeof open>;

  const types = schema(columns, 'fieldType', '$')[0];
  const typeControl = ui('ProfilePlanSteps', 'OfficeSelect', 'value', 'c.type');
  const fieldTypes = fieldType.options.map((id) => ({
    id,
    labels: {
      de: profileDialogText('de-DE')(id),
      en: profileDialogText('en-US')(id),
      zh: profileDialogText('zh-CN')(id),
    },
    evidence: [
      types,
      typeControl,
      source(
        `${pages}profile-dialog-text.ts`,
        `  ${/[ /-]/u.test(id) ? `'${id}'` : id}: [`,
      ),
    ],
  }));

  const mapping: Record<string, Facet[]> = {
    'E-1.04': [
      mapped(
        'local-state',
        'Lokale Bestandswerte stammen aus model.localDesign. Name und Revision kommen aus dem Verzeichniseintrag.',
        ...schema(
          model,
          'profileModel',
          '$.localDesign',
          '$.info.name',
          '$.tables',
        ),
        ...schema(profile, 'editorProfile', '$.scope'),
        source(profile, 'export async function localState('),
        source(profile, 'if (!entry || entry.bound || entry.inactive) deny();'),
        source(profile, 'editorProfile.parse(JSON.parse(model.localDesign))'),
        source(profile, '{ ...stored, name: entry.name, revision }'),
      ),
      mapped(
        'local-read',
        'readLocal prüft vorhandene Werte vor der Rückgabe. Tabellen fallen unter canReadTables.',
        ...contract('OfficeClient', 'localProfile'),
        source(profile, 'export async function readLocal('),
        source(profile, 'const tables = canReadTables'),
        source(profile, 'return { entry, current, tables };'),
        source(route, 'return reply(await readLocal(ctx, scope, input.id));'),
      ),
      mapped(
        'local-write',
        'Der lokale Speicherzweig schreibt localDesign und den Verzeichnisnamen im Modell mit Revisionsprüfung.',
        ...schema(profile, 'localTarget', '$.owner', '$.private'),
        source(profile, 'if (state && local) {'),
        source(profile, 'localDesign: config,'),
        source(
          profile,
          'info: { name: p.name, kind: state.entry.kind, private: local.private },',
        ),
        source(profile, '.set({ revision, model: values.model })'),
      ),
      mapped(
        'amendment-local-basis',
        'Die Modelländerung hat für das ungebundene Profil eine eigene Basis aus localState.',
        ...schema(amendment, 'existingProfile', '$.id', '$.revision'),
        source(
          amendment,
          'const local = boundProfile ? undefined : await localState(ctx, target.id);',
        ),
        source(
          amendment,
          'if (!current || current.scope !== scope || local?.entry.private) deny();',
        ),
        source(amendment, 'config: JSON.stringify(current),'),
        source(amendment, 'model: JSON.stringify(local.model),'),
      ),
    ],
    'E-1.05': [
      mapped(
        'bound-config',
        'Das gebundene Profil verbindet officeProfileBindings.config mit officeProfileData.model und derselben Eigentümerin bzw. demselben Eigentümer.',
        ...schema(profile, 'saveInput', '$.profile', '$.profile.scope'),
        ...schema(model, 'profileModel', '$.info.name', '$.tables'),
        source(profile, "'officeProfileBindings.config',"),
        source(profile, "'officeProfileData.model',"),
        source(
          'database/main/migrations/202612260023_office_profile_bindings.ts',
          "t.json('config').notNull();",
        ),
        source(
          'database/main/migrations/202612180003_office_profile_data.ts',
          "c.json('model').notNull();",
        ),
        source(
          profile,
          "where('officeProfileBindings.ownerId', '=', actor.id)",
        ),
        source(profile, "where('officeProfileData.ownerId', '=', actor.id)"),
        source(profile, 'const config = JSON.stringify(saved);'),
        source(profile, 'info: { ...model.info, name: p.name },'),
        source(profile, '.set(binding)'),
      ),
      mapped(
        'immutable-scope',
        'Bei gebundenen Bestandsprofilen bleibt der Mandatsschlüssel erhalten. Die Modelländerung prüft den bestehenden Mandatsschlüssel erneut.',
        ui('Editor', 'OfficeSelect', 'value', 'profile.scope'),
        source(
          `${pages}Editor.tsx`,
          '(!!previous.scope && previous.revision > 0) ||',
        ),
        source(profile, 'current?.scope && current.scope !== p.scope'),
        source(amendment, "'officeProfileBindings.scope',"),
        source(amendment, 'if (!row || row.scope !== scope) deny();'),
        source(amendment, 'stored.scope !== scope ||'),
      ),
      mapped(
        'manual-name-and-subtitle',
        'Der manuelle Entwurf verlangt einen Namen. Ein leerer Untertitel kann als leerer String im vollständigen Profil gespeichert werden.',
        ...schema(profile, 'profile', '$.name', '$.subtitle'),
        ui('Editor', 'Input', 'value', 'profile.name'),
        source(
          `${pages}Editor.tsx`,
          "patch({ name: event.target.value }, 'name')",
        ),
        ui('Editor', 'Input', 'value', "profile.subtitle ?? ''"),
        source(
          `${pages}Editor.tsx`,
          "patch({ subtitle: event.target.value }, 'subtitle')",
        ),
        source(profile, 'const config = JSON.stringify(saved);'),
      ),
      mapped(
        'amendment-omission',
        'Der speichergeprüfte Änderungsentwurf übernimmt den Bestand und ändert explizit enthaltene Werte.',
        source(amendment, 'const next = structuredClone(current);'),
        source(
          amendment,
          'if (patch.name !== undefined) next.name = patch.name;',
        ),
        source(
          amendment,
          'if (patch.subtitle !== undefined) next.subtitle = patch.subtitle;',
        ),
        source(
          amendment,
          'const stored = profile.parse(jsonValue(row.config));',
        ),
        source(
          amendment,
          'const model = profileModel.parse(jsonValue(row.model));',
        ),
      ),
      mapped(
        'amendment-clear-subtitle',
        'Untertitel über den Modelländerungsentwurf leeren.',
        source(amendment, 'subtitle: profile.shape.subtitle,'),
      ),
      mapped(
        'manual-omission-as-patch',
        'Ausgelassene Werte im manuellen Save als unverändert interpretieren.',
        source(profile, 'editorProfile.safeParse({ ...current, ...edit })'),
        source(profile, 'const config = JSON.stringify(saved);'),
      ),
    ],
    'E-1.06': [
      mapped(
        'appearance',
        'Icon, Farbe und Motiv sind Profilwerte. Das Logo hat PNG-Daten und separate Identitäts- und Sichtbarkeitswerte.',
        ...schema(
          profile,
          'profile',
          '$.icon',
          '$.color',
          '$.motif',
          '$.logo.png',
          '$.logo.id',
          '$.logo.hidden',
        ),
        ...contract('Profile', 'icon', 'color', 'motif', 'logo'),
        source(`${pages}EditorDesign.tsx`, 'change({ icon: id })'),
        source(`${pages}EditorDesign.tsx`, 'change({ color: id })'),
        source(`${pages}EditorDesign.tsx`, 'change({ motif: i })'),
        source(`${pages}EditorLogo.tsx`, 'change(await prepareLogo(file))'),
        source(`${pages}EditorLogo.tsx`, '{ ...saved, hidden: true }'),
        source(profile, 'if (!validProfilePng(p.logo.png))'),
      ),
      mapped(
        'permanent-logo-removal',
        'Ein gespeichertes Logo aus der aktuellen Profilkonfiguration entfernen.',
        source(profile, 'current?.logo?.id !== input.removeLogoId'),
        source(profile, 'else if (current?.logo) p.logo = current.logo;'),
      ),
    ],
    'E-1.07': [
      ...(['accounts', 'companies', 'contacts', 'tasks'] as const).map(
        (field) =>
          mapped(
            field,
            'Die manuelle Auswahl speichert Referenz-IDs im Profil.',
            ...schema(profile, 'profile', `$.${field}[]`),
            ...contract('Profile', field),
            ui(
              'Editor',
              'EditorChoices',
              'selected',
              field === 'tasks' ? 'profile.tasks ?? []' : `profile.${field}`,
            ),
          ),
      ),
      ...(['domains', 'excluded'] as const).map((field) =>
        mapped(
          field,
          'Der Eingabewert wird für das Profil in eine Adressliste umgewandelt.',
          ...schema(profile, 'profile', `$.${field}[]`),
          ...contract('Profile', field),
          ui('Editor', 'EditorAddresses', 'value', field),
          source(`${pages}Editor.tsx`, `${field}: addressValues(${field})`),
        ),
      ),
      mapped(
        'current-source-access',
        'Die Serverspeicherung prüft aktuelle Quellenauswahl und Aufgabenbezug.',
        source(profile, 'p.tasks?.some('),
        source(profile, 'new Set(p.domains).size'),
        source(
          profile,
          '!result.contacts.some((c) => c.id === id && c.scope === p.scope)',
        ),
        source(
          profile,
          '!result.companies.some((c) => c.id === id && c.scope === p.scope)',
        ),
        source(profile, '!result.accounts.some((a) => a.id === id)'),
        source(`${crm}c-inbox.ts`, '!p.excluded.some('),
      ),
    ],
    'E-1.09': [
      mapped(
        'label-values-and-relationships',
        'Die Profiltypen haben eigene IDs, Eigenschaften, Aktivierung und Beziehungen.',
        ...schema(
          profile,
          'profile',
          ...['id', 'name', 'kind', 'icon', 'color', 'active', 'related[]'].map(
            (key) => `$.labels[].${key}`,
          ),
        ),
        ...contract('Choice', 'id', 'name'),
        ...contract('Label', 'kind', 'icon', 'color', 'active', 'related'),
        ui('EditorTypes', 'Input', 'value', 'current.name'),
        ui(
          'EditorTypes',
          'Checkbox',
          'checked',
          'current.related.includes(label.id)',
        ),
        source(`${pages}EditorTypes.tsx`, 'id: createUuid(),'),
        source(`${pages}EditorTypes.tsx`, 'else update({ active: true });'),
        source(
          profile,
          'id) => !labels.has(id) || (l.active && !labels.get(id)?.active)',
        ),
        source(profile, 'labels.get(l.id)?.kind !== l.kind'),
      ),
      mapped(
        'label-order',
        'Die Reihenfolge ist die Position im Label-Array. Im Editor kann sie geändert werden.',
        ...schema(profile, 'profile', '$.labels'),
        source(`${pages}EditorTypes.tsx`, 'onClick={() => move(-1)}'),
        source(`${pages}EditorTypes.tsx`, 'onClick={() => move(1)}'),
        source(profile, 'const config = JSON.stringify(saved);'),
      ),
      mapped(
        'template-label-map',
        'Die Vorlage verbindet Quellrevision und Zuordnung zwischen Quell- und eigenen Profil-IDs.',
        ...schema(
          profile,
          'saveInput',
          '$.origin.sourceId',
          '$.origin.sourceRevision',
          '$.origin.template.labelMap',
        ),
        source(
          `${pages}Transfer.tsx`,
          'link?.labelMap[label.id] ?? createUuid()',
        ),
        source(`${pages}Transfer.tsx`, 'sourceRevision: original.revision,'),
        source(
          `${pages}Transfer.tsx`,
          'template: { labelMap: comparison.labelMap }',
        ),
        source(profile, 'if (source.revision !== sourceRevision) conflict();'),
        source(
          profile,
          'if (source.labels.some((l) => labels.has(l.id))) conflict();',
        ),
        source(profile, 'Object.entries(template.labelMap)'),
        source(profile, 'new Set(Object.values(template.labelMap)).size'),
        source(profile, 'origin: JSON.stringify(provenance)'),
      ),
      mapped(
        'amendment-bound-label-rename',
        'Gebundene Feld- oder Bereichsbezeichnungen per Modelländerung umbenennen.',
        source(amendment, '(current.draft && bound.has(label.id)) ||'),
        source(profile, 'await syncProfileLabels(ctx, current, p, model);'),
        source(profile, '!access.canReadTables || !access.canChangeTables'),
      ),
    ],
    'E-1.10': [
      mapped(
        'field-type-choice',
        'Die Planerkorrektur bietet die 13 Feldarten mit deutschen, englischen und chinesischen Bezeichnungen.',
        types,
        typeControl,
        source(
          `${pages}ProfilePlanSteps.tsx`,
          '[...types, ...advanced].map((type)',
        ),
        source(`${pages}ProfilePlanSteps.tsx`, 'name: words(type),'),
        ...schema(planner, 'profileReview', '$.columns[].type'),
      ),
      mapped(
        'field-display-and-measure',
        'Englischer Feldname, Maßeinheit, Darstellung, Präzision, Währung und Vorgabe sind getrennte Werte.',
        ui('ProfileColumnSettings', 'Input', 'value', 'options.fieldEN'),
        ui('ProfileColumnSettings', 'Input', 'value', 'options.initial'),
        ...schema(
          columns,
          'columnSettings',
          '$.fieldEN',
          '$.initial',
          '$.currency',
          '$.measure.original',
          '$.measure.display',
          '$.measure.precision',
        ),
        ...schema(
          model,
          'officeProfileField',
          '$.options.fieldEN',
          '$.options.initial',
          '$.options.measure',
        ),
        source(
          'client/pages/settings/office-table-draft.tsx',
          '<MeasureOptions',
        ),
      ),
      mapped(
        'field-choice-identity',
        'Optionen, Vorgaben und Beziehungsziele werden im geprüften Modell über IDs referenziert.',
        ...schema(
          columns,
          'columnInput',
          '$.labels[]',
          '$.initialLabels[]',
          '$.relation',
        ),
        ...schema(
          columns,
          'columnSettings',
          '$.items[].id',
          '$.items[].label',
          '$.items[].initial',
          '$.relationId',
        ),
        ...schema(
          model,
          'officeProfileField',
          '$.options.selection.items[].id',
          '$.options.selection.initialIds[]',
          '$.options.selection.recordIds[]',
          '$.options.relationTableId',
        ),
        source(columns, 'initialIds: initial.map((i) => i.id),'),
        source(
          'client/pages/settings/office-table-draft.tsx',
          'function applySelection(',
        ),
      ),
      mapped(
        'field-rights',
        'Die Plananlage setzt Lesen und Schreiben getrennt. Das Datenmodell führt Feldrechte und sichtbare Gruppen.',
        ...schema(
          model,
          'officeProfileField',
          '$.read',
          '$.write',
          '$.protected',
          '$.archived',
          '$.options.visible[]',
        ),
        source(planner, 'read: true,'),
        source(planner, 'write: false,'),
        source(columns, "visible: ['Leitung'],"),
        source(planner, "restricted: 'Eigentümer',"),
        source(model, 'export function profileModelForReader('),
      ),
      mapped(
        'amendment-authorized-type-migration',
        'Der Entwickleragent schlägt einen eindeutigen Typwechsel vor. Vorschau, Bestätigung und Rücknahme nutzen die bestehende Datenmigration.',
        source(amendment, 'schema = await planSchemaAmendment('),
        source(
          `${crm}c-profile-amendment-schema.ts`,
          'const preview = await reviseBusinessSchema(',
        ),
        source(
          `${crm}c-profile-amendment-schema.ts`,
          'const updated = await applyBusinessSchema(',
        ),
        source(`${pages}ProfilePlanner.tsx`, "words('amendRows')"),
      ),
      mapped(
        'amendment-authorized-relationship-migration',
        'Beziehungsziele und Zuordnungen werden anhand berechtigter Originale geprüft, vor Bestätigung angezeigt und über die Datenmigration gespeichert.',
        source(
          `${crm}c-profile-amendment-schema.ts`,
          'const choices = await readRelationOptions(',
        ),
        source(
          `${crm}c-profile-amendment-schema.ts`,
          'targetTableId: outcome.relation.to.id,',
        ),
        source(`${pages}ProfilePlanner.tsx`, "words('amendRecordMapping')"),
      ),
      mapped(
        'amendment-authorized-field-addition',
        'Ein ausdrücklich vorgeschlagenes Feld nutzt die native Strukturprüfung und erhält im Profil und Datenbereich denselben Schlüssel.',
        source(`${crm}c-profile-amendment-field.ts`, 'await probeTables('),
        source(
          `${crm}c-profile-amendment-field.ts`,
          "change: { action: 'schema', tables }",
        ),
        source(`${crm}c-profile-amendment-field.ts`, 'related: [area.id],'),
        source(`${pages}ProfilePlanner.tsx`, "words('amendNewField')"),
      ),
      mapped(
        'amendment-authorized-field-options',
        'Die geprüfte Feldanlage bindet Auswahlwerte und Beziehungsziele über IDs und zeigt Einzelwerte, Einheiten, Währung und Vorgaben vor der Bestätigung.',
        source(
          `${crm}c-profile-amendment-field.ts`,
          'const settings = input && bindSettings(input, tables);',
        ),
        source(
          `${crm}c-profile-amendment-field.ts`,
          'const field = nativeField(type, settings, definitions, ids);',
        ),
        source(
          `${pages}ProfilePlannedFieldOptions.tsx`,
          "label: 'defaultOption', value: settings.initial",
        ),
      ),
      mapped(
        'amendment-authorized-field-option-revision',
        'Bei vorhandenen Feldern zeigt der Entwickleragent die Unterschiede für Bezeichnung, Vorgabe und Darstellung. Die verwalteten Datensätze und ursprünglichen Einheiten bleiben erhalten.',
        source(
          `${crm}c-profile-amendment-options.ts`,
          'const { state, table, field } = await writableProfileField(',
        ),
        source(
          `${crm}c-profile-amendment-options.ts`,
          'next.selection.initialIds = ids;',
        ),
        source(
          `${crm}c-profile-amendment-options.ts`,
          'protectBusinessRecords: true,',
        ),
        source(
          `${pages}ProfilePlanner.tsx`,
          'differences={schema.settingsChange.differences}',
        ),
      ),
      mapped(
        'amendment-mixed-fields',
        'Feldanlage und Einstellungen bestehender Felder durchlaufen eine gemeinsame Vorschau. Die Rücknahme prüft neu gespeicherte Werte vor der Archivierung.',
        source(
          `${crm}c-profile-amendment-mixed.ts`,
          'export async function planMixedFields(',
        ),
        source(
          `${crm}c-profile-amendment-mixed.ts`,
          'export async function saveMixedFields(',
        ),
        source(
          `${crm}c-profile-amendment-mixed.ts`,
          'export async function saveMixedUndo(',
        ),
      ),
      mapped(
        'amendment-field-set-options',
        'Mehrere ausdrücklich ausgewählte Felder und ihre Aliasse werden gemeinsam geprüft. Bei der Rücknahme zählt der aktuelle Stand der betroffenen Optionen.',
        source(
          `${crm}c-profile-amendment-options.ts`,
          'export async function planFieldSettingsBatch(',
        ),
        source(
          `${crm}c-profile-amendment-options.ts`,
          'export async function saveFieldSettingsBatch(',
        ),
        source(
          `${crm}c-profile-amendment-options.ts`,
          'const planned = await verifyReviewedSettings(ctx, current, review.fields);',
        ),
      ),
      mapped(
        'amendment-authorized-field-option-undo',
        'Der vorherige Stand bestätigter Feldoptionen kann für dieselbe aktuelle Profilfassung geprüft und erneut bestätigt werden. Auswahl-IDs und gespeicherte Werte bleiben erhalten.',
        source(
          `${crm}c-profile-amendment-options.ts`,
          'const head = await ledgerHead(',
        ),
        source(
          `${crm}c-profile-amendment-options.ts`,
          'head.revision !== current.revision',
        ),
        source(
          `${pages}ProfilePlanner.tsx`,
          "words('amendRestoreFieldOptions')",
        ),
      ),
      mapped(
        'amendment-authorized-field-alias',
        'Aktuelle Feldaliase dienen als eindeutige Auswahl zum Originalschlüssel. Ein neuer Alias durchläuft alle nativen Prüfungen in Vorschau und Bestätigung.',
        source(
          `${crm}c-profile-amendment-schema.ts`,
          'matchesFieldName(field, request.field, model.fieldAliases)',
        ),
        source(
          `${crm}c-profile-amendment-options.ts`,
          'previewColumn: preview,',
        ),
        source(`${pages}ProfilePlanner.tsx`, "words('amendFieldAlias')"),
      ),
      mapped(
        'amendment-field-and-table-lifecycle',
        'Felder und Bereiche bleiben beim Archivieren erhalten. Die Reaktivierung prüft Abhängigkeiten und frühere Schreibrechte.',
        source(amendment, 'projectSchemaLifecycle(current, schema)'),
        source(
          `${crm}c-profile-amendment-schema.ts`,
          'labels: setLifecycleLabel(',
        ),
        source(`${pages}ProfilePlanner.tsx`, 'schema.tableLifecycle.retained'),
        source(
          'tests/logic/coding06-profile-lifecycle.test.ts',
          "await commit(activate(archive.id, legacy.id, 'active'))",
        ),
      ),
      mapped(
        'native-profile-archive-preview',
        'Der native Editor prüft vor der Archivierung und Wiederherstellung die aktuelle Struktur und die künftigen Schreibrechte.',
        source(
          'server/providers/crm/office-profile.ts',
          'export async function previewProfileLifecycle(',
        ),
        source(
          'client/pages/settings/office-table-lifecycle.tsx',
          "'systemSettings/officeProfile/lifecyclePreview'",
        ),
        source(
          'server/routes/workspace.ts',
          "apiValidator('json', lifecyclePreviewInput)",
        ),
      ),
      mapped(
        'review-field-alias-options',
        'Der Entwicklerdialog prüft Anzeigealias und kompatible Feldoptionen gemeinsam. Die Rücknahme bindet beide an die bestätigte Fassung.',
        source(
          `${crm}c-profile-amendment-options.ts`,
          'reviewedFieldAlias: review.request.alias,',
        ),
        source(
          `${crm}office-profile.ts`,
          'applyFieldAlias(data, current, t, f, reviewedAlias);',
        ),
        source(
          'tests/logic/c-profile-amendment.test.ts',
          "{ key: 'alias', before: 'Handynummer', after: 'Mobile' }",
        ),
      ),
      mapped(
        'native-profile-archive-blockers',
        'Die native Vorschau unterscheidet aktive Felder und abhängige Tabellen. Bei einer geänderten Profilfreigabe wird die Vorschau ungültig.',
        source(
          `${crm}office-profile.ts`,
          "new ProfileLifecycleConflict('activeTableFields')",
        ),
        source(
          `${crm}office-profile.ts`,
          "new ProfileLifecycleConflict('tableDependency')",
        ),
        source(
          `${crm}office-profile.ts`,
          'expectedLifecycle.fingerprint !== lifecycleView.fingerprint',
        ),
      ),
      mapped(
        'amendment-batch-fields',
        'Mehrere ausdrücklich benannte Felder in bestehenden eigenen Tabellen lassen sich gemeinsam prüfen und anlegen. Die Rücknahme archiviert den bestätigten Satz unter den bisherigen Kennungen.',
        source(
          `${crm}c-profile-amendment-schema.ts`,
          'await recordProfileFieldBatch(ctx, additions, updated);',
        ),
        source(
          `${crm}c-profile-amendment-batch.ts`,
          'export async function saveUndoFieldBatch(',
        ),
        source(
          `${pages}profile-amendment.ts`,
          'addedIds.size !== additions.length ||',
        ),
      ),
      mapped(
        'amendment-new-table-fields',
        'Die neue Tabelle und ausdrücklich benannte Rückverknüpfungen zu Bestandstabellen werden gemeinsam gespeichert. Die Rücknahme prüft die Felder beider Seiten vor der Archivierung.',
        source(
          `${pages}profile-amendment.ts`,
          '(creation && addedIds.has(creation.tableId))',
        ),
        source(
          `${crm}c-profile-amendment-schema.ts`,
          'await recordTableCreation(ctx, review, updated, links);',
        ),
        source(
          `${crm}c-profile-amendment-table.ts`,
          'entry.data.fingerprint !== tableSnapshot(table, state.model.fieldAliases)',
        ),
        source(
          `${crm}c-profile-amendment-table.ts`,
          'export async function saveUndoTableCreation(',
        ),
      ),
      open(
        'amendment-structural-fields',
        'Weitere Strukturänderungen am Bestandsprofil über die Modelländerung.',
        'Weitere Änderungen über mehrere Tabellen hinweg, Kombinationen mit Modelländerungen und der Originalvergleich der verbleibenden Varianten sind offen.',
        source(
          amendment,
          'if (!draft.id || !draft.revision || review.columns.length) deny();',
        ),
      ),
    ],
    'E-1.11': [
      mapped(
        'group-mail-reassignment',
        'Vollständige persönliche Mailgruppen wechseln nach gemeinsamer Prüfung. Eine eindeutige Absenderregel erfordert eine eigene Bestätigung. Freigaben und abweichende Originalstände sperren den Wechsel.',
        source(
          `${crm}c-inbox.ts`,
          'groupChoices(ctx, result, rows, historical);',
        ),
        source(
          `${crm}c-inbox.ts`,
          'from.groupVersion !== groupVersion(messages.map((m) => m.row))',
        ),
        source(
          'tests/logic/c-desk.test.ts',
          'T10 batch blocks every member while one original is shared',
        ),
      ),
      mapped(
        'rule-and-legacy-mail-reassignment',
        'Die Absenderregel behält ihren Beginn. Frühere Gruppen ohne gespeicherten Gruppenabdruck benötigen übereinstimmende Einzelbelege.',
        source(`${crm}c-inbox.ts`, 'async function historicalBatches('),
        source(
          `${crm}c-inbox.ts`,
          'if (active !== (x.transferRule ? 1 : 0)) conflict();',
        ),
        source(
          'tests/logic/c-desk.test.ts',
          'T10 historical group needs every original receipt',
        ),
      ),
      mapped(
        'retained-mail-shares',
        'Beim Wechsel bleiben nur die ausdrücklich geprüften Freigaben auf dieselben Originale erhalten. Archivansicht und Widerruf prüfen die aktuelle Zuordnung.',
        source(
          `${crm}c-assignment-shares.ts`,
          'export async function retainAssignmentLinks(',
        ),
        source(`${crm}c-history.ts`, 'function archiveVersion('),
        source(
          'tests/logic/c-attachments.test.ts',
          'expect(opened.sourceId).toBe(src.id)',
        ),
      ),
      mapped(
        'linked-mail-reassignment',
        'Beim Profilwechsel einer einzelnen Mail bleiben bereits beidseitig freigegebene Firmen und Beschäftigungsverhältnisse erhalten. Die erneute Auswahl prüft die aktuellen Rollen und Typen.',
        source(
          `${crm}c-inbox.ts`,
          'allowed.from.linkVersion !== from.linkVersion',
        ),
        source(`${crm}c-inbox.ts`, '!sameFields(stored.data, selection)'),
        source(
          'shared/office-assignment-move.ts',
          'export function moveLabels(',
        ),
        source(
          'tests/logic/c-desk.test.ts',
          'T10 linked originals and dependent labels',
        ),
      ),
      mapped(
        'profile-preview',
        'Die Entwurfsvorschau hat einen eigenen Client- und Server-Einstieg.',
        ...contract('OfficeClient', 'draftPreview', 'save'),
        source(`${pages}Editor.tsx`, 'const preview = api.draftPreview;'),
        source(route, "if (input.action === 'draftPreview')"),
        source(
          profile,
          'if (previewOnly) return { id, revision, preview: p };',
        ),
      ),
      mapped(
        'transfer',
        'Profilkopie, Zuordnung der Verbindungen und Archivtransfer haben getrennte Eingänge.',
        source(
          `${pages}Transfer.tsx`,
          'prepareCopy(destination, original, selection, catalog, allIds, design)',
        ),
        source(
          `${pages}TransferConnections.tsx`,
          "action: 'transferPlanLoad',",
        ),
        source(`${pages}History.tsx`, 'api.transfer('),
        source(`${pages}History.tsx`, 'currentPreview.request,'),
        source(`${pages}History.tsx`, 'currentPreview.token,'),
        source(`${crm}c-history.ts`, 'export async function archiveDesk('),
      ),
      mapped(
        'shared-companies',
        'Firmenfreigaben haben eigene Befehle und Berechtigungsprüfungen.',
        ...contract('OfficeClient', 'sharedCompanies', 'changeShare'),
        source(
          `${pages}SharedCompanies.tsx`,
          'await api.changeShare(profile, input);',
        ),
        source(route, "input.action === 'offerCompany'"),
        source(
          route,
          'return reply(await shareDesk({ ...ctx, operation: key }, scope, input));',
        ),
        source(`${crm}c-share.ts`, "if (input.action === 'offerCompany')"),
      ),
      mapped(
        'responsibility',
        'Die Zuständigkeit wird für Konto, Person und Profil über einen eigenen Befehl bearbeitet.',
        ...contract('OfficeClient', 'responsibility'),
        source(
          `${pages}Team.tsx`,
          'await api.responsibility(account, person, id);',
        ),
        source(
          route,
          'return reply(await setResponsibility(ctx, scope, input, key));',
        ),
        source(`${crm}c-team.ts`, 'export async function setResponsibility('),
      ),
      mapped(
        'history-and-archive',
        'Die Ansicht lädt Profilhistorie und Archiv getrennt und bietet das gezielte Entfernen eines Archiveintrags.',
        ...contract('OfficeClient', 'history'),
        ...contract('ArchiveClient', 'archive', 'remove'),
        source(`${pages}History.tsx`, 'api.archive(id)'),
        source(`${pages}History.tsx`, 'api.history(id)'),
        source(`${pages}History.tsx`, 'api.remove(id, e.id, e.version)'),
        source(`${crm}c-history.ts`, "if (input.action === 'archive')"),
        source(route, 'return reply(await inspectInbox(ctx, scope, input));'),
      ),
      mapped(
        'assignment-undo',
        'Die Historie kann eine konkrete Zuordnung über ihre Vorgangs-ID zurücknehmen.',
        ...contract('OfficeClient', 'undo'),
        source(`${pages}History.tsx`, "api.undo(r.operationId!, 'history')"),
        source(
          `${crm}c-inbox.ts`,
          "if (input.action === 'undo' || input.action === 'revokeRule')",
        ),
        source(
          `${crm}c-inbox.ts`,
          "undo: input.action === 'undo' ? input.id : undefined,",
        ),
      ),
      mapped(
        'saved-profile-review',
        'Eine gespeicherte Konfiguration ist nur vom passenden Nachfolger aus als geprüfter Entwurf erreichbar.',
        source(
          profile,
          "target: digest('profile-edit-v1', actor.id, id, revision)",
        ),
        source(profile, 'after !== digest(profile.parse(prior))'),
        source(profile, 'while (prior.revision > version)'),
        source(
          profile,
          'if (version === 0) prior = await previewCopyPause(ctx, scope, current)',
        ),
        source(
          'tests/logic/c-profile-recovery.test.ts',
          'expect(hints?.[first.id]).toEqual({ revision: 19, copy: false })',
        ),
        source(route, "if (input.action === 'previousProfile')"),
        source(`${pages}Editor.tsx`, 'async function reviewPrevious('),
        source(
          'tests/logic/c-profile-previous.test.ts',
          'expect(denied.status).toBe(403)',
        ),
      ),
      mapped(
        'template-and-connection-reversal',
        'Vorlagenverknüpfungen und inaktive Ersatzpläne lassen sich nach erneuter Prüfung getrennt zurücknehmen.',
        source(
          route,
          'if (input.restoreTemplate || input.restoreVersion !== undefined)',
        ),
        source(profile, 'export async function restoreTemplate('),
        source(
          `${crm}c-transfer.ts`,
          'if (index === 0) view.previous = choices;',
        ),
        source(`${pages}TransferConnections.tsx`, 'setChoices(view.previous)'),
        source(
          'tests/logic/c-replace.test.ts',
          'expect(forward.template).toBe(true)',
        ),
      ),
      mapped(
        'withdraw-edited-profile-copy',
        'Eine bearbeitete Kopie behält ihre Änderungen und Datensätze. Aktive Abläufe und Nachrichtenzuordnungen sperren die Rücknahme. Vorlagenstatus und Entwurf werden gemeinsam wiederhergestellt.',
        source(profile, 'const active = await published(q, actor.id)'),
        source(
          profile,
          'transfer.priorLinkState !== digest(transfer.previousLink)',
        ),
        source(`${pages}Editor.tsx`, "officeText('copyInUse')"),
        source(
          `${pages}Transfer.tsx`,
          'const dirty = unsettled || snapshot(destination) !== baseline',
        ),
        source(
          'tests/logic/c-profile-recovery.test.ts',
          "await state(2, 'paused')",
        ),
      ),
      mapped(
        'isolated-profile-edit',
        'Eine Änderung gezielt zurücknehmen und spätere unabhängige Änderungen behalten. Erneut bearbeitete Angaben und abhängige Bezeichnungen sperren den Vorgang.',
        source(profile, 'const visit = isolate ? isolatedEdit() : undefined;'),
        source(
          `${crm}c-profile-inverse.ts`,
          'if (apply && touched.has(address)) conflict();',
        ),
        source(`${pages}Editor.tsx`, 'result.isolated !== isolate'),
        source(
          'tests/playwright/c-profile.mts',
          'Nur diese Änderung zurücknehmen',
        ),
      ),
      mapped(
        'profile-link-comparison',
        'Neue und wegfallende Beziehungen lassen sich getrennt prüfen. Die Positionsnummern unterscheiden gleichnamige Einträge.',
        source(
          `${pages}Editor.tsx`,
          'const removedLinks = changedLinks(previous, proposed);',
        ),
        source(
          'tests/playwright/c-profile.mts',
          "await search.fill('Betrieb 80');",
        ),
        source(
          'tests/logic/c-profile-recovery.test.ts',
          'keeps new links on the same label',
        ),
      ),
      mapped(
        'selective-connection-history',
        'Eingang, Entwürfe und Bestellablage einzeln aus einer geprüften Fassung übernehmen. Nicht gewählte Verbindungen bleiben unverändert.',
        source(
          `${crm}c-transfer.ts`,
          'const take = !subset || subset.includes(key);',
        ),
        source(
          `${pages}TransferConnections.tsx`,
          'const selected = result?.restoreConsumers ?? changed;',
        ),
        source(
          'tests/logic/c-replace.test.ts',
          'const partial = await persist(subset, partialKey);',
        ),
      ),
      mapped(
        'template-link-history',
        'Die Vorschau fasst mehrere bestätigte Wechsel derselben Vorlage zusammen. Ein abweichender Verknüpfungsverlauf oder ein veränderter Quellstand verhindert die Übernahme.',
        source(profile, 'prior.linkReview !== linkReview'),
        source(`${pages}Editor.tsx`, "officeText('linkChanges')"),
        source(
          'tests/logic/c-profile-recovery.test.ts',
          'reviews the exact chain across repeated template changes',
        ),
      ),
      mapped(
        'image-free-recovery',
        'Nach einem Logowechsel bleiben andere Angaben über separat geprüfte Stände erreichbar. Das aktuelle Bild bleibt erhalten, ein gelöschtes Bild wird nicht rekonstruiert.',
        source(profile, 'if (preserveLogo) restored.logo = current.logo;'),
        source(profile, 'prior.preserveLogo !== preserveLogo'),
        source(
          'tests/logic/c-profile-recovery.test.ts',
          'bridges unchanged saves',
        ),
      ),
      mapped(
        'paged-connection-history',
        'Ältere Verbindungsentwürfe lassen sich in Zehnergruppen oder direkt über die Fassungsnummer öffnen. Zwischenstände und Konten werden erneut geprüft. Bei Abbruch bleibt die bisherige Auswahl nach einer Prüfung verfügbar.',
        source(
          `${crm}c-transfer.ts`,
          'await verifyPlanView(ctx, scope, current);',
        ),
        source(
          `${pages}TransferConnections.tsx`,
          'lookupRequest.current?.abort();',
        ),
        source(
          'client/components/crm/profile-transfer-submission.ts',
          "entry.controller.acknowledgeOutcome('committed')",
        ),
        source(
          'tests/logic/c-replace.test.ts',
          'const middle = await open(19);',
        ),
      ),
      open(
        'profile-wide-undo',
        'Beliebige Profiländerungen oder vollständige Transfers zurücknehmen.',
        'Offen bleiben ältere Stände ohne prüfbare Gegenänderung, Kopien mit laufenden Abhängigkeiten und vollständige Transfers mit Struktur und Geschäftsdaten. Gelöschte Bilder sind nicht Teil der Wiederherstellung.',
        source(`${pages}History.tsx`, "api.undo(r.operationId!, 'history')"),
      ),
    ],
  };

  const rows = Object.entries(mapping).map(([id, facets]) => {
    const uiEntry = uiInventory.appendix.find((entry) => entry.id === id);
    const schemaEntry = fieldInventory.appendix.find(
      (entry) => entry.id === id,
    );
    if (
      !uiEntry ||
      !schemaEntry ||
      uiEntry.references.join() !== schemaEntry.references.join()
    ) {
      throw new Error(`Appendix entry differs between inventories: ${id}`);
    }
    return { id, references: uiEntry.references, facets };
  });
  return {
    version: 1 as const,
    rows,
    fieldTypes,
    limits:
      'Statische Zuordnung von Quellpfaden. Laufzeit, Berechtigungen und Wirkungen benötigen eigene Prüfbelege.',
  };
}
