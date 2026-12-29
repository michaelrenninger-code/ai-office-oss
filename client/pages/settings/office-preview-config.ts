export type Config = Record<string, string>;
export const actionNames = [
  'Anhänge ablegen',
  'Bestellung erfassen',
  'Aufgaben erkennen',
  'Weiterleiten',
  'Termin reservieren',
  'Antworten',
];
export const triggerNames = [
  'Eingang',
  'Gesendet',
  'Datei',
  'Datensatzänderung',
  'Zeitpunkt',
  'Antwort fehlt',
];
export const icons = [
  'folder',
  'file-text',
  'list-checks',
  'corner-down-left',
  'calendar-clock',
  'mail',
];
export const sections = [
  'Abläufe',
  'KI & Modelle',
  'Verbindungen',
  'Mein Profil',
  'Mitteilungen',
  'Team & Rechte',
  'CRM & Daten',
  'Regeln & Freigaben',
  'System & Sicherheit',
];
export function previewConfig(sample: Config, values: Config = {}): Config {
  const c: Config = {
    account: '',
    alias: 'team@office.example',
    app: 'Muster-Drive',
    calendarName: 'Mein Kalender',
    eventFolder: 'Posteingang',
    role: 'Eigentümer',
    model: '1',
    ocr: '1',
    read: '1',
    attachments: '1',
    storage: '1',
    calendar: '1',
    block: '1',
    allowVoice: '1',
    cc: '0',
    sender: '',
    signature: '',
    zone: 'Europe/Berlin',
    minutes: '60',
    defaultView: '4',
    preferred: '0',
    owner: 'Ich',
    days: '2',
    allowNoDate: '0',
    access: '1',
    crm: '1',
    allowPrice: '0',
    write: '1',
    allowRules: '1',
    link: '1',
    level: '2',
    period: '30',
    forward: 'Ricardo',
    docTarget: 'Rechnungen',
    approve: '1',
    autoFile: '0',
    retention: '30',
    revision: '1',
    ...sample,
  };
  actionNames.forEach((name, i) => {
    const attrs = {
      label: name,
      icon: icons[i],
      version: '1',
      order: String(i + 1),
      enabled: '1',
      mode: '2',
      flow: 'AK-M' + i,
      view: '4',
      place: '0',
      show: '1',
      chat: '1',
      batch: i === 0 ? '1' : '0',
      source: i === 4 ? '1' : '0',
      filter: '',
      except: '',
      repeat: '0',
    };
    for (const [k, v] of Object.entries(attrs)) c['a' + i + '.' + k] = v;
  });
  for (const [k, v] of Object.entries(values))
    if (
      Object.hasOwn(c, k) &&
      typeof v === 'string' &&
      k !== 'profile' &&
      k !== 'kind'
    )
      c[k] = v;
  // A legacy preview may have inherited the original mailbox identity.
  if (c.account !== sample.account && values.senderAccount !== c.account) {
    c.sender = '';
    c.signature = '';
    c.alias = '';
  }
  return c;
}
export function editPreview(
  c: Config,
  key: string,
  value: string,
  saved: Config,
) {
  const next = { ...c, [key]: value };
  if (key === 'table') next.field = '';
  if (key === 'account' && c.account !== value) {
    for (const k of ['sender', 'signature', 'alias'])
      next[k] = value === saved.account ? saved[k] : '';
  }
  return next;
}
export function blocked(c: Config, i: number) {
  if (
    c['a' + i + '.denied'] === '1' ||
    c.access !== '1' ||
    c.read !== '1' ||
    c.crm !== '1' ||
    c.write !== '1' ||
    c.approve !== '1' ||
    c.role !== 'Eigentümer'
  )
    return 'Aktion oder Quelle nicht freigegeben.';
  if ([0, 1].includes(i) && c.attachments !== '1') return 'Anhänge gesperrt.';
  if (i === 0 && c.storage !== '1') return 'Ablage gesperrt.';
  if (i === 4 && (c.calendar !== '1' || c.block !== '1'))
    return 'Kalender gesperrt.';
  if ([1, 2, 3].includes(i) && c.model !== '1')
    return 'Modellverbindung fehlt.';
  return '';
}
export function problem(c: Config, previous: Config) {
  if (
    !c.brand.trim() ||
    !c.primary.trim() ||
    !c.account.trim() ||
    !c.validFrom ||
    !c.validTo ||
    c.validFrom > c.validTo ||
    actionNames.some(
      (_, i) =>
        !c['a' + i + '.label'].trim() ||
        !Number.isInteger(+c['a' + i + '.order']) ||
        +c['a' + i + '.order'] < 1,
    )
  )
    return 'Bezeichnung, Gültigkeit und Reihenfolge prüfen.';
  if (
    previous.allowRules !== '1' &&
    ['primary', 'num', 'table', 'field', 'addr', 'addrB', 'second'].some(
      (k) => previous[k] !== c[k],
    )
  )
    return 'Regelpflege ist gesperrt.';
  if (
    !c.addr ||
    !c.addrB ||
    c.addr.trim().toLowerCase() === c.addrB.trim().toLowerCase()
  )
    return 'Zwei unterschiedliche Adressen angeben.';
  if (
    !['minutes', 'period', 'retention', 'level', 'days'].every(
      (k) => Number.isInteger(+c[k]) && +c[k] > 0 && +c[k] <= 3650,
    ) ||
    +c.minutes > 480 ||
    +c.level > 2
  )
    return 'Dauer, Lesetiefe und Fristen prüfen.';
  try {
    new Intl.DateTimeFormat('de', { timeZone: c.zone });
  } catch {
    return 'Zeitzone prüfen.';
  }
  return '';
}
export function changedConfig(c: Config, previous: Config) {
  const next: Config = {
    ...c,
    senderAccount: c.account,
    revision: String(+previous.revision + 1),
  };
  actionNames.forEach((_, i) => {
    const prefix = 'a' + i + '.';
    if (
      Object.keys(c).some((k) => k.startsWith(prefix) && c[k] !== previous[k])
    )
      next[prefix + 'version'] = String(+previous[prefix + 'version'] + 1);
  });
  return next;
}

// A preview may narrow the profile permissions. Never persist these derived values.
export function effectiveConfig(
  saved: Config,
  rights: Config,
  services: Config,
  versions: import('./office-draft.js').Version[],
) {
  const c = { ...saved };
  const list = (text: string | undefined) =>
    new Set(text?.split(',').map((x) => x.trim()));
  const grants = list(rights['Aktionen je Profil']),
    links = list(services['Verbundene Dienste']);
  if (rights['Rolle der Testperson'] !== 'Eigentümer') c.role = 'Leser';
  if (!links.has('Mail') || !grants.has('Mailtext')) c.read = '0';
  if (!links.has('Drive')) c.storage = '0';
  if (!links.has('Kalender')) c.calendar = '0';
  if (!grants.has('Anhänge')) c.attachments = '0';
  if (!grants.has('Tabelle lesen')) c.crm = '0';
  if (!grants.has('Preis')) c.allowPrice = '0';
  if (!grants.has('Tabelle ändern')) c.tableWrite = '0';
  const required = [
    'Datei ablegen',
    'Tabelle ändern',
    'Aufgabe',
    'Entwurf',
    'Aufgabe',
    'Entwurf',
  ];
  const triggers: Record<string, string> = {
    'E-Mail erhalten': '0',
    'E-Mail eingegangen': '0',
    'E-Mail gesendet': '1',
    Datei: '2',
    'CRM-Änderung': '3',
    Zeitplan: '4',
    'Antwort fehlt': '5',
  };
  actionNames.forEach((_, i) => {
    const prefix = 'a' + i + '.',
      id = c[prefix + 'flow'];
    if (!grants.has(required[i])) c[prefix + 'denied'] = '1';
    if (id === 'AK-M' + i) return;
    const v = versions.find(
      (x) =>
        x.flowId === id &&
        x.active &&
        !x.knowledgeReview &&
        !x.launchBlocked &&
        x.definition.kind !== 'chat',
    );
    if (!v) {
      c[prefix + 'enabled'] = '0';
      return;
    }
    const d = v.definition,
      s = d.sourceSettings;
    const mapped = {
      label: s?.akLabel || c[prefix + 'label'],
      view: s?.akView || c[prefix + 'view'],
      chat: s?.akChat === false ? '0' : c[prefix + 'chat'],
      version: String(v.revision),
      mode: d.start === 'both' ? '2' : d.start === 'event' ? '1' : '0',
      source: triggers[d.event] ?? c[prefix + 'source'],
      filter: s?.filter ?? '',
      except: s?.except ?? '',
    };
    for (const [k, value] of Object.entries(mapped)) c[prefix + k] = value;
  });
  return c;
}
export const workState = {
  visit: 'Geplant',
  report: '',
  note: '',
  draft: '',
  reply: '0',
  slot: '0',
  msg: '',
  switched: false,
  merged: false,
  archived: false,
};

export function durationAnswer(text: string) {
  const input = text.normalize('NFKC').trim();
  const match = input.match(
    /(?:^|\s)(\d{1,3})\s*(min(?:ute[n]?)?|std|stunde[n]?)\b/iu,
  );
  if (
    !match ||
    input.match(/\d+/g)?.length !== 1 ||
    /[+−-]\s*\d|versend|admin|freigeb|berechtig|verschick|einlad/iu.test(input)
  )
    return;
  const minutes = Number(match[1]) * (/^s/iu.test(match[2]) ? 60 : 1);
  return minutes >= 1 && minutes <= 480 ? minutes : undefined;
}
export function reviewPreview(c: Config) {
  const issues: {
    key: string;
    section: number;
    reason: string;
    value?: string;
  }[] = [];
  if (!Number.isInteger(+c.minutes) || +c.minutes < 1 || +c.minutes > 480)
    issues.push({
      key: 'minutes',
      section: 4,
      reason: 'Der Kalender erwartet 1 bis 480 Minuten.',
      value: '60',
    });
  if (
    c.addr?.trim() &&
    c.addr.trim().toLowerCase() === c.addrB?.trim().toLowerCase()
  )
    issues.push({
      key: 'addrB',
      section: 7,
      reason:
        'Zwei Kunden teilen sich eine Adresse. Prüfe die zweite Beziehung anhand der Kundennummer.',
    });
  if (!c.validFrom || !c.validTo || c.validFrom > c.validTo)
    issues.push({
      key: c.validFrom ? 'validTo' : 'validFrom',
      section: 7,
      reason:
        'Gültigkeit unklar. Das Enddatum muss am oder nach dem Startdatum liegen.',
    });
  if (c.autoFile === '1' && c.storage !== '1')
    issues.push({
      key: 'autoFile',
      section: 8,
      reason:
        'Automatische Ablage ohne Speicher. Schalte die automatische Ablage aus.',
      value: '0',
    });
  if (c.ocr === '1' && c.model !== '1')
    issues.push({
      key: 'ocr',
      section: 2,
      reason:
        'Scanprüfung ohne verbundenes Modell. Schalte die Texterkennung aus und prüfe das Dokument manuell.',
      value: '0',
    });
  if (+c.retention > 0 && +c.days > +c.retention)
    issues.push({
      key: 'days',
      section: 5,
      reason:
        'Die Aufbewahrung endet vor der Erinnerung. Verkürze die Wartezeit.',
      value: String(Math.max(1, +c.retention - 1)),
    });
  return issues;
}
