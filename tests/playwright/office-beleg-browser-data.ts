import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import {
  evidenceAction,
  evidenceInput,
} from '../../server/providers/crm/office-beleg-service.js';
import type { EvidenceSource } from '../../server/providers/crm/office-beleg-target.js';
import profileMigration from '../../database/main/migrations/202612180003_office_profile_data.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import { samplePdf } from '../logic/office-beleg-fixtures.js';

export async function createBelegBrowserData(sourcePath: string) {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  try {
    await db.connect();
    const builder = db.builder();
    for (const migration of [
      evidenceMigration,
      profileMigration,
      versions,
      states,
      ledger,
    ])
      await migration.up({ builder } as never);
    await builder.createCollection('userPreferences', (c) => {
      c.string('userId');
      c.string('key');
      c.json('value');
    });
    const q = db.query();
    const scope = {
      userId: 'acceptance-reader',
      tenantId: 'isolated-test',
      profileId: randomUUID(),
      relationshipId: 'synthetic-buyer',
    };
    const flowId = randomUUID(),
      table = randomUUID(),
      wish = randomUUID(),
      confirmed = randomUUID();
    const relation = {
      ...scope,
      companyId: 'test-company',
      contactId: 'test-contact',
      address: 'buyer@example.invalid',
      sourceId: 'fixture-crm',
      numberRangeId: 'test-range',
      customerNumber: '100',
      direction: 'in' as const,
      role: 'buyer',
      from: 0,
      archived: false,
    };
    const accountId = 'test-mail',
      alias = 'office@example.invalid';
    const date = '2027-01-03';
    const row = (
      orderId: string,
      number: string,
      position: string,
      quantity: number,
      price: string,
      basis: number,
    ) => ({
      ...relation,
      orderId,
      orderNumber: number,
      lineNumber: position,
      lineId: orderId + '-' + position,
      revision: 4,
      validFrom: 0,
      plantId: 'PLANT',
      sku: 'ART-' + position,
      quantity,
      unit: 'pcs',
      contactActive: true,
      contactCompanyId: relation.companyId,
      roleAddress: relation.address,
      tableId: table,
      requestedDateFieldId: wish,
      confirmedDateFieldId: confirmed,
      requestedDate: date,
      confirmedDate: null,
      writable: false,
      commercial: {
        price,
        basis,
        currency: 'EUR',
        drawing: 'D2',
        cancelled: false,
        deliveries: [],
      },
    });
    const lines = [
      row('ORDER-A', 'PO-1', '01', 2, '10.00', 1),
      row('ORDER-A', 'PO-1', '02', 12000, '19.95', 1000),
      row('ORDER-B', 'PO-2', '01', 10, '12.30', 1),
    ];
    const pageOne = 'PO-1 01 PLANT ART-01 2 pcs ' + date + ' 10.00 1 EUR D2';
    const pageTwo =
      'PO-1 02 PLANT ART-02 12000 pcs ' + date + ' 19,95 1000 EUR D2';
    const file = (
      id: string,
      name: string,
      version: string,
      text: string,
      more: string[],
      at: number,
      orderId = 'ORDER-A',
      kind: 'order' | 'invoice' = 'order',
    ) => {
      const bytes = samplePdf(text, more);
      const message = {
        ...scope,
        messageId: 'msg-' + id,
        accountId,
        threadId: 'thread-' + id,
        folderId: 'inbox',
        direction: 'in' as const,
        at,
        readable: true,
        automatic: false,
        revision: 1,
        party: 'Fiktive Firma',
        text: 'Synthetische Originalquelle',
      };
      return {
        bytes,
        message,
        metadata: {
          ...scope,
          id,
          orderId,
          kind,
          readable: true,
          version,
          name,
          mime: 'application/pdf',
          messageId: message.messageId,
          wishTable: kind === 'order',
          digest: createHash('sha256').update(bytes).digest('hex'),
          base64: bytes.toString('base64'),
        },
      };
    };
    const invalid = [
      file(
        'position',
        'position.pdf',
        'v1',
        pageOne,
        [pageTwo.replace(' 02 ', ' 99 ')],
        10,
      ),
      file(
        'unit',
        'einheit.pdf',
        'v1',
        pageOne,
        [pageTwo.replace(' pcs ', ' kg ')],
        11,
      ),
      file(
        'decimal',
        'dezimal.pdf',
        'v1',
        pageOne,
        [pageTwo.replace('19,95', '19,950')],
        12,
      ),
      file(
        'currency',
        'waehrung.pdf',
        'v1',
        pageOne,
        [pageTwo.replace(' EUR ', ' USD ')],
        13,
      ),
      file(
        'price',
        'bestellung.pdf',
        'v1',
        pageOne,
        [pageTwo.replace('19,95', '20,00')],
        14,
      ),
      file('empty', 'leer.pdf', 'v1', pageOne, [''], 15),
    ];
    const correction = file(
      'corrected',
      'bestellung.pdf',
      'v2',
      pageOne,
      [pageTwo],
      20,
    );
    const changed = samplePdf(pageOne, [pageTwo.replace('19,95', '20,95')]);
    const second = file(
      'competing',
      'bestellung.pdf',
      'v2',
      'PO-2 01 PLANT ART-01 10 pcs ' + date + ' 12,30 1 EUR D2',
      [],
      21,
      'ORDER-B',
    );
    const delivery = file(
      'delivery',
      'lieferung.pdf',
      'L1',
      'Lieferung PO-1 02 PLANT 5000 pcs',
      [],
      22,
      'ORDER-A',
      'invoice',
    );
    const commercialDelivery = file(
      'commercial-delivery',
      'liefernachweis.pdf',
      'L1',
      '02 5000 pcs 2026-01-01',
      [],
      24,
      'ORDER-A',
      'invoice',
    );
    const credit = file(
      'credit',
      'gutschrift.pdf',
      'G1',
      'Gutschrift PO-1 02 PLANT 25,00 EUR',
      [],
      23,
      'ORDER-A',
      'invoice',
    );
    const ref = (entry: typeof credit) => ({
      id: entry.metadata.id,
      version: entry.metadata.version,
      digest: entry.metadata.digest,
      positionId: '02',
    });
    const correctedLines: EvidenceSource['lines'] = lines.map((line) =>
      line.lineId === 'ORDER-A-02'
        ? {
            ...line,
            commercial: {
              ...line.commercial,
              deliveries: [
                {
                  orderId: line.orderId,
                  lineId: line.lineId,
                  quantity: 5000,
                  unit: 'pcs',
                  cancelled: false,
                  source: { ...ref(delivery), kind: 'delivery' },
                },
              ],
              related: [
                {
                  ...ref(credit),
                  kind: 'credit',
                  orderId: line.orderId,
                  lineId: line.lineId,
                  credit: { currency: 'EUR', minor: '2500' },
                },
              ],
            },
          }
        : line,
    );
    const fixtures = [...invalid, correction, second, delivery, credit, commercialDelivery];
    const originals = new Map(
      fixtures.map((entry) => [entry.metadata.id, entry.bytes]),
    );
    const commercialLines = Array.from({ length: 10 }, (_, index) =>
      row('ORDER-A', 'PO-1', 'F-' + String(index + 1).padStart(2, '0'), 1, '10.00', 1),
    );
    const publish = async (revised: boolean, commercial = false) => {
      const files = revised ? [correction, second, delivery, credit, ...(commercial ? [commercialDelivery] : [])] : invalid;
      const currentLines = commercial ? [...commercialLines, ...correctedLines] : revised ? correctedLines : lines;
      const source: EvidenceSource = {
        scope,
        active: true,
        ruleVersion: '1',
        expiresAt: Date.now() + 600000,
        accountId,
        alias,
        inboxId: 'inbox',
        folderIds: ['inbox'],
        labelId: '',
        move: false,
        actions: ['file'],
        services: ['file'],
        fields: [
          wish,
          confirmed,
          ...(commercial ? ['Lieferung', 'Rechnung', 'Menge'] : []),
        ],
        rows: [
          ...currentLines.map((l) => l.lineId),
          'ORDER-A',
          'ORDER-B',
          ...files.flatMap((f) => [f.metadata.id, f.message.messageId]),
        ],
        readMail: true,
        readFiles: true,
        readPrices: true,
        relation,
        relations: [relation],
        messages: files.map((f) => f.message),
        files: files.map((f) => f.metadata),
        rootId: 'test-root',
        folders: ['A', 'B'].map((suffix) => ({
          ...scope,
          rootId: 'test-root',
          id: 'TEST-' + suffix,
          kind: 'order',
          orderId: 'ORDER-' + suffix,
          writable: true,
        })),
        drafts: [],
        lines: currentLines,
        ...(commercial && {
          facts: [
            {
              lineId: 'ORDER-A-02',
              kind: 'Lieferung' as const,
              quantity: 5000,
              unit: 'pcs',
              documentId: commercialDelivery.metadata.id,
              version: commercialDelivery.metadata.version,
              location: 'Seite 1',
              source: {
                orderId: 'ORDER-A',
                digest: commercialDelivery.metadata.digest,
                positionId: '02',
                fields: {
                  quantity: { page: 1, line: 1, column: 2, raw: '5000' },
                  unit: { page: 1, line: 1, column: 3, raw: 'pcs' },
                  day: { page: 1, line: 1, column: 4, raw: '2026-01-01' },
                },
              },
            },
          ],
        }),
        evidence: [],
        editions: [],
        visits: [],
        tasks: {
          owners: [scope.userId],
          owner: scope.userId,
          zone: 'UTC',
          existing: [],
        },
      };
      await writeFile(
        sourcePath,
        JSON.stringify([{ expectedRevision: commercial ? 2 : revised ? 1 : 0, source }]),
        { mode: 0o600 },
      );
    };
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
    await q
      .insertInto('officeFlowVersions')
      .values({
        id: randomUUID(),
        ownerId: scope.userId,
        flowId,
        revision: 1,
        savedAt: new Date().toISOString(),
        definition: JSON.stringify({
          profileId: scope.profileId,
          profileName: 'Test',
          name: 'Bestellung prüfen',
          instructions: 'Beleg prüfen',
          goals: ['O3'],
          event: '',
          kind: 'automation',
          start: 'manual',
          mapping: [],
        }),
      })
      .execute();
    await q
      .insertInto('officeFlowStates')
      .values({
        ownerId: scope.userId,
        flowId,
        revision: 1,
        sequence: 1,
        state: 'active',
        changedAt: new Date().toISOString(),
      })
      .execute();
    await q
      .insertInto('userPreferences')
      .values([
        {
          userId: scope.userId,
          key: 'office.r14.' + scope.profileId + '.2.0',
          value: JSON.stringify({ 'Verbundene Dienste': 'Mail, Drive' }),
        },
        {
          userId: scope.userId,
          key: 'office.r14.' + scope.profileId + '.5.0',
          value: JSON.stringify({
            'Rolle der Testperson': 'Team',
            'Aktionen je Profil':
              'Tabelle lesen, Mailtext, Anhänge, Datei ablegen, Freigeben, Preis',
          }),
        },
      ])
      .execute();
    const service = {
      database: db,
      get: async (_actor: unknown, type: string) =>
        type === 'companies'
          ? { name: 'Fiktive Firma' }
          : { email: relation.address, companyId: relation.companyId, employed: true },
    };
    const attachment = (id: string, messageId: string) => {
      const entry = fixtures.find(
        (f) => f.metadata.id === id && f.message.messageId === messageId,
      );
      if (!entry) throw Error('Missing fixture attachment');
      return entry.metadata;
    };
    const mail = {
      listAccounts: async () => [
        {
          id: accountId,
          userId: scope.userId,
          status: 'active',
          address: alias,
        },
      ],
      getMessage: async (_ctx: unknown, account: string, id: string) => {
        const entry = fixtures.find((f) => f.message.messageId === id);
        if (!entry || account !== accountId) return;
        const { metadata, message } = entry;
        return {
          id,
          accountId,
          conversationId: message.threadId,
          folderIds: [message.folderId],
          from: { address: relation.address },
          to: [{ address: alias }],
          text: message.text,
          receivedAt: new Date(message.at).toISOString(),
          attachments: [
            {
              id: metadata.id,
              messageId: id,
              fileName: metadata.name,
              contentType: metadata.mime,
              size: originals.get(metadata.id)!.length,
            },
          ],
        };
      },
      getAttachment: async (
        _ctx: unknown,
        account: string,
        messageId: string,
        id: string,
      ) => {
        if (account !== accountId) throw Error('Unexpected fixture account');
        const metadata = attachment(id, messageId);
        return {
          fileName: metadata.name,
          contentType: metadata.mime,
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue(originals.get(id)!);
              controller.close();
            },
          }),
        };
      },
    };
    const call = (details: unknown) =>
      evidenceAction(
        service as never,
        {
          id: scope.userId,
          capabilities: { 'settings.manage': true },
        } as never,
        mail as never,
        evidenceInput.parse(details),
      );
    return {
      scope,
      flowId,
      call,
      publish,
      correction: correction.metadata,
      commercialDelivery: commercialDelivery.metadata,
      allowPrices: (allowed: boolean) =>
        q
          .updateTable('userPreferences')
          .set({
            value: JSON.stringify({
              'Rolle der Testperson': 'Team',
              'Aktionen je Profil':
                'Tabelle lesen, Mailtext, Anhänge, Datei ablegen, Freigeben' +
                (allowed ? ', Preis' : ''),
            }),
          })
          .where('userId', '=', scope.userId)
          .where('key', '=', 'office.r14.' + scope.profileId + '.5.0')
          .execute(),
      swap: (replaced: boolean) =>
        originals.set(
          correction.metadata.id,
          replaced ? changed : correction.bytes,
        ),
      objects: () =>
        q.selectFrom('officeEvidenceObjects').select(['id', 'data']).execute(),
      close: () => db.destroy(),
    };
  } catch (error) {
    await db.destroy();
    throw error;
  }
}
