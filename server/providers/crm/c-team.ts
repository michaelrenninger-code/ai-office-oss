import { randomUUID } from 'node:crypto';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import { z } from 'zod';
import { toText } from './schema.js';
import { grantSnapshot } from './grant-snapshot.js';
import { jsonValue } from './values.js';
import { mailAddress } from './mail-target.js';
import {
  deny,
  digest,
  conflict,
  type Context,
  type Scope,
} from './c-profile.js';
export const responsibility = z.strictObject({
  action: z.literal('responsibility'),
  account: z.string().min(1).max(128),
  delegate: z.string().trim().min(1).max(128),
  remove: z.uuid().optional(),
});
export async function teamScope(
  ctx: Context,
  previous?: Map<string, { key: string; own: Set<string> }>,
) {
  const { actor, q, mail } = ctx;
  const rows = await q
    .selectFrom('officeInboxAccess')
    .selectAll()
    .where('delegateId', '=', actor.id)
    .execute();
  const result = new Map<
    string,
    { owner: string; address: string; stamp: string }
  >();
  if (
    !rows.length ||
    (!previous &&
      (!(await actor.scope.can(MAIL_ACCESS.teamView)) ||
        !(await actor.scope.can(MAIL_ACCESS.teamProcess))))
  )
    return result;
  const stamp = digest(await grantSnapshot(q, actor.id));
  if (previous) {
    for (const row of rows) {
      const id = toText(row.accountId),
        prior = previous.get(id);
      if (!prior || row.stamp !== stamp) continue;
      const info = {
        owner: toText(row.ownerId),
        address: [...prior.own][0],
        stamp: toText(row.id),
      };
      if (prior.key === 'team.' + digest(info)) result.set(id, info);
    }
    return result;
  }
  const accounts = await mail.listManagedAccounts({ actorId: actor.id });
  for (const row of rows) {
    const a = accounts.find(
      (a) =>
        a.id === row.accountId &&
        a.userId === row.ownerId &&
        a.status === 'active' &&
        a.provider.type !== 'office-gmail',
    );
    if (a && row.stamp === stamp && a.userId !== actor.id)
      result.set(a.id, {
        owner: a.userId,
        address: mailAddress(a.address),
        stamp: toText(row.id),
      });
  }
  return result;
}
export async function setResponsibility(
  ctx: Context,
  scope: Scope,
  input: z.infer<typeof responsibility>,
  key: string,
) {
  const { actor, service } = ctx;
  async function checkAccount(q: Context['q']) {
    const account = await q
      .selectFrom('mailAccounts')
      .select(['id', 'status', 'providerType'])
      .where('id', '=', input.account)
      .where('userId', '=', actor.id)
      .executeTakeFirst();
    if (
      !account ||
      account.providerType === 'office-gmail' ||
      (!input.remove && account.status !== 'active')
    )
      deny();
  }
  const authorize = async () => {
    if (
      input.delegate === actor.id ||
      (!input.remove &&
        (!scope.boxes.has(input.account) ||
          scope.boxes.get(input.account)?.key.startsWith('assignment.') ||
          scope.team.has(input.account)))
    )
      deny();
    await checkAccount(ctx.q);
  };
  await authorize();
  return service.mutate(
    { ...actor, quiet: true },
    async (_, q) => {
      await checkAccount(q);
      const old = await q
        .selectFrom('officeInboxAccess')
        .selectAll()
        .where('ownerId', '=', actor.id)
        .where('accountId', '=', input.account)
        .where('delegateId', '=', input.delegate)
        .executeTakeFirst();
      if (input.remove) {
        if (old?.id !== input.remove) conflict();
        await q
          .deleteFrom('officeInboxAccess')
          .where('id', '=', input.remove)
          .execute();
        return { id: input.remove };
      }
      if (old) conflict();
      // A delegated inbox would expose originals outside the private profile.
      // Check even bindings that this actor cannot currently open.
      const bindings = await q
        .selectFrom('officeProfileBindings')
        .select('config')
        .where('ownerId', '=', actor.id)
        .execute();
      for (const binding of bindings) {
        const config = z
          .object({
            personalOnly: z.boolean().optional(),
            accounts: z.array(z.string()),
          })
          .parse(jsonValue(binding.config));
        if (config.personalOnly && config.accounts.includes(input.account))
          deny();
      }
      const id = randomUUID();
      await q
        .insertInto('officeInboxAccess')
        .values({
          id,
          accountId: input.account,
          ownerId: actor.id,
          delegateId: input.delegate,
          stamp: digest(await grantSnapshot(q, input.delegate)),
        })
        .execute();
      return { id };
    },
    {
      key,
      operation: 'profileDesk.responsibility',
      input,
      authorize,
      authorizeReplay: authorize,
    },
  );
}
