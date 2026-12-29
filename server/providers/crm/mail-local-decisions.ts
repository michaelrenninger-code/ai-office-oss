import { createHash } from 'node:crypto';
import type {
  MailMessageSummary,
  MailService,
} from '@nocobase/app-plugin-mail/server';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { readSenderDraft } from './mail-review-draft.js';
import {
  reviewMailHistory,
  type HistoryMessage,
} from './mail-history-review.js';
import {
  inspectMailbox,
  localMailMarker,
  reviewProfileRevision,
} from './mail-review.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import type { Context, Scope } from './c-profile.js';
import type { GrantCheck } from './grant-snapshot.js';
import { CrmError } from './schema.js';

const hash = (...values: unknown[]) =>
  createHash('sha256').update(JSON.stringify(values)).digest('hex');
const digest = z.hash('sha256');
const reviewProfile = z.strictObject({
  id: z.string().min(1).max(160),
  revision: z.int().positive(),
});
type ReviewProfile = z.infer<typeof reviewProfile>;
export const localMailDecision = z
  .strictObject({
    action: z.literal('localMailDecision'),
    accountId: z.string().min(1).max(160),
    revision: z.int().nonnegative(),
    proof: digest,
    profile: reviewProfile.optional(),
    decision: z.enum(['approve', 'apply', 'restore']),
    messageId: z.string().min(1).max(500).optional(),
    confirm: z.literal(true),
  })
  .refine((v) => (v.decision === 'restore') === (v.messageId !== undefined));
const entry = z.strictObject({
  approval: digest.optional(),
  hidden: z.array(z.tuple([digest, z.string().regex(/^[a-f0-9]{32}$/u)])),
  exceptions: z.array(digest),
  decision: z.enum(['approve', 'apply', 'restore', 'draft']),
  basis: digest,
});
const streamKey = (owner: string, key: string) =>
  hash('personal-local-review-v1', owner, key);
const streamOf = (owner: string, account: string, scope: string) =>
  streamKey(owner, 'office.mail.review.' + hash(owner, account, scope));
function conflict(): never {
  throw new CrmError('conflict', 409);
}
function deny(): never {
  throw new CrmError('forbidden', 403);
}
async function readState(q: QueryAdapter, stream: string) {
  const head = await ledgerHead(q, stream);
  if (head && head.kind !== 'mailReview') conflict();
  const state = head ? entry.parse(head.entry) : undefined;
  return {
    revision: head?.revision ?? 0,
    approval: state?.approval,
    hidden: new Map(state?.hidden),
    exceptions: new Set(state?.exceptions),
  };
}
export async function localHidden(
  q: QueryAdapter,
  owner: string,
  account: string,
  scope: string,
) {
  const state = await readState(q, streamOf(owner, account, scope));
  if (!state.hidden.size) return () => false;
  return (m: MailMessageSummary) => {
    const tag = localMailMarker(m);
    return !!tag && state.hidden.has(tag);
  };
}
export async function localReview(
  q: QueryAdapter,
  mail: MailService,
  owner: string,
  accountId: string,
  signal?: AbortSignal,
  profile?: ReviewProfile,
) {
  let records: HistoryMessage[] = [];
  let selected = new Map<string, string>();
  let scopeKey = '';
  const result = await inspectMailbox(
    mail,
    { actorId: owner, signal },
    accountId,
    true,
    (all, inbox, key) => {
      records = all;
      selected = inbox;
      scopeKey = key;
    },
  );
  if (!scopeKey || !result.evidenceRevision) deny();
  const stream = streamOf(owner, accountId, scopeKey);
  const selection = (await readSenderDraft(q, owner, result.key)) ?? null;
  const state = await readState(q, stream);
  const senders = new Map(result.rows.map((r) => [r.address, r.id]));
  const ids = new Map(records.map((m) => [m.id, m]));
  const candidates = new Map<
    string,
    {
      id: string;
      address: string;
      subject: string;
      reason: 'advertising' | 'spam';
    }
  >();
  const eligible = new Map<string, string>();
  for (const group of reviewMailHistory(records)) {
    if (group.reasons.includes('addressConflict')) continue;
    const sender = senders.get(group.address);
    if (!sender) continue;
    for (const id of group.candidates) {
      const m = ids.get(id);
      const token = selected.get(id);
      if (!m || !token || state.exceptions.has(hash(id))) continue;
      candidates.set(token, {
        id,
        address: m.from,
        subject: m.subject,
        reason: m.spamFlag ? 'spam' : 'advertising',
      });
      if (selection?.[sender] === 'spam') eligible.set(token, sender);
    }
  }
  // Earlier suggestions can disappear after a reply or another deletion.
  // Already applied decisions must remain individually reversible.
  for (const [id, tag] of selected) {
    const original = ids.get(id);
    if (original && state.hidden.has(tag) && !candidates.has(tag))
      candidates.set(tag, {
        id,
        address: original.from,
        subject: original.subject,
        reason: 'advertising',
      });
  }
  const basis = hash(
    result.key,
    result.evidenceRevision,
    Object.entries(selection ?? {}).sort(),
    [...eligible].sort(),
  );
  // Keep the account's shared review records while pinning a confirmation
  // requested from a profile to that profile and its exact saved revision.
  const proof = hash(
    basis,
    state.revision,
    ...(profile ? [profile.id, profile.revision] : []),
  );
  const hidden = [...state.hidden.keys()].flatMap((tag) => {
    const m = candidates.get(tag);
    return m ? [m] : [];
  });
  return {
    stream,
    scopeKey,
    state,
    basis,
    eligible,
    candidates,
    selection,
    view: {
      ...result,
      rows: result.rows.filter((row) => row.count > 0),
      selection,
      local: {
        revision: state.revision,
        proof,
        eligible: eligible.size,
        approved: state.approval === basis ? eligible.size : 0,
        hidden,
      },
    },
  };
}

export async function decideLocalMail(
  ctx: Context,
  scope: Scope,
  input: z.infer<typeof localMailDecision>,
  key: string,
  check: GrantCheck,
) {
  const { actor, service, mail } = ctx;
  const { accountId, decision, profile } = input;
  if (
    actor.origin ||
    actor.via ||
    scope.team.has(accountId) ||
    !scope.boxes.has(accountId)
  )
    deny();
  const authorize = async (q: QueryAdapter) => {
    await check(q);
    if (
      profile &&
      (await reviewProfileRevision(q, actor, profile.id, accountId)) !==
        profile.revision
    )
      conflict();
  };
  await authorize(ctx.q);
  const review = await localReview(
    ctx.q,
    mail,
    actor.id,
    accountId,
    undefined,
    profile,
  );
  const {
    stream,
    scopeKey,
    state,
    basis,
    eligible,
    candidates,
    selection,
    view,
  } = review;
  if (scopeKey !== scope.boxes.get(accountId)?.key) deny();
  return service.mutate(
    { ...actor, quiet: true },
    async (_, q) => {
      await authorize(q);
      const current = await readState(q, stream);
      const votes = (await readSenderDraft(q, actor.id, view.key)) ?? null;
      if (
        current.revision !== input.revision ||
        state.revision !== input.revision ||
        view.local.proof !== input.proof ||
        hash(votes) !== hash(selection)
      )
        conflict();
      let approval: string | undefined;
      if (decision === 'restore') {
        const target = [...candidates].find(
          ([, m]) => m.id === input.messageId,
        )?.[0];
        if (!target || !current.hidden.delete(target)) conflict();
        current.exceptions.add(hash(input.messageId));
      } else if (decision === 'approve') {
        if (!eligible.size || state.approval === basis) conflict();
        approval = basis;
      } else {
        if (!eligible.size || state.approval !== basis) conflict();
        current.hidden = eligible;
      }
      const next = entry.parse({
        hidden: [...current.hidden],
        exceptions: [...current.exceptions],
        basis,
        decision,
        approval,
      });
      const revision = current.revision + 1;
      await appendLedger(q, stream, revision, 'mailReview', next);
      await authorize(q);
      return { revision };
    },
    {
      key,
      operation: 'profileDesk.localMailDecision',
      input,
      authorize: () => authorize(ctx.q),
      authorizeReplay: () => authorize(ctx.q),
    },
  );
}

// A changed draft never authorizes filtering. It retires A, including when a
// later edit reintroduces identical votes, and immediately honors withdrawals.
export async function retireMailApproval(
  q: QueryAdapter,
  owner: string,
  key: string,
  votes: Record<string, string>,
) {
  const stream = streamKey(owner, key);
  const current = await readState(q, stream);
  const hidden = [...current.hidden].filter(
    ([, sender]) => votes[sender] === 'spam',
  );
  await appendLedger(
    q,
    stream,
    current.revision + 1,
    'mailReview',
    entry.parse({
      hidden,
      exceptions: [...current.exceptions],
      decision: 'draft',
      basis: hash(key, Object.entries(votes).sort()),
    }),
  );
}
