import type { QueryAdapter, Row } from '@nocobase/db';
import { mailAddress } from './mail-target.js';
import { returnDigest } from './office-return-store.js';
import { CrmError, toText } from './schema.js';
import { jsonValue } from './values.js';

function addressOf(raw: unknown) {
  const value = jsonValue(raw);
  return value && typeof value === 'object' && 'address' in value
    ? mailAddress(value.address)
    : '';
}

function envelope(message: Row) {
  const stored = jsonValue(message.recipients);
  if (
    !stored ||
    typeof stored !== 'object' ||
    !('to' in stored) ||
    !('cc' in stored) ||
    !('bcc' in stored) ||
    !Array.isArray(stored.to) ||
    !Array.isArray(stored.cc) ||
    !Array.isArray(stored.bcc)
  )
    return;
  return {
    to: stored.to.map(addressOf),
    cc: stored.cc.map(addressOf),
    bcc: stored.bcc.map(addressOf),
  };
}

function messageId(value: unknown) {
  return toText(value)
    .trim()
    .replace(/^<([^<>]+)>$/u, '$1');
}

function campaignOriginalProofId(
  owner: string,
  account: string,
  original: string,
) {
  return returnDigest(
    'office-campaign-original-proof',
    owner,
    account,
    original,
  );
}

type OriginalIdentity = {
  sender: string;
  address: string;
  anchor: string;
  sentAt: number;
};

function originalProof(identity: OriginalIdentity) {
  return returnDigest(
    identity.sender,
    identity.address,
    identity.anchor,
    identity.sentAt,
  );
}

export async function matchesCampaignOriginalProof(
  query: QueryAdapter,
  owner: string,
  account: string,
  original: string,
  identity: OriginalIdentity,
) {
  const saved = await query
    .selectFrom('crmSettings')
    .select('value')
    .where('id', '=', campaignOriginalProofId(owner, account, original))
    .executeTakeFirst();
  return jsonValue(saved?.value) === originalProof(identity);
}

export async function pinCampaignOriginal(
  query: QueryAdapter,
  owner: string,
  account: string,
  original: string,
  identity: OriginalIdentity,
  at: string,
) {
  const id = campaignOriginalProofId(owner, account, original);
  const proof = originalProof(identity);
  const saved = await query
    .selectFrom('crmSettings')
    .select('value')
    .where('id', '=', id)
    .executeTakeFirst();
  if (saved) {
    if (jsonValue(saved.value) !== proof) throw new CrmError('conflict', 409);
    return;
  }
  await query
    .insertInto('crmSettings')
    .values({
      id,
      value: JSON.stringify(proof),
      updatedAt: at,
    })
    .execute();
}

export async function campaignAccount(
  query: QueryAdapter,
  actorId: string,
  accountId: string,
) {
  const account = await query
    .selectFrom('mailAccounts')
    .select(['address', 'providerType', 'providerName', 'authorizationSubject'])
    .where('id', '=', accountId)
    .where('userId', '=', actorId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (!account) throw new CrmError('notFound', 404);
  return account;
}

export async function campaignOriginal(
  query: QueryAdapter,
  actorId: string,
  accountId: string,
  originalId: string,
  address: string,
  now: number,
  allowHistorical = false,
) {
  const account = await campaignAccount(query, actorId, accountId);
  const identities = await query
    .selectFrom('mailIdentities')
    .select('address')
    .where('accountId', '=', accountId)
    .execute();
  const own = new Set(
    [account, ...identities].map((row) => mailAddress(row.address)),
  );
  own.delete('');
  const messages = () =>
    query
      .selectFrom('mailMessages')
      .select([
        'id',
        'providerConversationId',
        'providerMessageId',
        'internetMessageId',
        'inReplyTo',
        'references',
        'sender',
        'recipients',
        'sentAt',
        'receivedAt',
        'subject',
      ])
      .where('accountId', '=', accountId)
      .where('draft', '=', false);
  const original = await messages()
    .where('id', '=', originalId)
    .executeTakeFirst();
  if (!original) return null;
  const sentAt = Date.parse(toText(original.sentAt));
  const anchor = messageId(original.internetMessageId);
  const recipients = envelope(original);
  const sender = addressOf(original.sender);
  if (
    !anchor ||
    !sender ||
    !Number.isFinite(sentAt) ||
    sentAt > now ||
    recipients?.to.length !== 1 ||
    recipients.to[0] !== address ||
    recipients.cc.length ||
    recipients.bcc.length
  )
    return null;
  const identity = { sentAt, anchor, address, sender };
  const historical = !own.has(sender);
  if (historical) {
    if (
      !allowHistorical ||
      !(await matchesCampaignOriginalProof(
        query,
        actorId,
        accountId,
        originalId,
        identity,
      ))
    )
      return null;
    own.add(sender);
  }
  return { sentAt, anchor, original, own, identity, historical };
}

export async function campaignMail(
  query: QueryAdapter,
  actorId: string,
  accountId: string,
  originalId: string,
  address: string,
  now: number,
  replyIds?: readonly string[],
  allowHistorical = false,
) {
  const match = await campaignOriginal(
    query,
    actorId,
    accountId,
    originalId,
    address,
    now,
    allowHistorical,
  );
  if (!match) return null;
  const { sentAt, anchor, original, own } = match;
  const incoming = query
    .selectFrom('mailMessages')
    .select([
      'id',
      'providerConversationId',
      'inReplyTo',
      'references',
      'sender',
      'recipients',
      'receivedAt',
      'createdAt',
      'subject',
    ])
    .where('accountId', '=', accountId)
    .where('draft', '=', false)
    .where((eb) =>
      eb.or([
        eb('receivedAt', '>=', new Date(sentAt).toISOString()),
        eb('createdAt', '>=', new Date(sentAt).toISOString()),
      ]),
    )
    .where('receivedAt', 'is not', null)
    .where('createdAt', '<=', new Date(now).toISOString())
    .where('id', '!=', originalId)
    .orderBy('receivedAt')
    .orderBy('id');
  const candidates: Row[] =
    replyIds === undefined ? await incoming.execute() : [];
  if (replyIds !== undefined) {
    for (let offset = 0; offset < replyIds.length; offset += 400) {
      candidates.push(
        ...(await incoming
          .where('id', 'in', replyIds.slice(offset, offset + 400))
          .execute()),
      );
    }
  }

  // Compare only local sent evidence in accounts this operator owns.
  // Cross-operator campaign effects are fenced by the shared recipient record.
  const sent = await query
    .selectFrom('mailMessages')
    .innerJoin('mailAccounts', 'mailAccounts.id', 'mailMessages.accountId')
    .innerJoin(
      'mailMessageParticipants',
      'mailMessageParticipants.messageId',
      'mailMessages.id',
    )
    .select([
      'mailMessages.accountId as accountId',
      'mailAccounts.address as mailbox',
      'mailMessages.sender as sender',
      'mailMessages.recipients as recipients',
      'mailMessages.sentAt as sentAt',
    ])
    .where('mailAccounts.userId', '=', actorId)
    .where('mailAccounts.status', '=', 'active')
    .where('mailMessages.draft', '=', false)
    .where('mailMessages.sentAt', '>', new Date(sentAt).toISOString())
    .where('mailMessages.sentAt', '<=', new Date(now).toISOString())
    .where('mailMessageParticipants.address', '=', address)
    .where('mailMessageParticipants.role', 'in', ['to', 'cc'])
    .orderBy('mailMessages.sentAt', 'desc')
    .execute();
  const accounts = [...new Set(sent.map((row) => toText(row.accountId)))];
  const aliases = accounts.length
    ? await query
        .selectFrom('mailIdentities')
        .select(['accountId', 'address'])
        .where('accountId', 'in', accounts)
        .execute()
    : [];
  const latest = sent.find((row) => {
    const rcpt = envelope(row);
    const sender = addressOf(row.sender);
    const knownSender =
      sender &&
      (mailAddress(row.mailbox) === sender ||
        aliases.some(
          (alias) =>
            alias.accountId === row.accountId &&
            mailAddress(alias.address) === sender,
        ));
    return knownSender && rcpt && [...rcpt.to, ...rcpt.cc].includes(address);
  });
  const latestOutreachAt = latest ? Date.parse(toText(latest.sentAt)) : sentAt;
  if (!Number.isFinite(latestOutreachAt)) return null;
  return {
    sentAt,
    historical: match.historical,
    providerMessageId: toText(original.providerMessageId),
    latestOutreachAt,
    replies: candidates.flatMap((message) => {
      const sender = addressOf(message.sender);
      const rcpt = envelope(message);
      if (own.has(sender)) return [];
      const references = jsonValue(message.references);
      const parent =
        messageId(message.inReplyTo) ||
        (Array.isArray(references) && messageId(references.at(-1)));
      const exact =
        parent === anchor &&
        !!sender &&
        !!rcpt?.to.some((item) => own.has(item));
      const sameThread =
        original.providerConversationId &&
        original.providerConversationId === message.providerConversationId;
      const received = Date.parse(toText(message.receivedAt));
      const created = Date.parse(toText(message.createdAt));
      if (
        parent !== anchor &&
        !(sameThread && sender === address && received >= sentAt)
      )
        return [];
      // An exact locally ingested reply may carry a skewed remote receive date.
      const at =
        Number.isFinite(received) && received >= sentAt && received <= now
          ? received
          : Math.min(now, Math.max(sentAt, created || sentAt));
      return [
        {
          id: toText(message.id),
          subject: toText(message.subject),
          at,
          exact,
          fromContact: sender === address,
        },
      ];
    }),
  };
}

// Read one already-scoped reply's label-independent source revision. The
// feedback transaction can compare it against the native Mail read made
// before releasing the text to an injected reader.
export async function campaignReplySource(
  query: QueryAdapter,
  accountId: string,
  replyId: string,
) {
  const row = await query
    .selectFrom('mailMessages')
    .select([
      'id',
      'providerMessageId',
      'internetMessageId',
      'providerConversationId',
      'inReplyTo',
      'references',
      'sender',
      'recipients',
      'subject',
      'text',
      'receivedAt',
      'createdAt',
      'contentStatus',
    ])
    .where('id', '=', replyId)
    .where('accountId', '=', accountId)
    .where('draft', '=', false)
    .executeTakeFirst();
  if (!row || row.contentStatus !== 'complete' || typeof row.text !== 'string')
    throw new CrmError('conflict', 409);
  return { revision: returnDigest(row), row, recipients: envelope(row) };
}
