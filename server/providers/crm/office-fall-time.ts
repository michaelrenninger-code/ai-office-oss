const dayMs = 86400000;
export function validDay(day: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}
function plus(day: string, n: number) {
  return new Date(Date.parse(day) + n * dayMs).toISOString().slice(0, 10);
}
function local(zone: string) {
  if (!zone?.trim() || /^[+-]/.test(zone)) throw new RangeError('Zeitzone');
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return (ms: number) => fmt.format(ms).replace(' ', 'T');
}
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
export function localInstants(
  day: string,
  time: string,
  zone: string,
): string[] {
  if (!validDay(day) || !clock.test(time)) return [];
  try {
    const format = local(zone),
      wall = day + 'T' + time,
      nominal = Date.parse(wall + 'Z');
    // Sample offsets on both sides of a transition and verify each by round trip.
    const candidates = new Set<string>();
    for (const probe of [nominal - dayMs, nominal, nominal + dayMs]) {
      const instant = nominal + probe - Date.parse(format(probe) + 'Z');
      if (format(instant) === wall)
        candidates.add(new Date(instant).toISOString());
    }
    return [...candidates].sort();
  } catch {
    return [];
  }
}
export function validTask(
  values: Record<string, string>,
  suffix: string,
  allowNoDate: boolean,
) {
  const day = values['due' + suffix];
  return (
    !!values['owner' + suffix]?.trim() &&
    (!day
      ? allowNoDate
      : localInstants(day, values['time' + suffix], values.zone).length === 1)
  );
}
type Source = {
  messageId: string;
  text: string;
  relationshipId: string;
  profileId: string;
  tenantId: string;
  userId: string;
  revision: string | number;
};
export function proposals(source: Source, owner: string, zone: string) {
  const {
    messageId,
    text,
    relationshipId,
    profileId,
    tenantId,
    userId,
    revision,
  } = source;
  if (
    ![messageId, relationshipId, profileId, tenantId, userId, owner].every(
      (x) => x?.trim(),
    )
  )
    return [];
  return [
    ...text
      .split(/^\s*(?:On .+ wrote:|Am .+ schrieb .+:|-----Original)/im)[0]
      .matchAll(/[^\n!?;]+/g),
  ].flatMap(({ 0: line, index }) => {
    if (
      /^\s*>/.test(line) ||
      !/(?:\bbitte\b|könn(?:en|test|t ihr)|\bplease\b|\baufgabe:)/i.test(line)
    )
      return [];
    const due = line.match(/\b\d{4}-\d\d-\d\d\b/)?.[0] ?? '',
      time = line.match(/\b\d\d:\d\d\b/)?.[0] ?? '';
    return [
      {
        key: JSON.stringify([
          tenantId,
          profileId,
          userId,
          relationshipId,
          messageId,
          revision,
          index,
        ]),
        messageId,
        relationshipId,
        index,
        title: line.trim(),
        owner,
        due,
        time,
        zone,
        instants: localInstants(due, time, zone),
      },
    ];
  });
}
export function businessDay(
  day: string,
  count: number,
  holidays: string[] = [],
) {
  if (
    !validDay(day) ||
    !Number.isInteger(count) ||
    count < 0 ||
    count > 3660 ||
    !holidays.every(validDay)
  )
    throw new RangeError('Frist');
  const skip = new Set(holidays);
  while (count) {
    day = plus(day, 1);
    if (!skip.has(day) && ![0, 6].includes(new Date(day).getUTCDay())) count--;
  }
  return day;
}
type Schedule = {
  start: string;
  time: string;
  zone: string;
  end: string;
  except: string[];
  everyDays: number;
  fold: 'first' | 'second' | 'stop';
  gap: 'skip' | 'stop';
};
export function nextRun(s: Schedule, after: number) {
  if (
    !validDay(s.start) ||
    !validDay(s.end) ||
    s.start > s.end ||
    !s.except.every(validDay) ||
    !clock.test(s.time) ||
    !Number.isInteger(s.everyDays) ||
    s.everyDays < 0 ||
    s.everyDays > 36600 ||
    !Number.isFinite(after)
  )
    throw new RangeError('Zeitplan');
  const today = local(s.zone)(after).slice(0, 10);
  const step = s.everyDays;
  const offset = step
    ? Math.max(
        0,
        Math.floor((Date.parse(today) - Date.parse(s.start)) / dayMs / step),
      ) * step
    : 0;
  const skip = new Set(s.except);
  for (let day = plus(s.start, offset); day <= s.end; day = plus(day, step)) {
    if (day >= today && !skip.has(day)) {
      const options = localInstants(day, s.time, s.zone);
      if (
        (!options.length && s.gap !== 'skip') ||
        (options.length > 1 && s.fold === 'stop')
      )
        return { day, issue: options.length ? 'fold' : 'gap' } as const;
      const at = s.fold === 'second' ? options.at(-1) : options[0];
      if (at && Date.parse(at) > after) return { day, at } as const;
    }
    if (!step) break;
  }
  return null;
}
type Cursor = { id: string; revision: number; at: string };
export function advanceCursor(
  current: Cursor,
  expected: Cursor,
  s: Schedule,
  now: number,
) {
  if (
    !current.id ||
    current.id !== expected.id ||
    current.revision !== expected.revision ||
    current.at !== expected.at ||
    !Number.isFinite(now) ||
    !(Date.parse(current.at) <= now)
  )
    return null;
  const next = nextRun(s, Date.parse(current.at));
  return {
    runId: JSON.stringify([current.id, current.revision, current.at]),
    revision: current.revision + 1,
    next,
  };
}
export function quietWindow(from: string, to: string) {
  if (!clock.test(from) || !clock.test(to) || from === to) return null;
  return (time: string) =>
    from < to ? time >= from && time < to : time >= from || time < to;
}
export function noticeDecision(
  n: {
    owner: string;
    channel: string;
    event: string;
    channels: string[];
    events: string[];
    zone: string;
    from: string;
    to: string;
  },
  now: number,
) {
  const quiet = quietWindow(n.from, n.to);
  if (
    !quiet ||
    !n.owner.trim() ||
    !n.channel ||
    !n.event ||
    !n.channels.includes(n.channel) ||
    !n.events.includes(n.event)
  )
    return 'blocked';
  try {
    return quiet(local(n.zone)(now).slice(11)) ? 'defer' : 'deliver';
  } catch {
    return 'blocked';
  }
}
type Reference = {
  customer: string;
  period: string;
  thread: string;
  object: string;
};
export function followUp(
  wait: Reference & {
    started: number;
    due: number;
    cancelled: boolean;
    version: string;
  },
  replies: (Reference & { at: number; kind: string })[],
  now: number,
) {
  if (
    wait.cancelled ||
    !wait.version ||
    !wait.customer ||
    !wait.period ||
    !wait.thread ||
    !wait.object ||
    !Number.isFinite(now) ||
    !Number.isFinite(wait.started) ||
    !(wait.due >= wait.started)
  )
    return 'stop';
  if (
    replies.some(
      (r) =>
        r.customer === wait.customer &&
        r.thread === wait.thread &&
        r.object === wait.object &&
        r.period === wait.period &&
        r.kind === 'answer' &&
        r.at >= wait.started &&
        r.at <= now,
    )
  )
    return 'answered';
  return now >= wait.due ? 'remind' : 'wait';
}
export function threshold(value: string) {
  return /^(?:\d{1,2}|100)(?:[.,]\d{1,2})?$/.test(value) &&
    Number(value.replace(',', '.')) <= 100
    ? Math.round(Number(value.replace(',', '.')) * 100)
    : null;
}
export function approvalDecision(
  rule: {
    limit: string;
    person: string;
    delegate: string;
    role: string;
    escalateAt: number;
    delegation?: { from: number; until: number };
  },
  ctx: {
    value: string;
    actor: string;
    agents: string[];
    people: string[];
    roles: string[];
    absent: string[];
    now: number;
    blocked: boolean;
  },
) {
  const limit = threshold(rule.limit),
    value = threshold(ctx.value);
  if (
    ctx.blocked ||
    !ctx.actor ||
    limit === null ||
    value === null ||
    !Number.isFinite(ctx.now) ||
    !Number.isFinite(rule.escalateAt)
  )
    return null;
  if (value < limit) return { required: false };
  const escalated =
    ctx.now >= rule.escalateAt || ctx.absent.includes(rule.person);
  const window = rule.delegation;
  if (
    escalated &&
    window &&
    (!Number.isFinite(window.from) ||
      !Number.isFinite(window.until) ||
      window.from > ctx.now ||
      ctx.now >= window.until)
  )
    return null;
  const person = escalated ? rule.delegate : rule.person;
  if (
    !person ||
    !rule.role ||
    !ctx.roles.includes(rule.role) ||
    !ctx.people.includes(person) ||
    ctx.absent.includes(person) ||
    person === ctx.actor ||
    ctx.agents.includes(person)
  )
    return null;
  return { required: true, person, role: rule.role, escalated };
}

type WaitRule = {
  version: string;
  unit: 'hours' | 'days' | 'business';
  count: number;
  zone: string;
  holidays: string[];
};
export function deadline(started: number, rule: WaitRule) {
  if (
    !rule.version ||
    !Number.isFinite(started) ||
    !Number.isInteger(rule.count) ||
    rule.count < 1 ||
    rule.count > 3660
  )
    throw new RangeError('Frist');
  const wall = local(rule.zone)(started);
  if (rule.unit === 'hours')
    return [new Date(started + rule.count * 3600000).toISOString()];
  const start = wall.slice(0, 10);
  const day =
    rule.unit === 'business'
      ? businessDay(start, rule.count, rule.holidays)
      : plus(start, rule.count);
  return localInstants(day, wall.slice(11), rule.zone).map((at) =>
    new Date(
      Date.parse(at) + (((started % 60000) + 60000) % 60000),
    ).toISOString(),
  );
}
export function changes(
  waits: (Reference & {
    started: number;
    due: number;
    version: string;
    cancelled: boolean;
  })[],
  prior: string,
  rule: WaitRule,
) {
  return waits.flatMap((w) => {
    if (w.cancelled || w.version !== prior) return [];
    const options = deadline(w.started, rule);
    return options.length === 1 && Date.parse(options[0]) === w.due
      ? []
      : [{ ...w, options, nextVersion: rule.version }];
  });
}
