// @vitest-environment node
import { createHash, randomUUID } from 'node:crypto';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { expect, it, vi } from 'vitest';
import profileMigration from '../../database/main/migrations/202612180003_office_profile_data.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import {
  evidenceAction,
  evidenceInput,
} from '../../server/providers/crm/office-beleg-service.js';
import {
  publishEvidence,
  type EvidenceSource,
} from '../../server/providers/crm/office-beleg-target.js';
import { samplePdf } from './office-beleg-fixtures.js';

it('reads field provenance from the selected original under live row, file and price grants', async () => {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  const scope = {
    userId: 'reader',
    tenantId: 'mandate',
    profileId: randomUUID(),
    relationshipId: 'buyer',
  };
  const table = randomUUID(),
    wish = randomUUID(),
    confirmed = randomUUID();
  const relation = {
    ...scope,
    companyId: 'company',
    contactId: 'contact',
    address: 'buyer@example.invalid',
    sourceId: 'crm',
    numberRangeId: 'range',
    customerNumber: '100',
    direction: 'in' as const,
    role: 'buyer',
    from: 0,
    archived: false,
  };
  const message = {
    ...scope,
    messageId: 'msg',
    accountId: 'mail',
    threadId: 'thread',
    folderId: 'inbox',
    direction: 'in' as const,
    at: 100,
    readable: true,
    automatic: false,
    revision: 1,
    party: 'Test',
    text: 'Synthetische Bestellung',
  };
  const line = {
    ...relation,
    orderId: 'order',
    lineId: 'position',
    revision: 4,
    validFrom: 0,
    orderNumber: 'PO-1',
    lineNumber: '01',
    plantId: 'plant',
    sku: 'sku',
    quantity: 12000,
    unit: 'pcs',
    contactActive: true,
    contactCompanyId: relation.companyId,
    roleAddress: relation.address,
    tableId: table,
    requestedDateFieldId: wish,
    confirmedDateFieldId: confirmed,
    requestedDate: '2027-01-03',
    confirmedDate: null,
    writable: false,
    commercial: {
      price: '19.95',
      basis: 1000,
      currency: 'EUR',
      drawing: 'D2',
      cancelled: false,
      deliveries: [],
    },
  };
  const text = 'PO-1 01 plant sku 12000 pcs 2027-01-03';
  const mime = 'application/pdf';
  let bytes = samplePdf(text);
  const file = (version: string) => ({
    ...scope,
    id: 'pdf',
    orderId: 'order',
    kind: 'order' as const,
    readable: true,
    version,
    mime,
    name: 'order.pdf',
    messageId: 'msg',
    wishTable: true,
    digest: createHash('sha256').update(bytes).digest('hex'),
    base64: bytes.toString('base64'),
  });
  const doc = file('v1');
  const source: EvidenceSource = {
    scope,
    active: true,
    providerVerified: true,
    ruleVersion: '1',
    expiresAt: Date.now() + 600000,
    accountId: message.accountId,
    alias: 'team@example.invalid',
    inboxId: 'inbox',
    folderIds: ['inbox'],
    labelId: '',
    move: false,
    actions: [],
    services: [],
    rows: ['position', 'order', 'pdf', 'msg'],
    fields: [wish, confirmed],
    readMail: true,
    readFiles: true,
    readPrices: false,
    relation,
    relations: [relation],
    messages: [message],
    files: [doc],
    rootId: 'root',
    folders: [],
    drafts: [],
    lines: [line],
    evidence: [],
    editions: [],
    visits: [],
    tasks: { owners: [], owner: '', zone: 'UTC', existing: [] },
  };
  try {
    await db.connect();
    const builder = db.builder();
    for (const migration of [evidenceMigration, profileMigration])
      await migration.up({ builder } as never);
    await builder.createCollection('userPreferences', (c) => {
      c.string('userId');
      c.string('key');
      c.json('value');
    });
    const q = db.query();
    await q
      .insertInto('officeProfileData')
      .values({
        ownerId: scope.userId,
        profileId: scope.profileId,
        revision: 1,
        model: JSON.stringify({
          receipts: [],
          tables: [
            {
              id: table,
              kind: 'Eigene Tabelle',
              name: 'Positionen',
              fields: [
                {
                  id: wish,
                  name: 'Wunsch',
                  type: 'Datum',
                  read: true,
                  write: false,
                },
                {
                  id: confirmed,
                  name: 'Bestätigung',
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
    const key = 'office.r14.' + scope.profileId;
    const rights = (extra: string) =>
      JSON.stringify({
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': 'Tabelle lesen, Mailtext, Anhänge' + extra,
      });
    await q
      .insertInto('userPreferences')
      .values([
        {
          userId: scope.userId,
          key: key + '.2.0',
          value: JSON.stringify({ 'Verbundene Dienste': 'Mail' }),
        },
        { userId: scope.userId, key: key + '.5.0', value: rights(', Wissen') },
      ])
      .execute();
    const setRights = (extra: string) =>
      q
        .updateTable('userPreferences')
        .set({ value: rights(extra) })
        .where('key', '=', key + '.5.0')
        .execute();
    vi.stubEnv('OFFICE_LOCAL_PROBES', '1');
    vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');
    vi.stubEnv('APP_SERVER_PORT', '14914');
    vi.stubEnv('OFFICE_TENANT_ID', scope.tenantId);

    const service = {
      database: db,
      get: async (_actor: unknown, kind: string) =>
        kind === 'companies'
          ? { name: 'Fiktive Firma' }
          : { email: relation.address, companyId: relation.companyId, employed: true },
    };
    const mail = {
      listAccounts: async () => [
        {
          id: source.accountId,
          userId: scope.userId,
          status: 'active',
          address: source.alias,
        },
      ],
      getMessage: async () => ({
        id: message.messageId,
        text: message.text,
        accountId: message.accountId,
        folderIds: [message.folderId],
        conversationId: message.threadId,
        receivedAt: new Date(message.at).toISOString(),
        from: { address: relation.address },
        to: [{ address: source.alias }],
        attachments: [
          {
            id: doc.id,
            messageId: message.messageId,
            fileName: doc.name,
            size: bytes.length,
            contentType: mime,
          },
        ],
      }),
      getAttachment: async () => ({
        fileName: doc.name,
        contentType: mime,
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
      }),
    };
    const view = (documentId?: string) =>
      evidenceAction(
        service as never,
        {
          id: scope.userId,
          capabilities: { 'settings.manage': true },
        } as never,
        mail as never,
        evidenceInput.parse({
          action: 'view',
          profileId: scope.profileId,
          relationshipId: scope.relationshipId,
          filter: { documentId, phrase: '', party: '' },
        }),
      );
    await publishEvidence(q, source, 0);
    expect(await view()).not.toHaveProperty('positionEvidence');
    expect(await view('other')).not.toHaveProperty('positionEvidence');
    expect(await view(doc.id)).toMatchObject({
      positionEvidence: {
        fileId: doc.id,
        version: 'v1',
        orderId: line.orderId,
        digest: doc.digest,
        messageId: message.messageId,
        pagination: 'pages',
        lines: [
          {
            lineId: line.lineId,
            revision: line.revision,
            fields: {
              quantity: { page: 1, line: 1, column: 5, raw: '12000' },
              requestedDate: { page: 1, line: 1, column: 7, raw: '2027-01-03' },
            },
          },
        ],
      },
    });
    bytes = samplePdf(text + ' 19,95 1000 EUR D2');
    await expect(view(doc.id)).rejects.toMatchObject({ status: 403 });
    const priced = file('v2');
    await publishEvidence(q, { ...source, files: [priced] }, 1);
    const withheld = await view(doc.id);
    expect(withheld).not.toHaveProperty('positionEvidence');
    expect(JSON.stringify(withheld)).not.toContain('19,95');
    await setRights(', Wissen, Preis');
    const commercial = { ...source, files: [priced], readPrices: true };
    await publishEvidence(q, commercial, 2);
    expect(await view(doc.id)).toMatchObject({
      positionEvidence: {
        version: 'v2',
        digest: priced.digest,
        lines: [
          {
            fields: {
              price: { page: 1, line: 1, column: 8, raw: '19,95' },
              basis: { page: 1, line: 1, column: 9, raw: '1000' },
            },
          },
        ],
      },
    });
    await publishEvidence(q, { ...commercial, fields: [confirmed] }, 3);
    expect(await view(doc.id)).not.toHaveProperty('positionEvidence');
    await setRights(', Preis');
    await expect(view(doc.id)).rejects.toMatchObject({ status: 403 });
  } finally {
    vi.unstubAllEnvs();
    await db.destroy();
  }
}, 15000);
