import { createHash } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { noticeDecision, quietWindow } from './office-fall-time.js';
import { taskAdoptionGeneration } from './office-task-adoption.js';
import { toText } from './schema.js';
import { jsonValue } from './values.js';

const current = z.object({ profile: z.string().regex(/^[a-zA-Z0-9_-]+$/) });
const archive = z.record(z.string(), z.enum(['0', '1']));
const fields = z.record(z.string(), z.string());
const event = 'Aufgabe fällig';
const channel = 'In der App';
type Decision = ReturnType<typeof noticeDecision>;
type Rule = {
  key: string;
  reason:
    | 'archived'
    | 'otherEvent'
    | 'invalidRule'
    | 'invalidWindow'
    | 'invalidZone'
    | 'channelDenied'
    | 'quiet'
    | 'allowed';
  decision?: Decision;
};
type Report = {
  decision: Decision;
  reason:
    | 'invalidRecipient'
    | 'invalidProfile'
    | 'native'
    | 'invalidArchive'
    | 'invalidRule'
    | 'channelConflict'
    | 'channelDenied'
    | 'quiet'
    | 'allowed'
    | 'inactiveTask'
    | 'changedDueAt'
    | 'notAssigned'
    | 'notAdopted';
  rules: Rule[];
};

type Provenance = { stamp: string; keys: readonly string[] };
const provenance = new WeakMap<Report, Provenance>();

// Proof metadata is private to the server and never part of a policy report.
export function noticeProvenance(report: Report) {
  return provenance.get(report);
}

function evaluate(key: string, raw: unknown, user: string, now: number): Rule {
  const parsed = fields.safeParse(jsonValue(raw));
  if (!parsed.success || !parsed.data.Ereignis?.trim())
    return { key, decision: 'blocked', reason: 'invalidRule' };
  const v = parsed.data;
  if (v.Ereignis !== event) return { key, reason: 'otherEvent' };
  const channels =
    v.Kanäle === 'Beides'
      ? [channel, 'E-Mail']
      : v.Kanäle?.split(',').map((s) => s.trim());
  if (!channels?.every((c) => c === channel || c === 'E-Mail'))
    return { key, decision: 'blocked', reason: 'invalidRule' };
  if (!channels.includes(channel))
    return { key, decision: 'blocked', reason: 'channelDenied' };
  const from = v['Ruhezeit ab'],
    to = v['Ruhezeit bis'];
  if (!quietWindow(from, to))
    return { key, decision: 'blocked', reason: 'invalidWindow' };
  const decision = noticeDecision(
    {
      owner: user,
      event,
      events: [event],
      channel,
      channels,
      zone: v.Zeitzone,
      from,
      to,
    },
    now,
  );
  return {
    key,
    decision,
    reason:
      decision === 'blocked'
        ? 'invalidZone'
        : decision === 'defer'
          ? 'quiet'
          : 'allowed',
  };
}

// Read the selector, archive and rules in one statement so a concurrent profile
// switch cannot combine entries from different snapshots. Never select recipients here.
export async function explainPersonalNotice(
  q: QueryAdapter,
  user: string,
  now: number,
): Promise<Report> {
  if (!user?.trim())
    return { decision: 'blocked', reason: 'invalidRecipient', rules: [] };
  const rows = await q
    .selectFrom('userPreferences')
    .selectAll()
    .where('userId', '=', user)
    .where((eb) =>
      eb.or([
        eb('key', '=', 'office.r14.default'),
        eb('key', 'like', 'office.r14.%.4.1'),
        eb('key', 'like', 'office.r14.%.4.1.%'),
      ]),
    )
    .orderBy('key', 'asc')
    .execute();
  const selector = rows.find((r) => r.key === 'office.r14.default');
  if (!selector) return { decision: 'deliver', reason: 'native', rules: [] };
  const selected = current.safeParse(jsonValue(selector.value));
  if (!selected.success)
    return { decision: 'blocked', reason: 'invalidProfile', rules: [] };
  const prefix = 'office.r14.' + selected.data.profile.toLowerCase() + '.';
  const base = prefix + '4.1';
  const stored = rows.find((r) => r.key === prefix + 'archive.4.1');
  const archived = archive.safeParse(stored ? jsonValue(stored.value) : {});
  const rules: Rule[] = [];
  for (const row of rows) {
    const key = String(row.key);
    if (key !== base) {
      if (!key.startsWith(base + '.')) continue;
      const slot = key.slice(base.length + 1);
      if (!/^[a-f0-9]{12}$/.test(slot)) continue;
      if (!archived.success)
        return { decision: 'blocked', reason: 'invalidArchive', rules };
      if (archived.data[slot] === '1') {
        rules.push({ key, reason: 'archived' });
        continue;
      }
    }
    rules.push(evaluate(key, row.value, user, now));
  }
  // No priority is persisted. Require agreement on app delivery and observe
  // the union of quiet windows, each in its own local wall clock.
  const active = rules.filter((r) => r.decision);
  if (!active.length) return { decision: 'deliver', reason: 'native', rules };
  if (
    active.some((r) => r.decision === 'blocked' && r.reason !== 'channelDenied')
  )
    return { decision: 'blocked', reason: 'invalidRule', rules };
  if (active.some((r) => r.reason === 'channelDenied'))
    return {
      decision: 'blocked',
      reason: active.every((r) => r.reason === 'channelDenied')
        ? 'channelDenied'
        : 'channelConflict',
      rules,
    };
  const report: Report = active.some((r) => r.decision === 'defer')
    ? { decision: 'defer', reason: 'quiet', rules }
    : { decision: 'deliver', reason: 'allowed', rules };
  const relevant = new Set([
    selector.key,
    stored?.key,
    ...rules.map((r) => r.key),
  ]);
  const versions = rows
    .filter((row) => relevant.has(row.key))
    .map((row) => ({
      id: row.id,
      key: row.key,
      time:
        row.updatedAt instanceof Date
          ? row.updatedAt.getTime()
          : typeof row.updatedAt === 'string'
            ? Date.parse(row.updatedAt)
            : NaN,
      value: row.value,
    }));
  if (
    versions.every(
      (row) =>
        typeof row.id === 'string' && row.id && Number.isFinite(row.time),
    )
  ) {
    const stamp = createHash('sha256')
      .update(JSON.stringify(versions))
      .digest('hex');
    provenance.set(report, { stamp, keys: active.map((rule) => rule.key) });
  }
  return report;
}

export async function personalNotice(
  q: QueryAdapter,
  user: string,
  now: number,
) {
  return (await explainPersonalNotice(q, user, now)).decision;
}

// Recheck the task and the original recipient against live state. Imported
// tasks also require the same adoption before and after a quiet window.
export async function taskNotice(
  q: QueryAdapter,
  taskId: string,
  dueAt: string,
  user: string,
  now: number,
  adoption?: { generation: number; updatedAt?: string },
): Promise<Report> {
  const block = (reason: Report['reason']): Report => ({
    decision: 'blocked',
    reason,
    rules: [],
  });
  const imported = taskId.startsWith('hv15-');
  const readTarget = async (): Promise<Report | undefined> => {
    const task = await q
      .selectFrom('crmTasks')
      .selectAll()
      .where('id', '=', taskId)
      .executeTakeFirst();
    if (!task || task.status !== 'open' || task.completedAt != null)
      return block('inactiveTask');
    if (!dueAt || toText(task.dueAt) !== dueAt) return block('changedDueAt');
    if (
      adoption?.updatedAt !== undefined &&
      toText(task.updatedAt) !== adoption.updatedAt
    )
      return block('notAdopted');
    const participants = jsonValue(task.internalParticipants);
    if (
      task.ownerId !== user &&
      (imported || !Array.isArray(participants) || !participants.includes(user))
    )
      return block('notAssigned');
  };
  if (!user?.trim()) return block('invalidRecipient');
  const first = await readTarget();
  if (first) return first;
  if (imported && !adoption) return block('notAdopted');
  const report = await explainPersonalNotice(q, user, now);
  if (
    imported &&
    adoption?.generation !== (await taskAdoptionGeneration(q, user, taskId))
  )
    return block('notAdopted');
  if (report.decision === 'blocked') return report;
  // Assignment, completion or due date may change during preference lookup.
  return (await readTarget()) ?? report;
}
