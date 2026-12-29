import { createHash } from 'node:crypto';
import { ApiError } from '@nocobase/app-server/router';
import { z } from 'zod';
import type { QueryAdapter } from '@nocobase/db';
import type { Actor } from './authorization.js';
import {
  preparePreferenceImpact,
  inspectPreferenceImpact,
} from './office-preference-impact.js';

export const preferenceImpact = z.strictObject({
  coverage: z.enum(['unknown', 'partial', 'complete']),
  items: z
    .array(z.strictObject({ id: z.string().min(1), title: z.string().min(1) }))
    .max(20),
  stamp: z.string().regex(/^[a-f0-9]{64}$/u),
});
function policySetting(key: string) {
  return /^office\.r14\.[0-9a-f-]{36}\.(?:archive\.)?(?:2\.[01]|3\.0|5\.0|7\.[01])(?:\.|$)/u.test(
    key,
  );
}
export async function preferenceReview(
  q: QueryAdapter,
  actor: Actor,
  key: string,
) {
  if (!policySetting(key)) return undefined;
  return stampReview(actor, key, await inspectPreferenceImpact(q, actor, key));
}
export async function prepareWriteReview(
  q: QueryAdapter,
  actor: Actor,
  key: string,
) {
  if (!policySetting(key)) return undefined;
  const read = await preparePreferenceImpact(q, actor, key);
  return async (tx: QueryAdapter) => stampReview(actor, key, await read(tx));
}
function stampReview(
  actor: Actor,
  key: string,
  { coverage, items }: Awaited<ReturnType<typeof inspectPreferenceImpact>>,
) {
  const stamp = createHash('sha256')
    .update(JSON.stringify([actor.id, key, coverage, items]))
    .digest('hex');
  return preferenceImpact.parse({ coverage, items, stamp });
}

export function requirePreferenceReview(
  current: z.infer<typeof preferenceImpact> | undefined,
  reviewed?: string,
) {
  if (!reviewed && !current?.items.length) return;
  if (current && reviewed === current.stamp) return;
  throw new ApiError({
    status: 'ABORTED',
    domain: 'crm',
    reason: 'OFFICE_PREFERENCE_IMPACT_CHANGED',
    message: 'Review the affected open cases before saving this setting.',
  });
}
