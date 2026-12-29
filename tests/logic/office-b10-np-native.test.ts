// @vitest-environment node
import { createHash, randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import {
  DEMO_MAIL_NAME,
  DEMO_MAIL_SECRET,
  DEMO_MAIL_TYPE,
} from '../../server/providers/crm/demo-mail.js';
import { crmToken } from '../../server/providers/crm/index.js';
import {
  publishEvidence,
  type EvidenceSource,
} from '../../server/providers/crm/office-beleg-target.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import { samplePdf } from './office-beleg-fixtures.js';
import { insertEvidenceMail } from './office-evidence-mail-fixture.js';

register();

const origin = 'http://localhost';
const tenantId = 'commercial-review-isolated';
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_SAMPLE_ROUND', '0');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
vi.stubEnv('AI_OFFICE_PREVIEW_AUTOLOGIN', 'false');
vi.stubEnv('OFFICE_LOCAL_PROBES', '1');
vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');
vi.stubEnv('APP_SERVER_PORT', '14914');
vi.stubEnv('OFFICE_TENANT_ID', tenantId);
const test = createAppTest({
  createServer: createStandaloneServer,
  scope: 'test',
  connections: ['main'],
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'isolated-commercial-check-at-least-32-characters',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: 'localhost',
          port: 465,
          secure: true,
          auth: { user: 'test@example.test', pass: 'test-password' },
          from: 'test@example.test',
        },
      },
    },
  },
});

test('B10-NP-05: runs the review through a signed session, native CRM and mailbox ownership with live grant revocation', async ({
  app,
  testApp,
  connection: { query },
  onTestFinished,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'commercial-reviewer@example.invalid',
    password: randomUUID(),
  };
  const created = await admin.fetch('/users', {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify({
      ...credentials,
      name: 'Commercial reviewer',
      roleScopes: { app: ['crm-sales-representative'] },
    }),
  });
  expect(created.status).toBe(201);
  const session = await signIn(testApp, credentials);
  const sets = app.container.resolve(authorizationToken).permissionSets;
  const permissionSet = 'synthetic-commercial-review-settings';
  await sets.create({
    key: permissionSet,
    title: 'Synthetic commercial reviewer',
    grants: [
      {
        resource: { type: 'crm', id: 'settings' },
        actions: [{ action: 'manage' }],
      },
      {
        resource: { type: 'settings', id: 'crm' },
        actions: [{ action: 'manage' }],
      },
    ],
  });
  await sets.assign({
    permissionSet,
    subject: { type: 'user', id: session.user.id },
  });
  const crm = app.container.resolve(crmToken);
  const actor = crmActor(crm.authz, session.user);
  const mail = app.container.resolve(mailServiceToken);
  const alias = 'warehouse@example.invalid';
  const address = 'vendor@example.invalid';
  const company = await crm.save(actor, 'companies', {
    name: 'Isolated warehouse vendor',
  });
  const contact = await crm.save(actor, 'contacts', {
    name: 'Isolated deliveries',
    companyId: company.id,
    email: address,
    employed: true,
  });
  const account = await mail.connectAccount(
    { actorId: actor.id },
    {
      provider: { type: DEMO_MAIL_TYPE, name: DEMO_MAIL_NAME },
      address: alias,
      username: alias,
      password: DEMO_MAIL_SECRET,
      initialSyncReceivedAfter: new Date().toISOString(),
    },
  );
  const scope = {
    tenantId,
    userId: actor.id,
    profileId: randomUUID(),
    relationshipId: randomUUID(),
  };
  const id = randomUUID();
  const field = randomUUID();
  const wish = randomUUID();
  const orderId = 'warehouse-91';
  const lineId = '01';
  const now = new Date().toISOString();
  const received = Date.parse('2026-04-04T11:00:00Z');
  const date = '2026-04-04';
  const messageId = randomUUID();
  const folderId = 'INBOX';
  const bytes = samplePdf('D91 18 m ' + date);
  const file = {
    ...scope,
    id: randomUUID(),
    kind: 'invoice' as const,
    orderId,
    messageId,
    version: 'v1',
    name: 'delivery.pdf',
    readable: true,
    mime: 'application/pdf',
    digest: createHash('sha256').update(bytes).digest('hex'),
    base64: bytes.toString('base64'),
  };
  const relation = {
    ...scope,
    companyId: String(company.id),
    contactId: String(contact.id),
    address,
    direction: 'in' as const,
    role: 'supplier',
    from: 0,
    archived: false,
    sourceId: 'warehouse',
    numberRangeId: 'delivery',
    customerNumber: '91',
  };
  const message = {
    ...scope,
    messageId,
    threadId: 'warehouse-91',
    folderId,
    accountId: account.id,
    at: received,
    readable: true,
    automatic: false,
    revision: 1,
    direction: 'in' as const,
    party: 'Warehouse vendor',
    text: 'Isolated delivery',
  };
  const source: EvidenceSource = {
    scope,
    active: true,
    providerVerified: true,
    ruleVersion: '1',
    expiresAt: Date.now() + 120_000,
    accountId: account.id,
    alias,
    inboxId: folderId,
    folderIds: [folderId],
    labelId: '',
    move: false,
    rows: [orderId, lineId, file.id, messageId],
    fields: [field, 'Lieferung', 'Rechnung', 'Menge'],
    readMail: true,
    readFiles: true,
    readPrices: false,
    actions: [],
    services: [],
    relation,
    relations: [relation],
    messages: [message],
    files: [file],
    rootId: 'warehouse',
    folders: [],
    drafts: [],
    evidence: [],
    editions: [],
    visits: [],
    tasks: { owners: [], owner: '', zone: 'UTC', existing: [] },
    lines: [
      {
        ...relation,
        orderId,
        lineId,
        validFrom: 0,
        revision: 1,
        orderNumber: '91',
        lineNumber: '01',
        plantId: 'east',
        sku: 'cable',
        quantity: 30,
        unit: 'm',
        contactActive: true,
        contactCompanyId: relation.companyId,
        roleAddress: address,
        tableId: id,
        requestedDateFieldId: wish,
        confirmedDateFieldId: field,
        requestedDate: null,
        confirmedDate: '2026-04-04',
        writable: false,
      },
    ],
    facts: [
      {
        lineId,
        kind: 'Lieferung',
        quantity: 18,
        unit: 'm',
        documentId: file.id,
        version: file.version,
        location: 'Page 1',
        source: {
          orderId,
          digest: file.digest,
          positionId: 'D91',
          fields: {
            quantity: { page: 1, line: 1, column: 2, raw: '18' },
            unit: { page: 1, line: 1, column: 3, raw: 'm' },
            day: { page: 1, line: 1, column: 4, raw: date },
          },
        },
      },
    ],
  };
  await query
    .insertInto('officeProfileData')
    .values({
      ownerId: scope.userId,
      profileId: scope.profileId,
      revision: 1,
      model: JSON.stringify({
        receipts: [],
        tables: [
          {
            id,
            kind: 'Eigene Tabelle',
            name: 'Kabel',
            fields: [
              {
                id: field,
                name: 'Lieferdatum',
                type: 'Datum',
                read: true,
                write: false,
                protected: true,
              },
            ],
          },
        ],
      }),
    })
    .execute();
  const preference = (section: string, value: object) => ({
    id: randomUUID(),
    userId: scope.userId,
    createdAt: now,
    updatedAt: now,
    key: 'office.r14.' + scope.profileId + section,
    value: JSON.stringify(value),
  });
  const rights = (extra: string) => ({
    'Rolle der Testperson': 'Leser',
    'Aktionen je Profil': 'Tabelle lesen, Mailtext' + extra,
  });
  const actionPreference = preference('.5.0', rights(', Anhänge'));
  await query
    .insertInto('userPreferences')
    .values([
      actionPreference,
      preference('.2.0', { 'Verbundene Dienste': 'Mail' }),
    ])
    .execute();
  await insertEvidenceMail(query, account.id, messageId, received);
  await publishEvidence(query, source, 0);

  const getMessage = vi
    .spyOn(mail, 'getMessage')
    .mockImplementation(async (ctx, accountId, id) => {
      expect([ctx.actorId, accountId, id]).toEqual([
        actor.id,
        account.id,
        messageId,
      ]);
      return {
        id,
        accountId,
        providerMessageId: id,
        replyTo: [],
        references: [],
        labelIds: [],
        cc: [],
        bcc: [],
        subject: 'Beleg',
        read: true,
        starred: false,
        draft: false,
        hasAttachments: true,
        todo: false,
        conversationId: message.threadId,
        folderIds: [folderId],
        from: { address },
        to: [{ address: alias }],
        text: message.text,
        receivedAt: new Date(received).toISOString(),
        attachments: [
          {
            id: file.id,
            providerAttachmentId: file.id,
            inline: false,
            messageId,
            fileName: file.name,
            size: bytes.length,
            contentType: file.mime,
          },
        ],
      };
    });
  const getAttachment = vi
    .spyOn(mail, 'getAttachment')
    .mockImplementation(async (ctx, accountId, id, fileId) => {
      expect([ctx.actorId, accountId, id, fileId]).toEqual([
        actor.id,
        account.id,
        messageId,
        file.id,
      ]);
      return {
        fileName: file.name,
        contentType: file.mime,
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
      };
    });
  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  onTestFinished(() => {
    getMessage.mockRestore();
    getAttachment.mockRestore();
    send.mockRestore();
  });

  const call = () =>
    session.fetch('/systemSettings/officeEvidence', {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify({
        action: 'view',
        profileId: scope.profileId,
        relationshipId: scope.relationshipId,
        filter: {
          phrase: '',
          party: '',
          commercial: {
            orderId,
            at: Date.parse('2026-04-07T12:00:00Z'),
            quoteIds: ['missing'],
            policy: {
              invoiceDays: 3,
              deliveryToleranceDays: 1,
              reportStartDay: 1,
              reportEndDay: 5,
              reportFreshMinutes: 45,
              timeZone: 'Europe/Berlin',
            },
          },
        },
      }),
    });
  const response = await call();
  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(data.commercial).toMatchObject({
    lines: [
      {
        lineId,
        delivery: {
          delivered: 18,
          open: 12,
          entries: [{ documentId: file.id }],
        },
        invoice: { open: 18, status: 'due' },
      },
    ],
  });
  expect(data.commercial).not.toHaveProperty('prices');
  await query
    .updateTable('userPreferences')
    .set({ value: JSON.stringify(rights('')) })
    .where('id', '=', actionPreference.id)
    .execute();
  expect((await call()).status).toBe(403);
  expect(send).not.toHaveBeenCalled();
});
