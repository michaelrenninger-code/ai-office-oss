import { createHash, randomUUID } from 'node:crypto';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { samplePdf } from './office-beleg-fixtures.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import { executeReviewed } from '../../server/providers/crm/office-beleg-adapter.js';
import {
  evidenceTarget,
  evidenceView,
  prepareTargets,
  publishEvidence,
  type Effect,
  type EvidenceSource,
} from '../../server/providers/crm/office-beleg-target.js';

const day = (value: string) => Date.parse(value + 'T09:00:00Z');
const orderId = 'purchase-6137';

export async function syntheticPurchase() {
  const scope = {
    userId: 'synthetic-buyer',
    tenantId: 'synthetic-mandate',
    relationshipId: 'synthetic-supplier',
    profileId: randomUUID(),
  };
  const relation = {
    ...scope,
    companyId: 'synthetic-company',
    contactId: 'synthetic-contact',
    address: 'supplier@example.invalid',
    role: 'supplier',
    sourceId: 'synthetic-erp',
    numberRangeId: 'purchase-range',
    customerNumber: '100',
    direction: 'in' as const,
    from: 0,
    archived: false,
  };
  function message(messageId: string, date: string, text: string) {
    return {
      ...scope,
      messageId,
      at: day(date),
      accountId: 'synthetic-mail',
      threadId: 'purchase-thread',
      folderId: 'inbox',
      direction: 'in' as const,
      readable: true,
      automatic: false,
      revision: 1,
      party: 'Fiktiver Lieferant',
      text,
    };
  }
  const originalMessage = message('mail-po', '2026-03-19', 'Bestellung 6137');
  const copyMessage = message(
    'mail-po-copy',
    '2026-03-20',
    'Bestellung erneut',
  );
  const cancellation = message(
    'mail-request',
    '2026-04-21',
    'Bitte Position 03 stornieren. Schriftliche Bestaetigung steht aus.',
  );
  const deliveryOne = message('mail-truck-1', '2026-04-06', 'Lieferschein 1');
  const deliveryTwo = message('mail-truck-2', '2026-04-14', 'Lieferschein 2');
  const duplicateTwo = message(
    'mail-truck-2-copy',
    '2026-04-17',
    'Kopie Lieferschein 2',
  );
  const deliveryThree = message('mail-truck-3', '2026-04-21', 'Lieferschein 3');
  const invoiceOne = message('mail-invoice-1', '2026-04-08', 'Rechnung 1');

  function file(
    id: string,
    mail: ReturnType<typeof message>,
    bytes: Buffer,
    kind: 'order' | 'invoice',
  ) {
    return {
      ...scope,
      id,
      name: id + '.pdf',
      orderId,
      messageId: mail.messageId,
      version: 'v1',
      kind,
      mime: 'application/pdf',
      readable: true,
      digest: createHash('sha256').update(bytes).digest('hex'),
      base64: bytes.toString('base64'),
    };
  }
  const purchasePdf = samplePdf('PO-6137 03 WEST GRADE-A 22 t 2026-04-20', [
    'PO-6137 01 WEST GRADE-A 22 t 2026-04-06',
    'PO-6137 02 WEST GRADE-A 22 t 2026-04-13',
  ]);
  const original = {
    ...file('original', originalMessage, purchasePdf, 'order'),
    wishTable: true,
  };
  const copy = {
    ...file('copy', copyMessage, purchasePdf, 'order'),
    wishTable: true,
  };
  const slipOne = file('slip-1', deliveryOne, samplePdf('D1 22 t'), 'invoice');
  const slipTwo = file('slip-2', deliveryTwo, samplePdf('D2 12 t'), 'invoice');
  const copySlipTwo = {
    ...slipTwo,
    id: 'slip-2-copy',
    messageId: duplicateTwo.messageId,
  };
  const slipThree = file(
    'slip-3',
    deliveryThree,
    samplePdf('D3 6 t'),
    'invoice',
  );
  const invoice = file(
    'invoice-1',
    invoiceOne,
    samplePdf('R1 22 t'),
    'invoice',
  );
  function fact(
    kind: 'Lieferung' | 'Rechnung',
    lineId: string,
    document: typeof slipOne,
    positionId: string,
    quantity: number,
  ) {
    return {
      kind,
      lineId,
      quantity,
      unit: 't',
      documentId: document.id,
      version: document.version,
      location: 'Seite 1, Zeile 1',
      source: {
        orderId,
        digest: document.digest,
        positionId,
        fields: {
          quantity: { page: 1, line: 1, column: 2, raw: String(quantity) },
          unit: { page: 1, line: 1, column: 3, raw: 't' },
        },
      },
    };
  }
  const lines = [
    { lineNumber: '01', confirmedDate: '2026-04-07' },
    { lineNumber: '02', confirmedDate: '2026-04-15' },
    { lineNumber: '03', confirmedDate: '2026-04-22' },
  ].map(({ lineNumber, confirmedDate }) => ({
    ...relation,
    orderId,
    lineId: lineNumber,
    revision: 1,
    validFrom: 0,
    orderNumber: 'PO-6137',
    lineNumber,
    plantId: 'WEST',
    sku: 'GRADE-A',
    quantity: 22,
    unit: 't',
    contactActive: true,
    contactCompanyId: relation.companyId,
    roleAddress: relation.address,
    tableId: 'purchase-lines',
    requestedDateFieldId: 'wish',
    confirmedDateFieldId: 'confirmed',
    requestedDate: null,
    confirmedDate,
    writable: true,
    commercial: {
      price: '438.50',
      basis: 1,
      currency: 'EUR',
      drawing: 'A1',
      cancelled: false,
      deliveries: [],
    },
  }));
  const files = [
    copy,
    original,
    slipOne,
    slipTwo,
    copySlipTwo,
    slipThree,
    invoice,
  ];
  const messages = [
    copyMessage,
    originalMessage,
    deliveryOne,
    deliveryTwo,
    duplicateTwo,
    deliveryThree,
    invoiceOne,
    cancellation,
  ];
  const source: EvidenceSource = {
    scope,
    providerVerified: true,
    active: true,
    ruleVersion: '1',
    expiresAt: Date.parse('2099-01-01'),
    accountId: 'synthetic-mail',
    alias: 'buyer@example.invalid',
    inboxId: 'inbox',
    folderIds: ['inbox'],
    labelId: '',
    move: false,
    actions: ['field', 'task'],
    services: ['field', 'task'],
    rows: [
      orderId,
      '01',
      '02',
      '03',
      'offer-a',
      'offer-b',
      ...files.map(({ id }) => id),
      ...messages.map(({ messageId }) => messageId),
    ],
    fields: ['wish', 'confirmed', 'Lieferung', 'Menge', 'Rechnung'],
    readMail: true,
    readFiles: true,
    readPrices: true,
    relation,
    relations: [relation],
    messages,
    files,
    rootId: 'synthetic-archive',
    folders: [],
    drafts: [],
    lines,
    evidence: [],
    editions: [
      {
        ...scope,
        documentId: 'offer-a',
        version: 'a1',
        approvedAt: day('2026-04-17'),
        validFrom: day('2026-04-20'),
        validUntil: day('2026-04-30'),
        allowed: true,
        location: 'Seite 1',
        text: '66 t zu 438,50 EUR/t, Abnahme in drei Abrufen',
      },
      {
        ...scope,
        documentId: 'offer-b',
        version: 'b1',
        approvedAt: day('2026-04-17'),
        validFrom: day('2026-04-20'),
        validUntil: day('2026-05-04'),
        allowed: true,
        location: 'Seite 2',
        text: '66 t zu 432,25 EUR/t, nur bei Abruf aller drei LKW',
      },
    ],
    facts: [
      fact('Lieferung', '01', slipOne, 'D1', 22),
      fact('Lieferung', '02', slipTwo, 'D2', 12),
      fact('Lieferung', '02', copySlipTwo, 'D2', 12),
      fact('Lieferung', '03', slipThree, 'D3', 6),
      fact('Rechnung', '01', invoice, 'R1', 22),
    ],
    visits: [],
    tasks: {
      owners: ['team'],
      owner: 'team',
      zone: 'Europe/Berlin',
      existing: [],
    },
    context: {
      purpose: 'Synthetische Beschaffung',
      sources: [],
      bindings: [],
      registration: {
        id: 'order-changes',
        direction: 'in',
        except: [],
        from: 0,
      },
    },
  };
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  await db.connect();
  try {
    await evidenceMigration.up({ builder: db.builder() } as never);
    const q = db.query();
    const publish = (next: EvidenceSource, revision: number) =>
      db.transaction(({ query }) => publishEvidence(query, next, revision));
    await publish(source, 0);
    return {
      source,
      scope,
      original,
      query: q,
      publish,
      plans: () => prepareTargets(q, scope),
      view: (phrase = '', documentId?: string, at?: number) =>
        evidenceView(db.query(), scope, { phrase, party: '', documentId, at }),
      commit: (effect: Effect) =>
        db.transaction(({ query }) =>
          executeReviewed(
            { effect, confirmedBy: scope.userId },
            () => evidenceTarget.reload(query, effect),
            (key, next) => evidenceTarget.apply(query, key, next),
          ),
        ),
      [Symbol.asyncDispose]: () => db.destroy(),
    };
  } catch (error) {
    await db.destroy();
    throw error;
  }
}
