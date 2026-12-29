import { createHash } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { jsonValue } from './values.js';

const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const preference =
  /^(office\.r14\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.)[\w.-]{1,140}$/u;
export const preferenceImpactProfile = (key: string) =>
  preference.exec(key)?.[2];
const fields = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,63}$/u);
const revision = z.number().int().positive();
const selection = z.enum(['marked', 'fixed', 'dynamic']);
const binding = z.strictObject({
  ownerId: z.string().min(1),
  mandateId: digest,
  profileId: z.uuid(),
  runId: digest,
  flowId: z.uuid(),
  revision,
  sequence: revision,
  start: z.enum(['manual', 'dialog']),
  startView: z.number().int().min(1).max(20),
  goals: z
    .array(z.enum(['O1', 'O2', 'O3', 'O4', 'O5', 'O6']))
    .min(1)
    .max(6),
  selectionMode: selection,
  context: z.strictObject({
    entity: z.enum(['companies', 'contacts']),
    id: z.uuid(),
  }),
  targetIds: z.array(z.uuid()).min(1).max(100),
  fields: z.array(fields).min(1).max(16),
});
export type ManualImpactBinding = z.infer<typeof binding>;
const link = z.strictObject({
  key: z.string(),
  ownerId: z.string(),
  runId: digest,
});
const bindingKind = 'manual-impact-binding';
const linkKind = 'manual-impact-link';

// Non-hex prefixes keep the index separate from existing journal streams.
// Owner and exact key share a primary-key range, with one entry per run.
// Full IDs and exact keys are checked again on read.
function linkPrefix(ownerId: string, key: string) {
  const part = createHash('sha256')
    .update(JSON.stringify([ownerId, key]))
    .digest('hex');
  return 'p' + part.slice(0, 31);
}
const bindingStream = (runId: string) => 'm' + runId.slice(0, 63);
const linkStream = (prefix: string, runId: string) =>
  prefix + runId.slice(0, 32);

export async function recordManualImpact(
  q: QueryAdapter,
  input: ManualImpactBinding,
  observedKeys: ReadonlySet<string>,
) {
  const value = binding.parse(input);
  const keys = [...observedKeys].filter(
    (key) => preferenceImpactProfile(key) === value.profileId,
  );
  if (!keys.length) return;
  await appendLedger(q, bindingStream(value.runId), 1, bindingKind, value);
  for (const key of keys) {
    await appendLedger(
      q,
      linkStream(linkPrefix(value.ownerId, key), value.runId),
      1,
      linkKind,
      { key, ownerId: value.ownerId, runId: value.runId },
    );
  }
}

export async function manualImpactLinks(
  q: QueryAdapter,
  ownerId: string,
  key: string,
) {
  const profileId = preferenceImpactProfile(key);
  if (!profileId) return [];
  const prefix = linkPrefix(ownerId, key);
  const rows = await q
    .selectFrom('officeEditorLedger')
    .select(['stream', 'entry'])
    .where('stream', '>=', prefix)
    .where('stream', '<', prefix + 'g')
    .where('kind', '=', linkKind)
    .where('revision', '=', 1)
    .orderBy('stream')
    .limit(80)
    .execute();
  const candidates = [];
  for (const row of rows) {
    const found = link.safeParse(jsonValue(row.entry));
    if (
      !found.success ||
      found.data.ownerId !== ownerId ||
      found.data.key !== key ||
      row.stream !== linkStream(prefix, found.data.runId)
    )
      continue;
    const { runId } = found.data;
    const stored = await ledgerHead(q, bindingStream(runId));
    if (stored?.kind !== bindingKind || stored.revision !== 1) continue;
    const parsed = binding.safeParse(stored.entry);
    if (
      parsed.success &&
      parsed.data.runId === runId &&
      parsed.data.ownerId === ownerId &&
      parsed.data.profileId === profileId
    )
      candidates.push(parsed.data);
  }
  return candidates;
}
