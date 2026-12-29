import { scheduleIssue } from '../../../server/providers/crm/office-schedule.js';
export { scheduleIssue };
import {
  samplePaths,
  sampleTimes,
} from '../../../server/providers/crm/office-file-rule.js';
import {
  attachmentMatches,
  extraFilters,
} from '../../../server/providers/crm/office-editor-filter.js';
import { contexts, fields, templates } from './office-templates.js';
import {
  sourceDefaults,
  outputDefaults,
  type Kind,
  type Definition,
} from './office-draft.js';
export type TextSource = {
  id: string;
  name: string;
  text: string;
  version: number;
  read: boolean;
};
export type AddressGroup = { name: string; members: string[]; shared: boolean };
export function writableFolder(v: Recipe['values']) {
  return (
    v.storage !== 'Gesperrte Ablage' &&
    v.access.includes('Ziel schreiben') &&
    !(v.drive === 'Persönlich' && String(v.folder).startsWith('Kunden/'))
  );
}
export type Recipe = {
  groups?: AddressGroup[];
  sources?: TextSource[];
  prompts?: string[];
  id: string;
  values: Record<string, string | string[]>;
};
export type Entry =
  (typeof templates)[number]['groups'][number]['entries'][number];
export function begin(entry: Entry): Recipe {
  const values: Recipe['values'] = Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k, v.def]),
  );
  const context = entry.context;
  const scope = (
    contexts[fields.context.values.indexOf(context)] ?? []
  ).slice();
  Object.assign(values, {
    name: entry.name,
    startKind: entry.source,
    context,
    scope,
    event: entry.event,
    entity: entry.entity,
    actions: entry.actions,
  });
  const groups = fields.senders.values.map((name, i) => ({
    name,
    members: [['einkauf', 'nord', 'buch', 'team'][i] + '@example.org'],
    shared: false,
  }));
  return { id: entry.id, values, groups };
}
export function update(r: Recipe, key: string, value: string): Recipe {
  const values = { ...r.values };
  const old = values[key];
  values[key] = Array.isArray(old)
    ? old.includes(value)
      ? old.filter((v) => v !== value)
      : [...old, value]
    : value;
  if (key === 'context') {
    const available = contexts[fields.context.values.indexOf(value)] ?? [];
    values.scope = Array.isArray(values.scope)
      ? values.scope.filter((v) => available.includes(v))
      : [];
    values.view = 'Aktuelle Auswahl';
    values.questionText = fields.questionText.def;
  }
  if (key === 'startKind')
    values.actions = value === 'E-Mail' ? ['Ablegen'] : ['Aufgabe anlegen'];
  if (key === 'repeat' && value === 'Einmalig')
    Object.assign(values, { until: '', count: '', except: '' });
  return { ...r, values };
}
export function sections(kind: Kind, r: Recipe): [string, string[]][] {
  const v = r.values;
  const chat = kind === 'chat',
    mail = v.startKind === 'E-Mail',
    time = v.startKind === 'Zeitplan',
    paste = v.startKind === 'Texteingabe';
  const rows: [string, string[]][] = [];
  const group = (title: string, keys: string) =>
    rows.push([title, keys.split(' ').filter(Boolean)]);
  group('Name', 'name');
  if (chat) group('Ansicht', 'context view');
  else
    group(
      'Auslöser',
      'startKind ' +
        (mail
          ? 'account mailbox direction mailEvent'
          : time
            ? 'date time zone repeat ' +
              (v.repeat === 'Einmalig'
                ? ''
                : (v.repeat === 'Wöchentlich'
                    ? 'days '
                    : v.repeat === 'Monatlich'
                      ? 'month '
                      : v.repeat === 'Eigenes Intervall'
                        ? 'interval '
                        : '') + 'until count except ') +
              'dst'
            : paste
              ? 'paste'
              : 'entity event'),
    );
  if (!chat && mail) {
    group(
      'Bedingungen',
      'senders contactSearch addresses groupName members role types keyword subject logic exclude combine',
    );
    group(
      'Filtergruppen',
      'gateA negA customerA mimeA gateB negB customerB mimeB',
    );
  } else if (!chat) group('Bedingungen', 'condition');
  group('Zugriff', chat ? 'scope' : mail ? 'access' : 'readFields');
  if (kind !== 'automation')
    group(
      'KI-Experte',
      'expert model prompt knowledgeName knowledgeText skills',
    );
  if (chat) group('Antwort', 'format citations');
  else if (kind === 'workflow')
    group('Ergebnis', 'destination approval required onMissing');
  else
    group(
      'Aktion',
      'actions ' +
        (v.actions.includes('Markieren') ? 'mark ' : '') +
        (v.actions.includes('Ablegen')
          ? 'folder folderSearch segment pattern dateSource zone conflict '
          : '') +
        (v.actions.includes('Aufgabe anlegen') ? 'task due ' : '') +
        'failure',
    );
  group(
    'Test',
    chat ? 'questionText' : mail ? 'from mailSubject fileName' : 'before after',
  );
  return rows;
}
export function allowedFields(v: Recipe['values']) {
  const scope = v.scope;
  if (!Array.isArray(scope) || !fields.view.values.includes(String(v.view)))
    return [];
  return (
    contexts[fields.context.values.indexOf(String(v.context))] ?? []
  ).filter((k) => scope.includes(k));
}
export function inspect(kind: Kind, r: Recipe) {
  const v = r.values;
  const text = (k: string) => String(v[k] ?? '').trim();
  const chat = kind === 'chat';
  const mail = v.startKind === 'E-Mail';
  const trace: { field: string; text: string }[] = [];
  function check(field: string) {
    trace.push({ field, text: text(field) || 'Leer' });
  }
  function stop(message: string, field = '') {
    const previous = trace.find((t) => t.field === field);
    if (previous) previous.text = message;
    else if (field) trace.push({ field, text: message });
    return { ok: false, message, field, trace };
  }
  check('name');
  if (!text('name')) return stop('Name fehlt.', 'name');
  if (chat) {
    check('scope');
    check('questionText');
    if (!allowedFields(v).length || !text('questionText'))
      return stop(
        'Frage oder erlaubte Angaben fehlen.',
        allowedFields(v).length ? 'questionText' : 'scope',
      );
    return {
      ok: true,
      trace,
      message:
        text('context') +
        ' · ' +
        text('view') +
        ' · ' +
        allowedFields(v).join(', ') +
        ' · ' +
        text('format') +
        ' · ' +
        text('citations'),
    };
  }
  if (mail) {
    check('from');
    check('mailSubject');
    check('fileName');
    const subject = text('mailSubject').toLowerCase();
    if (
      (text('customerA') || text('customerB')) &&
      !v.access.includes('Kundenzuordnung')
    )
      return stop('Kundenzugriff fehlt.', 'access');
    if (
      (text('mimeA') || text('mimeB') || text('keyword')) &&
      !v.access.includes('Anhang')
    )
      return stop('Kein Zugriff auf Anhänge.', 'access');
    if (
      extraFilters(v) &&
      !text('fileName')
        .split(',')
        .some((name) =>
          attachmentMatches(
            v,
            name.trim(),
            String(v.sampleCustomer ?? 'Nordhandel'),
          ),
        )
    )
      return stop('Zusatzfilter schließen die Anlage aus.', 'combine');
    if (text('exclude') && subject.includes(text('exclude').toLowerCase()))
      return stop('Ausnahme greift.', 'exclude');
    if (r.groups && Array.isArray(v.senders) && v.senders.length) {
      const from = text('from').toLowerCase();
      if (
        !r.groups.some(
          (g) =>
            v.senders.includes(g.name) &&
            g.members.some((a) =>
              a.startsWith('@') ? from.endsWith(a) : from === a,
            ),
        )
      )
        return stop('Absender passt nicht zur Gruppe.', 'senders');
    }
    const checks = [];
    if (text('subject'))
      checks.push(subject.includes(text('subject').toLowerCase()));
    if (text('types'))
      checks.push(
        text('types')
          .split(',')
          .some((t) =>
            text('fileName')
              .split(',')
              .some(
                (file) =>
                  file
                    .trim()
                    .toLowerCase()
                    .endsWith('.' + t.trim().toLowerCase()) &&
                  attachmentMatches(
                    v,
                    file.trim(),
                    String(v.sampleCustomer ?? 'Nordhandel'),
                  ),
              ),
          ),
      );
    if (text('addresses'))
      checks.push(
        text('addresses')
          .split(/[,;\s]+/)
          .some(
            (t) =>
              t &&
              (t.startsWith('@')
                ? text('from').endsWith(t)
                : text('from') === t),
          ),
      );
    if (
      checks.length &&
      !(v.logic === 'Alle Filter'
        ? checks.every(Boolean)
        : checks.some(Boolean))
    )
      return stop(
        'Die Beispielnachricht passt nicht zu den Filtern.',
        text('subject') && !subject.includes(text('subject').toLowerCase())
          ? 'subject'
          : text('addresses')
            ? 'addresses'
            : 'types',
      );
    check('access');
    if (!v.access.length) return stop('Datenzugriff fehlt.', 'access');
    if (
      kind === 'automation' &&
      v.actions.includes('Ablegen') &&
      !v.access.includes('Anhang')
    )
      return stop('Kein Zugriff auf Anhänge.', 'access');
  } else if (v.startKind === 'Zeitplan') {
    check('date');
    check('time');
    const issue = scheduleIssue(v);
    if (issue)
      return stop(
        issue === 'until'
          ? 'Ende liegt vor dem Start.'
          : 'Datum und Uhrzeit prüfen.',
        issue,
      );
  } else if (v.startKind === 'CRM-Ereignis' && v.before === v.after)
    return stop('Keine Änderung.', 'after');
  else if (v.startKind === 'Texteingabe' && !text('paste'))
    return stop('Anfrage fehlt.', 'paste');
  if (
    kind === 'automation' &&
    v.actions.includes('Ablegen') &&
    !writableFolder(v)
  )
    return stop('Ziel nur lesbar.', 'folder');
  if (
    kind === 'automation' &&
    mail &&
    v.actions.includes('Ablegen') &&
    !samplePaths(v, text('fileName'), text('sampleCustomer'), sampleTimes)
  )
    return stop('Muster oder Ordner prüfen.', 'pattern');
  if (kind === 'automation' && !v.actions.length)
    return stop('Aktion fehlt.', 'actions');
  return {
    ok: true,
    trace,
    message: [
      mail ? text('account') + ' / ' + text('mailbox') : text('startKind'),
      kind === 'workflow' ? text('destination') : text('actions'),
      kind === 'workflow' ? text('approval') : text('failure'),
    ].join(' · '),
  };
}
export function prepare(d: Definition, r: Recipe): Definition {
  const v = r.values;
  const chat = d.kind === 'chat',
    mail = v.startKind === 'E-Mail',
    time = v.startKind === 'Zeitplan';
  const event = chat
    ? ''
    : mail
      ? v.direction === 'Ausgehend'
        ? 'E-Mail gesendet'
        : 'E-Mail eingegangen'
      : time
        ? 'Zeitplan'
        : v.startKind === 'CRM-Ereignis'
          ? 'CRM-Änderung'
          : 'Auswahl';
  const goals =
    d.kind === 'automation'
      ? [
          ...(v.actions.includes('Ablegen') ? ['O3'] : []),
          ...(v.actions.includes('Aufgabe anlegen') ? ['O5'] : []),
        ]
      : [];
  if (d.kind === 'workflow' && v.destination === 'Nur Datei') goals.push('O3');
  if (d.kind === 'workflow' && v.destination === 'Nur Aufgabe')
    goals.push('O5');
  if (d.kind === 'workflow' && v.destination === 'Nur Postfachentwurf')
    goals.push('O4');
  const summary = inspect(d.kind, r);
  return {
    ...d,
    recipe: r,
    name: String(v.name),
    start: chat ? 'dialog' : event === 'Auswahl' ? 'manual' : 'event',
    event: event === 'Auswahl' ? '' : event,
    goals: goals.length ? goals : ['O1'],
    mapping: [],
    instructions: [
      d.kind === 'automation' ? summary.message : v.prompt,
      chat ? v.questionText : '',
    ]
      .filter(Boolean)
      .join('\n'),
    sourceSettings: {
      ...sourceDefaults,
      filter: mail && !chat ? String(v.subject) : '',
      except: mail && !chat ? String(v.exclude) : '',
      time: time ? String(v.time) : '09:00',
      repeat: String(v.repeat).startsWith('Werktags')
        ? 'Werktags'
        : time
          ? String(v.repeat)
          : 'Einmalig',
      parts:
        mail && !chat
          ? [
              ...(v.access.includes('Nachricht') ? ['Mailtext'] : []),
              ...(v.access.includes('Anhang') ? ['Anhänge'] : []),
            ]
          : [],
    },
    outputSettings: {
      ...outputDefaults,
      communication:
        v.destination === 'Nur Postfachentwurf'
          ? 'Postfachentwurf'
          : outputDefaults.communication,
      folder: String(v.folder),
      task: String(v.task),
    },
  };
}
export function collisions(
  draft: Recipe,
  records: import('./office-draft.js').Version[],
) {
  const v = draft.values;
  if (v.startKind !== 'E-Mail' || !v.actions.includes('Ablegen')) return [];
  const path = (x: Recipe['values']) =>
    [
      x.storage || 'Musterablage',
      x.drive || 'Team',
      ...(samplePaths(
        x,
        String(v.fileName),
        String(v.sampleCustomer ?? ''),
        sampleTimes,
      ) ?? []),
    ].join(' / ');
  return records.flatMap((version) => {
    const r = version.definition.recipe;
    if (
      !version.active ||
      !r ||
      !r.values.actions?.includes('Ablegen') ||
      !['startKind', 'account', 'mailbox', 'direction', 'mailEvent'].every(
        (k) => v[k] === r.values[k],
      )
    )
      return [];
    const values = {
      ...r.values,
      from: v.from,
      fileName: v.fileName,
      mailSubject: v.mailSubject,
      sampleCustomer: v.sampleCustomer ?? 'Nordhandel',
    };
    if (!inspect('automation', { ...r, values }).ok) return [];
    return [
      {
        id: version.flowId,
        name: version.definition.name,
        revision: version.revision,
        from: path(values),
        to: path(v),
        same: path(values) === path(v),
      },
    ];
  });
}
