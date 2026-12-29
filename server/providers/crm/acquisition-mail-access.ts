import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import type { QueryAdapter } from '@nocobase/db';
import type { TimelineEvent } from './acquisition-timeline.js';
import type { Actor } from './authorization.js';
import { hasCode } from './acquisition-reports.js';
import { toText } from './schema.js';

// The account binding never becomes a field of an imported event.
type Original = { account: string; id: string; updatedAt: string };
const matchedOriginal = new WeakMap<TimelineEvent, Original>();
export function originalEvidence(event: TimelineEvent) {
  return matchedOriginal.get(event);
}
export function originalAccount(event: TimelineEvent) {
  return originalEvidence(event)?.account;
}

const permitted = new Set([
  'SENT',
  'REPLY',
  'AWAY',
  'BOUNCE',
  'INTEREST',
  'DECLINE',
  'OPT_OUT',
  'UNSUBSCRIBE',
  'BLOCKED',
  'QUESTION',
  'MEETING',
  'HVT',
  'FOLLOWUP',
  'Erstversand',
  'Persönliche Antwort',
  'Abwesenheit',
  'Rückläufer',
  'Interesse',
  'Absage',
  'Frage',
  'Termin',
  'HVT Potential',
  'Nachfassen',
]);

// The mandate authorizes a CRM event, not the underlying correspondence.
// Legacy imports lack an account ID. Never reuse their stored excerpts as a
// substitute for a currently readable native original.
export async function visibleCorrespondence(
  q: QueryAdapter,
  actor: Actor,
  events: TimelineEvent[],
  accounts?: readonly string[],
) {
  const mail = events.filter(
    (e) =>
      e.gmailId || e.threadId || !['CRM', 'INTERN', 'SYSTEM'].includes(e.kind),
  );
  if (!mail.length) return events;
  const ids = new Map<string, number>();
  for (const e of mail)
    if (/^[a-f0-9]{16}$/u.test(e.gmailId))
      ids.set(e.gmailId, (ids.get(e.gmailId) ?? 0) + 1);
  const originals = new Map<string, (Original & { subject: string }) | null>();
  if (
    ids.size &&
    !actor.via &&
    !actor.origin &&
    (await actor.scope.can(MAIL_ACCESS.workspace))
  ) {
    const keys = [...ids.keys()].filter((id) => ids.get(id) === 1);
    for (let i = 0; i < keys.length; i += 400) {
      const rows = await q
        .selectFrom('mailMessages')
        .innerJoin('mailAccounts', 'mailAccounts.id', 'mailMessages.accountId')
        .where('mailAccounts.userId', '=', actor.id)
        .where('mailAccounts.providerType', '=', 'office-gmail')
        .where('mailAccounts.status', '=', 'active')
        .where('mailMessages.draft', '=', false)
        .where('mailMessages.providerMessageId', 'in', keys.slice(i, i + 400))
        .select([
          'mailMessages.providerMessageId as id',
          'mailMessages.subject as subject',
          'mailMessages.id as nativeId',
          'mailMessages.updatedAt as updatedAt',
          'mailMessages.accountId as account',
        ])
        .execute();
      for (const row of rows) {
        const id = toText(row.id);
        originals.set(
          id,
          originals.has(id)
            ? null
            : {
                account: toText(row.account),
                subject: toText(row.subject),
                id: toText(row.nativeId),
                updatedAt: toText(row.updatedAt),
              },
        );
      }
    }
  }
  for (const e of mail) {
    // Link metadata stays in the acquisition domain. Only the exact native
    // subject can appear, never the imported excerpt or a forwarded body.
    const match = originals.get(e.gmailId);
    const original =
      match && (!accounts || accounts.includes(match.account))
        ? match
        : undefined;
    if (original) {
      const { account, id, updatedAt } = original;
      matchedOriginal.set(e, { account, id, updatedAt });
    }
    const subject = original?.subject;
    e.title = subject && subject === e.title ? subject : '';
    e.summary = '';
    e.detail = '';
    e.source = '';
    if (!['ORIGINAL', 'Testbeleg'].includes(e.proof)) e.proof = '';
    e.threadId = '';
    e.labels = (e.labels ?? []).filter((label) =>
      label.split('|').every((t) => !t.trim() || permitted.has(t.trim())),
    );
    e.hints = [];
    e.people = e.people.map((p) => ({
      ...p,
      source: '',
      detail: '',
      proof: '',
    }));
  }
  return events;
}

export function correspondenceStep(event: TimelineEvent) {
  if (
    ['OPT_OUT', 'UNSUBSCRIBE', 'BLOCKED', 'DECLINE'].some((code) =>
      hasCode(event, code),
    )
  )
    return 'stop';
  if (hasCode(event, 'BOUNCE')) return 'bounce';
  if (hasCode(event, 'AWAY') || event.kind === 'Abwesenheit') return 'away';
  if (hasCode(event, 'QUESTION') || hasCode(event, 'INTEREST'))
    return 'inquiry';
  if (hasCode(event, 'REPLY')) return 'answered';
  return 'review';
}
