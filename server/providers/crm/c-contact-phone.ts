import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  assertFields,
  compileFilter,
  conditions,
  outputFields,
} from './authorization.js';
import { activeRecordProfile, scopedRecordRows } from './c-records.js';
import {
  catalog,
  conflict,
  deny,
  digest,
  ref,
  type Context,
  type Scope,
} from './c-profile.js';
import type { GrantCheck } from './grant-snapshot.js';
import { ledgerHead, appendLedger } from './office-editor-store.js';
import { normalizePhone } from './phone.js';
import { CrmError, toText } from './schema.js';

const context = z.strictObject({
  profileId: z.uuid(),
  profileRevision: z.int().positive(),
  operation: z.uuid(),
});
const phone = z
  .string()
  .trim()
  .min(5)
  .max(40)
  .regex(/^\+?[\d ().-]+$/u)
  .refine((v) => {
    const n = v.replace(/\D/gu, '').length;
    return n >= 5 && n <= 15;
  });
const target = context.extend({ ref: z.hash('sha256') });
const find = context
  .extend({
    action: z.literal('findPhone'),
    contactId: ref.optional(),
    search: z.string().trim().min(1).max(140).optional(),
    page: z.int().min(1).max(10000).optional(),
  })
  .refine((input) =>
    input.contactId
      ? input.search === undefined && input.page === undefined
      : !!input.search && !!input.page,
  );
const review = target.extend({
  action: z.literal('reviewPhone'),
  value: phone.optional(),
});
const save = target.extend({
  action: z.literal('savePhone'),
  value: phone,
  proof: z.hash('sha256'),
  confirm: z.literal(true),
});
export const phoneCommands = [find, review, save] as const;
type Input = z.infer<(typeof phoneCommands)[number]>;
const fold = (s: string) => s.normalize('NFKC').toLowerCase();
const batch = 20;
async function phoneRights(ctx: Context) {
  const read = await conditions(ctx.actor, 'contacts', 'read');
  const write = await conditions(ctx.actor, 'contacts', 'update');
  const readable = outputFields('contacts', read);
  if (
    !['id', 'name', 'companyId', 'updatedAt', 'phone'].every((k) =>
      readable.includes(k),
    )
  )
    deny();
  assertFields({ phone: '' }, write);

  return { read, write };
}
async function phoneRows(
  ctx: Context,
  people: { id: string }[],
  { read, write }: Awaited<ReturnType<typeof phoneRights>>,
) {
  const visible = new Set<string>();
  for (let offset = 0; offset < people.length; offset += 400) {
    const rows = await ctx.q
      .selectFrom('crmContacts')
      .select('id')
      .where(
        'id',
        'in',
        people.slice(offset, offset + 400).map((c) => c.id),
      )
      .where((eb) => compileFilter(eb, read.scope))
      .where((eb) => compileFilter(eb, write.scope))
      .execute();
    for (const row of rows) visible.add(toText(row.id));
  }

  return visible;
}
export async function phoneProfiles(ctx: Context, scope: Scope) {
  const profiles = scope.result.profiles.filter(
    (p) =>
      !p.draft &&
      !p.personalOnly &&
      p.contacts.length &&
      p.companies.length &&
      scope.access.write.has(p.scope),
  );
  if (!profiles.length) return [];
  try {
    const rights = await phoneRights(ctx);
    const people = scope.result.contacts.filter(
      (c) => c.companyId && scope.access.write.has(c.scope),
    );
    const visible = await phoneRows(ctx, people, rights);
    const companies = new Map(people.map((c) => [c.id, c.companyId]));
    return profiles
      .filter((p) =>
        scopedRecordRows(scope, p).some(
          (c) =>
            c.kind === 'contacts' &&
            visible.has(c.id) &&
            p.companies.includes(companies.get(c.id) ?? ''),
        ),
      )
      .map((p) => p.id);
  } catch (e) {
    if (e instanceof CrmError && e.status === 403) return [];
    throw e;
  }
}
// A writable profile can also contain individual read-only contacts.
export async function phoneAvailable(
  ctx: Context,
  scope: Scope,
  p: ReturnType<typeof activeRecordProfile>,
  id: string,
) {
  if (
    p.personalOnly ||
    !scope.access.write.has(p.scope) ||
    !p.contacts.includes(id) ||
    !scope.result.contacts.some(
      (c) =>
        c.id === id && c.scope === p.scope && p.companies.includes(c.companyId),
    )
  )
    return false;
  try {
    return (await phoneRows(ctx, [{ id }], await phoneRights(ctx))).has(id);
  } catch (error) {
    if (error instanceof CrmError && error.status === 403) return false;
    throw error;
  }
}
async function lookup(ctx: Context, scope: Scope, input: Input) {
  const p = activeRecordProfile(scope, input.profileId);
  if (
    p.personalOnly ||
    !scope.access.write.has(p.scope) ||
    ctx.actor.origin ||
    ctx.actor.via
  )
    deny();
  if (p.revision !== input.profileRevision) conflict();
  const { read, write } = await phoneRights(ctx);
  const companies = new Map(
    scope.result.companies
      .filter((c) => c.scope === p.scope && p.companies.includes(c.id))
      .map((c) => [c.id, c.name]),
  );
  const ids = new Set(
    scopedRecordRows(scope, p)
      .filter((c) => c.kind === 'contacts')
      .map((c) => c.id),
  );
  const candidates = scope.result.contacts.filter(
    (c) => c.scope === p.scope && ids.has(c.id) && companies.has(c.companyId),
  );
  const reference = (id: string) =>
    digest(
      'contact-phone',
      ctx.actor.id,
      p.scope,
      p.id,
      p.revision,
      input.operation,
      id,
    );
  if (input.action === 'findPhone') {
    const { contactId, search, page = 1 } = input;
    const people = candidates.filter((c) =>
      contactId
        ? c.id === contactId
        : search && fold(c.name).includes(fold(search)),
    );
    const visible = await phoneRows(ctx, people, { read, write });
    const matches = people
      .filter((c) => visible.has(c.id))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    if (contactId && matches.length !== 1) deny();
    return {
      total: matches.length,
      rows: matches.slice((page - 1) * batch, page * batch).map((c) => ({
        ref: reference(c.id),
        name: c.name,
        company: companies.get(c.companyId),
      })),
    };
  }
  const person = candidates.find((c) => reference(c.id) === input.ref);
  if (!person) deny();
  const record = await ctx.service.get(ctx.actor, 'contacts', person.id, ctx.q);
  await ctx.service.get(ctx.actor, 'contacts', person.id, ctx.q, 'update');
  if (
    record.companyId !== person.companyId ||
    record.name !== person.name ||
    !record.updatedAt
  )
    conflict();
  const current = toText(record.phone);
  const next = input.value ? normalizePhone(input.value) : undefined;
  const company = companies.get(person.companyId);
  const proof =
    next && next !== normalizePhone(current)
      ? digest(
          'contacts.phone',
          input.ref,
          record.updatedAt,
          person.name,
          person.companyId,
          company,
          current,
          next,
        )
      : undefined;
  return {
    id: person.id,
    version: record.updatedAt,
    view: { name: person.name, company, current, next, proof },
  };
}

export async function phoneDesk(
  ctx: Context,
  scope: Scope,
  input: Input,
  key: string | undefined,
  check: GrantCheck,
) {
  if (input.action !== 'savePhone') {
    const result = await lookup(ctx, scope, input);
    return 'view' in result ? result.view : result;
  }
  if (!key) deny();
  const authorize = async () => {
    await check(ctx.q);
    await lookup(ctx, scope, input);
  };
  return ctx.service.mutate(
    { ...ctx.actor, quiet: true },
    async (actor, q) => {
      await check(q);
      const tx = { ...ctx, actor, q };
      const match = await lookup(tx, await catalog(tx, scope.boxes), input);
      if (!match.view || match.view.proof !== input.proof || !match.view.next)
        conflict();
      const stream = digest(
        'contact-phone-operation',
        actor.id,
        input.operation,
      );
      if (await ledgerHead(q, stream)) conflict();
      const id = randomUUID();
      await appendLedger(q, stream, 1, 'contactPhone', {
        id,
        proof: input.proof,
      });
      await ctx.service.save(
        actor,
        'contacts',
        { phone: match.view.next },
        match.id,
        q,
        undefined,
        match.version,
      );
      await check(q);
      return { id };
    },
    {
      key,
      operation: 'profileDesk.savePhone',
      input,
      authorize,
      authorizeReplay: authorize,
    },
  );
}
