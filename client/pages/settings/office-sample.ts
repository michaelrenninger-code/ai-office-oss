import {
  sourceDefaults,
  outputDefaults,
  type Definition,
} from './office-draft.js';

export const seed = {
  input: 'Muster · Termin',
  row: '02',
  query: '',
  value: 78,
  foreign: false,
  ambiguous: false,
  duplicate: false,
  noFile: false,
  reply: false,
  elapsed: false,
  later: false,
  old: false,
};
export type Sample = typeof seed;
export type Preferences = Record<string, Record<string, string | undefined>>;
export function sampleContext(d: Definition, values: Preferences) {
  const key = 'office.r14.' + d.profileId + '.';
  const get = (id: string) => values[key + id] ?? {};
  const grants = get('5.0'),
    approval = get('7.0');
  const has = (list: string | undefined, v: string) =>
    Boolean(list?.split(/,\s*/).includes(v));
  const can = (v: string) => has(grants['Aktionen je Profil'], v);
  const enabled = (v: string) => has(approval['Zulässige Aktion'], v);
  const sample = get('sample');
  const kind =
    sample.kind === '0'
      ? 'Bestellungen'
      : sample.kind === '1'
        ? 'Privat · Kanzlei'
        : sample.kind === '2'
          ? 'Werkstatt'
          : undefined;
  const knowledge = get('knowledge');
  const source = d.sourceSettings ?? sourceDefaults;
  const mail = has(get('2.0')['Verbundene Dienste'], 'Mail');
  const part = (name: string) =>
    mail && source.parts.includes(name) && can(name);
  const selected =
    d.steps?.find((step) => step.type === 'Agent')?.agent ?? d.agent;
  const agent = Object.entries(values).find(
    ([k, a]) => k.startsWith(key + '1.0.') && selected && a.Name === selected,
  )?.[1];
  const tool = (v: string) => has(agent?.Werkzeuge, v);
  const approvalOk =
    grants['Rolle der Testperson'] !== 'Leser' &&
    can('Freigeben') &&
    !!approval.Prüft &&
    (approval.Prüft === 'Ich' ||
      approval.Prüft === grants['Rolle der Testperson']);
  return {
    kind,
    limit: (old: boolean) =>
      knowledge.blocked === 'yes' ||
      !can('Wissen') ||
      !tool('PDF') ||
      agent?.Tabellen === 'Kein Zugriff' ||
      agent?.Tabellen === 'Keine' ||
      (agent?.Aktionen !== undefined && !has(agent.Aktionen, 'lesen')) ||
      agent?.Wissen !== 'Profilwissen'
        ? null
        : !old && (knowledge.edition ?? sample.edition) === '2'
          ? 75
          : 80,
    can,
    enabled,
    reader: grants['Rolle der Testperson'] === 'Leser',
    approvalOk,
    agent,
    tool,
    source,
    body: part('Mailtext'),
    pdf: part('Anhänge'),
    output: d.outputSettings ?? outputDefaults,
  };
}
export type Context = ReturnType<typeof sampleContext>;
export function askSample(c: Context, s: Sample, wide: boolean) {
  if (!c.kind) return ['Kein Musterbestand.'];
  if (!c.agent?.Modell || c.agent.Tabellen === 'Kein Zugriff')
    return ['Modell oder Leserecht fehlt.'];
  const term = s.query.trim().toLowerCase();
  const hit =
    !term ||
    [
      'muster',
      'm-4',
      'termin',
      'liefer',
      'k-7',
      '12.01.',
      'preis',
      'kunde',
      'kanzlei',
      'wartung',
      'bericht',
    ].some((v) => v.includes(term) || term.includes(v));
  const out: string[] = [];
  if (c.source.origin === 'E-Mail') {
    if (!c.body || !c.tool('Postfach'))
      return ['Korrespondenz · kein Zugriff auf Mailtext'];
    out.push(
      !hit
        ? 'Kein Nachweis im geprüften Bereich.'
        : c.kind === 'Privat · Kanzlei'
          ? 'Thread K-2 · M-3 lehnt nur Finanzierung ab.'
          : c.kind === 'Werkstatt'
            ? 'M-8 · Bericht zu Gerät G-4'
            : 'M-4 · Absatz 2 · Nur Position 02 wünscht den 12.01.',
    );
    const sent = Array.from({ length: 18 }, (_, i) => ({
      to: 'muster',
      body:
        i === 17
          ? 'Einleitung. '.repeat(130) + 'Frühestens 08.01.'
          : 'Eingang.',
    }));
    const found = sent
      .slice(0, wide ? 18 : 10)
      .some(
        (m) =>
          m.to.includes(term) &&
          m.body.slice(0, wide ? 3000 : 1500).includes('08.01.'),
      );
    out.push(
      found
        ? 'Gesendet · M-18 · Absatz 14 · 02.01. · frühestens 08.01.'
        : '10 jüngste Treffer · je 1.500 Zeichen · ältere Sendungen ungeprüft',
    );
    if (!c.source.secondary) return out;
  }
  if (hit)
    out.push(
      !c.tool('Tabelle') ||
        !c.can('Tabelle lesen') ||
        !c.source.readTables.length
        ? 'Ergänzung gesperrt · keine Tabellenauskunft'
        : 'Struktur verfügbar · keine verknüpften Musterzeilen',
    );
  return out;
}
export function traceSample(
  d: Definition,
  c: Context,
  s: Sample,
  problem: string,
) {
  const { source: a, output: o } = c;
  const errors: string[] = [],
    log: string[] = [];
  if (problem) errors.push(problem);
  if (c.reader && d.goals.some((g) => g !== 'O1'))
    errors.push('Leser dürfen keine Änderungen und Freigaben ausführen.');
  if (!d.name.trim() || !d.goals.length) errors.push('Name und Ziele prüfen.');
  const mail = d.event.includes('Mail');
  if (mail && a.parts.includes('Anhänge') && (s.noFile || !c.pdf))
    errors.push('Pflichtoriginal fehlt.');
  if (mail && a.parts.includes('Mailtext') && !c.body)
    errors.push('Mailtext nicht freigegeben.');
  const wish = mail && c.body && c.pdf && !s.noFile && !s.ambiguous;
  const selected =
    d.kind === 'workflow' &&
    mail &&
    d.goals.includes('O2') &&
    d.mapping.some((m) => m.source.split('.').at(-1) === 'Wunsch');
  const id =
    c.kind === 'Werkstatt'
      ? 'G-4 · SN-8'
      : c.kind === 'Privat · Kanzlei'
        ? 'K-2'
        : selected && c.kind
          ? '02'
          : 'A-1';
  if (id === '02' && (!wish || (o.subset === 'Auswahl' && s.row !== '02')))
    errors.push('Keine sichere Zuordnung.');
  if (
    id === 'G-4 · SN-8' &&
    d.goals.includes('O5') &&
    (c.limit(s.old) === null ||
      !d.steps?.some((t) => t.type === 'Agent' && t.pdf) ||
      s.value <= (c.limit(s.old) ?? Infinity))
  )
    errors.push('Kein belegter Prüfauftrag.');
  const checks = a.conditions.map((v) =>
    v === 'Profil passt'
      ? !s.foreign
      : v === 'Anhang vorhanden'
        ? a.parts.includes('Anhänge') && !s.noFile
        : v === 'Wert geändert'
          ? a.before !== a.after || wish
          : s.reply,
  );
  let stop = !!errors.length;
  if (
    s.foreign ||
    s.duplicate ||
    (a.except && s.input.includes(a.except)) ||
    (a.filter && !s.input.includes(a.filter)) ||
    (checks.length &&
      !(a.logic === 'Alle' ? checks.every(Boolean) : checks.some(Boolean))) ||
    (d.event === 'Antwort fehlt' && s.reply)
  ) {
    log.push('Stopp · Filter, Antwort oder Wiederholung');
    stop = true;
  }
  for (const t of d.steps ?? []) {
    if (stop) break;
    let action = t.instruction;
    if (t.type === 'Warten')
      action =
        s.reply && t.stop === 'Fachliche Antwort'
          ? 'Stopp'
          : s.elapsed
            ? t.after
            : 'Warten';
    if (t.type === 'Entscheidung')
      action =
        t.rule === 'Antwort erhalten'
          ? s.reply
            ? t.yes
            : t.no
          : s.ambiguous
            ? t.many
            : t.yes;
    if (t.type === 'Agent') action = t.agent + ' · ' + t.scope.join(', ');
    log.push(t.type + ' · ' + action);
    stop = ['Warten', 'Stopp', 'Rückfrage'].includes(action);
  }
  const labels: Record<string, string> = {
    O1: o.format,
    O2: d.mapping
      .map((m) => m.source + ' → ' + m.table + '.' + m.field)
      .join(', '),
    O3: o.folder.replace('{id}', id) + ' · ' + o.file,
    O4: o.communication + ' · ' + o.recipient,
    O5: o.task + ' · ' + o.owner,
    O6: o.transfer + ' · ' + o.payload.join(', '),
  };
  const effects = d.goals.map((goal) => ({
    goal,
    label: goal + ' · ' + labels[goal],
    receipt: '',
  }));
  return { id, errors, log, ok: !stop && !s.ambiguous, effects };
}
