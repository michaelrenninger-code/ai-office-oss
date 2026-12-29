import { retireMailApproval } from './mail-local-decisions.js';
import {
  readSenderDraft,
  saveSenderDraft,
  senderDraftKey,
} from './mail-review-draft.js';
import { reviewSelection } from './mail-review-selection.js';
import {
  prepareWriteReview,
  requirePreferenceReview,
  preferenceImpact,
} from './office-preference-review.js';
import type { UserPreferencesService } from '@nocobase/app-plugin-users/server';
import {
  executeIdempotentMutation,
  ApiError,
} from '@nocobase/app-server/router';
import {
  isUniqueConstraintViolation,
  type DatabaseConnection,
  type DatabaseManager,
} from '@nocobase/db';
import type { Knex } from 'knex';
import { z } from 'zod';
import { requireCapability, type Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const values = z.record(z.string(), z.string());
export const officePreferenceWriteInput = z.strictObject({
  expectedUserId: z.string().min(1),
  key: z.string().min(1),
  expected: values.nullable(),
  expectedEntry: values.optional(),
  reviewedImpact: preferenceImpact.shape.stamp.optional(),
  value: values,
});
export const officePreferenceWriteResult = z.strictObject({
  key: z.string(),
  saved: z.literal(true),
});

type Input = z.infer<typeof officePreferenceWriteInput>;

// OfficeDesk uses lower-case UUIDs and the built-in personal profile.
const profile = '(?:personal|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})';
const topic = '[1-8]\\.[01]';
const profileKey = new RegExp(
  '^office\\.r14\\.' +
    profile +
    '\\.(' +
    topic +
    '(?:\\.[0-9a-f]{12})?|archive\\.' +
    topic +
    '|knowledge|preview)$',
  'u',
);
const agentKey = /^(?:archive\.)?1\.0(?:\.|$)/u;

const exampleMetadata =
  /^office\.example\.[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const exampleProfile =
  /^office\.r14\.[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.sample$/u;

function personalPreference({ key, expected, value }: Input) {
  // This personal selection is an inert review draft, never an authorization
  // or a provider rule. Store only opaque sender IDs, never addresses or mail.
  if (senderDraftKey.test(key)) {
    if (!reviewSelection.safeParse(value).success)
      throw new CrmError('forbidden', 403);
    return true;
  }
  const pointer = key === 'office.r14.default' || key === 'office.r14.mail7';
  if (pointer || exampleMetadata.test(key) || exampleProfile.test(key)) {
    if (
      expected !== null ||
      (pointer &&
        (Object.keys(value).length !== 1 ||
          !z.uuid().safeParse(value.profile).success))
    )
      throw new CrmError('forbidden', 403);
    return false;
  }
  if (key === 'office.r14.personal') return true;
  const match = profileKey.exec(key);
  const entry = match?.[1];
  if (!entry || match[0] !== key || agentKey.test(entry))
    throw new CrmError('forbidden', 403);
  return entry === '3.0';
}

// Archiving a slot changes both its visibility and the policy in use.
// Derive the target from the exact single addition, never from a caller-supplied path.
function archiveTarget(input: Input) {
  if (!input.key.includes('.archive.')) {
    if (input.expectedEntry !== undefined) throw new CrmError('forbidden', 403);
    return;
  }
  const previous = input.expected ?? {};
  const added = Object.keys(input.value).filter(
    (k) => !Object.hasOwn(previous, k),
  );
  if (Object.entries(previous).some(([k, v]) => input.value[k] !== v))
    preferenceConflict();
  if (!added.length && !Object.keys(input.value).length && !input.expectedEntry)
    return;
  const [slot] = added;
  if (
    added.length !== 1 ||
    !slot ||
    !/^[a-f0-9]{12}$/u.test(slot) ||
    input.value[slot] !== '1' ||
    !input.expectedEntry
  )
    preferenceConflict();
  return input.key.replace('.archive.', '.') + '.' + slot;
}

function sameValues(stored: unknown, expected: NonNullable<Input['expected']>) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored))
    return false;
  const entries = Object.entries(stored);
  return (
    entries.length === Object.keys(expected).length &&
    entries.every(
      ([key, value]) => Object.hasOwn(expected, key) && expected[key] === value,
    )
  );
}

function preferenceConflict(): never {
  throw new ApiError({
    status: 'ABORTED',
    domain: 'crm',
    reason: 'OFFICE_PREFERENCE_CONFLICT',
    message: 'The Office setting has changed. Read it again before saving.',
  });
}

async function lockRows(
  connection: DatabaseConnection,
  ...selections: {
    compile(): { sql: string; parameters: readonly unknown[] };
  }[]
) {
  // The receipt INSERT already holds SQLite's write lock. For PostgreSQL
  // and MySQL, lock the person (including concurrent creates and quota),
  // the session and any existing preference before the transaction's reads.
  if (connection.dialect === 'sqlite') return;
  const client = await connection.client<Knex>();
  for (const selection of selections) {
    const { sql, parameters } = selection.compile();
    await client.raw(sql + ' for update', [...parameters] as Knex.RawBinding[]);
  }
}

export async function writeOfficePreference({
  database,
  preferences,
  actor,
  sessionId,
  input,
  key,
  verifySession,
}: {
  database: DatabaseManager;
  preferences: UserPreferencesService;
  actor: Actor;
  sessionId: string;
  input: Input;
  key: string;
  verifySession: () => Promise<unknown>;
}) {
  const personal = personalPreference(input);
  const target = archiveTarget(input);
  const isCurrentGrant = personal
    ? undefined
    : await bindGrants(database.query(), actor.id);
  const authorize = async () => {
    await verifySession();
    if (personal) return;
    await requireCapability(actor, 'manage', 'settings');
    if (
      !(await actor.scope.can({
        resource: { type: 'settings', id: 'crm' },
        action: 'manage',
      }))
    )
      throw new CrmError('forbidden', 403);
    await isCurrentGrant?.(database.query());
  };
  // Native authorization can acquire a separate SQLite connection.
  // Resolve it before the write lock. Re-read the case links inside the receipt.
  const readImpact =
    !personal && (target || input.expected !== null)
      ? await prepareWriteReview(database.query(), actor, target ?? input.key)
      : undefined;
  return executeIdempotentMutation({
    key,
    principal: actor.id,
    operation: 'officePreferences.write',
    connection: database.connection(),
    input,
    authorize,
    // The receipt acknowledges the original write, including after a later
    // edit. Replay exposes no preference value and changes no state.
    authorizeReplay: authorize,
    execute: async (transaction) => {
      const q = transaction.query;
      const owner = q
        .selectFrom('user')
        .select('id')
        .where('id', '=', actor.id)
        .where('disabledAt', 'is', null)
        .where('deletedAt', 'is', null);
      const session = q
        .selectFrom('session')
        .select('id')
        .where('id', '=', sessionId)
        .where('userId', '=', actor.id);
      const current = q
        .selectFrom('userPreferences')
        .select('value')
        .where('userId', '=', actor.id)
        .where('key', '=', input.key);
      await lockRows(transaction, owner, session, current);
      const liveSession = () =>
        session.where('expiresAt', '>', new Date()).executeTakeFirst();
      if (!(await owner.executeTakeFirst()) || !(await liveSession()))
        throw new CrmError('unauthorized', 401);
      await isCurrentGrant?.(q);
      const row = await current.executeTakeFirst();
      const sender = senderDraftKey.test(input.key);
      const storedValue = sender
        ? await readSenderDraft(q, actor.id, input.key)
        : jsonValue(row?.value);
      if (
        input.expected === null
          ? row !== undefined
          : !row || !sameValues(storedValue, input.expected)
      )
        preferenceConflict();
      if (target && input.expectedEntry) {
        const source = q
          .selectFrom('userPreferences')
          .select('value')
          .where('userId', '=', actor.id)
          .where('key', '=', target);
        await lockRows(transaction, source);
        const stored = await source.executeTakeFirst();
        if (
          !stored ||
          !sameValues(jsonValue(stored.value), input.expectedEntry)
        )
          preferenceConflict();
      }
      if (readImpact)
        requirePreferenceReview(await readImpact(q), input.reviewedImpact);
      try {
        if (sender) {
          await saveSenderDraft(
            transaction,
            preferences,
            actor.id,
            input.key,
            input.value,
            jsonValue(row?.value),
          );
          await retireMailApproval(q, actor.id, input.key, input.value);
        } else
          await preferences.set(actor.id, input.key, input.value, transaction);
      } catch (error) {
        if (
          input.expected === null &&
          (isUniqueConstraintViolation(error) ||
            (error instanceof Error &&
              isUniqueConstraintViolation(error.cause)))
        )
          preferenceConflict();
        throw error;
      }
      if (
        !sameValues(
          sender
            ? await readSenderDraft(q, actor.id, input.key)
            : await preferences.get(actor.id, input.key, transaction),
          input.value,
        )
      )
        preferenceConflict();
      if (!(await liveSession())) throw new CrmError('unauthorized', 401);
      await isCurrentGrant?.(q);
      return { key: input.key, saved: true as const };
    },
  }).catch((error: unknown) => {
    const code = error instanceof Error && 'code' in error ? error.code : '';
    if (
      [
        '40001',
        '40P01',
        'ER_LOCK_DEADLOCK',
        'SQLITE_BUSY',
        'SQLITE_BUSY_SNAPSHOT',
      ].includes(String(code))
    )
      preferenceConflict();
    throw error;
  });
}
