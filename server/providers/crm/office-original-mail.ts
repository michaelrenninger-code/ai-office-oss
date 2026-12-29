import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import type { DatabaseConnection, QueryAdapter, Row } from '@nocobase/db';
import type { Knex } from 'knex';
import { z } from 'zod';
import { collectionGrant, type Actor } from './authorization.js';
import { digest } from './c-profile.js';
import { grantSnapshot } from './grant-snapshot.js';
import { canonicalDomain, senderDomain } from './mail-domain-policy.js';
import { mailAddress } from './mail-target.js';
import type {
  OriginalCandidate,
  OriginalContext,
} from './office-original-contract.js';
import {
  originalPageSize as mailPageSize,
  originalWindow as maxScannedMail,
} from './office-original-limits.js';
import {
  mailReplyContacts,
  mailReplyProof,
} from './office-original-mail-replies.js';
import {
  batchMailDocument,
  declaresMailCertificate,
} from './office-original-mail-batch.js';
import {
  inspectMailAttachments,
  readCopiedMailAttachments,
  type MailAttachmentReadBudget,
  type MailSnapshotCheck,
} from './office-original-mail-attachments.js';
import {
  assertCalloffOriginal,
  calloffMailDocument,
  declaresMailCalloff,
} from './office-original-mail-calloff.js';
import {
  campaignMailOrigin,
  campaignReplyEvidence,
} from './office-original-mail-campaign.js';
import {
  authoredMail,
  evidenceOrder,
  evidenceOrderLabel,
  evidenceLines,
  ownMailExcerpt,
} from './office-original-mail-evidence.js';
import {
  assertOfferOriginal,
  declaresMailOffer,
  mailOfferAccess,
  offerMailDocument,
} from './office-original-mail-offer.js';
import { mailPotentialDocument } from './office-original-mail-potential.js';
import { projectRequest } from './office-original-mail-project.js';
import { policyStamp } from './office-modul-activation.js';
import { originals } from './office-native-records.js';
import { profileVisibility } from './office-profile-mandate.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const refs = z.array(z.string());
const profileConfig = z.object({
  accounts: refs,
  companies: refs,
  contacts: refs,
  excluded: refs,
  draft: z.literal(false),
  personalOnly: z.never().optional(),
});
const assignment = z.object({
  companyId: z.string().optional(),
  contactId: z.string().optional(),
});
const envelope = z.object({
  to: z.array(z.object({ address: z.string() })),
  cc: z.array(z.object({ address: z.string() })),
  bcc: z.array(z.object({ address: z.string() })),
});
const blockedFolders = new Set(['junk', 'trash', 'sent', 'drafts']);
const fromAddress = z.object({ address: z.string() });

async function mailProfile(
  q: QueryAdapter,
  { actor, profileId }: OriginalContext,
) {
  if (!(await profileVisibility(q, actor, profileId))(profileId)) return;
  const row = await q
    .selectFrom('officeProfileBindings as b')
    .innerJoin('officeProfileData as p', (join) =>
      join
        .onRef('p.profileId', '=', 'b.id')
        .onRef('p.ownerId', '=', 'b.ownerId'),
    )
    .select(['b.config', 'b.scope', 'b.revision', 'p.revision as dataRevision'])
    .where('b.id', '=', profileId)
    .where('b.ownerId', '=', actor.id)
    .executeTakeFirst();
  const config = profileConfig.safeParse(jsonValue(row?.config)).data;
  if (config?.accounts.length && typeof row?.scope === 'string')
    return { config, scope: row.scope, version: digest(row) };
}

type MailProfile = NonNullable<Awaited<ReturnType<typeof mailProfile>>>;

async function mailCandidates(
  q: QueryAdapter,
  ctx: OriginalContext,
  { config, scope, version }: MailProfile,
) {
  const { actor, profileId, mail, context, check } = ctx;
  const useReplies = check === 'demometal-employer' || check === 'demometal-follow-up';
  const useDocuments = check === 'np-calloff';
  const useCertificates = check === 'np-batch';
  const useOffers = check === 'np-antwort';
  const commercial = useDocuments || useCertificates || useOffers;
  const mailText = ctx.mailText === true;
  const usePotential = check === 'demometal-potenzial';
  if (!mailText && (useReplies || (usePotential && ctx.attachments !== true)))
    return;
  if (useCertificates && ctx.attachments !== true) return;
  const useCompany =
    check === 'demometal-project' ||
    usePotential ||
    useDocuments ||
    useCertificates ||
    useOffers;
  const useCampaign = check === 'akquise-ruecklauf';
  if (mail && !config.accounts.includes(mail.accountId)) return;
  function find(current: QueryAdapter) {
    const assigned = current
      .selectFrom('officeMessageTargets as t')
      .innerJoin('mailAccounts as a', 'a.id', 't.accountId')
      .innerJoin('mailMessages as m', (join) =>
        join
          .onRef('m.id', '=', 't.messageId')
          .onRef('m.accountId', '=', 't.accountId'),
      )
      .select([
        't.id as assignmentId',
        't.revision as assignmentRevision',
        't.operationId',
        't.selection',
        'a.id as accountId',
        'a.address',
        'a.syncFolderIds',
        'a.authorizationSubject',
        'a.providerType',
        'a.providerName',
        'm.id as messageId',
        'm.providerMessageId',
        'm.internetMessageId',
        'm.inReplyTo',
        'm.references',
        'm.contentStatus',
        'm.subject',
        ...(mailText ? ['m.text', 'm.html'] : []),
        'm.sender',
        'm.recipients',
        'm.replyTo',
        'm.receivedAt',
        'm.attachments',
      ])
      .where('t.ownerId', '=', actor.id)
      .where('t.profileId', '=', profileId)
      .where('a.userId', '=', actor.id)
      .where('a.status', '=', 'active')
      .where('a.providerType', '!=', 'office-gmail')
      .where('m.draft', '=', false)
      .where('m.scheduledSubmissionId', 'is', null)
      .where('m.imapOrphanRunId', 'is', null);
    return (
      mail
        ? assigned
            .where('m.accountId', '=', mail.accountId)
            .where('m.id', '=', mail.messageId)
        : assigned.where('a.id', 'in', config.accounts)
    )
      .where('m.receivedAt', 'is not', null)
      .orderBy('m.receivedAt', 'desc')
      .orderBy('m.id')
      .orderBy('t.id');
  }
  async function* pages(current: QueryAdapter) {
    const selection = find(current);
    const maxRows = mail ? 1 : maxScannedMail;
    let scanned = 0;
    let page = selection;
    for (;;) {
      const limit = Math.min(mailPageSize, maxRows - scanned + 1);
      const rows = await page.limit(limit).execute();
      scanned += rows.length;
      if (scanned > maxRows) throw new CrmError('conflict', 409);
      if (rows.length) yield rows;
      if (rows.length < limit) return;
      const { receivedAt, messageId, assignmentId } = rows[rows.length - 1];
      page = selection.where((eb) =>
        eb.or([
          eb('m.receivedAt', '<', receivedAt),
          eb.and([
            eb('m.receivedAt', '=', receivedAt),
            eb.or([
              eb('m.id', '>', messageId),
              eb.and([
                eb('m.id', '=', messageId),
                eb('t.id', '>', assignmentId),
              ]),
            ]),
          ]),
        ]),
      );
    }
  }
  const pageVersions: string[] = [];
  async function* scan() {
    for await (const page of pages(q)) {
      pageVersions.push(digest(page));
      yield* page;
    }
  }
  const contactsOf = (current: QueryAdapter, reader: Actor) =>
    (useReplies || useCampaign) &&
    mailReplyContacts(
      current,
      { ...reader, recordProfileId: profileId },
      scope,
      config.contacts,
    );
  const contacts = await contactsOf(q, actor);
  const companiesOf = async (current: QueryAdapter, reader: Actor) =>
    useCompany &&
    config.companies.length &&
    (await reader.scope.can({
      resource: { type: 'page', id: 'crm-record' },
      action: 'access',
    }))
      ? await originals(
          current,
          reader,
          { mandate: scope, profileId },
          'companies',
          config.companies,
        )
      : new Map<string, { id: string; version: string }>();
  const companies = await companiesOf(q, actor);
  const result: OriginalCandidate[] = [];
  const incomplete: { companyId?: string; orderId?: string }[] = [];
  const verifyMessages: MailSnapshotCheck[] = [];
  const verifyArchives: MailSnapshotCheck[] = [];
  const attachmentBudget: MailAttachmentReadBudget = { copies: 0, bytes: 0 };
  const docIdentities = new Map<string, string>();
  const offerIdentities = new Map<string, string>();
  for await (const row of scan()) {
    const { messageId, accountId } = row;
    if (
      typeof messageId !== 'string' ||
      typeof accountId !== 'string' ||
      row.assignmentId !== digest(actor.id, accountId, messageId) ||
      typeof row.operationId !== 'string' ||
      !row.providerMessageId ||
      typeof row.subject !== 'string' ||
      typeof row.receivedAt !== 'string' ||
      !Number.isFinite(Date.parse(row.receivedAt))
    )
      continue;
    const link = assignment.safeParse(jsonValue(row.selection)).data;
    if (
      !link ||
      (link.companyId && !config.companies.includes(link.companyId)) ||
      (link.contactId && !config.contacts.includes(link.contactId)) ||
      (context?.entity === 'contacts' && link.contactId !== context.id) ||
      (context?.entity === 'companies' &&
        link.companyId !== context.id &&
        (!commercial || link.companyId))
    )
      continue;
    const { address, syncFolderIds, sender, recipients } = row;
    const envelope = { address, syncFolderIds, sender, recipients };
    const readFolder = (current: QueryAdapter) =>
      inboxState(
        current,
        actor.id,
        accountId,
        messageId,
        envelope,
        config.excluded,
      );
    const folderState = await readFolder(q);
    verifyMessages.push(
      async (current) =>
        digest(folderState) === digest(await readFolder(current)),
    );
    if (!folderState) continue;
    const company = link.companyId && companies.get(link.companyId);
    if (useCompany && link.companyId && !company) continue;
    const authored = mailText
      ? authoredMail(row.text, row.subject, row.html)
      : undefined;
    const body = authored?.status === 'ready' ? authored.text : undefined;
    const unresolvedOrder =
      authored?.status === 'uncertain' ? authored.orderId : undefined;
    const orderId = commercial && body ? evidenceOrder(body) : unresolvedOrder;
    const incompleteSource = (sourceOrderId: string | undefined) => {
      if (commercial)
        incomplete.push({
          companyId: company ? company.id : undefined,
          orderId: sourceOrderId,
        });
    };
    if (row.contentStatus != null && row.contentStatus !== 'complete') {
      // A synchronized fragment can omit an order heading or another document.
      incompleteSource(undefined);
      continue;
    }
    if (commercial && authored?.status === 'uncertain')
      incompleteSource(orderId);
    if (commercial && !company) {
      const possibleBody =
        body &&
        ((useDocuments && declaresMailCalloff(body)) ||
          (useOffers && declaresMailOffer(body)) ||
          (useCertificates && declaresMailCertificate(body)));
      if (possibleBody) incompleteSource(orderId);
      if (ctx.attachments === true) {
        const list = jsonValue(row.attachments);
        if (Array.isArray(list)) {
          if (
            inspectMailAttachments(messageId, list).some(
              ({ document }) => document,
            )
          )
            incompleteSource(orderId);
        } else if (list != null) {
          incompleteSource(undefined);
        }
      }
      continue;
    }
    const source = { accountId, messageId };
    const campaignOrigin = useCampaign
      ? campaignMailOrigin(row, folderState.sender, body)
      : undefined;
    if (useCampaign && !campaignOrigin) continue;
    const known =
      contacts && contacts.get(campaignOrigin?.address ?? folderState.sender);
    const contact =
      known &&
      known.contactId === link.contactId &&
      known.companyId === link.companyId
        ? known
        : undefined;
    const replyHeader = {
      receivedAt: row.receivedAt,
      subject: row.subject,
      body,
      inReplyTo: row.inReplyTo,
      references: row.references,
      replyTo: row.replyTo,
      recipient: folderState.recipient,
    };
    const readReply =
      useReplies && contact
        ? (current: QueryAdapter) =>
            mailReplyProof(
              current,
              actor.id,
              source,
              replyHeader,
              folderState.sender,
              contact,
            )
        : undefined;
    const reply = await readReply?.(q);
    if (readReply)
      verifyMessages.push(
        async (current) => digest(reply) === digest(await readReply(current)),
      );
    if (useReplies && !reply) continue;
    const campaignHeader = {
      receivedAt: row.receivedAt,
      internetMessageId: row.internetMessageId,
    };
    const readCampaign =
      campaignOrigin && contact
        ? (current: QueryAdapter) =>
            campaignReplyEvidence(
              current,
              actor.id,
              source,
              campaignHeader,
              campaignOrigin,
              contact,
              {
                actor,
                profileId,
                projectId: ctx.projectId,
                service: ctx.service,
              },
            )
        : undefined;
    const campaign = await readCampaign?.(q);
    if (readCampaign) {
      const campaignVersion = digest(campaign);
      verifyMessages.push(
        async (current) =>
          campaignVersion === digest(await readCampaign(current)),
      );
    }
    if (useCampaign && !campaign) continue;
    const readPotential =
      company && usePotential && body
        ? (current: QueryAdapter) =>
            mailPotentialDocument(current, scope, source, company.id, body)
        : undefined;
    const potential = await readPotential?.(q);
    if (readPotential) {
      const proof = digest(potential);
      verifyMessages.push(
        async (current) => proof === digest(await readPotential(current)),
      );
    }
    const request =
      company && body && check === 'demometal-project'
        ? projectRequest(body, company.id, messageId)
        : undefined;
    const revision = digest(
      version,
      row,
      folderState,
      reply?.dependencies,
      company && company.version,
      potential?.versions,
      campaign?.version,
    );
    const received = row.receivedAt;
    const parsedCalloff =
      useDocuments && company && body
        ? calloffMailDocument(body, company.id, {
            id: messageId,
            version: revision,
            received,
          })
        : undefined;
    if (parsedCalloff?.status === 'incomplete')
      incompleteSource(parsedCalloff.orderId);
    const calloff =
      parsedCalloff?.status === 'ready' ? parsedCalloff : undefined;
    assertCalloffOriginal(docIdentities, calloff);
    const offerBody = useOffers && company ? body : undefined;
    const offer =
      offerBody && company
        ? offerMailDocument(offerBody, company.id)
        : undefined;
    if (!offer && offerBody && declaresMailOffer(offerBody))
      incompleteSource(orderId);
    assertOfferOriginal(offerIdentities, offer);
    const excerpt =
      ctx.mailText === true && (useCampaign || check === 'demometal-project')
        ? ownMailExcerpt(body)
        : undefined;
    if (
      !useCertificates &&
      (!useOffers || offer) &&
      (!usePotential || potential)
    )
      result.push({
        kind: 'mail',
        id: messageId,
        label: offer
          ? offer.offers[0].id + ' · ' + offer.offers[0].version
          : useDocuments
            ? calloff
              ? calloff.fields.documents[0].kind +
                ' · ' +
                calloff.fields.orderId
              : messageId
            : (mailText ? row.subject.trim() : undefined) || messageId,
        version: revision,
        refs: reply?.refs ??
          campaign?.refs ?? [messageId, ...(offer ? [offer.offers[0].id] : [])],
        fields: reply
          ? { messages: reply.messages }
          : request
            ? { request }
            : (potential?.fields ??
              campaign?.fields ??
              calloff?.fields ??
              offer ??
              {}),
        mail: excerpt ? { ...source, excerpt } : source,
      });
    if (useReplies || useCampaign || ctx.attachments !== true) continue;
    const list = jsonValue(row.attachments);
    if (!Array.isArray(list)) {
      if (list != null) incompleteSource(undefined);
      continue;
    }
    const attachments = inspectMailAttachments(messageId, list);
    const files =
      company &&
      (check === 'demometal-project' ||
        useDocuments ||
        usePotential ||
        useCertificates ||
        useOffers) &&
      (await readCopiedMailAttachments(
        q,
        ctx,
        scope,
        {
          ...source,
          assignmentId: row.assignmentId,
          operationId: row.operationId,
        },
        attachments,
        attachmentBudget,
        verifyArchives,
      ));
    let unresolvedAttachment = false;
    let separateAttachmentOrder = false;
    for (const { raw, file: a, document } of attachments) {
      const file = a && files && files.get(a.id);
      if (!file && document) unresolvedAttachment = true;
      if (!a) continue;
      const attachmentId = a.id;
      const fileVersion = digest(revision, raw, file && file.version);
      const fileText = file ? file.pages.join('\f') : undefined;
      if (
        commercial &&
        orderId &&
        fileText &&
        evidenceLines(fileText).some((line) => evidenceOrderLabel.test(line)) &&
        evidenceOrder(fileText) !== orderId
      )
        separateAttachmentOrder = true;
      const readPotentialFile =
        usePotential && fileText && company && file
          ? (current: QueryAdapter) =>
              mailPotentialDocument(
                current,
                scope,
                {
                  ...source,
                  attachment: {
                    id: attachmentId,
                    fingerprint: file.fingerprint,
                  },
                },
                company.id,
                fileText,
              )
          : undefined;
      const potentialFile = await readPotentialFile?.(q);
      if (readPotentialFile) {
        const proof = digest(potentialFile);
        verifyArchives.push(
          async (current) => proof === digest(await readPotentialFile(current)),
        );
      }
      if (
        usePotential &&
        (!potentialFile ||
          (!potentialFile.fields.companyEvidence &&
            !potentialFile.fields.claims.length &&
            !potentialFile.fields.unresolvedPotential))
      )
        continue;
      const drawing =
        fileText && company && check === 'demometal-project'
          ? projectRequest(fileText, company.id, attachmentId)
          : undefined;
      const parsedDelivery =
        fileText && company && useDocuments
          ? calloffMailDocument(fileText, company.id, {
              id: attachmentId,
              version: fileVersion,
              received,
            })
          : undefined;
      if (parsedDelivery?.status === 'incomplete')
        incompleteSource(parsedDelivery.orderId);
      const delivery =
        parsedDelivery?.status === 'ready' ? parsedDelivery : undefined;
      assertCalloffOriginal(docIdentities, delivery);
      const certificate =
        file && company && useCertificates
          ? batchMailDocument(file.pages, company.id, attachmentId, file.format)
          : undefined;
      if (useCertificates && !certificate) {
        if (fileText && declaresMailCertificate(fileText))
          incompleteSource(evidenceOrder(fileText));
        continue;
      }
      const fileOffer =
        fileText && company && useOffers
          ? offerMailDocument(fileText, company.id)
          : undefined;
      if (useOffers && !fileOffer) {
        if (fileText && declaresMailOffer(fileText))
          incompleteSource(evidenceOrder(fileText));
        continue;
      }
      assertOfferOriginal(offerIdentities, fileOffer);
      result.push({
        kind: 'mail',
        id: attachmentId,
        label: fileOffer
          ? fileOffer.offers[0].id + ' · ' + fileOffer.offers[0].version
          : useDocuments
            ? delivery
              ? delivery.fields.documents[0].kind +
                ' · ' +
                delivery.fields.orderId
              : attachmentId
            : a.fileName,
        version: potentialFile
          ? digest(fileVersion, potentialFile.versions)
          : fileVersion,
        refs: [
          messageId,
          attachmentId,
          ...(fileOffer ? [fileOffer.offers[0].id] : []),
          ...(certificate?.documents[0].rows.map(
            ({ reference }) => reference,
          ) ?? []),
        ],
        fields: drawing
          ? { request: drawing }
          : (delivery?.fields ??
            certificate ??
            fileOffer ??
            potentialFile?.fields ??
            {}),
        mail: { ...source, attachmentId, ...(excerpt && { excerpt }) },
      });
    }
    if (unresolvedAttachment)
      incompleteSource(separateAttachmentOrder ? undefined : orderId);
  }
  if (
    result.some(({ fields }) =>
      incomplete.some(
        (source) =>
          typeof fields.companyId === 'string' &&
          (source.companyId === undefined ||
            fields.companyId === source.companyId) &&
          (source.orderId === undefined || fields.orderId === source.orderId),
      ),
    )
  )
    throw new CrmError('conflict', 409);

  // All rechecks use the same committed view, after the file readers finish.
  const verify: MailSnapshotCheck = async (current, reader, connection) => {
    const refreshedContacts = await contactsOf(current, reader);
    const refreshedCompanies = await companiesOf(current, reader);
    if (
      digest(contacts && [...contacts]) !==
        digest(refreshedContacts && [...refreshedContacts]) ||
      digest([...companies]) !== digest([...refreshedCompanies])
    )
      return false;
    let index = 0;
    for await (const page of pages(current))
      if (pageVersions[index++] !== digest(page)) return false;
    if (index !== pageVersions.length) return false;
    for (const check of [...verifyMessages, ...verifyArchives])
      if (!(await check(current, reader, connection))) return false;
    return true;
  };
  return { candidates: result, verify };
}

async function inboxState(
  q: QueryAdapter,
  owner: string,
  accountId: string,
  messageId: string,
  row: Row,
  excluded: readonly string[],
) {
  const delegated = await q
    .selectFrom('officeInboxAccess')
    .select('id')
    .where('ownerId', '=', owner)
    .where('accountId', '=', accountId)
    .executeTakeFirst();
  if (delegated) return;
  const folders = await q
    .selectFrom('mailMessageFolders as mf')
    .leftJoin('mailFolders as f', (join) =>
      join
        .onRef('f.accountId', '=', 'mf.accountId')
        .onRef('f.providerFolderId', '=', 'mf.providerFolderId'),
    )
    .select(['mf.providerFolderId', 'f.type', 'f.name'])
    .where('mf.accountId', '=', accountId)
    .where('mf.messageId', '=', messageId)
    .orderBy('mf.providerFolderId')
    .execute();
  const allowed =
    row.syncFolderIds == null
      ? undefined
      : refs.safeParse(jsonValue(row.syncFolderIds)).data;
  if (
    (row.syncFolderIds != null && !allowed) ||
    !folders.some(
      (f) =>
        f.type === 'inbox' &&
        (!allowed || allowed.includes(String(f.providerFolderId))),
    ) ||
    folders.some(
      (f) =>
        typeof f.type !== 'string' ||
        blockedFolders.has(f.type) ||
        f.name === 'AI Office Quarantine',
    )
  )
    return;
  const identities = await q
    .selectFrom('mailIdentities')
    .select('address')
    .where('accountId', '=', accountId)
    .orderBy('address')
    .execute();
  const owned = new Set(
    [row.address, ...identities.map(({ address }) => address)]
      .map(mailAddress)
      .filter(Boolean),
  );
  const sender = mailAddress(
    fromAddress.safeParse(jsonValue(row.sender)).data?.address,
  );
  const recipients = envelope.safeParse(jsonValue(row.recipients)).data;
  if (
    !sender ||
    owned.has(sender) ||
    !recipients ||
    ![...recipients.to, ...recipients.cc, ...recipients.bcc].some(
      ({ address }) => owned.has(mailAddress(address)),
    ) ||
    excluded.some(
      (value) =>
        mailAddress(value) === sender ||
        (!!senderDomain(sender) &&
          canonicalDomain(value) === senderDomain(sender)),
    )
  )
    return;
  const direct =
    recipients.to.length === 1
      ? mailAddress(recipients.to[0].address)
      : undefined;
  const recipient = direct && owned.has(direct) ? direct : undefined;
  return { folders, identities, sender, recipient };
}

async function prepareMailReader(actor: Actor): Promise<Actor> {
  // SQLite's authorizer shares the connection. Evaluate effective grants
  // before beginning, then pin their revision inside the read transaction.
  const decisions: NonNullable<Actor['decisions']> = {};
  for (const entity of ['companies', 'contacts'] as const) {
    try {
      decisions[`${entity}.read`] = await collectionGrant(
        actor,
        entity,
        'read',
      );
    } catch (error) {
      if (!(error instanceof CrmError && error.status === 403)) throw error;
      decisions[`${entity}.read`] = null;
    }
  }
  const pages = new Map<string, boolean>();
  for (const id of ['home', 'crm-record'])
    pages.set(
      id,
      await actor.scope.can({
        resource: { type: 'page', id },
        action: 'access',
      }),
    );
  return {
    ...actor,
    decisions,
    scope: {
      ...actor.scope,
      can: async ({ resource, action }) =>
        resource.type === 'page' &&
        action === 'access' &&
        pages.get(resource.id) === true,
    },
  };
}

async function consistentMailSnapshot(connection: DatabaseConnection) {
  if (connection.dialect === 'postgres') {
    const client = await connection.client<Knex>();
    await client.raw('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  }
  if (connection.dialect === 'mysql') {
    const client = await connection.client<Knex>();
    const [session] = await client.select<{ isolationLevel: string }[]>(
      client.raw('@@transaction_isolation AS ??', ['isolationLevel']),
    );
    if (
      session?.isolationLevel !== 'REPEATABLE-READ' &&
      session?.isolationLevel !== 'SERIALIZABLE'
    )
      throw new CrmError('conflict', 409);
  }
}

function mailScope({
  actor,
  profileId,
  check,
  mail,
  context,
  calendar,
  attachments,
  mailText,
}: OriginalContext) {
  return digest(
    actor.id,
    profileId,
    check,
    [mail?.accountId, mail?.messageId],
    [context?.entity, context?.id],
    [calendar?.taskId, calendar?.start],
    attachments === true,
    mailText === true,
  );
}

// Read already synchronized originals for an exact, persisted profile assignment.
// This entry point has no Mail service or attachment download capability.
export async function readMailOriginals(
  request: OriginalContext,
  register?: (verify: () => Promise<boolean>) => void,
): Promise<OriginalCandidate[]> {
  const ctx = {
    ...request,
    mail: request.mail && { ...request.mail },
    context: request.context && { ...request.context },
    calendar: request.calendar && { ...request.calendar },
  };
  const { actor, db } = ctx;
  const initialScope = mailScope(ctx);
  const sameScope = () =>
    request.actor === actor &&
    request.db === db &&
    mailScope(request) === initialScope;
  const identity = actor.scope.identity;
  if (
    ctx.calendar ||
    identity.keyScope ||
    identity.principal?.type !== 'user' ||
    identity.principal.id !== actor.id ||
    actor.via ||
    actor.origin ||
    actor.transaction ||
    actor.decisions
  )
    return [];
  const workspace = () => actor.scope.can(MAIL_ACCESS.workspace);
  if (!(await workspace())) {
    register?.(async () => sameScope() && !(await workspace()) && sameScope());
    return [];
  }
  const q = ctx.db.query();
  try {
    const grants = await grantSnapshot(q, actor.id);
    const profile = await mailProfile(q, ctx);
    if (!profile && !register) return [];
    const sourcePolicy = await policyStamp(q, actor.id, ctx.profileId);
    const usesPrice = ctx.check === 'np-antwort' && Boolean(profile);
    const price = usesPrice ? await mailOfferAccess(q, ctx) : undefined;
    const candidateContext = price
      ? { ...ctx, mailText: price.mailText, attachments: price.attachments }
      : ctx;
    const inspected =
      profile && (!usesPrice || price)
        ? await mailCandidates(q, candidateContext, profile)
        : undefined;
    const candidates = inspected?.candidates ?? [];
    if (!register && !candidates.length) return [];

    const verify = async () => {
      if (!sameScope() || !(await workspace())) return false;
      const reader = await prepareMailReader(actor);
      const sameAuthorization = async (current: QueryAdapter) =>
        (await grantSnapshot(current, actor.id)) === grants &&
        (await policyStamp(current, actor.id, ctx.profileId)) === sourcePolicy;
      const sameBinding = async (current: QueryAdapter, reader: Actor) =>
        (await mailProfile(current, { ...ctx, actor: reader }))?.version ===
          profile?.version &&
        (!usesPrice ||
          (await mailOfferAccess(current, ctx))?.version === price?.version);
      const valid = await db.transaction(async (connection) => {
        await consistentMailSnapshot(connection);
        const current = connection.query;
        if (
          !(await sameAuthorization(current)) ||
          !(await sameBinding(current, reader))
        )
          return false;
        if (inspected && !(await inspected.verify(current, reader, connection)))
          throw new CrmError('conflict', 409);
        return true;
      });
      return (
        valid &&
        (await workspace()) &&
        (await sameAuthorization(q)) &&
        (await sameBinding(q, actor)) &&
        sameScope()
      );
    };
    if (register) {
      // Combined readers invoke this after reading their other sources. Keep
      // empty selections and negative proofs in scope, without re-extracting.
      register(async () => {
        try {
          return await verify();
        } catch (error) {
          if (error instanceof CrmError && [403, 409].includes(error.status))
            return false;
          throw error;
        }
      });
      return candidates;
    }
    return (await verify()) ? candidates : [];
  } catch (error) {
    if (error instanceof CrmError && error.status === 403) {
      register?.(async () => false);
      return [];
    }
    throw error;
  }
}
