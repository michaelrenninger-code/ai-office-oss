import { mutationDigest } from '@nocobase/app-server/router';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { appendLedger } from './office-editor-store.js';
import { jsonValue } from './values.js';

const fields = z.object({
  Name: z.string().optional(),
  Aufgabe: z.string().optional(),
  Anweisung: z.string().optional(),
});
export const officeAgentHistoryVersion = z.strictObject({
  revision: z.number().int().positive(),
  stamp: z.string().regex(/^[a-f0-9]{64}$/u),
  value: fields,
});

type HistoryVersion = z.infer<typeof officeAgentHistoryVersion>;
const historyKind = 'agentVersion';
const historyPrefix = (owner: string, profileId: string) =>
  mutationDigest(['officeAgents.history', owner, profileId]).slice(0, 51) + ':';

export async function recordAgentVersion(
  q: QueryAdapter,
  owner: string,
  profileId: string,
  before: {
    slot: string;
    revision: number;
    stamp: string;
    value: Record<string, string>;
  },
) {
  // History is a recovery source for content only. Credentials, identifiers,
  // permissions and provider bindings have no place in a restorable copy.
  await appendLedger(
    q,
    historyPrefix(owner, profileId) + before.slot,
    before.revision,
    historyKind,
    { stamp: before.stamp, value: fields.parse(before.value) },
  );
}

export async function readAgentHistory(
  q: QueryAdapter,
  owner: string,
  profileId: string,
  slot?: string,
) {
  const prefix = historyPrefix(owner, profileId);
  let rows = q
    .selectFrom('officeEditorLedger')
    .select(['stream', 'revision', 'entry'])
    .where('kind', '=', historyKind);
  rows = slot
    ? rows.where('stream', '=', prefix + slot)
    : rows.where('stream', 'like', prefix + '%');
  const history = new Map<string, HistoryVersion[]>();
  for (const row of await rows.orderBy('revision', 'desc').execute()) {
    const id = String(row.stream).slice(prefix.length);
    const entry = jsonValue(row.entry);
    if (!entry || typeof entry !== 'object') continue;
    const parsed = officeAgentHistoryVersion.safeParse({
      ...entry,
      revision: Number(row.revision),
    });
    if (!parsed.success) continue;
    const versions = history.get(id) ?? [];
    versions.push(parsed.data);
    history.set(id, versions);
  }
  return history;
}

export const restoredAgentDraft = fields
  .extend({ Modell: z.string().optional() })
  .strict();
