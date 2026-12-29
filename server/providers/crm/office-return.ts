import { businessDay, validDay } from './office-fall-time.js';

export type ReturnScope = {
  office: string;
  account: string;
  campaign: string;
  project?: string;
  company: string;
  site: string;
  contact: string;
  tracking: string;
  original: string;
};

export type ReturnEvent = {
  source: ReturnScope;
  mail: string;
  evidence: string;
  exact: boolean;
  day: string;
  personalReply: boolean | null;
  checks: Record<
    'company' | 'contact' | 'campaign' | 'other',
    'clear' | 'blocked' | 'unknown'
  >;
};

export type ReturnRule = {
  goal: string;
  delay: number;
  holidays: string[];
};

// A server caller must resolve scope and current grants again on every run.
// One task per dispatch, independent of evidence corrections or a new goal.
export function returnKey(s: ReturnScope) {
  return JSON.stringify([
    s.office,
    s.account,
    s.campaign,
    s.company,
    s.site,
    s.contact,
    s.tracking,
    s.original,
    ...(s.project ? [s.project] : []),
  ]);
}

export type ReturnTask = {
  key: string;
  id: string;
  manual: boolean;
  due: string;
  goal: string;
  mail: string;
  evidence: string;
};

export function assessReturn(
  scope: ReturnScope,
  rule: ReturnRule,
  event: ReturnEvent,
  access: { read: boolean; followUp: boolean; unique: boolean },
  tasks: ReturnTask[] = [],
) {
  const key = returnKey(scope);
  const review = (reason: string) => ({ state: 'review' as const, reason });
  if (access.read !== true || access.followUp !== true)
    return review('Berechtigung fehlt');
  if (
    access.unique !== true ||
    ![
      scope.office,
      scope.account,
      scope.campaign,
      scope.company,
      scope.site,
      scope.contact,
      scope.tracking,
      scope.original,
      event.mail,
    ].every((x) => x?.trim()) ||
    returnKey(event.source) !== key
  )
    return review('Original, Person oder Werk nicht eindeutig');
  const matches = tasks.filter((t) => t.key === key);
  const task = matches[0];
  const source = {
    key,
    mail: event.mail,
    task: matches.length === 1 ? task?.id : undefined,
  };
  const labels = {
    company: 'Firma',
    contact: 'Kontakt',
    campaign: 'Kampagne',
    other: 'Weitere Sperren',
  };
  const checks = Object.keys(labels) as Array<keyof typeof labels>;
  const block = checks.find((k) => event.checks[k] === 'blocked');
  if (block)
    return {
      ...source,
      state: 'blocked' as const,
      reason: labels[block] + ' gesperrt',
    };
  if (event.personalReply === true)
    return {
      ...source,
      state: 'answered' as const,
      reason: 'Persönliche Antwort · neu bewerten',
    };
  if (
    event.personalReply !== false ||
    checks.some((k) => event.checks[k] !== 'clear')
  )
    return { ...source, ...review('Freigabe oder Antwortstatus unklar') };
  if (
    matches.length > 1 ||
    (task && (task.manual !== false || !task.id.trim()))
  )
    return {
      ...source,
      ...review('Aufgabenbezug oder manuelle Änderung prüfen'),
    };
  if (event.exact !== true || !event.evidence.trim() || !validDay(event.day))
    return { ...source, ...review('Genaues Rückkehrdatum mit Beleg fehlt') };
  if (
    !rule.goal.trim() ||
    !Number.isInteger(rule.delay) ||
    rule.delay < 1 ||
    rule.delay > 3660 ||
    !rule.holidays.every(validDay)
  )
    return { ...source, ...review('Kampagnenziel oder Kalender prüfen') };
  const due = businessDay(event.day, rule.delay, rule.holidays);
  if (!validDay(due))
    return { ...source, ...review('Frist außerhalb des Kalenders') };
  const unchanged =
    task &&
    task.due === due &&
    task.goal === rule.goal &&
    task.mail === event.mail &&
    task.evidence === event.evidence;
  return {
    ...source,
    state: 'suggestion' as const,
    action: !task ? 'create' : unchanged ? 'keep' : 'revise',
    due,
    goal: rule.goal,
    evidence: event.evidence,
    reason:
      'Rückkehr am ' + event.day + ' · ' + rule.delay + ' Arbeitstag(e) später',
  };
}
