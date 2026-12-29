import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  AssignedMailSource,
  MailSignatureResult,
} from '../../../client/c-contract.js';
import { assertFields, conditions } from './authorization.js';
import { signatureEvidence } from './c-help.js';
import { readOne } from './c-inbox.js';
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
import { normalizePhone } from './phone.js';
import { mailAddress } from './mail-target.js';
import { CrmError, toText } from './schema.js';
import { jsonValue } from './values.js';

type Finding = MailSignatureResult['findings'][number];
type Mail = Awaited<ReturnType<typeof readOne>>;
const binding = z.object({ contactId: ref, companyId: ref });
const fields = new Map<string, NonNullable<Finding['change']>['field']>([
  ['phone', 'phone'],
  ['function', 'jobTitle'],
  ['website', 'website'],
  ['address', 'address'],
]);
export const applySignature = z.strictObject({
  action: z.literal('applySignatureChange'),
  source: z.strictObject({
    id: ref,
    account: ref,
    revision: ref,
    profileId: z.uuid(),
  }),
  proof: z.hash('sha256'),
  confirm: z.literal(true),
});

async function proposals(
  ctx: Context,
  scope: Scope,
  mail: Mail,
  source: AssignedMailSource,
  findings = signatureEvidence(mail.body, mail.row.address),
) {
  const { actor, q, service } = ctx;
  const profile = scope.result.profiles.find(
    (p) =>
      p.id === source.profileId &&
      !p.draft &&
      p.accounts.includes(source.account),
  );
  if (
    !profile ||
    mail.location !== profile.id ||
    scope.team.has(source.account) ||
    profile.personalOnly ||
    !scope.access.write.has(profile.scope)
  )
    deny();
  if (mail.row.revision !== source.revision) conflict();
  const state = await q
    .selectFrom('officeMessageTargets')
    .selectAll()
    .where('id', '=', mail.key)
    .where('ownerId', '=', actor.id)
    .where('profileId', '=', profile.id)
    .executeTakeFirst();
  if (!state || state.revision !== mail.state?.revision) conflict();
  const link = binding.safeParse(jsonValue(state.selection));
  if (!link.success) deny();
  const { companyId, contactId } = link.data;
  const person = scope.result.contacts.find(
    (c) =>
      c.id === contactId &&
      c.scope === profile.scope &&
      c.companyId === companyId,
  );
  const sender = mailAddress(mail.row.address);
  if (
    !sender ||
    !person ||
    mailAddress(person.email) !== sender ||
    !profile.contacts.includes(contactId) ||
    !profile.companies.includes(companyId) ||
    (mail.replyTo && mailAddress(mail.replyTo) !== sender) ||
    /^(fw|fwd|wg|weiterleitung)\s*:/iu.test(mail.row.subject.trim())
  )
    deny();

  const options = [];
  for (const finding of findings) {
    const field = fields.get(finding.field);
    if (
      !field ||
      finding.quality !== 'plausible' ||
      (field === 'website' && !/^https?:\/\//iu.test(finding.value))
    )
      continue;
    const target =
      field === 'phone' || field === 'jobTitle'
        ? ('contacts' as const)
        : ('companies' as const);
    const id = target === 'contacts' ? contactId : companyId;
    try {
      const row = await service.get(actor, target, id, q);
      if (!row.updatedAt || !row.name || !Object.hasOwn(row, field)) continue;
      const value = { [field]: finding.value };
      assertFields(value, await conditions(actor, target, 'update', value));
      await service.get(actor, target, id, q, 'update');
      const current = toText(row[field]);
      if (
        field === 'phone'
          ? normalizePhone(current) === normalizePhone(finding.value)
          : current.trim() === finding.value
      )
        continue;
      const proof = digest(
        actor.id,
        source,
        profile.revision,
        mail.stamp,
        state.operationId,
        target,
        id,
        field,
        current,
        row.name,
        row.updatedAt,
        finding,
      );
      options.push({
        id,
        version: row.updatedAt,
        value,
        finding,
        change: { target, field, name: toText(row.name), current, proof },
      });
    } catch (error) {
      if (!(error instanceof CrmError && [403, 404].includes(error.status)))
        throw error;
    }
  }
  return options;
}

export async function inspectSignature(
  ctx: Context,
  scope: Scope,
  mail: Mail,
  source: AssignedMailSource,
): Promise<Finding[]> {
  const findings = signatureEvidence(mail.body, mail.row.address);
  try {
    const changes = await proposals(ctx, scope, mail, source, findings);
    return findings.map((f) => {
      const c = changes.find(
        ({ finding }) =>
          finding.field === f.field &&
          finding.line === f.line &&
          finding.value === f.value,
      );
      return c ? { ...f, change: c.change } : f;
    });
  } catch (error) {
    if (error instanceof CrmError && [403, 404].includes(error.status))
      return findings;
    throw error;
  }
}

export async function changeSignature(
  ctx: Context,
  scope: Scope,
  input: z.infer<typeof applySignature>,
  key: string,
  check: GrantCheck,
) {
  const { source, proof } = input;
  const readOriginal = (q: Context['q']) =>
    q
      .selectFrom('mailMessages')
      .innerJoin('mailAccounts', 'mailAccounts.id', 'mailMessages.accountId')
      .select([
        'mailMessages.providerMessageId',
        'mailMessages.subject',
        'mailMessages.text',
        'mailMessages.html',
        'mailMessages.sender',
        'mailMessages.recipients',
        'mailMessages.replyTo',
        'mailMessages.attachments',
        'mailMessages.updatedAt',
        'mailMessages.draft',
        'mailMessages.contentStatus',
        'mailAccounts.address',
        'mailAccounts.providerType',
        'mailAccounts.providerName',
        'mailAccounts.scopes',
        'mailAccounts.syncFolderIds',
      ])
      .where('mailMessages.id', '=', source.id)
      .where('mailMessages.accountId', '=', source.account)
      .where('mailAccounts.userId', '=', ctx.actor.id)
      .where('mailAccounts.status', '=', 'active')
      .executeTakeFirst();
  const prior = await readOriginal(ctx.q);
  if (!prior) deny();
  const originalStamp = digest(prior);
  const mail = await readOne(ctx, scope, source.id, true, source.account);
  const authorize = async () => {
    await check(ctx.q);
    await proposals(ctx, scope, mail, source);
  };
  return ctx.service.mutate(
    { ...ctx.actor, quiet: true },
    async (actor, q) => {
      await check(q);
      // A late envelope, ownership or content update invalidates an otherwise
      // identical visible signature before touching the contact or company.
      const original = await readOriginal(q);
      if (
        !original ||
        digest(original) !== originalStamp ||
        original.text !== mail.body ||
        mailAddress(
          z
            .object({ address: z.string() })
            .safeParse(jsonValue(original.sender)).data?.address,
        ) !== mailAddress(mail.row.address)
      )
        conflict();
      const tx = { ...ctx, q, actor };
      const choices = await proposals(
        tx,
        await catalog(tx, scope.boxes),
        mail,
        source,
      );
      const selected = choices.find((c) => c.change.proof === proof);
      if (!selected) conflict();
      await ctx.service.save(
        actor,
        selected.change.target,
        selected.value,
        selected.id,
        q,
        undefined,
        selected.version,
      );
      await check(q);
      return { id: randomUUID() };
    },
    {
      key,
      operation: 'profileDesk.applySignatureChange',
      input,
      authorize,
      authorizeReplay: authorize,
    },
  );
}
