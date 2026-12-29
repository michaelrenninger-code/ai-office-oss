import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Row } from '@nocobase/db';
import { crmActor } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import {
  catalog,
  conflict,
  deny,
  digest,
  ref,
  type Context,
  type Scope,
} from './c-profile.js';
import { activeRecordProfile } from './c-records.js';
import { CrmError, toText } from './schema.js';

const base = { profileId: z.uuid(), profileRevision: z.int().positive() };
const existing = { id: z.uuid(), revision: z.int().positive() };
export const shares = [
  z.strictObject({ action: z.literal('sharedCompanies'), ...base }),
  z.strictObject({
    action: z.literal('offerCompany'),
    ...base,
    company: ref,
    recipient: ref,
    destination: z.uuid(),
  }),
  z.strictObject({ action: z.literal('revokeCompany'), ...base, ...existing }),
  z.strictObject({
    action: z.literal('captionCompany'),
    ...base,
    ...existing,
    caption: z.string().trim().max(140),
  }),
] as const;
type Input = z.infer<(typeof shares)[number]>;
async function stamp(ctx: Context, owner: string, recipient: string) {
  return digest(
    await grantSnapshot(ctx.q, owner),
    await grantSnapshot(ctx.q, recipient),
  );
}
async function resolve(ctx: Context, scope: Scope, row: Row) {
  const owner = toText(row.ownerId),
    recipient = toText(row.recipient);
  if (owner === recipient || ![owner, recipient].includes(ctx.actor.id)) deny();
  if (row.stamp !== (await stamp(ctx, owner, recipient))) deny();
  const peer = crmActor(ctx.service.authz, {
    id: owner === ctx.actor.id ? recipient : owner,
  });
  if (
    !(await peer.scope.can({
      resource: { type: 'page', id: 'home' },
      action: 'access',
    }))
  )
    deny();
  // Do not open the peer's mailbox or return their private profile metadata.
  const other = await catalog({ ...ctx, actor: peer }, new Map());
  const [from, to] = ctx.actor.id === owner ? [scope, other] : [other, scope];
  const source = activeRecordProfile(from, toText(row.source)),
    dest = activeRecordProfile(to, toText(row.destination));
  if (
    source.personalOnly ||
    dest.personalOnly ||
    source.scope !== row.mandate ||
    dest.scope !== source.scope ||
    !from.access.write.has(source.scope) ||
    !source.companies.includes(toText(row.company))
  )
    deny();
  const company = to.result.companies.find(
    (c) => c.id === row.company && c.scope === dest.scope,
  );
  if (!company) deny();
  return company;
}
export async function shareDesk(ctx: Context, scope: Scope, input: Input) {
  const { q, actor, service } = ctx;
  const profile = activeRecordProfile(scope, input.profileId);
  if (profile.personalOnly) deny();
  if (profile.revision !== input.profileRevision) conflict();
  const rows = await q
    .selectFrom('officeProfileShares')
    .selectAll()
    .where((eb) =>
      eb.or([
        eb.and([eb('ownerId', '=', actor.id), eb('source', '=', profile.id)]),
        eb.and([
          eb('recipient', '=', actor.id),
          eb('destination', '=', profile.id),
        ]),
      ]),
    )
    .execute();
  if (input.action === 'sharedCompanies') {
    const result = [];
    for (const row of rows) {
      const own = row.ownerId === actor.id;
      const identity = { id: toText(row.id), revision: Number(row.revision) };
      if (own) {
        result.push({
          ...identity,
          recipient: toText(row.recipient),
          company: toText(row.company),
        });
        continue;
      }
      try {
        const company = await resolve(ctx, scope, row);
        const live = await q
          .selectFrom('officeProfileShares')
          .select('revision')
          .where('id', '=', identity.id)
          .executeTakeFirst();
        if (live?.revision === row.revision)
          result.push({
            ...identity,
            company: company.id,
            name: company.name,
            caption: toText(row.caption),
          });
      } catch (e) {
        if (!(e instanceof CrmError)) throw e;
      }
    }
    return result;
  }
  if (!ctx.operation) deny();
  const create = input.action === 'offerCompany';
  const row = create
    ? {
        id: randomUUID(),
        revision: 1,
        ownerId: actor.id,
        source: profile.id,
        mandate: profile.scope,
        recipient: input.recipient,
        destination: input.destination,
        company: input.company,
        caption: '',
        stamp: await stamp(ctx, actor.id, input.recipient),
      }
    : rows.find((r) => r.id === input.id);
  if (!row) deny();
  if (input.action === 'revokeCompany') {
    if (row.ownerId !== actor.id) deny();
  } else {
    if (!create && row.recipient !== actor.id) deny();
    await resolve(ctx, scope, row);
  }
  const authorize = async () => {
    if (
      input.action !== 'revokeCompany' &&
      row.stamp !==
        (await stamp(ctx, toText(row.ownerId), toText(row.recipient)))
    )
      deny();
  };
  return service.mutate(
    { ...actor, quiet: true },
    async (_, tx) => {
      if (
        input.action !== 'revokeCompany' &&
        row.stamp !==
          (await stamp(
            { ...ctx, q: tx },
            toText(row.ownerId),
            toText(row.recipient),
          ))
      )
        deny();
      const current = await tx
        .selectFrom('officeProfileData')
        .select('revision')
        .where('profileId', '=', profile.id)
        .where('ownerId', '=', actor.id)
        .executeTakeFirst();
      if (current?.revision !== profile.revision) conflict();
      if (input.action === 'offerCompany') {
        const duplicate = await tx
          .selectFrom('officeProfileShares')
          .select('id')
          .where('source', '=', profile.id)
          .where('destination', '=', input.destination)
          .where('company', '=', input.company)
          .executeTakeFirst();
        if (duplicate) conflict();
        await tx.insertInto('officeProfileShares').values(row).execute();
      } else if (input.action === 'revokeCompany') {
        const removed = await tx
          .deleteFrom('officeProfileShares')
          .where('id', '=', input.id)
          .where('revision', '=', input.revision)
          .execute();
        if (!removed.deletedCount) conflict();
      } else {
        const result = await tx
          .updateTable('officeProfileShares')
          .set({ caption: input.caption, revision: input.revision + 1 })
          .where('id', '=', input.id)
          .where('revision', '=', input.revision)
          .execute();
        if (!result.updatedCount) conflict();
      }
      return { id: toText(row.id) };
    },
    {
      key: ctx.operation,
      input,
      operation: 'profileDesk.' + input.action,
      authorize,
      authorizeReplay: authorize,
    },
  );
}
