import type { QueryAdapter, Row } from '@nocobase/db';
import { z } from 'zod';
import {
  compileFilter,
  conditions,
  outputFields,
  type Actor,
} from './authorization.js';
import { mailAddress } from './mail-target.js';
import { originals } from './office-native-records.js';
import {
  evidenceLines,
  mailInternetId,
} from './office-original-mail-evidence.js';
import { campaignOriginal } from './office-return-mail.js';
import { jsonValue } from './values.js';

const genericAddress =
  /^(?:info|contact|kontakt|sales|support|office|noreply|no-reply|service|billing|admin|mailer-daemon|postmaster)@/iu;
const automatic =
  /^(?:automatic reply|automatische antwort|(?:automatische )?abwesenheits(?:notiz|meldung)|out of office(?: auto(?:matic)? reply)?|auto(?:matic)?[ -]?response)(?:\s*[:：\-–—]|\s*$)/iu;
const noContact =
  /^(?:bitte (?:kontaktieren sie mich nicht mehr|sehen sie von weiterer kontaktaufnahme ab)|ich widerspreche (?:der weiteren kontaktaufnahme|weiteren werbenachrichten)|(?:please )?(?:do not contact me again|remove me from your mailing list))[.!]?$/iu;
const evidenceDate = z.iso.date();
const awayText =
  /^(?:ich bin (?:derzeit|bis .+) nicht im büro|i am (?:currently )?out of (?:the )?office)\b/iu;

export function mailAutomaticReply(subject: string, firstLine: string) {
  return (
    automatic.test(
      subject.replace(/^(?:\s*(?:re|aw)\s*(?:\[\d+\]\s*)?[:：]\s*)+/iu, ''),
    ) ||
    automatic.test(firstLine) ||
    awayText.test(firstLine)
  );
}
const addresses = z.array(z.object({ address: z.string() }));
const replyChain = z.array(z.string()).max(100);
const greeting = /^(?:guten tag|hallo|hello|hi)[,.!]?$/iu;
function replyEvidence(row: Row, sender: string) {
  const replyTo = addresses.safeParse(jsonValue(row.replyTo) ?? []).data;
  const references = replyChain.safeParse(jsonValue(row.references) ?? []).data;
  const parent = mailInternetId(row.inReplyTo);
  const parentPresent =
    typeof row.inReplyTo === 'string'
      ? row.inReplyTo.trim().length > 0
      : row.inReplyTo != null;
  if (
    !replyTo ||
    replyTo.length > 1 ||
    (replyTo.length && mailAddress(replyTo[0].address) !== sender) ||
    !references ||
    (parentPresent && !parent) ||
    (references.length &&
      (references.some((ref) => !mailInternetId(ref)) ||
        mailInternetId(references.at(-1)) !== parent))
  )
    return;
  if (typeof row.body === 'string')
    return { parent, authored: evidenceLines(row.body).filter(Boolean) };
}

const knownContactsPage = {
  resource: { type: 'page', id: 'crm-record' },
  action: 'access',
} as const;

export async function mailReplyContacts(
  q: QueryAdapter,
  actor: Actor,
  mandate: string,
  ids: string[],
) {
  const result = new Map<
    string,
    { contactId: string; companyId: string; revision: string } | null
  >();
  if (!ids.length || !(await actor.scope.can(knownContactsPage))) return result;
  const access = await conditions(actor, 'contacts', 'read');
  if (!outputFields('contacts', access).includes('email')) return result;
  for (let offset = 0; offset < ids.length; offset += 400) {
    const batch = ids.slice(offset, offset + 400);
    const contacts = await originals(q, actor, mandate, 'contacts', batch);
    if (!contacts.size) continue;
    const rows = await q
      .selectFrom('crmContacts')
      .select(['id', 'email', 'companyId', 'updatedAt'])
      .where('id', 'in', [...contacts.keys()])
      .where((eb) => compileFilter(eb, access.scope))
      .execute();
    for (const row of rows) {
      const address = mailAddress(row.email);
      if (
        typeof row.id !== 'string' ||
        !address ||
        genericAddress.test(address)
      )
        continue;
      const contact = contacts.get(row.id);
      if (
        !contact ||
        contact.companyId !== row.companyId ||
        contact.version !== JSON.stringify(row.updatedAt)
      )
        continue;
      result.set(
        address,
        result.has(address)
          ? null
          : {
              contactId: contact.id,
              companyId: contact.companyId,
              revision: contact.version,
            },
      );
    }
  }
  return result;
}

export async function sentParent(
  q: QueryAdapter,
  owner: string,
  accountId: string,
  sender: string,
  received: number,
  value: unknown,
) {
  const parent = mailInternetId(value);
  if (!parent) return;
  const matches = await q
    .selectFrom('mailMessages')
    .select('id')
    .where('accountId', '=', accountId)
    .where('internetMessageId', 'in', [parent, `<${parent}>`])
    .where('draft', '=', false)
    .limit(2)
    .execute();
  const id = matches.length === 1 && matches[0]?.id;
  if (typeof id !== 'string') return;
  const original = await campaignOriginal(
    q,
    owner,
    accountId,
    id,
    sender,
    received,
  );
  if (original?.identity.anchor !== parent) return;
  const folder = await q
    .selectFrom('mailMessageFolders as mf')
    .innerJoin('mailFolders as f', (join) =>
      join
        .onRef('f.accountId', '=', 'mf.accountId')
        .onRef('f.providerFolderId', '=', 'mf.providerFolderId'),
    )
    .select('f.type')
    .where('mf.accountId', '=', accountId)
    .where('mf.messageId', '=', id)
    .where('f.type', '=', 'sent')
    .executeTakeFirst();
  if (folder)
    return {
      id,
      ...original.identity,
      providerId: original.original.providerMessageId,
    };
}

export async function mailReplyProof(
  q: QueryAdapter,
  owner: string,
  source: { accountId: string; messageId: string },
  row: Row,
  sender: string,
  contact: { contactId: string; companyId: string; revision: string },
) {
  if (typeof row.receivedAt !== 'string' || typeof row.subject !== 'string')
    return;
  const received = Date.parse(row.receivedAt);
  if (!Number.isFinite(received) || received > Date.now()) return;
  const date = new Date(received).toISOString().slice(0, 10);
  if (!evidenceDate.safeParse(date).success) return;
  const proof = replyEvidence(row, sender);
  if (!proof?.authored.length || typeof row.recipient !== 'string') return;
  const first = proof.authored.find((line) => !greeting.test(line)) ?? '';
  const refs = [source.messageId];
  const { contactId, companyId } = contact;
  const evidence = { contactId, companyId, date, ref: source.messageId };
  if (mailAutomaticReply(row.subject, first))
    return {
      messages: [{ ...evidence, kind: 'automatic' }],
      refs,
      dependencies: contact,
    };
  if (!first) return;
  if (proof.authored.some((line) => noContact.test(line)))
    return {
      messages: [{ ...evidence, kind: 'objection' }],
      refs,
      dependencies: contact,
    };
  const parent = await sentParent(
    q,
    owner,
    source.accountId,
    sender,
    received,
    proof.parent,
  );
  if (!parent || parent.sender !== row.recipient) return;
  return {
    messages: [{ ...evidence, kind: 'reply' }],
    refs: [...refs, parent.id],
    dependencies: { contact, parent },
  };
}
