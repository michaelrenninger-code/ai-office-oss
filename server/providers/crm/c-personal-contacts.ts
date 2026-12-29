import { grantSnapshot } from './grant-snapshot.js';
import { mandateAccess } from './acquisition-access.js';
import { contactStorage, reserveContacts } from './office-contact-storage.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  catalog,
  conflict,
  deny,
  digest,
  saveProfile,
  type Context,
  type Scope,
} from './c-profile.js';
import { mailAddress } from './mail-target.js';
import type { PersonalContactPreview } from '../../../client/c-contract.js';

const row = z.strictObject({
  key: z.string().trim().max(160),
  name: z.string().trim().max(500),
  email: z.string().trim().max(500),
  contactType: z.string().max(80),
});
const selection = z.strictObject({
  profileId: z.uuid(),
  profileRevision: z.int().positive(),
  source: z
    .string()
    .regex(/^[^\p{Cc}]+$/u)
    .trim()
    .min(1)
    .max(160)
    .optional(),
  rows: z.array(row).min(1).max(100),
});
export const previewContacts = selection.extend({
  action: z.literal('previewContacts'),
});
export const confirmContacts = selection.extend({
  action: z.literal('confirmContacts'),
  proof: z.hash('sha256'),
  confirm: z.literal(true),
});
type Input = z.infer<typeof selection>;

export function personalTarget(scope: Scope, input: Input) {
  const p = scope.result.profiles.find((item) => item.id === input.profileId);
  if (
    !scope.result.canCreatePersonal ||
    !p?.personalOnly ||
    p.draft ||
    !scope.access.write.has(p.scope) ||
    (!input.source && input.rows.length !== 1)
  )
    deny();
  return p;
}

function comparisonName(name: string) {
  return name.trim().normalize('NFKC').toLowerCase();
}

function countsBy<T>(items: readonly T[], key: (item: T) => string) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const value = key(item);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

export async function inspectContacts(
  ctx: Context,
  scope: Scope,
  input: Input,
) {
  const p = personalTarget(scope, input);
  const grants = await grantSnapshot(ctx.q, ctx.actor.id);
  if (p.revision !== input.profileRevision) conflict();
  const readLinks = () =>
    ctx.q
      .selectFrom('officeContactProfiles')
      .select([
        'sourceKind',
        'sourceKey',
        'sourceDigest',
        'contactType',
        'contactId',
        'accountId',
        'messageId',
      ])
      .where('ownerId', '=', ctx.actor.id)
      .where('profileId', '=', p.id)
      .where('mandateId', '=', p.scope)
      .orderBy('contactId')
      .execute();
  const links = await readLinks();
  const ids = new Set(p.contacts);
  const people = scope.result.contacts.filter(
    (person) => ids.has(person.id) && person.scope === p.scope,
  );
  if (
    people.length !== p.contacts.length ||
    links.length !== people.length ||
    links.some(({ contactId }) => !ids.has(String(contactId))) ||
    new Set(links.map(({ contactId }) => contactId)).size !== links.length
  )
    conflict();
  const rows = input.rows.map((r) => {
    const email = mailAddress(r.email);
    const sourceKey = digest(
      ctx.actor.id,
      p.id,
      input.source ? 'list' : 'manual',
      input.source ?? '',
      input.source ? r.key : email,
    );
    const sourceDigest = digest(r.name, email, r.contactType);
    return { ...r, email, sourceKey, sourceDigest };
  });
  const sourceKeys = countsBy(rows, (item) => item.sourceKey);
  const emails = countsBy(rows, (item) => item.email);
  const names = countsBy(rows, (item) => comparisonName(item.name));
  const existingNames = new Set(people.map(({ name }) => comparisonName(name)));
  const existingEmails = new Map<string, typeof people>();
  for (const person of people) {
    const key = mailAddress(person.email);
    const matches = existingEmails.get(key);
    if (matches) matches.push(person);
    else existingEmails.set(key, [person]);
  }
  const receipts = new Map<string, (typeof links)[number]>();
  for (const link of links) {
    // Older contacts created from assigned mail have no CSV/manual receipt.
    if (link.sourceKey == null && link.sourceDigest == null) {
      if (link.sourceKind != null || !link.accountId || !link.messageId)
        conflict();
      continue;
    }
    if (
      !['manual', 'list'].includes(String(link.sourceKind)) ||
      link.accountId != null ||
      link.messageId != null ||
      typeof link.sourceKey !== 'string' ||
      typeof link.sourceDigest !== 'string' ||
      !z.hash('sha256').safeParse(link.sourceKey).success ||
      !z.hash('sha256').safeParse(link.sourceDigest).success ||
      receipts.has(link.sourceKey)
    )
      conflict();
    receipts.set(link.sourceKey, link);
  }
  const checks: PersonalContactPreview['checks'] = rows.map((r) => {
    if (
      !r.name ||
      r.name.length > 140 ||
      !r.key ||
      !r.email ||
      !z.email().safeParse(r.email).success ||
      /[\p{Cc}]/u.test(r.name + r.key) ||
      !p.labels.some(
        (l) => l.kind === 'contact' && l.active && l.id === r.contactType,
      )
    )
      return 'error';
    const name = comparisonName(r.name);
    if (sourceKeys.get(r.sourceKey) !== 1 || emails.get(r.email) !== 1)
      return 'unclear';
    const receipt = receipts.get(r.sourceKey);
    const matches = existingEmails.get(r.email) ?? [];
    if (receipt) {
      return receipt.sourceDigest === r.sourceDigest &&
        receipt.contactType === r.contactType &&
        matches.length === 1 &&
        matches[0].id === receipt.contactId &&
        matches[0].name === r.name
        ? 'identical'
        : 'unclear';
    }
    // A shared address or a name is not an identity. Never auto-merge.
    if (matches.length || names.get(name) !== 1 || existingNames.has(name))
      return 'unclear';
    return 'new';
  });
  const additions = rows.filter((_, index) => checks[index] === 'new');
  const storage =
    input.source && additions.length
      ? await contactStorage(ctx, p, additions)
      : undefined;
  if (JSON.stringify(await readLinks()) !== JSON.stringify(links)) conflict();
  if (people.length) {
    const currentPeople = await ctx.q
      .selectFrom('crmContacts')
      .select(['id', 'name', 'email'])
      .where(
        'id',
        'in',
        people.map(({ id }) => id),
      )
      .execute();
    const seen = new Map(currentPeople.map((person) => [person.id, person]));
    if (
      seen.size !== people.length ||
      people.some(({ id, name, email }) => {
        const person = seen.get(id);
        return (
          !person ||
          person.name !== name ||
          mailAddress(person.email) !== mailAddress(email)
        );
      })
    )
      conflict();
  }
  const currentAccess = await mandateAccess(ctx.q, ctx.actor);
  if (!currentAccess.write.has(p.scope)) deny();
  const current = await ctx.q
    .selectFrom('officeProfileData')
    .select('revision')
    .where('ownerId', '=', ctx.actor.id)
    .where('profileId', '=', p.id)
    .executeTakeFirst();
  if (
    !current ||
    Number(current.revision) !== p.revision ||
    grants !== (await grantSnapshot(ctx.q, ctx.actor.id))
  )
    conflict();
  const preview = {
    ...(storage && { storage: storage.view }),
    checks,
    proof: digest(
      'personal-contact-v1',
      ...(storage ? [storage.binding, storage.view.status] : []),
      p.id,
      p.scope,
      p.revision,
      rows,
      checks,
    ),
  };
  return { p, rows, preview, storage };
}

export async function createPersonalContacts(
  ctx: Context,
  scope: Scope,
  input: z.infer<typeof confirmContacts>,
) {
  const { p, rows, preview, storage } = await inspectContacts(
    ctx,
    scope,
    input,
  );
  if (
    input.proof !== preview.proof ||
    preview.checks.some((c) => c === 'error' || c === 'unclear')
  )
    conflict();
  const settle = storage
    ? await reserveContacts(ctx, storage, ctx.operation ?? '')
    : undefined;
  const created: string[] = [];
  for (const [index, r] of rows.entries()) {
    if (preview.checks[index] !== 'new') continue;
    const saved = await ctx.service.save(
      ctx.actor,
      'contacts',
      { name: r.name, email: r.email, companyId: null },
      undefined,
      ctx.q,
      { profileId: p.id, contactType: r.contactType },
    );
    await ctx.q
      .insertInto('officeContactProfiles')
      .values({
        id: randomUUID(),
        ownerId: ctx.actor.id,
        mandateId: p.scope,
        profileId: p.id,
        contactId: saved.id,
        contactType: r.contactType,
        accountId: null,
        messageId: null,
        sourceKind: input.source ? 'list' : 'manual',
        sourceKey: r.sourceKey,
        sourceDigest: r.sourceDigest,
        revision: p.revision + 1,
        confirmedAt: new Date().toISOString(),
      })
      .execute();
    created.push(saved.id);
  }
  if (!created.length) return { revision: p.revision, created };
  const refreshed = await catalog(ctx, scope.boxes);
  const saved = await saveProfile(ctx, refreshed, {
    action: 'save',
    profile: { ...p, contacts: [...p.contacts, ...created] },
  });
  await settle?.();
  return { revision: saved.revision, created };
}
