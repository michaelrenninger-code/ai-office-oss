import { executeReviewed, followSource } from './office-beleg-adapter.js';
import { localInstants, proposals } from './office-fall-time.js';
export function taskSuggestions(
  scope: Parameters<typeof followSource>[0],
  message: Parameters<typeof followSource>[1],
  owner: string,
  zone: string,
  allowedOwners: string[],
) {
  const source = followSource(scope, message);
  return source?.direction === 'in' && allowedOwners.includes(owner)
    ? proposals(source, owner, zone)
    : [];
}
type Slot = {
  id: string;
  day: string;
  time: string;
  minutes: number;
  zone: string;
};
export function reservations(
  request: string,
  calendar: string,
  slots: Slot[],
  busy: { start: number; end: number }[],
) {
  const occupied = [...busy];
  if (
    !request ||
    !calendar ||
    busy.some(
      (b) =>
        !Number.isFinite(b.start) ||
        !Number.isFinite(b.end) ||
        b.start >= b.end,
    ) ||
    new Set(slots.map((s) => s.id)).size !== slots.length
  )
    return null;
  return slots.map((s) => {
    const options = localInstants(s.day, s.time, s.zone);
    if (
      !s.id ||
      options.length !== 1 ||
      !Number.isInteger(s.minutes) ||
      s.minutes < 1 ||
      s.minutes > 1440
    )
      return { id: s.id, issue: 'time' };
    const start = Date.parse(options[0]),
      end = start + s.minutes * 60000;
    if (occupied.some((b) => b.start < end && start < b.end))
      return { id: s.id, issue: 'busy' };
    occupied.push({ start, end });
    return {
      id: s.id,
      key: JSON.stringify([request, calendar, s.id]),
      start,
      end,
      guests: [],
      status: 'tentative',
    };
  });
}
type ContactEvent = {
  firm: string;
  message: string;
  kind:
    'automatic' | 'paid-review' | 'funding-declined' | 'declined' | 'answer';
  at: number;
};
export function correspondence(events: ContactEvent[]) {
  const firms = new Map<string, ContactEvent[]>();
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    if (!e.firm || !e.message || !Number.isFinite(e.at))
      throw new RangeError('Bezug');
    const history = firms.get(e.firm) ?? [];
    const old = history.find((x) => x.message === e.message);
    if (old && old.kind !== e.kind) throw new RangeError('Zuordnung');
    if (!old) history.push(e);
    firms.set(e.firm, history);
  }
  return [...firms].map(([firm, history]) => ({
    firm,
    history,
    status:
      history.filter((e) => e.kind !== 'automatic').at(-1)?.kind ?? 'pending',
  }));
}
type Candidate = {
  id: string;
  source: string;
  location: string;
  consent: boolean;
  blocked: boolean;
  complete: boolean;
};
type Research = {
  phase: 'A' | 'B';
  sources: string[];
  excluded: string[];
  limit: number;
  finalIds: string[];
  processed: string[];
  approved: boolean;
  stopped: boolean;
  privateProfile: boolean;
};
export function research(plan: Research, rows: Candidate[]) {
  if (
    !Number.isSafeInteger(plan.limit) ||
    plan.limit <= 0 ||
    !['A', 'B'].includes(plan.phase)
  )
    throw new RangeError('Suchgrenze');
  const blocked = new Set([
    ...plan.excluded,
    ...rows.filter((r) => r.blocked || !r.consent).map((r) => r.id),
  ]);
  const selected = new Map<string, Candidate>();
  for (const r of rows) {
    if (
      !r.complete ||
      !r.id ||
      !r.location ||
      !r.source ||
      !plan.sources.includes(r.source) ||
      blocked.has(r.id) ||
      selected.has(r.id)
    )
      continue;
    if (
      plan.phase === 'B' &&
      (!plan.finalIds.includes(r.id) || plan.processed.includes(r.id))
    )
      continue;
    selected.set(r.id, r);
    if (selected.size >= plan.limit) break;
  }
  const checkpoint = [...selected.values()];
  const contacts =
    plan.phase === 'B' && plan.approved && !plan.stopped
      ? [...selected.keys()]
      : [];
  return { checkpoint, contacts, imports: plan.privateProfile ? [] : contacts };
}
type Draft = {
  id: string;
  version: string;
  sender: string;
  recipient: string;
  attachments: string[];
  body: string;
};
export function reviewKey(d: Draft) {
  return JSON.stringify([
    d.id,
    d.version,
    d.sender,
    d.recipient,
    d.attachments,
    d.body,
  ]);
}
export function series(
  config: {
    target: 'drive' | 'mail';
    sender: string;
    testRecipient: string;
    selected: string[];
    approved: string[];
    sent: string[];
    scheduled: string[];
  },
  rows: Draft[],
) {
  const seen = new Set<string>();
  return rows.flatMap((d) => {
    const recipient = d.recipient.trim().toLowerCase(),
      key = reviewKey(d);
    if (
      config.target !== 'mail' ||
      !config.selected.includes(d.id) ||
      !config.approved.includes(key) ||
      config.sent.includes(d.id) ||
      config.scheduled.includes(key) ||
      !d.id ||
      !d.version ||
      !d.sender ||
      d.sender !== config.sender ||
      !/^([^\s,;@]+)@([^\s,;@]+)$/.test(recipient) ||
      !config.testRecipient.trim() ||
      seen.has(recipient)
    )
      return [];
    seen.add(recipient);
    return [{ id: d.id, key, to: [recipient], sender: d.sender }];
  });
}
type Field = {
  id: string;
  value: string;
  external: boolean;
  kind: 'text' | 'attachment' | 'filename' | 'source';
};
export function briefing(
  fields: Field[],
  selected: string[],
  external: boolean,
  reviewed: boolean,
) {
  if (external && !reviewed) return null;
  return fields
    .filter(
      (f) => selected.includes(f.id) && (!external || f.external === true),
    )
    .map(({ id, kind, value }) => ({ id, kind, value }));
}
type Artifact = { id: string; version: string; target: string };
export function pendingCopies(items: Artifact[], receipts: Artifact[]) {
  const key = (a: Artifact) => JSON.stringify([a.id, a.version, a.target]);
  const done = new Set(receipts.map(key));
  return items.filter((a) => {
    if (!a.id || !a.version || !a.target || done.has(key(a))) return false;
    done.add(key(a));
    return true;
  });
}
export function refreshPlan(
  run: string,
  sources: Artifact[],
  receipts: Artifact[],
) {
  if (!run) throw new RangeError('Lauf');
  return pendingCopies(sources, receipts).map((s) => ({
    ...s,
    runId: JSON.stringify([run, s.id, s.version, s.target]),
  }));
}
export function mailSteps(
  message: string,
  direction: 'in' | 'out',
  label: string,
  authorized: string[],
  completed: string[],
) {
  if (!message || !label) return [];
  return ['label', 'archive'].flatMap((effect) => {
    const key = JSON.stringify([
      message,
      direction,
      effect,
      effect === 'label' ? label : null,
    ]);
    return authorized.includes(effect) && !completed.includes(key)
      ? [{ key, effect }]
      : [];
  });
}

type Reviewed = Parameters<typeof executeReviewed>[0]['effect'];
type FreshAccess = NonNullable<
  Awaited<ReturnType<Parameters<typeof executeReviewed>[1]>>
>['access'];
type Assignment = Omit<Reviewed, 'payload' | 'operation'> & {
  operation: 'task';
  payload: {
    title: string;
    owner: string;
    kind: string;
    priority: string;
    day: string;
    time: string;
    zone: string;
    dueAt: string | null;
    source: string;
  };
};
export async function applyTask<R>(
  review: { confirmedBy: string; effect: Assignment },
  reload: () => Promise<
    | {
        effect: Assignment;
        access: FreshAccess;
        owners: string[];
        allowNoDate: boolean;
        priorities: string[];
        kinds: string[];
      }
    | undefined
  >,
  apply: (key: string, effect: Assignment) => Promise<R>,
) {
  return executeReviewed(
    review,
    async () => {
      const fresh = await reload();
      if (!fresh) return;
      const p = fresh.effect.payload;
      if (
        fresh.effect.operation !== 'task' ||
        !p.title.trim() ||
        !p.source ||
        !p.owner ||
        !fresh.owners.includes(p.owner) ||
        !fresh.priorities.includes(p.priority) ||
        !fresh.kinds.includes(p.kind)
      )
        return;
      if (!p.day) {
        if (!fresh.allowNoDate || p.dueAt !== null || p.time) return;
      } else {
        const instants = localInstants(p.day, p.time, p.zone);
        if (instants.length !== 1 || instants[0] !== p.dueAt) return;
      }
      return fresh;
    },
    apply,
  );
}
export function visitTasks(
  report: {
    id: string;
    version: string;
    confirmed: boolean;
    subject: string;
    commitments: { id: string; title: string; closed: boolean }[];
  },
  selected: string[],
) {
  if (!report.confirmed || !report.id || !report.version || !report.subject)
    return [];
  const ids = new Set(selected);
  return report.commitments
    .filter(
      (item) =>
        item.id && item.title.trim() && !item.closed && ids.delete(item.id),
    )
    .map((item) => ({
      businessId: JSON.stringify([report.subject, report.id, item.id]),
      sourceVersion: report.version,
      source: report.id,
      title: item.title,
    }));
}
