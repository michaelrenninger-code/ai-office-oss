import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import { catalog, conflict, deny, digest } from './c-profile.js';
import { planPrivateTransfer, selection } from './mail-private-transfer.js';
type Session = Parameters<typeof planPrivateTransfer>[0];
type Flow = Awaited<ReturnType<typeof planPrivateTransfer>>;
const user = { expectedUserId: z.string().min(1).max(160) };
const confirm = { ...user, runId: z.uuid(), confirm: z.literal(true) };
export const transferInput = z.discriminatedUnion('action', [
  z.strictObject({ ...user, action: z.literal('sources') }),
  z.strictObject({
    ...user,
    action: z.literal('preview'),
    selection,
    files: z
      .array(
        z.strictObject({
          name: z
            .string()
            .min(5)
            .max(256)
            .regex(/^[^/\\\p{Cc}]+\.eml$/iu),
          base64: z.base64().min(4),
        }),
      )
      .min(1)
      .max(500),
  }),
  z.strictObject({
    ...confirm,
    action: z.literal('approveB'),
    b: z.hash('sha256'),
  }),
  z.strictObject({
    ...confirm,
    action: z.literal('approveC'),
    c: z.hash('sha256'),
  }),
]);
type Input = z.infer<typeof transferInput>;
type Entry = {
  binding: string;
  flow: Flow;
  receipts: Map<string, { fingerprint: string; value: unknown }>;
};
type Registry = {
  root: string;
  plans: Map<string, Entry>;
  timer: Map<string, NodeJS.Timeout>;
  pending: Map<string, { fingerprint: string; done: Promise<unknown> }>;
};
const registries = new WeakMap<DatabaseManager, Registry>();
// No default filesystem target. Provisioned only by an isolated test application.
export function bindPrivateArchive(db: DatabaseManager, root: string) {
  if (!root || registries.has(db) || db.connection().dialect !== 'sqlite')
    deny();
  const registry: Registry = {
    root,
    plans: new Map(),
    timer: new Map(),
    pending: new Map(),
  };
  registries.set(db, registry);
  return () => {
    for (const handle of registry.timer.values()) clearTimeout(handle);
    registry.timer.clear();
    registry.plans.clear();
    registry.pending.clear();
    if (registries.get(db) === registry) registries.delete(db);
  };
}
// Approvals can span requests. Never retain the first HTTP cookie or actor.
const active = new AsyncLocalStorage<Session>();
const live = async () => {
  const resolve = active.getStore();
  if (!resolve) deny();
  return resolve();
};
export async function privateArchiveCommand(
  db: DatabaseManager,
  session: Session,
  key: string,
  input: Input,
) {
  const registry = registries.get(db);
  if (!registry || !z.uuid().safeParse(key).success) deny();
  const ctx = await session();
  if (input.expectedUserId !== ctx.actor.id || !ctx.sessionId) deny();
  const binding = digest(ctx.actor.id, ctx.sessionId);
  const op = digest(binding, key);
  const fingerprint = digest(input);
  const { plans, root, timer, pending } = registry;
  const execute = () =>
    active.run(session, async () => {
      if (input.action === 'sources') {
        const { result } = await catalog(ctx);
        return {
          profiles: result.profiles
            .filter(
              (p) =>
                p.personalOnly &&
                !p.draft &&
                result.writeScopes?.includes(p.scope),
            )
            .map((p) => ({
              id: p.id,
              name: p.name,
              revision: p.revision,
              accounts: result.accounts
                .filter((a) => !a.team && p.accounts.includes(a.id))
                .map((a) => ({ id: a.id, address: a.name })),
            }))
            .filter((p) => p.accounts.length),
        };
      }
      for (const record of plans.values()) {
        const receipt = record.receipts.get(op);
        if (receipt) {
          if (receipt.fingerprint !== fingerprint) conflict();
          await record.flow.recheck();
          return receipt.value;
        }
      }
      if (input.action === 'preview') {
        const items = input.files.map((f) => ({
          source: input.selection.source,
          locator: f.name,
          folder: input.selection.folder,
          direction: input.selection.direction,
          raw: Buffer.from(f.base64, 'base64'),
        }));
        if (items.reduce((n, item) => n + item.raw.length, 0) > 512 * 1024)
          deny();
        const flow = await planPrivateTransfer(
          live,
          root,
          input.selection,
          items,
        );
        if (plans.size >= 32 || registries.get(db) !== registry) conflict();
        const { preview, b } = flow;
        const { runId } = preview;
        const value = { preview, b, runId };
        plans.set(runId, {
          flow,
          binding,
          receipts: new Map([[op, { fingerprint, value }]]),
        });
        timer.set(
          runId,
          active.exit(() =>
            setTimeout(
              () => {
                plans.delete(runId);
                timer.delete(runId);
              },
              10 * 60 * 1000,
            ).unref(),
          ),
        );
        return value;
      }
      const record = plans.get(input.runId);
      if (!record || record.binding !== binding) deny();
      const value =
        input.action === 'approveB'
          ? await record.flow.approveB(input.b, input.confirm)
          : await record.flow.approveC(input.c, input.confirm);
      record.receipts.set(op, { fingerprint, value });
      return value;
    });
  if (input.action === 'sources') return execute();
  const running = pending.get(op);
  if (running) {
    if (running.fingerprint !== fingerprint) conflict();
    await running.done;
    const after = await session();
    if (after.actor.id !== ctx.actor.id || after.sessionId !== ctx.sessionId)
      deny();
    return execute();
  }
  if (pending.size >= 32) conflict();
  const done = execute();
  pending.set(op, { fingerprint, done });
  try {
    return await done;
  } finally {
    pending.delete(op);
  }
}
