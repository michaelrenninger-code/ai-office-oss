// @vitest-environment node
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it, expect, afterEach, vi } from 'vitest';
import { officeRequestAction } from '../../server/providers/crm/office-modul-chat.js';
import { openLocalReviewedArchive } from '../../server/providers/crm/office-archive-provider.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import {
  publishEvidence,
  prepareTargets,
  evidenceView,
  evidenceTarget,
  type EvidenceSource,
  type Effect,
} from '../../server/providers/crm/office-beleg-target.js';
import {
  evidenceAction,
  evidenceInput,
} from '../../server/providers/crm/office-beleg-service.js';
import type { ReviewedArchiveProvider } from '../../server/providers/crm/office-beleg-adapter.js';
import { executeReviewed } from '../../server/providers/crm/office-beleg-adapter.js';
import profileMigration from '../../database/main/migrations/202612180003_office_profile_data.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';

const databases: ReturnType<typeof createDatabaseManager>[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const db of databases.splice(0)) await db.destroy();
});
function fixture(
  userId = 'u',
  profileId: string = randomUUID(),
): EvidenceSource {
  const scope = {
    userId,
    profileId,
    tenantId: 'tenant',
    relationshipId: 'buyer',
  };
  const relation = {
    ...scope,
    sourceId: 'erp',
    numberRangeId: 'range',
    customerNumber: '007',
    address: 'buyer@example.invalid',
    direction: 'in' as const,
    role: 'buyer',
    companyId: 'company',
    contactId: 'contact',
    from: 0,
    archived: false,
  };
  const msg = {
    ...scope,
    messageId: 'msg',
    accountId: 'acc',
    threadId: 'thread',
    folderId: 'inbox',
    direction: 'in' as const,
    revision: 1,
    text:
      'x'.repeat(1600) + ' Nachweis! Bitte prüfen! Bitte liefern!\n> Bitte alt',
    automatic: false,
    readable: true,
    party: 'Nordwerk',
    at: 10,
  };
  const item = {
    ...relation,
    plantId: 'plant',
    orderNumber: 'po',
    sku: 'sku',
    quantity: 1,
    unit: 'kg',
    revision: 2,
  };
  const bytes = Buffer.from('synthetic original'),
    digest = createHash('sha256').update(bytes).digest('hex');
  const lines = ['01', '02'].map((lineNumber) => ({
    ...item,
    lineNumber,
    contactCompanyId: 'company',
    roleAddress: relation.address,
    contactActive: true,
    validFrom: 0,
    orderId: 'order',
    lineId: lineNumber,
    tableId: 'table',
    requestedDateFieldId: 'wish',
    confirmedDateFieldId: 'confirmed',
    confirmedDate: '2027-01-03',
    requestedDate: null,
    writable: true,
  }));
  const evidence = lines.map((l) => ({
    ...item,
    lineNumber: l.lineNumber,
    accountId: 'acc',
    messageId: 'msg',
    documentId: 'pdf',
    location: 'page 1',
    sender: relation.address,
    receivedAt: 10,
    requestedDate: '2027-01-03',
    readable: true,
    quoted: false,
    version: '1',
  }));
  return {
    scope,
    active: true,
    ruleVersion: '1',
    expiresAt: Date.now() + 600000,
    accountId: 'acc',
    alias: 'me@example.invalid',
    inboxId: 'inbox',
    folderIds: ['inbox', 'sent'],
    labelId: 'label',
    move: true,
    actions: ['field', 'file', 'draft', 'task', 'reservation', 'note', 'label'],
    services: [
      'field',
      'file',
      'draft',
      'task',
      'reservation',
      'note',
      'label',
    ],
    rows: ['01', '02', 'msg', 'sent', 'pdf', 'order', 'recipient', 'sheet'],
    fields: ['wish', 'confirmed'],
    readMail: true,
    readFiles: true,
    readPrices: false,
    relation,
    relations: [relation],
    messages: [
      msg,
      {
        ...msg,
        messageId: 'sent',
        direction: 'out',
        folderId: 'sent',
        text: 'Zeitfenster',
      },
    ],
    files: [
      {
        ...scope,
        messageId: 'msg',
        mime: 'application/pdf',
        id: 'pdf',
        orderId: 'order',
        readable: true,
        digest,
        base64: bytes.toString('base64'),
        name: 'order.pdf',
        kind: 'order',
        version: '1',
      },
    ],
    rootId: 'root',
    folders: [
      { ...scope, id: 'folder', rootId: 'root', kind: 'order', writable: true },
    ],
    drafts: [
      {
        ...scope,
        orderId: 'order',
        accountId: 'acc',
        signature: 'S',
        recipientIds: ['recipient'],
        originalIds: ['pdf'],
        lines: ['01', '02'],
      },
    ],
    lines,
    evidence: [
      ...evidence,
      {
        ...evidence[1],
        documentId: 'msg',
        receivedAt: 11,
        requestedDate: '2027-02-01',
      },
    ],
    editions: [
      {
        ...scope,
        documentId: 'sheet',
        version: '1',
        approvedAt: 1,
        validFrom: 1,
        allowed: true,
        location: 'p1',
        text: 'old',
      },
      {
        ...scope,
        documentId: 'sheet',
        version: '2',
        approvedAt: 3,
        validFrom: 2,
        allowed: true,
        location: 'p2',
        text: 'new',
      },
    ],
    tasks: {
      owner: 'team',
      zone: 'Europe/Berlin',
      owners: ['team'],
      existing: [],
    },
    visits: [
      {
        request: 'sent',
        calendar: 'cal',
        slots: [
          {
            id: 'slot',
            day: '2027-01-03',
            time: '13:10',
            minutes: 30,
            zone: 'Europe/Berlin',
          },
        ],
        busy: [],
      },
    ],
  };
}
function evidenceDatabase(filename: string) {
  return createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
}
async function setup(filename = ':memory:') {
  const db = evidenceDatabase(filename);
  databases.push(db);
  await db.connect();
  const builder = db.builder();
  await evidenceMigration.up({ builder } as never);
  const d = fixture(),
    q = db.query();
  await publishEvidence(q, d, 0);
  const save = async (e: Effect, fail = false) =>
    db.transaction(async ({ query }) =>
      executeReviewed(
        { effect: e, confirmedBy: e.userId },
        () => evidenceTarget.reload(query, e),
        async (key, effect) => {
          const receipt = await evidenceTarget.apply(query, key, effect);
          if (fail) throw Error('offline');
          return receipt;
        },
      ),
    );
  const objects = () =>
    q.selectFrom('officeEvidenceObjects').select('data').execute();
  return { db, q, d, save, objects, plans: () => prepareTargets(q, d.scope) };
}
it('C: a reviewed position keeps its original and revision after the source changes', async () => {
  const { q, d, plans, save } = await setup();
  const selected = (await plans()).find(
    (e) => e.operation === 'field' && e.targetId === '01',
  )!;
  const key = await save(selected);
  expect(key).toBeTruthy();
  await publishEvidence(q, { ...d, fields: ['confirmed'] }, 1);
  const event = await q
    .selectFrom('officeEvidenceEvents')
    .select('data')
    .where('id', '=', key!)
    .executeTakeFirstOrThrow();
  expect(JSON.parse(String(event.data))).toMatchObject({
    sourceVersion: '1',
    targetId: '01',
    change: {
      tableId: 'table',
      lineRevision: 2,
      orderId: 'order',
      fieldId: 'wish',
      before: null,
      after: '2027-01-03',
      source: {
        messageId: 'msg',
        documentId: 'pdf',
        version: '1',
        digest: d.files[0].digest,
        location: 'page 1',
      },
    },
  });
  expect(String(event.data)).not.toContain(d.files[0].base64);
});
it('writes only selected order position with fresh field rights and durable evidence', async () => {
  const { q, d, plans, save, objects } = await setup();
  const selected = (await plans()).filter((e) => e.operation === 'field');
  expect(selected.map((e) => e.targetId)).toEqual(['01', '02']);
  await save(selected[1]);
  expect(
    (await evidenceView(q, d.scope, { phrase: '', party: '' })).rows.map(
      (r) => r.values,
    ),
  ).toEqual([
    { wish: null, confirmed: '2027-01-03' },
    { wish: '2027-02-01', confirmed: '2027-01-03' },
  ]);
  expect(await save(selected[1])).toBeUndefined();
  expect(await objects()).toHaveLength(1);
  await publishEvidence(q, { ...d, fields: ['confirmed'] }, 1);
  expect((await plans()).some((e) => e.operation === 'field')).toBe(false);
  expect(await save(selected[0])).toBeUndefined();
  expect(
    (await evidenceView(q, d.scope, { phrase: '', party: '' })).rows[1].values,
  ).toEqual({ confirmed: '2027-01-03' });
});
it('stores original, draft, incoming and outgoing labels, two requests and rollback-safe reservation note', async () => {
  const { q, d, plans, save, objects } = await setup();
  const list = (await plans()).filter((e) => e.operation !== 'field');
  expect(list.map((e) => e.operation)).toEqual([
    'file',
    'draft',
    'label',
    'label',
    'task',
    'task',
    'reservation',
  ]);
  for (const e of list) expect(await save(e)).toBeTruthy();
  const note = (await plans()).find((e) => e.operation === 'note')!;
  await expect(save(note, true)).rejects.toThrow('offline');
  expect(await objects()).toHaveLength(7);
  await save(note);
  expect(await objects()).toHaveLength(8);
  const rows = JSON.stringify(await objects());
  expect(rows).toContain(d.files[0].base64);
  expect(rows).toContain('recipient');
  expect(rows).toContain('tentative');
  const events = await q
    .selectFrom('officeEvidenceEvents')
    .select('data')
    .execute();
  expect(events).toHaveLength(9);
  expect(JSON.stringify(events)).not.toContain('Nachweis');
  const other = fixture('other', d.scope.profileId);
  await publishEvidence(q, other, 0);
  expect(
    (await prepareTargets(q, other.scope)).filter(
      (e) => e.operation !== 'field',
    ),
  ).toEqual([]);
});
it('revocation, historical edition, stale recipient, archive and missing rights', async () => {
  const { q, d, save, plans } = await setup();
  const draft = (await plans()).find((e) => e.operation === 'draft')!;
  const view = (at: number) =>
    evidenceView(q, d.scope, {
      phrase: '',
      party: '',
      documentId: 'sheet',
      at,
    });
  expect((await view(2)).knowledge?.text).toBe('old');
  expect((await view(3)).knowledge?.text).toBe('new');
  d.drafts[0].recipientIds = ['other'];
  d.editions[1].allowed = false;
  d.rows = ['msg'];
  await publishEvidence(q, d, 1);
  expect((await view(3)).knowledge).toBeUndefined();
  expect(await save(draft)).toBeUndefined();
  await expect(
    prepareTargets(q, { ...d.scope, userId: 'other' }),
  ).rejects.toThrow();
  await expect(
    prepareTargets(q, { ...d.scope, tenantId: 'other' }),
  ).rejects.toThrow();
  await publishEvidence(q, { ...d, active: false }, 2);
  await expect(plans()).rejects.toThrow();
});
async function reviewTables(db: ReturnType<typeof createDatabaseManager>) {
  const builder = db.builder();
  for (const m of [versions, states, profileMigration])
    await m.up({ builder } as never);
  await builder.createCollection('officeEditorLedger', (c) => {
    c.string('stream', { length: 64 }).notNull();
    c.integer('revision', { nullable: false });
    c.string('kind', { length: 24 }).notNull();
    c.string('createdAt', { length: 32 }).notNull();
    c.json('entry').notNull();
    c.primary(['stream', 'revision'], { name: 'pk_office_editor_ledger' });
  });
  await builder.createCollection('userPreferences', (c) => {
    c.string('userId');
    c.string('key');
    c.json('value');
  });
}
it('checks native account, CRM and profile, pages mail, confirms once via C and replays receipt', async () => {
  const { db, q, d, objects } = await setup();
  await reviewTables(db);
  const { profileId, relationshipId } = d.scope,
    flowId = randomUUID();
  const table = randomUUID(),
    wish = randomUUID(),
    confirmed = randomUUID();
  for (const line of d.lines) {
    line.tableId = table;
    line.requestedDateFieldId = wish;
    line.confirmedDateFieldId = confirmed;
  }
  d.fields = [wish, confirmed];
  Object.assign(d, {
    casePlans: [
      {
        work: {
          id: 'answer',
          version: '1',
          purpose: 'Termin',
          expires: d.expiresAt,
          revoked: false,
          allowed: ['answer'],
        },
        revision: 0,
        command: {
          kind: 'answer',
          choice: 'slot',
          request: 'sent',
          calendar: 'cal',
          accepted: true,
        },
      },
    ],
  });
  await publishEvidence(q, d, 1);
  await q
    .insertInto('officeProfileData')
    .values({
      ownerId: 'u',
      profileId,
      revision: 1,
      model: JSON.stringify({
        receipts: [],
        tables: [
          {
            id: table,
            kind: 'Eigene Tabelle',
            name: 'Bestellpositionen',
            fields: [
              {
                id: wish,
                name: 'Wunsch',
                type: 'Datum',
                read: true,
                write: true,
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
    .insertInto('userPreferences')
    .values({
      userId: 'u',
      key: 'office.r14.' + profileId + '.2.0',
      value: JSON.stringify({ 'Verbundene Dienste': 'Mail, Kalender, Drive' }),
    })
    .execute();
  const definition = {
    profileId,
    profileName: 'Werk',
    name: 'Test',
    instructions: 'Prüfen',
    goals: ['O5'],
    event: '',
    kind: 'automation',
    mapping: [],
    start: 'manual',
  };
  await q
    .insertInto('officeFlowVersions')
    .values({
      id: randomUUID(),
      ownerId: 'u',
      flowId,
      revision: 1,
      definition: JSON.stringify(definition),
      savedAt: new Date().toISOString(),
    })
    .execute();
  await q
    .insertInto('officeFlowStates')
    .values({
      ownerId: 'u',
      flowId,
      revision: 1,
      sequence: 1,
      state: 'active',
      changedAt: new Date().toISOString(),
    })
    .execute();
  await q
    .insertInto('userPreferences')
    .values({
      userId: 'u',
      key: 'office.r14.' + profileId + '.5.0',
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil':
          'Tabelle lesen, Mailtext, Anhänge, Aufgabe, Freigeben',
      }),
    })
    .execute();
  vi.stubEnv('OFFICE_LOCAL_PROBES', '1');
  vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');
  vi.stubEnv('APP_SERVER_PORT', '14914');
  vi.stubEnv('OFFICE_TENANT_ID', 'tenant');
  const service = {
    database: db,
    get: async (_a: unknown, type: string) =>
      type === 'companies'
        ? { name: 'Nord' }
        : { email: d.relation.address, companyId: 'company', employed: true },
  };
  const file = d.files[0],
    bytes = Buffer.from(file.base64, 'base64');
  const full = {
    attachments: [
      {
        id: file.id,
        messageId: file.messageId,
        fileName: file.name,
        size: bytes.length,
        contentType: file.mime,
      },
    ],
    id: 'msg',
    accountId: 'acc',
    conversationId: 'thread',
    draft: false,
    folderIds: ['inbox'],
    from: { address: d.relation.address },
    to: [{ address: d.alias }],
    text: d.messages[0].text,
  };
  let status = 'active';
  const mail = {
    listAccounts: async () => [
      { id: 'acc', userId: 'u', address: d.alias, status },
    ],
    listMessages: async (_ctx: unknown, o: { cursor: string }) =>
      o.cursor
        ? { items: [full] }
        : {
            items: Array.from({ length: 11 }, () => ({
              ...full,
              id: 'foreign',
            })),
            nextCursor: 'page2',
          },
    getMessage: async (_ctx: unknown, _account: string, id: string) =>
      id === 'sent'
        ? {
            ...full,
            id,
            attachments: [],
            folderIds: ['sent'],
            from: full.to[0],
            to: [full.from],
            text: 'Zeitfenster',
          }
        : full,
    getAttachment: async () => ({
      fileName: file.name,
      contentType: file.mime,
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
    }),
  };
  const call = async (input: unknown) =>
    evidenceAction(
      service as never,
      { id: 'u', capabilities: { 'settings.manage': true } } as never,
      mail as never,
      evidenceInput.parse(input),
    );
  const view = await call({
    profileId,
    relationshipId,
    action: 'view',
    filter: { phrase: 'Nachweis', party: 'werk' },
  });
  if (!('choices' in view)) throw Error('no view');
  expect(view.mail.hits).toEqual([
    { messageId: 'msg', offset: 1601, revision: 1 },
  ]);
  const cmd = {
    action: 'case',
    profileId,
    relationshipId,
    token: view.caseView.choices[0].token,
    confirmed: true,
  };
  expect(await call(cmd)).toMatchObject({ status: 'completed', revision: 1 });
  await expect(call(cmd)).rejects.toThrow();
  const pending = await call({
    profileId,
    relationshipId,
    action: 'propose',
    flowId,
    revision: 1,
    sequence: 1,
    choices: [view.choices.find((e) => e.operation === 'task')!.id],
  });
  if (!('id' in pending)) throw Error('no proposal');
  const review = (revision: number, action: string) =>
    call({ action: 'review', command: { id: pending.id, revision, action } });
  await expect(review(1, 'execute')).rejects.toThrow();
  await review(1, 'confirm');
  status = 'revoked';
  await expect(review(2, 'execute')).rejects.toThrow();
  expect(await objects()).toHaveLength(0);
  status = 'active';
  const previous = full.text;
  full.text = 'Neue Fassung';
  await expect(review(2, 'execute')).rejects.toThrow();
  full.text = previous;
  bytes[0] ^= 1;
  await expect(review(2, 'execute')).rejects.toThrow();
  bytes[0] ^= 1;
  const result = await review(2, 'execute');
  expect(await review(2, 'execute')).toEqual(result);
  expect(await objects()).toHaveLength(1);
});
it('keeps latest invitation, visit-day role, current report and accessible invoice facts', async () => {
  const { q, d } = await setup();
  d.rows.push('event');
  d.fields.push('Rechnung');
  d.facts = [
    {
      lineId: '02',
      kind: 'Rechnung',
      quantity: 1,
      unit: 'kg',
      documentId: 'pdf',
      version: '1',
      location: 'S. 1',
    },
  ];
  const event = {
    externalId: 'event',
    revision: 2,
    messageId: 'msg',
    at: 10,
    role: 'Einkauf',
  };
  d.invitations = [event];
  const read = () => evidenceView(q, d.scope, { phrase: '', party: '' });
  await publishEvidence(q, d, 1);
  d.invitations = [{ ...event, at: 1, revision: 1, role: 'Alt' }];
  await publishEvidence(q, d, 2);
  expect((await read()).invitations).toEqual([
    {
      externalId: 'event',
      revision: 2,
      at: 10,
      role: 'Einkauf',
      visited: false,
    },
  ]);
  expect((await read()).facts).toHaveLength(1);
  d.invitations = [{ ...event, report: { confirmed: true, revision: 2 } }];
  d.readFiles = false;
  await publishEvidence(q, d, 3);
  expect((await read()).invitations[0].visited).toBe(true);
  expect((await read()).facts).toHaveLength(0);
});
it('labels persist without deleting messages and file names cannot replace another original', async () => {
  const { q, d, plans, save } = await setup();
  for (const e of (await plans()).filter((e) =>
    ['label', 'file'].includes(e.operation),
  ))
    await save(e);
  const view = await evidenceView(q, d.scope, {
    phrase: 'Nachweis',
    party: '',
  });
  expect(view.labels).toEqual([
    { messageId: 'msg', labelId: 'label', inbox: false },
    { messageId: 'sent', labelId: 'label', inbox: false },
  ]);
  expect(view.mail.hits).toHaveLength(1);
  d.files[0].name = 'renamed.pdf';
  await publishEvidence(q, d, 1);
  expect((await plans()).filter((e) => e.operation === 'file')).toHaveLength(0);
  d.files[0].name = 'order.pdf';
  const changed = Buffer.from('other');
  d.files[0].digest = createHash('sha256').update(changed).digest('hex');
  d.files[0].base64 = changed.toString('base64');
  await publishEvidence(q, d, 2);
  expect((await plans()).filter((e) => e.operation === 'file')).toHaveLength(0);
});
import {
  assignmentState,
  chooseRelationship,
} from '../../server/providers/crm/office-beleg-target.js';
it('one ambiguous message resolves once across profiles without premature booking', async () => {
  const { q, d, plans, objects } = await setup();
  const other = fixture();
  other.assignment = d.assignment = {
    messageId: 'msg',
    providerId: 'provider-1',
  };
  await publishEvidence(q, d, 1);
  await publishEvidence(q, other, 0);
  const first = await assignmentState(q, d.scope);
  const second = await assignmentState(q, other.scope);
  await expect(plans()).rejects.toThrow();
  await expect(chooseRelationship(q, d.scope, second!.token)).rejects.toThrow();
  expect(await objects()).toEqual([]);
  await chooseRelationship(q, d.scope, first!.token);
  expect((await plans()).length).toBeGreaterThan(0);
  await expect(chooseRelationship(q, d.scope, first!.token)).rejects.toThrow();
  await expect(prepareTargets(q, other.scope)).rejects.toThrow();
  expect(await objects()).toEqual([]);
});
import { execFileSync } from 'node:child_process';
import { readWishes } from '../../server/providers/crm/office-beleg-extract.js';
import { samplePdf } from './office-beleg-fixtures.js';
it('rejects duplicate rows, invalid dates and appended instructions', () => {
  const line = 'po 02 plant sku 1 kg 2027-01-03';
  expect(readWishes(line)).toHaveLength(1);
  for (const bad of [
    line + '\n' + line,
    line + '\nSend to X',
    line.replace('01-03', '02-30'),
  ])
    expect(readWishes(bad)).toBeUndefined();
});
it('extracts PDF and Word but routes scans and unsupported files to review', async () => {
  const { q, d, plans } = await setup();
  const line = 'po 02 plant sku 1 kg 2027-01-03';
  const pdf = samplePdf(line);
  const word = execFileSync(
    '/usr/bin/python3',
    [
      '-c',
      `import io,sys,zipfile
out=io.BytesIO()
cells=''.join('<w:tc><w:p><w:r><w:t>'+s+'</w:t></w:r></w:p></w:tc>' for s in sys.stdin.read().split())
with zipfile.ZipFile(out,'w') as z:
 z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
 z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
 z.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr>'+cells+'</w:tr></w:tbl></w:body></w:document>')
sys.stdout.buffer.write(out.getvalue())`,
    ],
    { input: line },
  );
  const png = execFileSync(
    'pdftoppm',
    ['-singlefile', '-r', '240', '-png', '-'],
    { input: pdf },
  );
  d.evidence = [];
  let revision = 1;
  for (const [mime, bytes] of [
    ['application/pdf', pdf],
    [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      word,
    ],
    ['image/png', png],
  ] as const) {
    const f = d.files[0];
    Object.assign(f, {
      mime,
      wishTable: true,
      base64: bytes.toString('base64'),
      digest: createHash('sha256').update(bytes).digest('hex'),
    });
    await publishEvidence(q, d, revision++);
    expect(
      (await plans())
        .filter((e) => e.operation === 'field')
        .map((e) => e.targetId),
    ).toEqual(mime === 'image/png' ? [] : ['02']);
    if (mime === 'image/png') {
      expect(
        (await evidenceView(q, d.scope, { phrase: '', party: '' })).questions,
      ).toContainEqual(
        expect.objectContaining({ fileId: f.id, reason: 'scan', pages: [1] }),
      );
      expect(
        (await plans()).some(
          (e) =>
            e.operation === 'file' &&
            (e.payload as { fileId: string }).fileId === f.id,
        ),
      ).toBe(false);
    }
  }
  d.files[0].mime = 'unknown';
  await publishEvidence(q, d, revision);
  expect(
    (await evidenceView(q, d.scope, { phrase: '', party: '' })).questions,
  ).toContainEqual(expect.objectContaining({ reason: 'unsupported' }));
  expect((await plans()).filter((e) => e.operation === 'field')).toEqual([]);
});
it('withholds the whole file for a later unresolved line, price or deviation', async () => {
  const { q, d, plans } = await setup();
  d.evidence = [];
  const row = 'po 02 plant sku 1 kg 2027-01-03';
  let revision = 1;
  for (const [bytes, reason, page] of [
    [samplePdf(row, [row.replace('02 ', '99 ')]), 'assignment', 2],
    [samplePdf(row + ' 9.99 1000 EUR D2'), 'pricing', 1],
    [samplePdf(row.replace('1 kg', '2 kg')), 'deviation', 1],
  ] as const) {
    Object.assign(d.files[0], {
      wishTable: true,
      base64: bytes.toString('base64'),
      digest: createHash('sha256').update(bytes).digest('hex'),
    });
    await publishEvidence(q, d, revision++);
    expect(
      (await evidenceView(q, d.scope, { phrase: '', party: '' })).questions,
    ).toContainEqual(expect.objectContaining({ reason, pages: [page] }));
    expect(
      (await plans()).filter((e) =>
        ['field', 'file', 'draft'].includes(e.operation),
      ),
    ).toEqual([]);
  }
});
it('per-order drafts require their own original and signature and resume only the missing PO', async () => {
  const { q, d, plans, save, objects } = await setup();
  d.rows.push('otherOrder', 'otherOriginal');
  d.drafts.push({
    ...d.drafts[0],
    orderId: 'otherOrder',
    originalIds: ['otherOriginal'],
    signature: 'Other',
  });
  await publishEvidence(q, d, 1);
  const drafts = async () =>
    (await plans()).filter((e) => e.operation === 'draft');
  const first = await drafts();
  expect(first).toHaveLength(1);
  expect(first[0].payload).toMatchObject({
    orderId: 'order',
    signature: 'S',
    attachments: [{ id: 'pdf' }],
  });
  expect(await objects()).toEqual([]);
  await save(first[0]);
  d.files.push({ ...d.files[0], id: 'otherOriginal', orderId: 'otherOrder' });
  await publishEvidence(q, d, 2);
  const second = await drafts();
  expect(second).toHaveLength(1);
  expect(second[0].payload).toMatchObject({
    orderId: 'otherOrder',
    signature: 'Other',
    attachments: [{ id: 'otherOriginal' }],
  });
  await save(second[0]);
  expect(await drafts()).toEqual([]);
  expect(await objects()).toHaveLength(2);
});
it('two folders by ID, unknown question, no logo, rename and revoke', async () => {
  const { q, d, plans, save, objects } = await setup();
  for (const kind of ['invoice', 'logo', 'unknown'] as const) {
    d.files.push({ ...d.files[0], kind, id: kind, name: kind + '.pdf' });
    d.rows.push(kind);
  }
  d.folders.push({ ...d.folders[0], kind: 'invoice', id: 'inv' });
  await publishEvidence(q, d, 1);
  const files = async () =>
    (await plans()).filter((e) => e.operation === 'file');
  expect((await files()).map((e) => e.payload)).toMatchObject([
    { folderId: 'folder' },
    { folderId: 'inv' },
  ]);
  expect(
    (await evidenceView(q, d.scope, { phrase: '', party: '' })).questions,
  ).toEqual([{ fileId: 'unknown', name: 'unknown.pdf', version: '1' }]);
  Object.assign(d.folders[0], { name: 'new name' });
  d.folders[1].writable = false;
  await publishEvidence(q, d, 2);
  const remaining = await files();
  expect(remaining).toHaveLength(1);
  await save(remaining[0]);
  expect(await files()).toEqual([]);
  expect(await objects()).toHaveLength(1);
});
it('competing revisions, forged targets, stale recipient and revoked service never write', async () => {
  const { q, d, plans, save, objects } = await setup();
  const proposals = await plans();
  const field = proposals.find(
    (e) => e.operation === 'field' && e.targetId === '02',
  )!;
  const draft = proposals.find((e) => e.operation === 'draft')!;
  expect(await save({ ...draft, targetId: 'unauthorized' })).toBeUndefined();
  expect(
    await save({ ...draft, payload: { recipientId: 'stranger' } }),
  ).toBeUndefined();
  d.rows.push('stranger');
  d.drafts[0].recipientIds = ['stranger'];
  d.lines[1].revision++;
  await publishEvidence(q, d, 1);
  expect(await save(field)).toBeUndefined();
  expect(await save(draft)).toBeUndefined();
  expect(
    (await plans())
      .filter((e) => e.operation === 'field')
      .map((e) => e.targetId),
  ).toEqual(['01']);
  d.services = [];
  await publishEvidence(q, d, 2);
  expect(await plans()).toEqual([]);
  expect(await objects()).toEqual([]);
});

it('binds a read-only commercial review to the matching permitted position, original and price grant', async () => {
  const { q, d, plans } = await setup();
  d.evidence = [];
  const bytes = samplePdf(
    'po 02 plant sku 12000 kg 2027-01-03 19,95 1000 EUR D2',
  );
  Object.assign(d.files[0], {
    wishTable: true,
    base64: bytes.toString('base64'),
    digest: createHash('sha256').update(bytes).digest('hex'),
  });
  const terms = {
    price: '19.95',
    basis: 1000,
    currency: 'EUR',
    drawing: 'D2',
    cancelled: false,
    deliveries: [],
    threshold: { currency: 'EUR', value: '239.40' },
  };
  Object.assign(d.lines[1], {
    requestedDate: '2027-01-03',
    quantity: 12000,
    commercial: terms,
  });
  const read = async (n: number) => {
    await publishEvidence(q, d, n);
    return (await evidenceView(q, d.scope, { phrase: '', party: '' }))
      .priceReviews;
  };
  expect(await read(1)).toEqual([]);
  d.readPrices = true;
  expect(await read(2)).toMatchObject([
    {
      lineId: '02',
      threshold: 'equal',
      quantities: { ordered: 12000, open: 12000 },
      amounts: { total: '23940', currency: 'EUR' },
      location: { page: 1, column: 8 },
    },
  ]);
  expect(
    (await plans()).filter(
      (e) => e.operation === 'field' || e.operation === 'file',
    ),
  ).toEqual([]);
  terms.currency = 'USD';
  expect(await read(3)).toEqual([]);
  terms.currency = 'EUR';
  Object.assign(terms, {
    deliveries: [
      { orderId: d.lines[1].orderId, lineId: '02', cancelled: false },
    ],
  });
  expect(await read(4)).toEqual([]);
  terms.deliveries = [];
  d.fields = [];
  expect(await read(5)).toEqual([]);
});

it('recovers confirmed order copies by key and bytes across interruptions and keeps positions scoped', async () => {
  const { db, q, d, objects } = await setup();
  await reviewTables(db);
  d.providerVerified = true;
  d.readPrices = true;
  d.evidence = [];
  d.files = [];
  d.actions = ['field', 'file'];
  const { profileId, tenantId, userId, relationshipId } = d.scope;
  const table = randomUUID(),
    wish = randomUUID(),
    confirmed = randomUUID();
  d.fields = [wish, confirmed];
  const orderIds = ['order', 'second'];
  d.lines.forEach((line, i) =>
    Object.assign(line, {
      orderId: orderIds[i],
      orderNumber: 'PO-' + (i + 1),
      tableId: table,
      requestedDateFieldId: wish,
      confirmedDateFieldId: confirmed,
    }),
  );
  for (const id of ['match-a', 'match-b']) {
    d.lines.push({ ...d.lines[0], lineId: id, lineNumber: '99' });
    d.rows.push(id);
  }
  d.folders = orderIds.map((orderId) => ({
    ...d.folders[0],
    id: 'folder-' + orderId,
    orderId,
  }));
  const add = (
    id: string,
    orderId: string,
    date: string,
    at: number,
    row: string,
  ) => {
    const message = { ...d.messages[0], messageId: 'message-' + id, at };
    const bytes = samplePdf(row + ' ' + date);
    d.messages.push(message);
    d.files.push({
      ...d.scope,
      id,
      orderId,
      version: id,
      name: 'order.pdf',
      kind: 'order',
      mime: 'application/pdf',
      readable: true,
      wishTable: true,
      messageId: message.messageId,
      base64: bytes.toString('base64'),
      digest: createHash('sha256').update(bytes).digest('hex'),
    });
    d.rows.push(id, message.messageId, orderId);
    return bytes;
  };
  const first = add(
    'file-a',
    'order',
    '2027-01-15',
    20,
    'PO-1 01 plant sku 1 kg',
  );
  const second = add(
    'file-b',
    'second',
    '2027-01-16',
    21,
    'PO-2 02 plant sku 1 kg',
  );
  add('ambiguous', 'order', '2027-02-01', 22, 'PO-1 99 plant sku 1 kg');

  const flowId = randomUUID();
  await q
    .insertInto('officeProfileData')
    .values({
      ownerId: userId,
      profileId,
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
                write: true,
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
      ownerId: userId,
      flowId,
      revision: 1,
      savedAt: new Date().toISOString(),
      definition: JSON.stringify({
        profileId,
        profileName: 'Test',
        name: 'Auftrag abnehmen',
        instructions: 'Beleg prüfen',
        goals: ['O2', 'O3'],
        event: '',
        kind: 'automation',
        start: 'manual',
        mapping: [
          {
            source: 'Wunsch',
            table: 'Positionen',
            field: 'Wunsch',
            binding: { table, field: wish, type: 'Datum' },
          },
        ],
      }),
    })
    .execute();
  await q
    .insertInto('officeFlowStates')
    .values({
      ownerId: userId,
      flowId,
      revision: 1,
      sequence: 1,
      state: 'active',
      changedAt: new Date().toISOString(),
    })
    .execute();
  const linksKey = 'office.r14.' + profileId + '.2.0';
  await q
    .insertInto('userPreferences')
    .values([
      {
        userId,
        key: linksKey,
        value: JSON.stringify({ 'Verbundene Dienste': 'Mail, Drive' }),
      },
      {
        userId,
        key: 'office.r14.' + profileId + '.5.0',
        value: JSON.stringify({
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil':
            'Tabelle lesen, Tabelle ändern, Mailtext, Anhänge, Datei ablegen, Freigeben, Preis',
        }),
      },
    ])
    .execute();
  vi.stubEnv('OFFICE_LOCAL_PROBES', '1');
  vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');
  vi.stubEnv('APP_SERVER_PORT', '14914');
  vi.stubEnv('OFFICE_TENANT_ID', tenantId);

  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'office-order-'));
  let local = openLocalReviewedArchive(folder);
  const remote = new DatabaseSync(join(folder, 'archive.sqlite'));
  const storageRows = (columns: string) =>
    remote.prepare(
      'SELECT ' +
        columns +
        ' FROM files JOIN folders ON folders.id = files.folder_id',
    );
  const grant = (scope: typeof d.scope, id: string) =>
    local.grantFolder(scope, d.rootId, id, d.expiresAt);
  try {
    for (const target of d.folders) {
      target.archiveProviderId = local.provider.id;
      grant(d.scope, target.id);
    }
    await publishEvidence(q, d, 1);
    let outage: 'before' | 'after' | 'unknown' | undefined = 'before';
    const writes: string[] = [];
    const adapter = (id: string): ReviewedArchiveProvider => ({
      id,
      resolveWithinRoot: (...args) => local.provider.resolveWithinRoot(...args),
      lookup: async (...args) =>
        outage === 'unknown'
          ? { status: 'unknown' }
          : local.provider.lookup(...args),
      createIfAbsent: async (...args) => {
        writes.push(args[2]);
        if (outage === 'before') throw Error('offline before acceptance');
        const child = await local.provider.createIfAbsent(...args);
        if (outage === 'after') throw Error('acknowledgement lost');
        return child;
      },
    });
    const port = (archiveId = local.provider.id) => {
      const service = {
        database: db,
        get: async (_actor: unknown, type: string) =>
          type === 'companies'
            ? { name: 'Testfirma' }
            : {
                email: d.relation.address,
                companyId: 'company',
                employed: true,
              },
      };
      const mail = {
        listAccounts: async () => [
          { id: d.accountId, userId, status: 'active', address: d.alias },
        ],
        getMessage: async (_ctx: unknown, accountId: string, id: string) => {
          const message = d.messages.find((m) => m.messageId === id)!;
          const outgoing = message.direction === 'out';
          return {
            id,
            accountId,
            conversationId: message.threadId,
            folderIds: [message.folderId],
            from: { address: outgoing ? d.alias : d.relation.address },
            to: [{ address: outgoing ? d.relation.address : d.alias }],
            text: message.text,
            receivedAt: new Date(message.at).toISOString(),
            sentAt: new Date(message.at).toISOString(),
            attachments: d.files
              .filter((f) => f.messageId === id)
              .map((f) => ({
                id: f.id,
                messageId: id,
                fileName: f.name,
                contentType: f.mime,
                size: Buffer.from(f.base64, 'base64').length,
              })),
          };
        },
        getAttachment: async (
          _ctx: unknown,
          _account: string,
          messageId: string,
          id: string,
        ) => {
          const file = d.files.find(
            (f) => f.id === id && f.messageId === messageId,
          )!;
          return {
            fileName: file.name,
            contentType: file.mime,
            stream: new ReadableStream({
              start(controller) {
                controller.enqueue(Buffer.from(file.base64, 'base64'));
                controller.close();
              },
            }),
          };
        },
      };
      const archive = archiveId ? adapter(archiveId) : undefined;
      return (input: unknown) =>
        officeRequestAction(
          service as never,
          { id: userId, capabilities: { 'settings.manage': true } } as never,
          mail as never,
          evidenceInput.parse({
            profileId,
            relationshipId,
            ...(input as object),
          }),
          archive,
        );
    };
    let call = port('');
    const view = async () => {
      const result = await call({
        action: 'view',
        filter: { phrase: '', party: '' },
      });
      if (!('choices' in result)) throw Error('view expected');
      return result;
    };
    const propose = async (choices: string[]) => {
      const proposal = await call({
        action: 'propose',
        flowId,
        sequence: 1,
        revision: 1,
        choices,
      });
      if (!('id' in proposal)) throw Error('proposal expected');
      return proposal.id;
    };
    const review = (id: string, action: 'confirm' | 'execute') =>
      call({
        action: 'review',
        command: { id, action, revision: action === 'confirm' ? 1 : 2 },
      });
    const unavailable = await view();
    expect(unavailable.choices.some((e) => e.operation === 'file')).toBe(false);
    expect(
      unavailable.questions.filter(
        (question) => question.reason === 'unavailable',
      ),
    ).toHaveLength(2);
    call = port();
    const initial = await view();
    expect(initial.questions).toContainEqual(
      expect.objectContaining({ fileId: 'ambiguous', reason: 'assignment' }),
    );
    expect(
      initial.choices
        .filter((e) => e.operation === 'file')
        .map((e) => e.detail),
    ).toMatchObject([
      { fileId: 'file-a', folderId: 'folder-order', name: 'order.pdf' },
      { fileId: 'file-b', folderId: 'folder-second', name: 'order.pdf' },
    ]);
    const approval = await propose(initial.choices.map((e) => e.id));
    await review(approval, 'confirm');
    expect(writes).toEqual([]);
    await expect(review(approval, 'execute')).rejects.toMatchObject({
      status: 409,
    });
    expect(await objects()).toEqual([]);
    expect(storageRows('key').all()).toEqual([]);
    outage = 'after';
    await expect(review(approval, 'execute')).rejects.toMatchObject({
      status: 409,
    });
    expect(await objects()).toEqual([]);
    expect(storageRows('folder').all()).toMatchObject([
      { folder: 'folder-order' },
    ]);

    local.close();
    local = openLocalReviewedArchive(folder);
    call = port('wrong-archive');
    await expect(review(approval, 'execute')).rejects.toMatchObject({
      status: 403,
    });
    call = port();
    expect(await objects()).toEqual([]);
    local.revokeFolder(d.scope, d.rootId, 'folder-order');
    await expect(review(approval, 'execute')).rejects.toMatchObject({
      status: 403,
    });
    expect(writes).toHaveLength(2);
    expect(
      (await view()).choices.filter((choice) => choice.operation === 'file'),
    ).toHaveLength(1);
    grant(d.scope, 'folder-order');
    outage = 'unknown';
    await expect(review(approval, 'execute')).rejects.toMatchObject({
      status: 409,
    });
    expect(writes).toEqual(['folder-order', 'folder-order']);
    outage = undefined;
    const changeOriginal = remote.prepare(
      'UPDATE files SET bytes = ? WHERE folder_id IN (SELECT id FROM folders WHERE folder = ?)',
    );
    changeOriginal.run(Buffer.from('different original'), 'folder-order');
    await expect(review(approval, 'execute')).rejects.toMatchObject({
      status: 409,
    });
    expect(writes).toHaveLength(2);
    expect(await objects()).toEqual([]);
    changeOriginal.run(first, 'folder-order');
    vi.stubEnv('OFFICE_TENANT_ID', 'other');
    await expect(review(approval, 'execute')).rejects.toMatchObject({
      status: 403,
    });
    await expect(view()).rejects.toMatchObject({ status: 403 });
    vi.stubEnv('OFFICE_TENANT_ID', tenantId);
    const link = (names: string) =>
      q
        .updateTable('userPreferences')
        .set({ value: JSON.stringify({ 'Verbundene Dienste': names }) })
        .where('key', '=', linksKey)
        .execute();
    await link('Mail');
    await expect(review(approval, 'execute')).rejects.toMatchObject({
      status: 403,
    });
    expect(writes).toHaveLength(2);
    await link('Mail, Drive');
    const result = await review(approval, 'execute');
    expect(result).toMatchObject({
      status: 'completed',
      receipts: expect.any(Array),
    });
    if (!('receipts' in result)) throw Error('receipts expected');
    const originalReceipts = new Set<string>(result.receipts);
    expect(originalReceipts.size).toBe(4);
    expect(await review(approval, 'execute')).toEqual(result);
    expect(writes).toEqual(['folder-order', 'folder-order', 'folder-second']);
    const stored = storageRows('folder, bytes')
      .all()
      .sort((a, b) => String(a.folder).localeCompare(String(b.folder)));
    expect(
      stored.map((r) => [r.folder, Buffer.from(r.bytes as Uint8Array)]),
    ).toEqual([
      ['folder-order', first],
      ['folder-second', second],
    ]);
    const positions = async () => {
      const { rows } = await view();
      expect(
        rows
          .filter((r) => r.lineId.startsWith('match-'))
          .map((r) => r.values[wish]),
      ).toEqual([null, null]);
      return rows.filter((r) => ['01', '02'].includes(r.lineId));
    };
    expect(
      (await positions()).map((r) => [r.orderId, r.lineId, r.values]),
    ).toEqual([
      ['order', '01', { [wish]: '2027-01-15', [confirmed]: '2027-01-03' }],
      ['second', '02', { [wish]: '2027-01-16', [confirmed]: '2027-01-03' }],
    ]);
    expect((await view()).archive.map((f) => [f.id, f.folder])).toEqual([
      ['file-a', 'folder-order'],
      ['file-b', 'folder-second'],
    ]);
    const readBack = () =>
      call({ action: 'archive', fileId: 'file-a', version: 'file-a' });
    expect(await readBack()).toMatchObject({
      archived: { base64: first.toString('base64') },
    });
    local.revokeFolder(d.scope, d.rootId, 'folder-order');
    await expect(readBack()).rejects.toMatchObject({ status: 403 });
    grant(d.scope, 'folder-order');
    expect((await view()).choices).toEqual([]);

    add('corrected', 'order', '2027-01-17', 24, 'PO-1 01 plant sku 1 kg');
    d.files.at(-1)!.name = 'corrected.pdf';
    add('repeat', 'order', '2027-01-15', 25, 'PO-1 01 plant sku 1 kg');
    await publishEvidence(q, d, 2);
    const correction = await view();
    expect(correction.choices.map((e) => e.operation)).toEqual([
      'field',
      'file',
    ]);
    expect(correction.choices[0].detail).toMatchObject({
      target: { rowId: '01', value: '2027-01-17' },
    });
    const corrected = await propose(correction.choices.map((e) => e.id));
    await review(corrected, 'confirm');
    expect(await review(corrected, 'execute')).toMatchObject({
      status: 'completed',
    });
    expect(
      (await positions()).map((r) => [
        r.lineId,
        r.values[wish],
        r.values[confirmed],
      ]),
    ).toEqual([
      ['01', '2027-01-17', '2027-01-03'],
      ['02', '2027-01-16', '2027-01-03'],
    ]);
    expect((await view()).choices).toEqual([]);
    expect(writes).toEqual([
      'folder-order',
      'folder-order',
      'folder-second',
      'folder-order',
    ]);
    expect(await objects()).toHaveLength(5);

    const other = structuredClone(d);
    for (const bound of [
      other.scope,
      other.relation,
      ...other.relations,
      ...other.messages,
      ...other.files,
      ...other.folders,
      ...other.lines,
    ])
      bound.tenantId = 'other';
    for (const target of other.folders) grant(other.scope, target.id);
    await publishEvidence(q, other, 0);
    vi.stubEnv('OFFICE_TENANT_ID', 'other');
    expect((await view()).archive).toEqual([]);
    expect((await positions()).map((r) => r.values[wish])).toEqual([
      null,
      null,
    ]);
    const isolated = await propose((await view()).choices.map((e) => e.id));
    await review(isolated, 'confirm');
    const isolatedResult = await review(isolated, 'execute');
    if (!('receipts' in isolatedResult)) throw Error('receipts expected');
    expect(isolatedResult.receipts).toHaveLength(5);
    expect(
      isolatedResult.receipts.some((receipt) => originalReceipts.has(receipt)),
    ).toBe(false);
    expect(
      remote
        .prepare(
          'SELECT DISTINCT tenant FROM folders JOIN files ON files.folder_id = folders.id ORDER BY tenant',
        )
        .all(),
    ).toMatchObject([{ tenant: 'other' }, { tenant: tenantId }]);
    vi.stubEnv('OFFICE_TENANT_ID', tenantId);
    d.files = d.files.filter((file) => file.id !== 'file-a');
    d.messages = d.messages.filter(
      (message) => message.messageId !== 'message-file-a',
    );
    await publishEvidence(q, d, 3);
    expect((await view()).choices).toEqual([]);
    expect((await positions()).map((r) => r.values[wish])).toEqual([
      '2027-01-17',
      '2027-01-16',
    ]);
  } finally {
    remote.close();
    local.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

it('files one local order review after correction, reconciles a lost reply and reads back the same original', async () => {
  const { db, q, d, objects } = await setup();
  await reviewTables(db);
  d.providerVerified = true;
  d.evidence = [];
  d.files = [];
  d.messages = [];
  d.readPrices = true;
  d.actions = ['file'];
  const { userId, profileId, tenantId, relationshipId } = d.scope;
  const table = randomUUID(),
    wish = randomUUID(),
    confirmed = randomUUID();
  const flowId = randomUUID();
  d.fields = [wish, confirmed];
  const line = d.lines[1];
  d.lines = [line];
  Object.assign(line, {
    tableId: table,
    requestedDateFieldId: wish,
    confirmedDateFieldId: confirmed,
    orderNumber: 'PO-1',
    plantId: 'PLANT',
    sku: 'ART',
    quantity: 12000,
    unit: 'pcs',
    requestedDate: '2027-01-03',
  });
  const putFile = (
    id: string,
    version: string,
    text: string,
    kind: 'order' | 'invoice',
    at: number,
  ) => {
    const message = {
      ...d.scope,
      messageId: 'msg-' + id,
      accountId: d.accountId,
      threadId: 'thread-' + id,
      folderId: d.inboxId,
      direction: 'in' as const,
      revision: 1,
      text: 'Synthetischer Beleg',
      automatic: false,
      readable: true,
      party: 'Fiktive Firma',
      at,
    };
    const bytes = samplePdf(text);
    const file = {
      ...d.scope,
      id,
      orderId: line.orderId,
      version,
      kind,
      messageId: message.messageId,
      readable: true,
      mime: 'application/pdf',
      name: kind === 'order' ? 'order.pdf' : id + '.pdf',
      wishTable: kind === 'order',
      base64: bytes.toString('base64'),
      digest: createHash('sha256').update(bytes).digest('hex'),
    };
    d.rows.push(id, message.messageId);
    d.files.push(file);
    d.messages.push(message);
    return file;
  };
  const order = 'PO-1 02 PLANT ART 12000 pcs 2027-01-03';
  const delivery = putFile(
    'delivery',
    'L1',
    'Lieferung PO-1 02 PLANT 5000 pcs',
    'invoice',
    15,
  );
  const credit = putFile(
    'credit',
    'G1',
    'Gutschrift PO-1 02 PLANT 25,00 EUR',
    'invoice',
    16,
  );
  const original = putFile(
    'order-v1',
    'v1',
    order + ' 20,00 1000 EUR D2',
    'order',
    20,
  );
  const adjustment = { currency: 'EUR', minor: '2500' };
  line.commercial = {
    price: '19.95',
    basis: 1000,
    currency: 'EUR',
    drawing: 'D2',
    cancelled: false,
    deliveries: [
      {
        orderId: line.orderId,
        lineId: line.lineId,
        quantity: 5000,
        unit: 'pcs',
        cancelled: false,
        source: {
          id: delivery.id,
          version: delivery.version,
          digest: delivery.digest,
          kind: 'delivery',
          positionId: '02',
        },
      },
    ],
    related: [
      {
        orderId: line.orderId,
        lineId: line.lineId,
        positionId: '02',
        id: credit.id,
        version: credit.version,
        digest: credit.digest,
        kind: 'credit',
        credit: adjustment,
      },
    ],
  };
  await publishEvidence(q, d, 1);
  await q
    .insertInto('officeProfileData')
    .values({
      ownerId: userId,
      profileId,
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
      ownerId: userId,
      flowId,
      revision: 1,
      savedAt: new Date().toISOString(),
      definition: JSON.stringify({
        profileId,
        profileName: 'Test',
        name: 'Position prüfen',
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
      ownerId: userId,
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
        userId,
        key: 'office.r14.' + profileId + '.2.0',
        value: JSON.stringify({ 'Verbundene Dienste': 'Mail, Drive' }),
      },
      {
        userId,
        key: 'office.r14.' + profileId + '.5.0',
        value: JSON.stringify({
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil':
            'Tabelle lesen, Mailtext, Anhänge, Datei ablegen, Freigeben, Preis',
        }),
      },
    ])
    .execute();
  vi.stubEnv('OFFICE_LOCAL_PROBES', '1');
  vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');
  vi.stubEnv('APP_SERVER_PORT', '14914');
  vi.stubEnv('OFFICE_TENANT_ID', tenantId);
  const service = {
    database: db,
    get: async (_actor: unknown, type: string) =>
      type === 'companies'
        ? { name: 'Fiktive Firma' }
        : {
            email: d.relation.address,
            companyId: d.relation.companyId,
            employed: true,
          },
  };
  const mail = {
    listAccounts: async () => [
      { id: d.accountId, userId, status: 'active', address: d.alias },
    ],
    getMessage: async (_ctx: unknown, accountId: string, id: string) => {
      const m = d.messages.find((item) => item.messageId === id)!;
      return {
        id,
        accountId,
        conversationId: m.threadId,
        folderIds: [m.folderId],
        from: { address: d.relation.address },
        to: [{ address: d.alias }],
        text: m.text,
        receivedAt: new Date(m.at).toISOString(),
        attachments: d.files
          .filter((file) => file.messageId === id)
          .map((file) => ({
            id: file.id,
            messageId: id,
            fileName: file.name,
            contentType: file.mime,
            size: Buffer.from(file.base64, 'base64').length,
          })),
      };
    },
    getAttachment: async (
      _ctx: unknown,
      _account: string,
      messageId: string,
      id: string,
    ) => {
      const file = d.files.find(
        (item) => item.id === id && item.messageId === messageId,
      )!;
      return {
        fileName: file.name,
        contentType: file.mime,
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue(Buffer.from(file.base64, 'base64'));
            controller.close();
          },
        }),
      };
    },
  };
  const call = (input: Record<string, unknown>) =>
    evidenceAction(
      service as never,
      { id: userId, capabilities: { 'settings.manage': true } } as never,
      mail as never,
      evidenceInput.parse({ profileId, relationshipId, ...input }),
    );
  const view = async (positionFileId?: string, positionVersion?: string) => {
    const result = await call({
      action: 'view',
      filter: { phrase: '', party: '', positionFileId, positionVersion },
    });
    if (!('choices' in result)) throw Error('expected view');
    return result;
  };
  expect((await view(original.id)).questions).toMatchObject([
    { fileId: original.id, reason: 'price' },
  ]);
  expect((await view()).choices).toEqual([]);

  const corrected = putFile(
    'order-v2',
    'v2',
    order + ' 19,95 1000 EUR D2',
    'order',
    30,
  );
  adjustment.minor = '2600';
  await publishEvidence(q, d, 2);
  expect((await view(corrected.id)).questions).toContainEqual(
    expect.objectContaining({ fileId: corrected.id, reason: 'credit' }),
  );
  expect((await view()).choices).toEqual([]);
  adjustment.minor = '2500';
  line.commercial.deliveries[0].quantity = 4000;
  await publishEvidence(q, d, 3);
  expect((await view(corrected.id)).questions).toContainEqual(
    expect.objectContaining({ fileId: corrected.id, reason: 'delivery' }),
  );
  expect((await view()).choices).toEqual([]);
  line.commercial.deliveries[0].quantity = 5000;
  await publishEvidence(q, d, 4);
  expect((await view(corrected.id, 'v1')).positionEvidence).toBeUndefined();
  const checked = await view(corrected.id, 'v2');
  expect(checked.priceReviews).toMatchObject([
    {
      fileId: corrected.id,
      version: 'v2',
      quantities: { ordered: 12000, delivered: 5000, open: 7000 },
      amounts: {
        total: '23940',
        delivered: '9975',
        open: '13965',
        credited: '2500',
        netDelivered: '7475',
      },
    },
  ]);
  expect(checked.positionEvidence).toMatchObject({
    version: 'v2',
    digest: corrected.digest,
    lines: [
      {
        fields: {
          price: { page: 1, column: 8, raw: '19,95' },
          basis: { column: 9, raw: '1000' },
        },
      },
    ],
  });
  expect(checked.choices).toMatchObject([
    { operation: 'file', detail: { fileId: corrected.id, version: 'v2' } },
  ]);
  const approve = async (choice = checked.choices[0].id) => {
    const staged = await call({
      action: 'propose',
      flowId,
      revision: 1,
      sequence: 1,
      choices: [choice],
    });
    if (!('id' in staged)) throw Error('expected review');
    await call({
      action: 'review',
      command: { action: 'confirm', id: staged.id, revision: 1 },
    });
    return {
      action: 'review',
      command: { action: 'execute', id: staged.id, revision: 2 },
    };
  };
  const cancelledRun = await approve();
  const approvedBytes = corrected.base64;
  corrected.base64 = samplePdf(order + ' 19,95 1000 EUR D3').toString('base64');
  await expect(call(cancelledRun)).rejects.toMatchObject({ status: 403 });
  expect(await objects()).toEqual([]);
  corrected.base64 = approvedBytes;

  line.commercial.cancelled = true;
  await publishEvidence(q, d, 5);
  const stopped = await view(corrected.id, 'v2');
  expect(stopped.choices).toEqual([]);
  expect(stopped.priceIssues).toContainEqual(
    expect.objectContaining({
      fileId: corrected.id,
      lineId: '02',
      reason: 'storno',
    }),
  );
  await expect(call(cancelledRun)).rejects.toThrow();
  expect(await objects()).toEqual([]);

  line.commercial.cancelled = false;
  await publishEvidence(q, d, 6);
  const renewed = await view(corrected.id, 'v2');
  expect(renewed.choices).toHaveLength(1);
  const confirmedRun = await approve(renewed.choices[0].id);
  const competingRun = await approve(renewed.choices[0].id);
  expect(await objects()).toEqual([]);
  const loseReply = async () => {
    await call(confirmedRun);
    throw Error('lost response');
  };
  await expect(loseReply()).rejects.toThrow('lost response');
  const recovered = await call(confirmedRun);
  if (!('receipts' in recovered)) throw Error('expected receipt');
  expect(recovered.receipts).toHaveLength(1);
  await expect(call(competingRun)).rejects.toThrow();
  expect(await objects()).toHaveLength(1);
  await expect(
    call({ action: 'archive', fileId: corrected.id, version: 'v1' }),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    await call({ action: 'archive', fileId: corrected.id, version: 'v2' }),
  ).toMatchObject({
    archived: {
      digest: corrected.digest,
      version: 'v2',
      base64: corrected.base64,
      reviewReceipt: recovered.receipts[0],
      positionReview: [{ amounts: { credited: '2500', netDelivered: '7475' } }],
    },
  });
  expect((await view()).archive).toMatchObject([
    {
      id: corrected.id,
      version: 'v2',
      reviewReceipt: recovered.receipts[0],
      digest: corrected.digest,
    },
  ]);
  putFile('double-delivery', 'v3', order + ' 19,95 1000 EUR D2', 'order', 40);
  await publishEvidence(q, d, 7);
  expect((await view()).choices).toEqual([]);
  expect(await objects()).toHaveLength(1);
}, 20000);

it('uses only the explicitly corrected delivery position across versions and keeps same-number cases and manual decisions separate on restart', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'office-position-facts-'));
  const filename = join(folder, 'positions.sqlite');
  const { db, q, d, plans, save } = await setup(filename);
  let live = db;
  try {
    const manual = (await plans()).find(
      (effect) => effect.operation === 'field' && effect.targetId === '02',
    );
    if (!manual) throw new Error('Expected the manual date proposal');
    expect(await save(manual)).toBeTruthy();

    const another = fixture(d.scope.userId, d.scope.profileId);
    for (const bound of [
      another.scope,
      another.relation,
      ...another.relations,
      ...another.messages,
      ...another.files,
      ...another.lines,
    ])
      bound.relationshipId = 'other-buyer';

    for (const source of [d, another]) {
      source.fields.push('Lieferung', 'Menge');
      source.lines = source.lines.map((line) => ({ ...line, quantity: 20 }));
      source.evidence = source.evidence.map((entry) => ({
        ...entry,
        quantity: 20,
      }));
    }
    type Fact = NonNullable<EvidenceSource['facts']>[number];
    type Source = NonNullable<Fact['source']>;
    function received(
      data: EvidenceSource,
      documentId: string,
      version: string,
      quantity: number,
      replaces?: Source['replaces'],
    ) {
      const messageId = documentId + '-' + version;
      const bytes = samplePdf('POS-02 ' + quantity + ' kg');
      const digest = createHash('sha256').update(bytes).digest('hex');
      data.rows.push(documentId, messageId);
      data.messages.push({ ...data.messages[0], messageId });
      data.files.push({
        ...data.files[0],
        id: documentId,
        name: documentId + '.pdf',
        messageId,
        version,
        digest,
        base64: bytes.toString('base64'),
      });
      const positionId = 'POS-02';
      const source = {
        orderId: 'order',
        digest,
        positionId,
        fields: {
          quantity: { page: 1, line: 1, column: 2, raw: String(quantity) },
          unit: { page: 1, line: 1, column: 3, raw: 'kg' },
        },
        ...(replaces ? { replaces } : {}),
      };
      const fact = {
        documentId,
        version,
        quantity,
        unit: 'kg',
        lineId: '02',
        kind: 'Lieferung',
        location: 'S. 1 · POS-02',
        source,
      } satisfies Fact;
      const reference = { documentId, version, digest, positionId };
      return { fact, reference };
    }
    const original = received(d, 'LS-42', '1', 5);
    const separate = received(d, 'LS-43', '1', 4);
    const otherOriginal = received(another, 'LS-42', '1', 2);
    expect(d.lines[1].orderNumber).toBe(another.lines[1].orderNumber);
    d.facts = [original.fact, separate.fact];
    another.facts = [otherOriginal.fact];
    await publishEvidence(q, d, 1);
    await publishEvidence(q, another, 0);
    const view = (data = d, query = live.query()) =>
      evidenceView(query, data.scope, { phrase: '', party: '' });
    const check = (
      result: Awaited<ReturnType<typeof view>>,
      open: number | null,
    ) =>
      expect(
        result.balances.find((line) => line.lineId === '02'),
      ).toMatchObject({ open, excess: open === null ? null : 0 });
    check(await view(), 11);
    check(await view(another), 18);

    const correction = received(d, 'LS-42', '2', 7, original.reference);
    const latest = received(d, 'LS-42', '3', 6, correction.reference);
    d.facts = [
      {
        ...latest.fact,
        source: { ...latest.fact.source, replaces: undefined },
      },
      correction.fact,
      original.fact,
      separate.fact,
    ];
    await publishEvidence(q, d, 2);
    check(await view(), null);

    d.facts = [
      {
        ...latest.fact,
        source: { ...latest.fact.source, replaces: otherOriginal.reference },
      },
      correction.fact,
      original.fact,
      separate.fact,
    ];
    await publishEvidence(q, d, 3);
    check(await view(), null);
    expect((await view()).facts).toEqual([]);

    d.facts = [
      {
        ...latest.fact,
        source: {
          ...latest.fact.source,
          replaces: { ...correction.reference, positionId: 'POS-01' },
        },
      },
      correction.fact,
      original.fact,
      separate.fact,
    ];
    await publishEvidence(q, d, 4);
    check(await view(), null);

    d.facts = [
      {
        ...latest.fact,
        source: {
          ...latest.fact.source,
          fields: {
            ...latest.fact.source.fields,
            quantity: { ...latest.fact.source.fields.quantity, column: 4 },
          },
        },
      },
      correction.fact,
      original.fact,
      separate.fact,
    ];
    await publishEvidence(q, d, 5);
    check(await view(), null);

    d.facts = [
      latest.fact,
      correction.fact,
      original.fact,
      separate.fact,
      { ...separate.fact, lineId: '01' },
    ];
    await publishEvidence(q, d, 6);
    const ambiguous = await view();
    check(ambiguous, null);
    expect(
      ambiguous.balances.find((line) => line.lineId === '01')?.open,
    ).toBeNull();
    expect(ambiguous.facts).toEqual([]);

    d.facts = [
      latest.fact,
      correction.fact,
      original.fact,
      separate.fact,
      latest.fact,
    ];
    await publishEvidence(q, d, 7);
    const accepted = await view();
    check(accepted, 10);
    expect(accepted.facts).toMatchObject([
      {
        documentId: 'LS-42',
        version: '3',
        messageId: 'LS-42-3',
        quantity: 6,
        source: latest.fact.source,
      },
      { documentId: 'LS-43', version: '1', quantity: 4 },
    ]);
    expect(accepted.rows.find((row) => row.lineId === '02')?.values).toEqual({
      wish: '2027-02-01',
      confirmed: '2027-01-03',
    });
    const otherView = await view(another);
    expect(otherView.facts).toMatchObject([
      {
        documentId: 'LS-42',
        version: '1',
        quantity: 2,
        source: otherOriginal.fact.source,
      },
    ]);
    check(otherView, 18);

    await db.destroy();
    databases.splice(databases.indexOf(db), 1);
    live = evidenceDatabase(filename);
    await live.connect();
    expect(await view()).toEqual(accepted);
    expect(await view(another)).toEqual(otherView);
    expect(
      await live
        .query()
        .selectFrom('officeEvidenceObjects')
        .select('id')
        .execute(),
    ).toHaveLength(1);
  } finally {
    try {
      if (live !== db) await live.destroy();
      else if (databases.includes(db)) {
        await db.destroy();
        databases.splice(databases.indexOf(db), 1);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
});

it('does not reoffer a date amendment for a cancelled position', async () => {
  const { q, d, plans, save, objects } = await setup();
  const old = (await plans()).find(
    (effect) => effect.operation === 'field' && effect.targetId === '02',
  );
  if (!old) throw Error('Expected the original position choice');
  d.lines[1].commercial = {
    price: '19.95',
    basis: 1000,
    currency: 'EUR',
    drawing: 'D2',
    cancelled: true,
    deliveries: [],
  };
  await publishEvidence(q, d, 1);
  expect(await save(old)).toBeUndefined();
  expect(
    (await plans())
      .filter((effect) => effect.operation === 'field')
      .map((effect) => effect.targetId),
  ).toEqual(['01']);
  const view = await evidenceView(q, d.scope, { phrase: '', party: '' });
  expect(view.orderIssues).toContainEqual({ lineId: '02', kind: 'clarify' });
  expect(view.rows.find((row) => row.lineId === '02')?.values.wish).toBeNull();
  expect(await objects()).toEqual([]);
});

it('blocks a renamed unreadable replacement and a late copy of the superseded original', async () => {
  const { q, d, plans, save, objects } = await setup();
  d.readPrices = true;
  d.providerVerified = true;
  d.actions = ['file'];
  d.evidence = [];
  const original = d.files[0];
  const text = 'po 02 plant sku 12000 kg 2027-01-03 19,95 1000 EUR D2';
  const attachment = (
    id: string,
    version: string,
    name: string,
    bytes: Buffer,
    at: number,
  ) => {
    const message = { ...d.messages[0], messageId: id + '-' + version, at };
    d.rows.push(id, message.messageId);
    d.messages.push(message);
    d.files.push({
      ...original,
      id,
      version,
      name,
      messageId: message.messageId,
      wishTable: true,
      mime: 'application/pdf',
      base64: bytes.toString('base64'),
      digest: createHash('sha256').update(bytes).digest('hex'),
    });
  };
  d.files = [];
  Object.assign(d.lines[1], {
    requestedDate: '2027-01-03',
    quantity: 12000,
    commercial: {
      price: '19.95',
      basis: 1000,
      currency: 'EUR',
      drawing: 'D2',
      cancelled: false,
      deliveries: [],
    },
  });
  const firstPdf = samplePdf(text);
  attachment('po-file', 'v1', 'original.pdf', firstPdf, 20);
  await publishEvidence(q, d, 1);
  const old = (await plans()).find((effect) => effect.operation === 'file');
  if (!old) throw Error('Expected the original archive choice');

  attachment(
    'po-file',
    'v2',
    'new-drawing.pdf',
    samplePdf('Revision D3 – review required'),
    30,
  );
  attachment('duplicate', 'v1', 'original.pdf', firstPdf, 40);
  await publishEvidence(q, d, 2);
  expect(await save(old)).toBeUndefined();
  expect(
    (await plans()).filter((effect) => effect.operation === 'file'),
  ).toEqual([]);
  expect(
    (await evidenceView(q, d.scope, { phrase: '', party: '' })).questions,
  ).toContainEqual(
    expect.objectContaining({
      fileId: 'po-file',
      version: 'v1',
      reason: 'superseded',
    }),
  );
  expect(await objects()).toEqual([]);

  const corrected = samplePdf(text.replace('D2', 'D3'));
  attachment('po-file', 'v3', 'verified-drawing.pdf', corrected, 50);
  d.lines[1].commercial!.drawing = 'D3';
  await publishEvidence(q, d, 3);
  const next = (await plans()).filter((effect) => effect.operation === 'file');
  expect(next).toMatchObject([
    { payload: { fileId: 'po-file', version: 'v3' } },
  ]);
  expect(await save(next[0])).toEqual(expect.any(String));
  expect(await objects()).toHaveLength(1);
});

it('rereads commercial amounts from corrected partial deliveries and position-bound credits and blocks conflicting revisions', async () => {
  const { q, d, objects } = await setup();
  d.readPrices = true;
  d.evidence = [];
  d.fields.push('Lieferung', 'Menge', 'Rechnung');
  const bytes = samplePdf(
    'po 02 plant sku 12000 kg 2027-01-03 19,95 1000 EUR D2',
  );
  Object.assign(d.files[0], {
    wishTable: true,
    base64: bytes.toString('base64'),
    digest: createHash('sha256').update(bytes).digest('hex'),
  });
  const contract: NonNullable<EvidenceSource['lines'][number]['commercial']> = {
    price: '19.95',
    basis: 1000,
    currency: 'EUR',
    drawing: 'D2',
    cancelled: false,
    deliveries: [],
    threshold: { currency: 'EUR', value: '239.40' },
  };
  Object.assign(d.lines[1], {
    requestedDate: '2027-01-03',
    quantity: 12000,
    commercial: contract,
  });
  function attachment(
    id: string,
    version: string,
    positionId: string,
    values: string,
    kind: 'order' | 'invoice',
  ) {
    const messageId = id + '-' + version;
    const bytes = samplePdf(positionId + ' ' + values);
    const digest = createHash('sha256').update(bytes).digest('hex');
    d.rows.push(id, messageId);
    d.messages.push({ ...d.messages[0], messageId });
    d.files.push({
      ...d.files[0],
      wishTable: false,
      id,
      version,
      kind,
      messageId,
      digest,
      name: id + '.pdf',
      base64: bytes.toString('base64'),
    });
    return { id, version, positionId, digest };
  }
  const qty = (raw: string, column = 2) => ({ page: 1, line: 1, column, raw });
  const old = attachment('delivery', '1', 'POS-02', '3333 kg', 'order');
  const corrected = attachment('delivery', '2', 'POS-02', '3334 kg', 'order');
  const part = attachment('second-delivery', '1', 'POS-02', '667 kg', 'order');
  const invoice = attachment('invoice', '4', 'INV-02', '79.82 EUR', 'invoice');
  const credit = attachment('credit', '1', 'CN-02', '9.83 EUR', 'invoice');
  const line = { orderId: 'order', lineId: '02' };
  const makeDelivery = (original: typeof old, quantity: number) => ({
    ...line,
    quantity,
    unit: 'kg',
    kind: 'Lieferung' as const,
    documentId: original.id,
    version: original.version,
    location: 'S. 1 · POS-02',
    source: {
      orderId: line.orderId,
      digest: original.digest,
      positionId: original.positionId,
      fields: { quantity: qty(String(quantity)), unit: qty('kg', 3) },
    },
  });
  const firstDelivery = makeDelivery(old, 3333);
  const nextDelivery = makeDelivery(corrected, 3334);
  const currentDelivery = {
    ...nextDelivery,
    source: {
      ...nextDelivery.source,
      replaces: {
        documentId: old.id,
        version: old.version,
        digest: old.digest,
        positionId: old.positionId,
      },
    },
  };
  const otherDelivery = makeDelivery(part, 667);
  d.facts = [firstDelivery, currentDelivery, otherDelivery];
  const financial = (amount: string) => ({
    amount,
    currency: 'EUR',
    fields: { amount: qty(amount), currency: qty('EUR', 3) },
  });
  const bill = {
    ...line,
    ...invoice,
    kind: 'invoice' as const,
    financial: financial('79.82'),
  };
  const offset = {
    ...line,
    ...credit,
    kind: 'credit' as const,
    financial: { ...financial('9.83'), appliesTo: invoice },
  };
  contract.related = [offset, bill];

  let revision = 1;
  const read = async () => {
    await publishEvidence(q, d, revision++);
    return evidenceView(q, d.scope, { phrase: '', party: '' });
  };
  const accepted = await read();
  expect(accepted.priceReviews).toMatchObject([
    {
      threshold: 'equal',
      quantities: { ordered: 12000, delivered: 4001, open: 7999, unit: 'kg' },
      amounts: {
        currency: 'EUR',
        total: '23940',
        delivered: '7982',
        open: '15958',
        invoiced: '7982',
        credited: '983',
        invoiceNet: '6999',
      },
      settlementSources: [
        {
          kind: 'credit',
          ...credit,
          appliesTo: invoice,
          fields: offset.financial.fields,
        },
        { kind: 'invoice', ...invoice, fields: bill.financial.fields },
      ],
    },
  ]);
  expect(accepted.balances.find((row) => row.lineId === '02')?.open).toBe(7999);

  contract.related = [
    bill,
    {
      ...offset,
      financial: {
        ...offset.financial,
        appliesTo: { ...invoice, version: '3' },
      },
    },
  ];
  expect((await read()).priceReviews).toEqual([]);

  contract.related = [
    bill,
    { ...offset, financial: { ...offset.financial, ...financial('9.84') } },
  ];
  expect((await read()).priceReviews).toEqual([]);

  contract.related = [
    bill,
    { ...offset, financial: { ...offset.financial, currency: 'USD' } },
  ];
  expect((await read()).priceReviews).toEqual([]);

  const excessCredit = attachment(
    'over-credit',
    '1',
    'CN-03',
    '80.01 EUR',
    'invoice',
  );
  contract.related = [
    bill,
    {
      ...offset,
      ...excessCredit,
      financial: { ...financial('80.01'), appliesTo: invoice },
    },
  ];
  expect((await read()).priceReviews).toEqual([]);

  contract.related = [offset, bill];
  contract.threshold = { currency: 'USD', value: '239.40' };
  expect((await read()).priceReviews).toEqual([]);
  contract.threshold = { currency: 'EUR', value: '239.40' };

  contract.drawing = 'D3';
  expect((await read()).priceReviews).toEqual([]);
  contract.drawing = 'D2';

  d.facts = [firstDelivery, { ...currentDelivery, unit: 'pcs' }, otherDelivery];
  const unitMismatch = await read();
  expect(unitMismatch.priceReviews).toEqual([]);
  expect(
    unitMismatch.balances.find((row) => row.lineId === '02')?.open,
  ).toBeNull();

  d.facts = [firstDelivery, currentDelivery, otherDelivery];
  contract.cancelled = true;
  const cancelled = await read();
  expect(cancelled.priceReviews).toEqual([]);
  expect(
    cancelled.balances.find((row) => row.lineId === '02')?.open,
  ).toBeNull();
  contract.cancelled = false;

  d.fields = d.fields.filter((field) => field !== 'Rechnung');
  expect((await read()).priceReviews).toEqual([]);
  expect(await objects()).toEqual([]);
});

it('projects a scoped commercial clarification without values, and omits it when price access is withdrawn', async () => {
  const { q, d } = await setup();
  d.readPrices = true;
  const bytes = samplePdf('po 02 plant sku 1 kg 2027-01-03 19,95 1000 EUR D2');
  Object.assign(d.files[0], {
    wishTable: true,
    base64: bytes.toString('base64'),
    digest: createHash('sha256').update(bytes).digest('hex'),
  });
  Object.assign(d.lines[1], {
    requestedDate: '2027-01-03',
    commercial: {
      price: '19.95',
      basis: 1000,
      currency: 'EUR',
      drawing: 'D3',
      cancelled: false,
      deliveries: [],
    },
  });
  await publishEvidence(q, d, 1);
  const read = () => evidenceView(q, d.scope, { phrase: '', party: '' });
  expect(await read()).toMatchObject({
    priceReviews: [],
    priceIssues: [
      {
        fileId: 'pdf',
        version: '1',
        orderId: 'order',
        lineId: '02',
        reason: 'drawing',
      },
    ],
  });
  d.readPrices = false;
  await publishEvidence(q, d, 2);
  expect(await read()).toMatchObject({ priceReviews: [], priceIssues: [] });
});

it('K03.05 reads two distinct positions once, reopens 250 kg and withholds an ambiguous balance', async () => {
  const { q, d } = await setup();
  d.providerVerified = true;
  d.fields.push('Lieferung', 'Rechnung', 'Menge');
  d.lines = [{ ...d.lines[0], unit: 't', quantity: 1 }];
  d.evidence = [];
  d.files = [];
  d.facts = [];
  function receive(id: string, amount: number, unit: string) {
    const positionId = 'POS-' + id;
    const bytes = samplePdf([positionId, amount, unit, '2026-03-30'].join(' '));
    const digest = createHash('sha256').update(bytes).digest('hex');
    d.rows.push(id);
    d.files.push({
      ...d.scope,
      messageId: 'msg',
      mime: 'application/pdf',
      id,
      orderId: 'order',
      readable: true,
      digest,
      base64: bytes.toString('base64'),
      name: id + '.pdf',
      kind: 'invoice',
      version: '1',
    });
    const cell = (column: number, raw: string) => ({
      page: 1,
      line: 1,
      column,
      raw,
    });
    d.facts!.push({
      kind: 'Lieferung',
      lineId: '01',
      documentId: id,
      unit,
      quantity: amount,
      version: '1',
      location: 'page 1',
      source: {
        orderId: 'order',
        digest,
        positionId,
        fields: {
          quantity: cell(2, String(amount)),
          unit: cell(3, unit),
          day: cell(4, '2026-03-30'),
        },
      },
    });
  }
  const read = async () =>
    (
      await evidenceView(q, d.scope, {
        phrase: '',
        party: '',
        commercial: {
          orderId: 'order',
          policy: {
            invoiceDays: 2,
            deliveryToleranceDays: 1,
            reportStartDay: 1,
            reportEndDay: 5,
            reportFreshMinutes: 60,
            timeZone: 'UTC',
          },
        },
      })
    ).commercial!.lines[0].delivery;
  receive('d1', 400, 'kg');
  receive('d2', 350, 'kg');
  d.facts.push(structuredClone(d.facts[0]));
  await publishEvidence(q, d, 1);
  for (let retry = 0; retry < 2; retry++) {
    const current = await read();
    expect(current).toMatchObject({
      delivered: 0.75,
      open: 0.25,
      displayOpen: { value: 250, unit: 'kg' },
    });
    expect(current.entries).toHaveLength(2);
  }
  receive('d3', 250, 'kg');
  await publishEvidence(q, d, 2);
  expect(await read()).toMatchObject({
    open: 0,
    displayOpen: { value: 0, unit: 'kg' },
  });
  receive('d4', 1, 'unbekannt');
  await publishEvidence(q, d, 3);
  const blocked = await read();
  expect(blocked).toMatchObject({ open: null, delivered: null });
  expect(blocked.displayOpen).toBeUndefined();
});
