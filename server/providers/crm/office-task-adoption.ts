import { createHash, randomUUID } from 'node:crypto';
import {
  isUniqueConstraintViolation,
  type DatabaseManager,
  type QueryAdapter,
  type Row,
} from '@nocobase/db';
import { setTimeout } from 'node:timers/promises';
import { z } from 'zod';
import {
  assertFields,
  compileFilter,
  conditions,
  type Actor,
} from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { CrmError, toText } from './schema.js';

const importedId = z
  .string()
  .max(36)
  .regex(/^hv15-\S+$/);
export const taskAdoptionRequest = z.strictObject({ taskId: importedId });
export const taskAdoptionResult = z.strictObject({
  taskId: importedId,
  ownerId: z.string(),
  name: z.string(),
  dueAt: z.string(),
  updatedAt: z.string(),
  active: z.boolean(),
});
export const taskAdoptionPreview = taskAdoptionResult.extend({
  token: z.uuid(),
});

export const taskAdoptionCommand = z.strictObject({
  taskId: importedId,
  token: z.uuid(),
  action: z.enum(['activate', 'revoke']),
  confirmed: z.literal(true),
});
const challengeLifetime = 10 * 60 * 1000;
const receipt = z.strictObject({
  binding: z.string().length(64),
  challenge: z.string().length(64).optional(),
  expiresAt: z.number().optional(),
  confirmation: z.string().length(64).optional(),
  generation: z.number().int().positive().optional(),
});
const hash = (...values: unknown[]) =>
  createHash('sha256').update(JSON.stringify(values)).digest('hex');
function deny(): never {
  throw new CrmError('forbidden', 403);
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}

// The primary key elects one winner across database connections. Resolve live
// rights again before reading its receipt or trying a fresh ledger revision.
async function writeAdoption<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await write();
    } catch (error) {
      const code =
        error instanceof Error && 'code' in error ? String(error.code) : '';
      if (
        !isUniqueConstraintViolation(error) &&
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

function streamFor(ownerId: string, taskId: string) {
  return hash('office.task-adoption.v2', ownerId, taskId);
}

// Resolve live permissions before opening SQLite's single-connection transaction.
// Use a fresh request actor (or crmActor for the recipient), never cached decisions.
async function inspect<T>(
  db: DatabaseManager,
  actor: Actor,
  taskId: string,
  run: (
    q: QueryAdapter,
    stream: string,
    task: TaskSnapshot,
    binding: string,
  ) => Promise<T>,
) {
  if (
    !actor.id ||
    actor.origin ||
    actor.via ||
    actor.quiet ||
    actor.decisions ||
    !importedId.safeParse(taskId).success
  )
    deny();
  const grants = await grantSnapshot(db.query(), actor.id);
  const read = await conditions(actor, 'tasks', 'read');
  const update = await conditions(actor, 'tasks', 'update');
  assertFields(
    {
      id: true,
      name: true,
      ownerId: true,
      status: true,
      dueAt: true,
      updatedAt: true,
      completedAt: true,
    },
    read,
  );
  assertFields({ dueAt: true }, update);
  return db.transaction(async ({ query: q }) => {
    if (grants !== (await grantSnapshot(q, actor.id))) conflict();
    const readTask = () =>
      q
        .selectFrom('crmTasks')
        .select([
          'id',
          'ownerId',
          'name',
          'status',
          'dueAt',
          'updatedAt',
          'completedAt',
        ])
        .where('id', '=', taskId)
        .where((eb) => compileFilter(eb, read.scope))
        .where((eb) => compileFilter(eb, update.scope))
        .executeTakeFirst();
    const row = await readTask();
    if (!row || row.id !== taskId || row.ownerId !== actor.id) deny();
    const task = snapshot(row);
    if (
      row.status !== 'open' ||
      row.completedAt != null ||
      !Number.isFinite(Date.parse(task.dueAt)) ||
      !Number.isFinite(Date.parse(task.updatedAt))
    )
      conflict();
    const binding = hash(task, grants);
    const result = await run(q, streamFor(actor.id, taskId), task, binding);
    const live = await readTask();
    if (
      !live ||
      live.status !== 'open' ||
      live.completedAt != null ||
      hash(snapshot(live), await grantSnapshot(q, actor.id)) !== binding
    )
      conflict();
    return result;
  });
}

function snapshot(row: Row) {
  return {
    taskId: toText(row.id),
    ownerId: toText(row.ownerId),
    name: toText(row.name),
    dueAt: toText(row.dueAt),
    updatedAt: toText(row.updatedAt),
  };
}
type TaskSnapshot = ReturnType<typeof snapshot>;

// Only the digest of a short-lived challenge is stored. Refreshing a
// review keeps the current adoption and its deferred reminder generation.
export async function previewTaskAdoption(
  db: DatabaseManager,
  actor: Actor,
  taskId: string,
) {
  return writeAdoption(() =>
    inspect(db, actor, taskId, async (q, stream, task, binding) => {
      const head = await ledgerHead(q, stream);
      const previous = receipt.safeParse(head?.entry);
      const current =
        previous.success && previous.data.binding === binding
          ? previous.data
          : undefined;
      const generation =
        head?.kind === 'active' ? current?.generation : undefined;
      const active = generation !== undefined;
      const token = randomUUID();
      await appendLedger(
        q,
        stream,
        (head?.revision ?? 0) + 1,
        active ? 'active' : 'preview',
        {
          binding,
          challenge: hash(token),
          expiresAt: Date.now() + challengeLifetime,
          generation,
          confirmation: active ? current?.confirmation : undefined,
        },
      );
      return { ...task, token, active };
    }),
  );
}

export async function changeTaskAdoption(
  db: DatabaseManager,
  actor: Actor,
  input: unknown,
) {
  const parsed = taskAdoptionCommand.safeParse(input);
  if (!parsed.success) throw new CrmError('invalidInput');
  const { taskId, token, action } = parsed.data;
  return writeAdoption(() =>
    inspect(db, actor, taskId, async (q, stream, task, binding) => {
      const head = await ledgerHead(q, stream);
      const current = receipt.safeParse(head?.entry);
      if (!head || !current.success || current.data.binding !== binding)
        conflict();

      const active = action === 'activate';
      const target = active ? 'active' : 'revoked';
      const confirmation = hash(action, token);
      if (head.kind === target && current.data.confirmation === confirmation)
        return { ...task, active };
      if (
        head.kind !== (active ? 'preview' : 'active') ||
        current.data.challenge !== hash(token) ||
        !current.data.expiresAt ||
        current.data.expiresAt <= Date.now()
      )
        conflict();
      const revision = head.revision + 1;
      await appendLedger(q, stream, revision, target, {
        binding,
        confirmation,
        generation: active ? revision : undefined,
      });
      return { ...task, active };
    }),
  );
}

// The generation can fence a previously deferred reminder without granting
// any permissions. The live scheduler additionally checks the full grants.
export async function taskAdoptionGeneration(
  q: QueryAdapter,
  recipientId: string,
  taskId: string,
): Promise<number | undefined> {
  const head = await ledgerHead(q, streamFor(recipientId, taskId));
  const current = receipt.safeParse(head?.entry);
  return head?.kind === 'active' && current.success
    ? current.data.generation
    : undefined;
}

export async function activeTaskAdoption(
  db: DatabaseManager,
  recipient: Actor,
  scanned: Row,
): Promise<number | undefined> {
  if (
    scanned.ownerId !== recipient.id ||
    scanned.status !== 'open' ||
    scanned.completedAt != null ||
    typeof scanned.id !== 'string' ||
    !importedId.safeParse(scanned.id).success
  )
    return undefined;
  try {
    if (!(await taskAdoptionGeneration(db.query(), recipient.id, scanned.id)))
      return undefined;
    return await inspect(
      db,
      recipient,
      scanned.id,
      async (q, stream, task, binding) => {
        if (hash(snapshot(scanned)) !== hash(task)) return undefined;
        const head = await ledgerHead(q, stream);
        const current = receipt.safeParse(head?.entry);
        return head?.kind === 'active' &&
          current.success &&
          current.data.binding === binding
          ? current.data.generation
          : undefined;
      },
    );
  } catch {
    return undefined;
  }
}
