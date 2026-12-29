import { digest } from '../../../server/providers/crm/c-profile.js';
import { createHash, randomUUID } from 'node:crypto';
import type { startCoding06Activated } from './coding06-activated.js';
import {
  editorSession,
  mutate,
} from '../../playwright/office-editor-lifecycle-api.js';
import { mailContextData, profileDraft } from './coding06-mail-context.js';

export async function bindOriginalCompany({
  app,
  session,
  profileId,
}: Awaited<ReturnType<typeof startCoding06Activated>>) {
  const q = app.database.query();
  const scope = randomUUID().replaceAll('-', '').repeat(2);
  const ownerId = session.user.id;
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      slug: 'originals',
      ownerId,
      label: 'Synthetic originals',
      programIndustries: '[]',
    })
    .execute();
  await q
    .insertInto('officeProfileBindings')
    .values({
      id: profileId,
      scope,
      ownerId,
      revision: 1,
      config: JSON.stringify({ id: profileId, scope, draft: false }),
    })
    .execute();
  const login = {
    email: 'seller-original@example.test',
    password: 'isolated-seller-originals-password',
  };
  await mailContextData(
    mutate(session, '/users', {
      ...login,
      name: 'Synthetic seller',
      roleScopes: { app: ['crm-sales-representative'] },
    }),
    201,
  );
  const seller = (await editorSession(app, login)).user.id;
  const company = await mailContextData<{ id: string }>(
    mutate(session, '/companies', { ownerId: seller, name: 'Nord Testwerk' }),
    201,
  );
  const companyId = company.id;
  await q
    .insertInto('officeAcqMembers')
    .values({
      id: randomUUID(),
      mandateId: scope,
      companyId,
      externalId: randomUUID(),
      industry: 'print',
    })
    .execute();
  const contact = await mailContextData<{ id: string }>(
    mutate(session, '/contacts', {
      ownerId: seller,
      companyId,
      name: 'Nora Testperson',
      jobTitle: 'Einkauf',
      employed: true,
      email: 'nora@original.example.test',
    }),
    201,
  );
  const contactId = contact.id;
  await q
    .insertInto('officeAcqPeople')
    .values({
      id: randomUUID(),
      mandateId: scope,
      contactId,
      companyId,
      externalId: randomUUID(),
    })
    .execute();
  await q
    .updateTable('officeProfileBindings')
    .set({
      config: JSON.stringify({
        ...profileDraft('', 'Synthetische Katalogprüfung'),
        revision: 1,
        id: profileId,
        scope,
        draft: false,
        companies: [companyId],
        contacts: [contactId],
        accounts: [],
        excluded: [],
      }),
    })
    .where('id', '=', profileId)
    .execute();
  return { scope, companyId, contactId, q };
}

export async function assignedInbox(
  fixture: Awaited<ReturnType<typeof startCoding06Activated>>,
  crm: Awaited<ReturnType<typeof bindOriginalCompany>>,
) {
  const { profileId, session } = fixture;
  const { q, scope, companyId, contactId } = crm;
  const ownerId = session.user.id,
    accountId = randomUUID(),
    address = 'office@original.example.test',
    at = '2026-06-05T07:00:00.000Z';
  await q
    .updateTable('officeProfileBindings')
    .set({
      revision: 2,
      config: JSON.stringify({
        ...profileDraft(accountId, 'Synthetische Katalogprüfung'),
        revision: 2,
        id: profileId,
        scope,
        draft: false,
        accounts: [accountId],
        contacts: [contactId],
        companies: [companyId],
        excluded: [],
      }),
    })
    .where('id', '=', profileId)
    .execute();
  await q
    .insertInto('mailAccounts')
    .values({
      id: accountId,
      userId: ownerId,
      address,
      providerType: 'imap-smtp',
      providerName: 'fixture',
      credentialReference: 'no-credential',
      scopes: '[]',
      status: 'active',
      createdAt: at,
      updatedAt: at,
    })
    .execute();
  await q
    .insertInto('mailFolders')
    .values({
      id: randomUUID(),
      accountId,
      providerFolderId: 'INBOX',
      type: 'inbox',
      name: 'Inbox',
      kind: 'folder',
    })
    .execute();
  return async (subject: string, text: string, received = at) => {
    const id = randomUUID();
    await q
      .insertInto('mailMessages')
      .values({
        id,
        accountId,
        providerMessageId: id,
        internetMessageId: '<' + id + '@example.test>',
        subject,
        text,
        sender: JSON.stringify({ address: 'nora@original.example.test' }),
        recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
        replyTo: '[]',
        attachments: '[]',
        references: '[]',
        sortAt: received,
        receivedAt: received,
        contentStatus: 'complete',
        createdAt: at,
        updatedAt: at,
      })
      .execute();
    await q
      .insertInto('mailMessageFolders')
      .values({ accountId, messageId: id, providerFolderId: 'INBOX' })
      .execute();
    await q
      .insertInto('officeMessageTargets')
      .values({
        id: digest(ownerId, accountId, id),
        ownerId,
        accountId,
        messageId: id,
        profileId,
        operationId: randomUUID(),
        due: at,
        zone: 'UTC',
        at,
        revision: 1,
        selection: JSON.stringify({ contactId, companyId }),
      })
      .execute();
    return { accountId, messageId: id };
  };
}

// Real profile metadata and real native links, scoped to this isolated app.
export async function originalTables(
  fixture: Awaited<ReturnType<typeof startCoding06Activated>>,
  crm: Awaited<ReturnType<typeof bindOriginalCompany>>,
) {
  const { profileId, session } = fixture;
  const { q, scope, companyId } = crm;
  const stored = await q
    .selectFrom('officeProfileData')
    .select(['model', 'revision'])
    .where('profileId', '=', profileId)
    .executeTakeFirstOrThrow();
  const model = JSON.parse(String(stored.model)) as { tables: object[] };
  let schemaRevision = Number(stored.revision);
  return async (
    name: string,
    columns: Record<string, string | { id: string; name: string }>,
  ) => {
    const id = randomUUID();
    const fields = Object.entries(columns).map(([fieldEN, kind]) => ({
      id: randomUUID(),
      name: fieldEN.replaceAll('.', ' '),
      type: typeof kind === 'string' ? kind : 'Beziehung',
      read: true,
      write: true,
      options: {
        fieldEN,
        choices: '',
        currency: '',
        relation: typeof kind === 'string' ? '' : kind.name,
        ...(typeof kind !== 'string' && { relationTableId: kind.id }),
        mandatory: false,
        initial: '',
        recordValue: '',
        visible: ['Vertrieb', 'Leitung'],
        legacy: false,
      },
    }));
    model.tables.push({ id, kind: 'Eigene Tabelle', name, fields });
    await q
      .updateTable('officeProfileData')
      .set({ model: JSON.stringify(model), revision: ++schemaRevision })
      .where('profileId', '=', profileId)
      .execute();
    return {
      id,
      name,
      async add(
        values: Record<string, string | boolean>,
        nativeId = companyId,
        entity = 'companies',
      ) {
        const recordId = randomUUID();
        await q
          .insertInto('officeBusinessRecords')
          .values({
            id: recordId,
            ownerId: session.user.id,
            profileId,
            scopeId: scope,
            tableId: id,
            revision: 1,
            schemaRevision,
            name,
            nativeEntity: entity,
            nativeId,
            nativeCompanyId: companyId,
            values: JSON.stringify(
              Object.fromEntries(
                fields.map((f) => [f.id, values[f.options.fieldEN]]),
              ),
            ),
          })
          .execute();
        return recordId;
      },
    };
  };
}
export async function calloffDocuments(
  add: Awaited<ReturnType<typeof assignedInbox>>,
  orderId: string,
) {
  const insert = (
    kind: string,
    rows: string,
    received = '2026-05-04T10:00:00Z',
  ) =>
    add(
      kind,
      'Bestellnummer: ' +
        orderId +
        '\nBelegart: ' +
        kind +
        '\nPositionen:\n' +
        rows,
      received,
    );
  const documents = [];
  for (const line of [
    '01 22 t 2026-04-24',
    '02 12 t 2026-05-03',
    '02 12 t 2026-05-03',
    '03 6 t 2026-04-21',
  ])
    documents.push(await insert('Lieferung', line));
  await insert('Avis', '02 7 t 2026-05-05');
  await insert('Rechnung', '01 22 t 2026-05-04');
  await insert('Lieferung', '02 10 t 2026-05-07', '2026-05-07T08:00:00Z');
  await add(
    'Fremde Bestellung',
    'Bestellnummer: other\nBelegart: Lieferung\nPositionen:\n02 9 t 2026-05-05',
    '2026-05-05T10:00:00Z',
  );
  return { insert, documents };
}
export async function archiveFixture(
  fixture: Awaited<ReturnType<typeof startCoding06Activated>>,
  crm: Awaited<ReturnType<typeof bindOriginalCompany>>,
) {
  const { q, scope } = crm;
  const { session, profileId } = fixture;
  const ownerId = session.user.id,
    archive = randomUUID(),
    at = '2026-06-05T07:00:00.000Z';
  await q
    .insertInto('officeProfileBindings')
    .values({
      id: archive,
      ownerId,
      scope,
      revision: 1,
      config: JSON.stringify({
        ...profileDraft('', 'Belegarchiv'),
        accounts: [],
        revision: 1,
        id: archive,
        scope,
        draft: false,
      }),
    })
    .execute();
  const grant = randomUUID();
  await q
    .insertInto('userPreferences')
    .values({
      id: grant,
      userId: ownerId,
      key: 'office.r14.' + archive + '.5.0',
      createdAt: at,
      updatedAt: at,
      value: JSON.stringify({
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': 'Tabelle lesen, Anhänge',
      }),
    })
    .execute();
  return {
    grant,
    async copy(
      { accountId, messageId }: { accountId: string; messageId: string },
      bytes: Buffer,
    ) {
      const target = await q
        .selectFrom('officeMessageTargets')
        .select(['operationId', 'id'])
        .where('messageId', '=', messageId)
        .executeTakeFirstOrThrow();
      const native = {
        providerAttachmentId: 'certificate',
        fileName: 'Pruefzeugnis.pdf',
        contentType: 'application/pdf',
        size: bytes.length,
        inline: false,
      };
      await q
        .updateTable('mailMessages')
        .set({ attachments: JSON.stringify([native]) })
        .where('id', '=', messageId)
        .execute();
      const historyId = randomUUID(),
        attachmentId = messageId + ':certificate';
      await q
        .insertInto('officeProfileHistory')
        .values({
          id: historyId,
          ownerId,
          sourceId: profileId,
          profileId: archive,
          sourceOperation: target.operationId,
          target: target.id,
          mode: 'copy',
          createdAt: at,
          snapshot: null,
        })
        .execute();
      await q
        .insertInto('officeProfileAttachments')
        .values({
          id: randomUUID(),
          historyId,
          source: digest(accountId, messageId, attachmentId),
          version: digest({ ...native, id: attachmentId, messageId }),
          name: native.fileName,
          size: bytes.length,
          payload: JSON.stringify({
            base64: bytes.toString('base64'),
            sha256: createHash('sha256').update(bytes).digest('hex'),
          }),
        })
        .execute();
    },
  };
}

export async function projectTables(
  table: Awaited<ReturnType<typeof originalTables>>,
) {
  const drawings = await table('Zeichnungen', {
    'drawing.number': 'Text',
    'drawing.revision': 'Text',
    'drawing.approvalDate': 'Datum',
  });
  const projects = await table('Vorgänge', {
    'project.number': 'Text',
    'project.date': 'Datum',
    'project.drawing': drawings,
    'project.status': 'Text',
    'project.openQuantity': 'Dezimalzahl',
  });
  return { drawings, projects };
}
