import { activationCurrent } from './office-modul-activation.js';
import { ledgerHead, appendLedger } from './office-editor-store.js';
import {
  isUniqueConstraintViolation,
  type DatabaseManager,
  type QueryAdapter,
} from '@nocobase/db';
import { setTimeout } from 'node:timers/promises';
import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { type Actor, requireCapability } from './authorization.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';
import { flowDefinition } from './office-flows.js';
import { editorRevision } from './office-editor-check.js';
import { sheet, usesKnowledge } from './office-knowledge.js';
import { permittedPreview } from './office-grants.js';
import { runReviewedStep } from './office-editor-run.js';

type Args = Parameters<typeof runReviewedStep>;
export type EditorEffect = Args[1]['effect'];
export interface EditorTarget {
  canReplay?: (q: QueryAdapter, e: EditorEffect) => Promise<boolean>;
  reload: (query: QueryAdapter, effect: EditorEffect) => ReturnType<Args[3]>;
  // Effects must commit or roll back with the supplied transaction.
  apply: (
    query: QueryAdapter,
    key: string,
    effect: EditorEffect,
  ) => Promise<string>;
}
export type Proposal = {
  start: Args[0];
  effects: EditorEffect[];
  expiresAt: number;
  schedule?: NonNullable<Awaited<ReturnType<Args[2]>>>['schedule'];
};
export const editorCommand = z.strictObject({
  id: z.uuid(),
  revision: z.number().int().positive(),
  action: z.enum(['confirm', 'execute', 'cancel']),
});
export const editorResult = z.object({
  id: z.uuid(),
  revision: z.number().int().positive(),
  status: z.enum(['proposed', 'confirmed', 'completed', 'cancelled']),
  receipts: z.array(z.string()),
  // Indices in the submitted selection when receipts exclude some effects.
  remaining: z.array(z.number().int().nonnegative()).optional(),
});
type State = z.infer<typeof editorResult> & {
  proposal: Proposal;
  confirmedBy?: string;
  skipped?: { key: string; id: string; revision: number }[];
};
const hash = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
function conflict(): never {
  throw new CrmError('conflict', 409);
}
function deny(): never {
  throw new CrmError('forbidden', 403);
}
async function authorize(actor: Actor, tenant: string) {
  if (!tenant || !actor.id || actor.origin || actor.via) deny();
  await requireCapability(actor, 'manage', 'settings');
}
class LedgerContention extends Error {}
export async function recordEditorRevision(
  q: QueryAdapter,
  stream: string,
  revision: number,
  kind: string,
  entry: unknown,
) {
  try {
    await appendLedger(q, stream, revision, kind, entry);
  } catch (error) {
    if (isUniqueConstraintViolation(error))
      throw new LedgerContention('Editor ledger revision already exists', {
        cause: error,
      });
    throw error;
  }
}

export async function editorTransaction<T>(
  db: DatabaseManager,
  actor: Actor,
  tenant: string,
  work: (q: QueryAdapter) => Promise<T>,
) {
  for (let attempt = 0; ; attempt++) {
    await authorize(actor, tenant);
    try {
      return await db.transaction(({ query }) => work(query));
    } catch (error) {
      const code =
        error instanceof Error && 'code' in error ? String(error.code) : '';
      if (
        !(error instanceof LedgerContention) &&
        ![
          '40001',
          '40P01',
          'ER_LOCK_DEADLOCK',
          'SQLITE_BUSY',
          'SQLITE_BUSY_SNAPSHOT',
        ].includes(code)
      )
        throw error;
      if (attempt === 3) conflict();
      await setTimeout(10 * (attempt + 1));
    }
  }
}

// Serialize changes of the effective revision with consumes of its approvals.
export async function fenceFlow(q: QueryAdapter, owner: string, flow: string) {
  const stream = hash('flow', owner, flow);
  const head = await ledgerHead(q, stream);
  await recordEditorRevision(q, stream, (head?.revision ?? 0) + 1, 'fence', {});
}
export async function profileFenceRevision(
  q: QueryAdapter,
  owner: string,
  profileId: string,
) {
  return (
    (await ledgerHead(q, hash('flow', owner, 'profile:' + profileId)))
      ?.revision ?? 0
  );
}
async function liveProposal(
  q: QueryAdapter,
  actor: Actor,
  tenant: string,
  p: Proposal,
) {
  const { start: s, effects } = p;
  if (
    s.actorId !== actor.id ||
    s.tenantId !== tenant ||
    !s.eventId ||
    !effects.length ||
    effects.length > 100 ||
    !Number.isSafeInteger(p.expiresAt) ||
    p.expiresAt <= Date.now()
  )
    deny();
  const state = await q
    .selectFrom('officeFlowStates')
    .select(['revision', 'state', 'sequence'])
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', s.flowId)
    .orderBy('sequence', 'desc')
    .executeTakeFirst();
  if (
    state?.state !== 'active' ||
    Number(state.sequence) !== s.sequence ||
    Number(state.revision) !== s.revision
  )
    conflict();
  const row = await q
    .selectFrom('officeFlowVersions')
    .select('definition')
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', s.flowId)
    .where('revision', '=', s.revision)
    .executeTakeFirst();
  if (!row) conflict();
  const d = flowDefinition.parse(jsonValue(row.definition));
  if (d.profileId !== s.profileId || !(await activationCurrent(q, actor.id, s)))
    deny();
  const grants = await q
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', actor.id)
    .where('key', '=', 'office.r14.' + s.profileId + '.5.0')
    .executeTakeFirst();
  const rights = jsonValue(grants?.value) as Record<string, string> | undefined;
  if (
    !permittedPreview(d, rights) ||
    rights?.['Rolle der Testperson'] === 'Leser' ||
    !rights?.['Aktionen je Profil']?.split(/,\s*/).includes('Freigeben')
  )
    deny();
  const reader: Pick<DatabaseManager, 'query'> = { query: () => q };
  if ((await editorRevision(reader, actor, d, true)).issue) deny();
  // sheet only reads db.query(). Keep its read on the same connection as the effects.
  if (usesKnowledge(d) && !(await sheet(reader, actor, d))) deny();
  if (Boolean(p.schedule) !== Boolean(s.cursor)) conflict();
  if (s.cursor) {
    const key = hash(
      'cursor',
      tenant,
      actor.id,
      s.profileId,
      s.flowId,
      s.revision,
      s.cursor.id,
    );
    const old = await ledgerHead(q, key);
    if (old ? !isDeepStrictEqual(old.entry, s.cursor) : s.cursor.revision !== 1)
      conflict();
  }
  return {
    ...s,
    goals: d.goals,
    active: true,
    approved: true,
    schedule: p.schedule,
  };
}
function reviewKey(tenant: string, actor: Actor, id: string) {
  return hash('review', tenant, actor.id, id);
}
// Only a hint for preloading provider reads. The transaction still checks
// the actor, command revision and every effect against its own ledger head.
export async function reviewSourceHint(
  q: QueryAdapter,
  tenant: string,
  actor: Actor,
  id: string,
) {
  const row = await ledgerHead(q, reviewKey(tenant, actor, id));
  return (row?.entry as State | undefined)?.proposal?.effects[0];
}
// Keep the receipt lookup on executeReviewed's stable business key.
function effectKey(e: EditorEffect) {
  return hash(
    e.tenantId,
    e.profileId,
    e.relationshipId,
    e.operation,
    e.targetId,
    e.businessId,
  );
}
const receiptEntry = z.object({
  receipt: z.string().refine((value) => Boolean(value.trim())),
  id: z.uuid(),
  revision: z.number().int().positive(),
  eventId: z.string().min(1),
});

async function completedEffect(
  q: QueryAdapter,
  actor: Actor,
  tenant: string,
  p: Proposal,
  target: EditorTarget,
  key: string,
  effect: EditorEffect,
) {
  const row = await ledgerHead(q, hash('receipt', key));
  if (!row) return;
  const entry = receiptEntry.safeParse(row.entry);
  if (row.kind !== 'receipt' || row.revision !== 1 || !entry.success)
    conflict();
  const completed = await ledgerHead(
    q,
    reviewKey(tenant, actor, entry.data.id),
  );
  const state = completed?.entry as State | undefined;
  const start = state?.proposal?.start;
  const index = state?.proposal?.effects?.findIndex(
    (e) => effectKey(e) === key,
  );
  if (
    completed?.kind !== 'completed' ||
    state?.status !== 'completed' ||
    state.id !== entry.data.id ||
    state.revision !== completed.revision ||
    start?.actorId !== actor.id ||
    start.tenantId !== tenant ||
    start.profileId !== p.start.profileId ||
    start.flowId !== p.start.flowId ||
    start.revision !== entry.data.revision ||
    start.revision > p.start.revision ||
    start.sequence > p.start.sequence ||
    start.eventId !== entry.data.eventId ||
    index === undefined ||
    index < 0 ||
    state.receipts?.[index] !== entry.data.receipt
  )
    conflict();
  await authorizeReplay(q, target, effect);
  return { key, id: state.id, revision: state.revision };
}

async function validateBatch(
  q: QueryAdapter,
  actor: Actor,
  tenant: string,
  p: Proposal,
  target: EditorTarget,
  recover = false,
) {
  const live = await liveProposal(q, actor, tenant, p);
  const skipped: NonNullable<State['skipped']> = [];
  const remaining: number[] = [];
  const seen = new Set<string>();
  const operations = new Map<string, EditorEffect>();
  let advance: Parameters<Args[4]>[0]['tick'];
  for (const [index, effect] of p.effects.entries()) {
    const key = effectKey(effect);
    if (seen.has(key)) conflict();
    seen.add(key);
    if (recover) {
      if (
        effect.userId !== actor.id ||
        effect.tenantId !== tenant ||
        effect.profileId !== p.start.profileId
      )
        deny();
      const completed = await completedEffect(
        q,
        actor,
        tenant,
        p,
        target,
        key,
        effect,
      );
      if (completed) {
        skipped.push(completed);
        continue;
      }
    }
    const result = await runReviewedStep(
      p.start,
      { effect, confirmedBy: actor.id },
      async () => live,
      () => target.reload(q, effect),
      async ({ key, effect: current, tick }) => {
        if (key !== effectKey(effect)) conflict();
        operations.set(key, current);
        advance = tick;
        return key;
      },
    );
    if (!result) deny();
    remaining.push(index);
  }
  if (!operations.size) conflict();
  return { operations, advance, skipped, remaining };
}
// Proposal data is server-generated. Neither target payload nor permissions
// are accepted by the HTTP command. A changed answer supersedes old consent.
export async function proposeReviewed(
  db: DatabaseManager,
  actor: Actor,
  tenant: string,
  p: Proposal,
  target: EditorTarget,
  prior?: { id: string; revision: number },
) {
  return editorTransaction(db, actor, tenant, async (q) => {
    const { skipped, remaining } = await validateBatch(
      q,
      actor,
      tenant,
      p,
      target,
      true,
    );
    const id = prior?.id ?? randomUUID(),
      stream = reviewKey(tenant, actor, id);
    if (prior) {
      const old = await ledgerHead(q, stream);
      if (
        !old ||
        old.revision !== prior.revision ||
        !['proposed', 'confirmed'].includes(old.kind)
      )
        conflict();
      const previous = (old.entry as State).proposal.start;
      const { revision, sequence, ...binding } = previous;
      const {
        revision: nextRevision,
        sequence: nextSequence,
        ...nextBinding
      } = p.start;
      if (
        !isDeepStrictEqual(binding, nextBinding) ||
        (!isDeepStrictEqual(previous, p.start) &&
          (binding.cursor ||
            nextSequence <= sequence ||
            nextRevision <= revision))
      )
        conflict();
    }
    const state: State = {
      id,
      revision: (prior?.revision ?? 0) + 1,
      status: 'proposed',
      proposal: { ...p, effects: remaining.map((index) => p.effects[index]) },
      ...(skipped.length ? { skipped, remaining } : {}),
      receipts: [],
    };
    await recordEditorRevision(q, stream, state.revision, state.status, state);
    return editorResult.parse(state);
  });
}
export async function transactReviewed(
  db: DatabaseManager,
  actor: Actor,
  tenant: string,
  input: z.infer<typeof editorCommand>,
  target: EditorTarget,
) {
  const { id, revision, action } = editorCommand.parse(input);
  return editorTransaction(db, actor, tenant, async (q) => {
    const stream = reviewKey(tenant, actor, id);
    const row = await ledgerHead(q, stream);
    if (!row) deny();
    const state = row.entry as State;
    const p = state.proposal,
      s = p.start;
    if (
      row.kind === 'completed' &&
      action === 'execute' &&
      revision === row.revision - 1
    ) {
      await liveProposalForReplay(q, actor, tenant, p, target);
      return editorResult.parse(state);
    }
    if (
      row.revision !== revision ||
      !['confirmed', 'proposed'].includes(row.kind)
    )
      conflict();
    if (action === 'cancel') state.status = 'cancelled';
    else {
      if (
        action === 'confirm'
          ? row.kind !== 'proposed'
          : row.kind !== 'confirmed' || state.confirmedBy !== actor.id
      )
        conflict();
      await fenceFlow(q, actor.id, 'profile:' + s.profileId);
      await fenceFlow(q, actor.id, s.flowId);
      const { operations, advance } = await validateBatch(
        q,
        actor,
        tenant,
        p,
        target,
      );
      for (const key of operations.keys()) {
        if (await ledgerHead(q, hash('receipt', key))) conflict();
      }
      if (action === 'confirm') {
        state.confirmedBy = actor.id;
        state.status = 'confirmed';
      } else {
        for (const [key, effect] of operations) {
          const receiptKey = hash('receipt', key);
          const receipt = await target.apply(q, key, effect);
          if (!receipt?.trim() || state.receipts.includes(receipt)) conflict();
          await recordEditorRevision(q, receiptKey, 1, 'receipt', {
            receipt,
            id,
            revision: s.revision,
            eventId: s.eventId,
          });
          state.receipts.push(receipt);
        }
        if (advance && s.cursor) {
          const cursor = s.cursor;
          await recordEditorRevision(
            q,
            hash(
              'cursor',
              tenant,
              actor.id,
              s.profileId,
              s.flowId,
              s.revision,
              cursor.id,
            ),
            advance.revision,
            'cursor',
            {
              id: cursor.id,
              revision: advance.revision,
              at: advance.next?.at ?? null,
            },
          );
        }
        state.status = 'completed';
      }
    }
    state.revision++;
    await recordEditorRevision(q, stream, state.revision, state.status, state);
    return editorResult.parse(state);
  });
}
async function liveProposalForReplay(
  q: QueryAdapter,
  actor: Actor,
  tenant: string,
  p: Proposal,
  target: EditorTarget,
) {
  const { cursor: _, ...start } = p.start;
  await liveProposal(q, actor, tenant, { ...p, start, schedule: undefined });
  for (const effect of p.effects) await authorizeReplay(q, target, effect);
}

async function authorizeReplay(
  q: QueryAdapter,
  target: EditorTarget,
  effect: EditorEffect,
) {
  if (target.canReplay) {
    if (!(await target.canReplay(q, effect))) deny();
    return;
  }
  const current = await target.reload(q, effect);
  if (!current) deny();
  const a = current.access;
  if (
    !a?.actor ||
    !a.profile ||
    !a.field ||
    !a.service ||
    !a.row ||
    !a.source ||
    !(a.expiresAt > Date.now()) ||
    !isDeepStrictEqual(current.effect, effect)
  )
    deny();
}
