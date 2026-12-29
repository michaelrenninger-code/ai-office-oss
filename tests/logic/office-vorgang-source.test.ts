import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import {
  evidenceAction,
  evidenceInput,
} from '../../server/providers/crm/office-beleg-service.js';
import type { EvidenceSource } from '../../server/providers/crm/office-beleg-target.js';
import { packetReview } from '../../server/providers/crm/office-vorgang-series.js';
import { provisionedSource } from '../../server/providers/crm/office-vorgang-source.js';
import profileMigration from '../../database/main/migrations/202612180003_office_profile_data.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import { fenceFlow } from '../../server/providers/crm/office-editor-ledger.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  for (const close of cleanup.splice(0)) await close();
});
const scope = {
  userId: 'owner-synthetic',
  tenantId: 'tenant-synthetic',
  profileId: randomUUID(),
  relationshipId: 'buyer-synthetic',
};

async function catalog() {
  const dir = await mkdtemp(join(tmpdir(), 'office-vorgang-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'sources.json');
  vi.stubEnv('OFFICE_EVIDENCE_SOURCE_FILE', path);
  const write = (...entries: unknown[]) =>
    writeFile(path, JSON.stringify(entries), { mode: 0o600 });
  return { path, write };
}

it('opens only a private operator catalog with exactly one match across all scope dimensions', async () => {
  const { path, write } = await catalog();
  const entry = { expectedRevision: 4, source: { scope, active: false } };
  await write(entry);
  await expect(provisionedSource(scope)).resolves.toEqual({
    expectedRevision: 4,
    revoked: true,
  });
  for (const k of Object.keys(scope) as (keyof typeof scope)[]) {
    await expect(
      provisionedSource({ ...scope, [k]: randomUUID() }),
    ).rejects.toMatchObject({ status: 403 });
  }
  await write(entry, entry);
  await expect(provisionedSource(scope)).rejects.toThrow();
  await write(entry);
  await chmod(path, 0o644);
  await expect(provisionedSource(scope)).rejects.toThrow();
  await chmod(path, 0o600);
  await symlink(path, path + '.alias');
  vi.stubEnv('OFFICE_EVIDENCE_SOURCE_FILE', path + '.alias');
  await expect(provisionedSource(scope)).rejects.toThrow();
});

async function setup() {
  const { write } = await catalog();
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  cleanup.push(() => db.destroy());
  await db.connect();
  const builder = db.builder();
  for (const m of [
    evidenceMigration,
    ledger,
    versions,
    states,
    profileMigration,
  ])
    await m.up({ builder } as never);
  await builder.createCollection('userPreferences', (c) => {
    c.string('userId');
    c.string('key');
    c.json('value');
  });
  const q = db.query();
  const { userId, profileId, relationshipId, tenantId } = scope;
  const flowId = randomUUID();
  const tableId = randomUUID(),
    wish = randomUUID(),
    confirmed = randomUUID();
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
            id: tableId,
            name: 'Positionen',
            kind: 'Eigene Tabelle',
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
                name: 'Bestätigt',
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
    .values([
      {
        userId,
        key: 'office.r14.' + profileId + '.2.0',
        value: JSON.stringify({
          'Verbundene Dienste': 'Mail, Drive, Kalender',
        }),
      },
      {
        userId,
        key: 'office.r14.' + profileId + '.5.0',
        value: JSON.stringify({
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil':
            'Wissen, Tabelle lesen, Tabelle ändern, Mailtext, Anhänge, Datei ablegen, Aufgabe, Entwurf, Freigeben',
        }),
      },
    ])
    .execute();
  const definition = {
    profileId,
    profileName: 'Werk',
    name: 'Probe',
    instructions: 'Prüfen',
    goals: ['O2', 'O3', 'O4', 'O5'],
    event: '',
    kind: 'automation',
    mapping: [
      {
        source: 'Wunsch',
        table: 'Positionen',
        field: 'Wunsch',
        binding: { table: tableId, field: wish, type: 'Datum' },
      },
    ],
    start: 'manual',
  };
  await q
    .insertInto('officeFlowVersions')
    .values({
      id: randomUUID(),
      ownerId: userId,
      flowId,
      revision: 1,
      definition: JSON.stringify(definition),
      savedAt: new Date().toISOString(),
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
  const bytes = Buffer.from('synthetic original attachment');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const at = Date.now() - 3_600_000;
  const relation = {
    ...scope,
    sourceId: 'synthetic',
    numberRangeId: 's-1',
    customerNumber: '007',
    address: 'buyer@example.invalid',
    direction: 'in' as const,
    role: 'buyer',
    companyId: 'synthetic-company',
    contactId: 'synthetic-contact',
    from: at - 1,
    archived: false,
  };
  const full = {
    id: 'm1',
    accountId: 'a1',
    folderIds: ['inbox'],
    draft: false,
    from: { address: relation.address },
    to: [{ address: 'owner@example.invalid' }],
    text: 'Bitte prüfen! Bitte disponieren!\n> Bitte Altfall ignorieren',
    receivedAt: new Date(at).toISOString(),
    attachments: [
      {
        id: 'f1',
        messageId: 'm1',
        fileName: 'original.pdf',
        contentType: 'application/pdf',
        size: bytes.length,
      },
    ],
  };
  const source: EvidenceSource = {
    scope,
    active: true,
    ruleVersion: 'rule1',
    expiresAt: Date.now() + 60_000,
    accountId: full.accountId,
    alias: full.to[0].address,
    inboxId: 'inbox',
    folderIds: ['inbox'],
    labelId: '',
    move: false,
    actions: ['file', 'task'],
    services: ['file', 'task'],
    rows: ['m1', 'f1'],
    fields: [],
    readMail: true,
    readFiles: true,
    readPrices: false,
    relation,
    relations: [relation],
    messages: [
      {
        ...scope,
        messageId: full.id,
        accountId: full.accountId,
        threadId: '',
        folderId: 'inbox',
        direction: 'in',
        revision: 1,
        text: full.text,
        automatic: false,
        readable: true,
        party: 'Werk',
        at,
      },
    ],
    files: [
      {
        ...scope,
        messageId: 'm1',
        id: 'f1',
        mime: 'application/pdf',
        name: 'original.pdf',
        kind: 'order',
        version: '1',
        orderId: 'o1',
        readable: true,
        digest,
        base64: bytes.toString('base64'),
      },
    ],
    rootId: 'root',
    folders: [
      { ...scope, id: 'folder', rootId: 'root', kind: 'order', writable: true },
    ],
    drafts: [],
    lines: [],
    evidence: [],
    editions: [],
    visits: [],
    tasks: {
      owner: userId,
      owners: [userId],
      zone: 'Europe/Berlin',
      existing: [],
    },
  };
  const remote = {
    email: 'dispatch@example.invalid',
    companyId: 'U-90',
    employed: true as boolean | undefined,
  };
  const get = vi.fn(async (_: unknown, type: string, id: string) => {
    if (type === 'companies' && id === 'U-90') return { name: 'Versand' };
    if (type === 'contacts' && id === 'C-90') return remote;
    if (type === 'companies' && id === relation.companyId)
      return { name: 'Werk' };
    if (type === 'contacts' && id === relation.contactId)
      return { email: relation.address, companyId: relation.companyId, employed: true };
    throw Error('Wrong CRM record');
  });
  const listAccounts = vi.fn(async () => [
    { id: 'a1', userId, status: 'active', address: source.alias },
  ]);
  let attachmentBytes: Buffer = bytes;
  const nativeMessages = new Map([[full.id, full]]);
  const replaceAttachment = (contents: Buffer) => {
    attachmentBytes = contents;
    full.attachments[0].size = contents.length;
    source.files[0].base64 = contents.toString('base64');
    source.files[0].digest = createHash('sha256')
      .update(contents)
      .digest('hex');
  };
  const mail = {
    listAccounts,
    listMessages: async () => ({ items: [...nativeMessages.values()] }),
    getMessage: async (_context: unknown, _account: string, id: string) =>
      nativeMessages.get(id),
    getAttachment: async () => ({
      fileName: 'original.pdf',
      contentType: 'application/pdf',
      stream: new ReadableStream({
        start(c) {
          c.enqueue(attachmentBytes);
          c.close();
        },
      }),
    }),
  };
  vi.stubEnv('OFFICE_LOCAL_PROBES', '1');
  vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');
  vi.stubEnv('APP_SERVER_PORT', '14914');
  vi.stubEnv('OFFICE_TENANT_ID', tenantId);
  const call = (input: unknown) =>
    evidenceAction(
      { database: db, get } as never,
      { id: userId, capabilities: { 'settings.manage': true } } as never,
      mail as never,
      evidenceInput.parse(input),
    );
  const supply = () =>
    call({ action: 'supply', profileId, relationshipId, confirmed: true });
  const view = () =>
    call({
      action: 'view',
      profileId,
      relationshipId,
      filter: { phrase: 'disponieren', party: '' },
    });
  const origin = (messageId: string) =>
    call({ action: 'origin', profileId, relationshipId, messageId });
  const propose = (choices: string[], answers?: Record<string, string>) =>
    call({
      action: 'propose',
      profileId,
      relationshipId,
      flowId,
      revision: 1,
      sequence: 1,
      choices,
      answers,
    });
  const review = (id: string, revision: number, action: string) =>
    call({
      action: 'review',
      profileId,
      relationshipId,
      command: { id, revision, action },
    });
  const stage = (token: string) =>
    call({ action: 'case', profileId, relationshipId, token, confirmed: true });
  const sql = async (statement: string) => {
    const client = await db
      .connection()
      .client<{ raw(sql: string): Promise<unknown> }>();
    return client.raw(statement);
  };
  const events = () =>
    q.selectFrom('officeEvidenceEvents').select('data').execute();
  const objects = () =>
    q.selectFrom('officeEvidenceObjects').select('data').execute();
  return {
    source,
    full,
    bytes,
    q,
    write,
    supply,
    view,
    propose,
    review,
    objects,
    origin,
    listAccounts,
    remote,
    db,
    mail,
    call,
    flowId,
    replaceAttachment,
    nativeMessages,
    tableId,
    wish,
    confirmed,
    events,
    sql,
    stage,
  };
}

it('checks live provenance, executes selected effects and rereads the same durable receipt after retry', async () => {
  const {
    source,
    full,
    bytes,
    write,
    supply,
    view,
    propose,
    review,
    objects,
    listAccounts,
  } = await setup();
  const entry = { expectedRevision: 0, source };
  await write(entry);
  await expect(view()).rejects.toThrow();
  const originalDate = full.receivedAt;
  full.receivedAt = new Date().toISOString();
  await expect(supply()).rejects.toThrow();
  full.receivedAt = originalDate;
  bytes[0] ^= 1;
  await expect(supply()).rejects.toThrow();
  bytes[0] ^= 1;
  listAccounts.mockResolvedValueOnce([]);
  await expect(supply()).rejects.toThrow();
  expect(await supply()).toEqual({ sourceRevision: 1, revoked: false });
  await expect(supply()).rejects.toThrow();
  const displayed = await view();
  if (!('choices' in displayed)) throw Error('Expected review choices');
  expect(displayed.mail.hits).toHaveLength(1);
  expect(displayed.choices.map((c) => c.operation).sort()).toEqual([
    'file',
    'task',
    'task',
  ]);
  const proposed = await propose(
    displayed.choices.slice(0, 2).map((c) => c.id),
  );
  if (!('id' in proposed)) throw Error('Expected proposal');
  await expect(review(proposed.id, 1, 'execute')).rejects.toThrow();
  expect(await objects()).toHaveLength(0);
  await review(proposed.id, 1, 'confirm');
  bytes[0] ^= 1;
  await expect(review(proposed.id, 2, 'execute')).rejects.toThrow();
  expect(await objects()).toHaveLength(0);
  bytes[0] ^= 1;
  const receipt = await review(proposed.id, 2, 'execute');
  expect(receipt).toMatchObject({
    status: 'completed',
    receipts: [expect.any(String), expect.any(String)],
  });
  expect(await review(proposed.id, 2, 'execute')).toEqual(receipt);
  expect(await objects()).toHaveLength(2);
  const remaining = await view();
  if (!('choices' in remaining)) throw Error('Expected remaining target');
  expect(remaining.choices.map((c) => c.operation)).toEqual(['task']);
  const next = await propose(remaining.choices.map((c) => c.id));
  if (!('id' in next)) throw Error('Expected second proposal');
  await review(next.id, 1, 'confirm');
  await write({ expectedRevision: 1, source: { scope, active: false } });
  expect(await supply()).toEqual({ sourceRevision: 2, revoked: true });
  await expect(view()).rejects.toThrow();
  await expect(review(next.id, 2, 'execute')).rejects.toThrow();
  await expect(review(proposed.id, 2, 'execute')).rejects.toThrow();
  expect(await objects()).toHaveLength(2);
});

it('resumes a failed multi-effect SQLite write and commits each effect and audit event once', async () => {
  const { source, write, supply, view, propose, review, sql, events, objects } =
    await setup();
  await write({ expectedRevision: 0, source });
  await supply();
  const displayed = await view();
  if (!('choices' in displayed)) throw Error('Expected review choices');
  const proposal = await propose(
    displayed.choices.slice(0, 2).map((c) => c.id),
  );
  if (!('id' in proposal)) throw Error('Expected proposal');
  await review(proposal.id, 1, 'confirm');
  await sql(`CREATE TRIGGER reject_task BEFORE INSERT ON office_evidence_objects
      WHEN (SELECT count(*) FROM office_evidence_objects) > 0
      BEGIN SELECT RAISE(FAIL, 'synthetic write failure'); END`);
  await expect(review(proposal.id, 2, 'execute')).rejects.toThrow(
    'synthetic write failure',
  );
  expect(await objects()).toHaveLength(0);
  expect(await events()).toHaveLength(0);
  await sql('DROP TRIGGER reject_task');
  const receipt = await review(proposal.id, 2, 'execute');
  expect(await objects()).toHaveLength(2);
  expect(await events()).toHaveLength(3);
  expect(await review(proposal.id, 2, 'execute')).toEqual(receipt);
  expect(await objects()).toHaveLength(2);
  expect(await events()).toHaveLength(3);
});

it('confirms label and inbox removal separately, and advances only after the label receipt', async () => {
  const { source, write, supply, view, propose, review, objects } =
    await setup();
  source.labelId = 'customer-label';
  source.move = true;
  source.actions.push('label');
  source.services.push('label');
  await write({ expectedRevision: 0, source });
  await supply();
  async function selectLabel(expected: boolean) {
    const displayed = await view();
    if (!('choices' in displayed)) throw Error('Expected review choices');
    const choices = displayed.choices.filter((c) => c.operation === 'label');
    expect(choices).toHaveLength(1);
    expect(choices[0].detail).toMatchObject({ removeInbox: expected });
    const proposal = await propose([choices[0].id]);
    if (!('id' in proposal)) throw Error('Expected proposal');
    await review(proposal.id, 1, 'confirm');
    return proposal.id;
  }
  await review(await selectLabel(false), 2, 'execute');
  const marked = await view();
  expect(marked).toMatchObject({
    labels: [{ messageId: 'm1', labelId: 'customer-label', inbox: true }],
    caseView: { steps: [expect.objectContaining({ effect: 'archive' })] },
  });
  await review(await selectLabel(true), 2, 'execute');
  const moved = await view();
  expect(moved).toMatchObject({
    labels: [{ messageId: 'm1', labelId: 'customer-label', inbox: false }],
    caseView: { steps: [] },
  });
  if (!('choices' in moved)) throw Error('Expected review choices');
  expect(moved.choices.some((c) => c.operation === 'label')).toBe(false);
  expect(await objects()).toHaveLength(1);
});

it('stages a confirmed visit report and writes only the selected open follow-up after goal approval', async () => {
  const { source, write, supply, view, propose, review, stage, objects } =
    await setup();
  source.rows.push('visit1', 'report1');
  source.invitations = [
    {
      externalId: 'visit1',
      revision: 1,
      messageId: 'm1',
      at: source.messages[0].at,
      role: 'Einkauf',
      report: { confirmed: true, revision: 1, id: 'report1', version: 'v1' },
    },
  ];
  source.casePlans = [
    {
      work: {
        id: 'post-visit-tasks',
        version: 'v1',
        purpose: 'Nachbereitung',
        expires: source.expiresAt,
        revoked: false,
        allowed: ['visit'],
      },
      revision: 0,
      command: {
        kind: 'visit',
        report: {
          id: 'report1',
          version: 'v1',
          confirmed: true,
          subject: scope.relationshipId,
          commitments: [
            { id: 'open', title: 'Vereinbarung nachverfolgen', closed: false },
            { id: 'closed', title: 'Erledigte Vereinbarung', closed: true },
            { id: 'omitted', title: 'Auswahl ausgelassen', closed: false },
          ],
        },
        selected: ['open', 'closed'],
      },
    },
  ];
  await write({ expectedRevision: 0, source });
  await supply();
  const before = await view();
  if (!('choices' in before)) throw Error('Expected case choices');
  expect(
    before.choices.some((c) => Object.hasOwn(c.detail as object, 'reportId')),
  ).toBe(false);
  await expect(stage(before.caseView.choices[0].token)).resolves.toMatchObject({
    status: 'staged',
  });
  expect(await objects()).toHaveLength(0);
  const staged = await view();
  if (!('choices' in staged)) throw Error('Expected review choices');
  const choices = staged.choices.filter((c) =>
    Object.hasOwn(c.detail as object, 'reportId'),
  );
  expect(choices).toHaveLength(1);
  expect(choices[0]).toMatchObject({
    operation: 'task',
    detail: {
      title: 'Vereinbarung nachverfolgen',
      messageId: 'm1',
      visitId: 'visit1',
      reportId: 'report1',
      reportVersion: 'v1',
    },
  });
  const proposal = await propose(choices.map((c) => c.id));
  if (!('id' in proposal)) throw Error('Expected proposal');
  await review(proposal.id, 1, 'confirm');
  await review(proposal.id, 2, 'execute');
  expect(await objects()).toHaveLength(1);
  const after = await view();
  if (!('choices' in after)) throw Error('Expected updated view');
  expect(
    after.choices.some((c) => Object.hasOwn(c.detail as object, 'reportId')),
  ).toBe(false);
});

it('reopens the exact permitted mail original and hides it after access changes', async () => {
  const { source, full, write, supply, view, origin, listAccounts, q } =
    await setup();
  source.readPrices = true;
  await q
    .updateTable('userPreferences')
    .set({
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil':
          'Wissen, Preis, Tabelle lesen, Tabelle ändern, Mailtext, Anhänge, Datei ablegen, Aufgabe, Entwurf, Freigeben',
      }),
    })
    .where('key', '=', 'office.r14.' + scope.profileId + '.5.0')
    .execute();

  await write({ expectedRevision: 0, source });
  await supply();
  const displayed = await view();
  if (!('choices' in displayed)) throw Error('Expected search results');
  expect(displayed.identity).toMatchObject({
    company: 'Werk',
    reference: '007',
    source: 'synthetic',
    numberRange: 's-1',
    address: 'buyer@example.invalid',
    role: 'buyer',
  });
  const [hit] = displayed.mail.hits;
  expect(hit).toEqual({ messageId: 'm1', revision: 1, offset: 20 });
  expect(await origin(hit.messageId)).toMatchObject({
    original: { id: hit.messageId, text: full.text, at: source.messages[0].at },
  });
  await expect(origin('other-customer')).rejects.toThrow();
  listAccounts.mockResolvedValueOnce([]);
  await expect(origin(hit.messageId)).rejects.toThrow();
  full.text = 'Neue Fassung';
  await expect(origin(hit.messageId)).rejects.toThrow();
});

it('stages an overdue follow-up, creates one confirmed task and keeps the underlying deadline', async () => {
  const { source, write, supply, view, stage, propose, review, objects } =
    await setup();
  const work = {
    id: 'check-price-run',
    version: 'v1',
    purpose: 'Preisrunde',
    expires: source.expiresAt,
    revoked: false,
    allowed: ['plan', 'resume'],
  };
  const started = Date.now() - 7_200_000;
  const reference = {
    customer: scope.relationshipId,
    period: '2026-12',
    thread: 'th',
    object: 'Preisliste',
    started,
  };
  source.casePlans = [
    {
      work,
      revision: 0,
      command: {
        kind: 'plan',
        reference,
        rule: {
          version: 'v1',
          unit: 'hours',
          count: 1,
          zone: 'Europe/Berlin',
          holidays: [],
        },
        proof: 'm1',
      },
    },
    {
      work,
      revision: 1,
      command: {
        kind: 'resume',
        replies: [{ ...reference, at: Date.now() - 10_000, kind: 'automatic' }],
        cancel: false,
      },
    },
  ];
  await write({ expectedRevision: 0, source });
  await supply();
  const before = await view();
  if (!('choices' in before)) throw Error('Expected cases');
  await stage(before.caseView.choices[0].token);
  const planned = await view();
  if (!('choices' in planned)) throw Error('Expected follow-up');
  await expect(stage(planned.caseView.choices[0].token)).resolves.toMatchObject(
    { status: 'staged' },
  );
  expect(await objects()).toHaveLength(0);
  const staged = await view();
  if (!('choices' in staged)) throw Error('Expected proposal');
  const choice = staged.choices.find(
    (c) => (c.detail as { source?: string }).source === 'm1',
  );
  expect(choice).toMatchObject({
    operation: 'task',
    detail: { dueAt: started + 3_600_000 },
  });
  const result = await propose([choice!.id]);
  if (!('id' in result)) throw Error('Expected review');
  await review(result.id, 1, 'confirm');
  await review(result.id, 2, 'execute');
  expect(await objects()).toHaveLength(1);
  const done = await view();
  expect(done).toMatchObject({
    caseView: {
      status: [expect.objectContaining({ decision: 'remind' })],
      choices: [],
    },
  });
  if (!('choices' in done)) throw Error('Expected updated view');
  expect(done.choices.some((c) => c.id === choice?.id)).toBe(false);
});

function orderPdf() {
  const stream =
    'BT /F1 14 Tf 24 72 Td (po 01 plant sku 1 kg 2027-01-03) Tj 0 -21 Td (po 02 plant sku 2 kg 2027-01-03) Tj ET';
  const entries = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 640 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let pdf = '%PDF-1.4\n';
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  for (const [i, entry] of entries.entries()) {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += i + 1 + ' 0 obj\n' + entry + '\nendobj\n';
  }
  return Buffer.from(
    pdf +
      xref +
      'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
      pdf.length +
      '\n%%EOF\n',
  );
}

it('keeps two PDF order lines separate through a mail correction, confirmation and another update', async () => {
  const {
    source,
    full,
    replaceAttachment,
    nativeMessages,
    tableId,
    wish,
    confirmed,
    write,
    supply,
    view,
    propose,
    review,
    objects,
    sql,
  } = await setup();
  source.context = {
    purpose: 'Prüfung',
    sources: [],
    bindings: [],
    clarifyDates: true,
    releaseDrafts: true,
  };
  replaceAttachment(orderPdf());
  source.files[0].wishTable = true;
  source.fields = [wish, confirmed, 'Lieferung', 'Menge'];
  source.facts = [
    {
      lineId: '02',
      kind: 'Lieferung',
      quantity: 1,
      unit: 'kg',
      documentId: 'f1',
      version: '1',
      location: 'Pos 02',
    },
  ];
  source.actions.push('field');
  source.services.push('field');
  source.lines = ['01', '02'].map((lineNumber, index) => ({
    ...source.relation,
    plantId: 'plant',
    sku: 'sku',
    unit: 'kg',
    quantity: index + 1,
    revision: 1,
    contactCompanyId: source.relation.companyId,
    roleAddress: source.relation.address,
    contactActive: true,
    validFrom: source.relation.from,
    orderNumber: 'po',
    lineNumber,
    orderId: 'o1',
    lineId: lineNumber,
    tableId,
    requestedDateFieldId: wish,
    confirmedDateFieldId: confirmed,
    confirmedDate: '2027-01-03',
    requestedDate: null,
    writable: true,
  }));
  source.rows.push('01', '02', 'o1', source.relation.contactId);
  source.actions.push('draft');
  source.services.push('draft');
  source.drafts = [
    {
      ...scope,
      orderId: 'o1',
      accountId: source.accountId,
      signature: 'Team',
      recipientIds: [source.relation.contactId],
      originalIds: ['f1'],
      lines: ['01'],
    },
  ];
  function addMail(
    id: string,
    number: '01' | '02',
    date: string,
    offset: number,
    quoted = false,
  ) {
    const at = Date.parse(full.receivedAt) + offset;
    const line = source.lines.find((l) => l.lineNumber === number)!;
    const quantity = line.quantity;
    const text =
      (quoted ? '> ' : '') +
      'po ' +
      number +
      ' plant sku ' +
      quantity +
      ' kg ' +
      date;
    source.rows.push(id);
    nativeMessages.set(id, {
      ...full,
      id,
      text,
      receivedAt: new Date(at).toISOString(),
      attachments: [],
    });
    source.messages.push({ ...source.messages[0], messageId: id, text, at });
    source.evidence.push({
      ...line,
      accountId: source.accountId,
      messageId: id,
      documentId: id,
      requestedDate: date,
      location: 'Zeile 1',
      sender: source.relation.address,
      receivedAt: at,
      version: '1',
      readable: true,
      quoted,
    });
  }
  addMail('correction', '02', '2027-01-08', 1000);
  addMail('confirmation', '01', '2027-01-03', 2000);
  addMail('quote', '02', '2027-01-12', 3000, true);
  await write({ expectedRevision: 0, source });
  await supply();
  const initial = await view();
  if (!('choices' in initial)) throw Error('Missing document');
  const stored = await propose(
    initial.choices
      .filter((c) => c.operation === 'file' || c.operation === 'task')
      .slice(0, 2)
      .map((c) => c.id),
  );
  if (!('id' in stored)) throw Error('No file');
  await review(stored.id, 1, 'confirm');
  await review(stored.id, 2, 'execute');
  const storedId = stored.id;
  const baseline = await objects();
  expect(baseline).toHaveLength(2);
  expect(JSON.stringify(baseline)).toContain('base64');
  expect(JSON.stringify(baseline)).toContain('task');
  async function applyFields(positions: string[]) {
    const displayed = await view();
    if (!('choices' in displayed)) throw Error('Expected orders');
    expect(displayed.facts[0]).toMatchObject({
      messageId: 'm1',
      documentId: 'f1',
      location: 'Pos 02',
    });
    expect(displayed.balances).toContainEqual({
      lineId: '02',
      unit: 'kg',
      open: 1,
      excess: 0,
    });
    expect(displayed.orderIssues).toEqual([
      { lineId: '02', kind: 'deviation' },
    ]);
    const choices = displayed.choices.filter((c) => c.operation === 'field');
    expect(choices.map((c) => c.target)).toEqual(positions);
    for (const c of choices) {
      expect(c.detail).toMatchObject({
        history: [
          expect.objectContaining({
            messageId:
              c.target === '01'
                ? 'confirmation'
                : positions.length > 1
                  ? 'correction'
                  : 'followup',
          }),
          ...Array(positions.length > 1 ? 1 : 2).fill(expect.any(Object)),
        ],
      });
      expect(JSON.stringify(c.detail)).not.toContain('"quote"');
    }
    const ids = choices.map((c) => c.id);
    expect(displayed.tables[0].fields.map((f) => f.id)).toEqual([
      wish,
      confirmed,
    ]);
    await expect(propose(ids)).rejects.toThrow();
    await expect(propose(ids, { '02': '2030-01-01' })).rejects.toThrow();
    const result = await propose(
      ids,
      Object.fromEntries(
        choices.map((c) => [
          c.target,
          (c.detail as { target: { value: string } }).target.value,
        ]),
      ),
    );
    if (!('id' in result)) throw Error('Expected approval');
    await review(result.id, 1, 'confirm');
    if (positions.length === 2) {
      await sql(
        "CREATE TRIGGER reject_field BEFORE INSERT ON office_evidence_objects BEGIN SELECT RAISE(FAIL, 'field unavailable'); END",
      );
      await expect(review(result.id, 2, 'execute')).rejects.toThrow(
        'field unavailable',
      );
      expect(await objects()).toEqual(baseline);
      expect(await view()).toMatchObject({ changes: [] });
      await sql('DROP TRIGGER reject_field');
      await review(storedId, 2, 'execute');
      expect(await objects()).toEqual(baseline);
    }
    await review(result.id, 2, 'execute');
  }
  await applyFields(['01', '02']);
  expect(await objects()).toHaveLength(4);
  addMail('followup', '02', '2027-01-09', 4000);
  await write({ expectedRevision: 1, source });
  await supply();
  await applyFields(['02']);
  expect(await view()).toMatchObject({
    changes: [
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        lineId: '02',
        before: '2027-01-08',
        after: '2027-01-09',
      }),
    ],
  });
  expect(await objects()).toHaveLength(4);
  expect(await view()).toMatchObject({
    rows: [
      {
        lineId: '01',
        values: { [wish]: '2027-01-03', [confirmed]: '2027-01-03' },
      },
      {
        lineId: '02',
        values: { [wish]: '2027-01-09', [confirmed]: '2027-01-03' },
      },
    ],
  });

  for (const step of ['draft', 'release']) {
    const current = await view();
    if (!('choices' in current)) throw Error('missing');
    const choice = current.choices.find((c) => c.operation === 'draft')!;
    if (step === 'release')
      expect(choice.detail).toMatchObject({
        step: 'Versandfreigabe ohne Versand',
        dates: [{ line: '01', date: '2027-01-03' }],
      });
    const approval = await propose([choice.id]);
    if (!('id' in approval)) throw Error('no approval');
    await review(approval.id, 1, 'confirm');
    await review(approval.id, 2, 'execute');
  }
  expect(await objects()).toHaveLength(6);
  source.context = {
    purpose: 'Liefertermine',
    bindings: [],
    sources: [],
    registration: { id: 'dates', direction: 'in', except: ['01'], from: 0 },
  };
  source.files[0].wishTable = false;
  source.evidence = [];
  for (const line of source.lines) {
    line.revision++;
    line.confirmedDate = '2027-01-11';
  }
  await write({ expectedRevision: 2, source });
  await supply();
  const changes = async () => {
    const v = await view();
    if (!('choices' in v)) throw Error('view');
    return v.changes.filter((x) => x.fieldId === confirmed);
  };
  expect(await changes()).toEqual([
    expect.objectContaining({
      lineId: '02',
      before: '2027-01-03',
      after: '2027-01-11',
    }),
  ]);
  await write({ expectedRevision: 3, source });
  await supply();
  expect(await changes()).toHaveLength(1);
});

it('publishes the personally selected series draft with no hidden notes or other relationship recipients', async () => {
  const { source, write, supply, view, stage, propose, review, objects } =
    await setup();
  const packet = {
    id: 'packet1',
    version: 'v1',
    sender: source.alias,
    recipient: source.relation.address,
    fields: [
      {
        id: 'public',
        kind: 'text' as const,
        value: 'Freigegebener Text',
        external: true,
      },
      {
        id: 'private',
        kind: 'text' as const,
        value: 'Interne Notiz',
        external: false,
      },
      {
        id: 'attachment',
        kind: 'attachment' as const,
        value: 'f1',
        external: true,
      },
    ],
    selected: ['public', 'private', 'attachment'],
  };
  const foreign = {
    ...packet,
    id: 'packet2',
    recipient: 'other@example.invalid',
  };
  const packets = [packet, foreign];
  const person = 'reviewer';
  source.rows.push(...packets.map((p) => p.id));
  source.actions.push('draft');
  source.services.push('draft');
  source.casePlans = [
    {
      work: {
        id: 'series1',
        version: 'v1',
        purpose: 'Korrespondenz',
        expires: source.expiresAt,
        revoked: false,
        allowed: ['series'],
      },
      revision: 0,
      command: {
        kind: 'series',
        packets,
        reviews: packets.map((p) => ({
          id: p.id,
          stamp: packetReview(p).stamp,
          person,
        })),
        config: {
          sender: source.alias,
          testRecipient: 'test@example.invalid',
          target: 'mail',
          selected: packets.map((p) => p.id),
          sent: [],
          scheduled: [],
        },
        policy: [
          [
            {
              role: 'team',
              priority: 2,
              blocked: false,
              limit: '1',
              person,
              delegate: '',
              escalateAt: source.expiresAt,
            },
          ],
          {
            actor: scope.userId,
            agents: [],
            roles: ['team'],
            people: [person],
            value: '3',
            now: 1,
            blocked: false,
            absent: [],
          },
          { team: [person] },
        ],
      },
    },
  ];
  await write({ expectedRevision: 0, source });
  await supply();
  const before = await view();
  if (!('choices' in before)) throw Error('Expected series selection');
  expect(before.caseView.pendingSeries).toEqual([
    { id: packet.id, version: packet.version, recipient: packet.recipient },
  ]);
  expect(JSON.stringify(before.caseView)).not.toContain(foreign.recipient);
  expect(before.choices.filter((c) => c.operation === 'draft')).toEqual([]);
  await expect(stage(before.caseView.choices[0].token)).resolves.toMatchObject({
    status: 'staged',
  });
  expect(await objects()).toHaveLength(0);
  const staged = await view();
  if (!('choices' in staged)) throw Error('Expected draft proposal');
  const choices = staged.choices.filter((c) => c.operation === 'draft');
  expect(choices.map((c) => c.detail)).toEqual([
    expect.objectContaining({
      from: source.alias,
      recipientId: source.relation.contactId,
      recipientAddress: source.relation.address,
      attachments: ['f1'],
      body: expect.stringContaining('Freigegebener Text'),
    }),
  ]);
  expect(JSON.stringify(choices)).not.toContain('Interne Notiz');
  const result = await propose(choices.map((c) => c.id));
  if (!('id' in result)) throw Error('Expected approval');
  await review(result.id, 1, 'confirm');
  await review(result.id, 2, 'execute');
  expect(await objects()).toHaveLength(1);
  const after = await view();
  if (!('choices' in after)) throw Error('Expected updated view');
  expect(after.caseView.pendingSeries).toEqual([]);
  expect(after.choices.filter((c) => c.operation === 'draft')).toEqual([]);
});

it('links findings and follow-ups, filters confidential answers and retries only a missing package copy', async () => {
  const { source, write, supply, view, propose, review, objects } =
    await setup();
  source.actions.push('note', 'draft');
  source.services.push('note', 'draft');
  source.rows.push(
    'record',
    'q1',
    'q2',
    'internal',
    'external',
    'spec',
    'visit',
  );
  source.invitations = [
    {
      externalId: 'visit',
      revision: 1,
      messageId: 'm1',
      at: source.messages[0].at,
      role: 'Einkauf',
    },
  ];
  source.folders.push({ ...source.folders[0], id: 'copy' });
  const record = {
    id: 'record',
    version: '1',
    source: 'Akte',
    section: 'Seite 4',
    eventDay: '2025-12-31',
    documentDay: '2026-01-03',
    subject: 'Werk',
    aliases: ['Standort'],
    type: 'Vertrag',
    excerpt: 'Abschnitt Vier',
    expires: source.expiresAt,
    allowed: true,
    original: false,
    messageId: 'm1',
    correction: { subject: 'Werk Ost', reason: 'Werknummer geprüft' },
  };
  const question = {
    id: 'q1',
    record: 'record',
    question: 'Welche Menge?',
    answer: '20 kg',
    internal: 'Vertraulicher Vermerk 120 EUR',
    reviewed: true,
    external: true,
    attachments: ['f1'],
  };
  source.editions = [
    {
      ...scope,
      documentId: 'spec',
      version: '1',
      approvedAt: 1,
      validFrom: 1,
      allowed: true,
      location: 'S. 1',
      text: '20',
    },
  ];
  source.dossier = {
    purpose: 'Vorgang',
    cutoff: '2026-03-01',
    required: ['Vertrag'],
    records: [
      record,
      { ...record, id: 'hidden', allowed: false, excerpt: 'Gesperrt' },
    ],
    questions: [
      question,
      { ...question, id: 'q2', reviewed: false, question: 'Option zwei?' },
    ],
    publications: [
      { documentId: 'spec', manufacturer: 'Werk', unit: 'kg', version: '1' },
    ],
    packages: [
      {
        id: 'internal',
        name: 'intern.json',
        visitId: 'visit',
        version: '1',
        audience: 'internal',
        selected: ['q2', 'q1'],
        folders: ['folder'],
      },
      {
        id: 'external',
        name: 'extern.json',
        visitId: 'visit',
        version: '1',
        audience: 'external',
        selected: ['q1'],
        folders: ['folder', 'copy'],
      },
    ],
  };
  await write({ expectedRevision: 0, source });
  await supply();
  const first = await view();
  if (!('choices' in first)) throw Error('Missing dossier');
  expect(first.dossier?.records).toHaveLength(1);
  expect(first.dossier?.missing).toEqual(['Vertrag']);
  expect(first.dossier?.publications[0]).toMatchObject({
    changed: false,
    unit: 'kg',
  });
  expect(JSON.stringify(first)).not.toContain('Gesperrt');
  const selected = first.choices.filter((c) => {
    const detail = c.detail as Record<string, unknown>;
    return (
      detail.packetId ||
      detail.record ||
      detail.id === 'record' ||
      c.operation === 'draft'
    );
  });
  const external = selected.filter(
    (c) =>
      c.operation === 'draft' ||
      (c.detail as { audience?: string }).audience === 'external',
  );
  expect(external).toHaveLength(3);
  expect(
    first.caseView.refresh.filter((x) => x.id === 'external'),
  ).toHaveLength(2);
  expect(new Set(first.caseView.refresh.map((x) => x.runId)).size).toBe(
    first.caseView.refresh.length,
  );
  expect(first.invitations[0]).toMatchObject({
    role: 'Einkauf',
    externalId: 'visit',
  });
  expect(JSON.stringify(external)).not.toContain('120 EUR');
  expect(
    external
      .filter((c) => c.operation === 'file')
      .every(
        (c) =>
          (c.detail as { recipientId: string }).recipientId ===
          source.relation.contactId,
      ),
  ).toBe(true);
  expect(JSON.stringify(external)).not.toContain('Vertraulich');
  expect(JSON.stringify(external)).not.toContain('Option zwei');
  expect(selected.filter((c) => c.operation === 'task')).toHaveLength(1);
  expect(selected.filter((c) => c.operation === 'note')).toHaveLength(3);
  const apply = async (ids: string[]) => {
    const result = await propose(ids);
    if (!('id' in result)) throw Error('Missing review');
    await review(result.id, 1, 'confirm');
    await review(result.id, 2, 'execute');
  };
  await apply(
    selected
      .filter((c) => (c.detail as { folderId?: string }).folderId !== 'copy')
      .map((c) => c.id),
  );
  const remaining = await view();
  if (!('choices' in remaining)) throw Error('Missing remaining');
  const copies = remaining.choices.filter(
    (c) => (c.detail as { packetId?: string }).packetId,
  );
  expect(copies).toHaveLength(1);
  expect(remaining.caseView.refresh.filter((x) => x.id === 'external')).toEqual(
    [expect.objectContaining({ target: 'copy', version: '1' })],
  );
  expect(copies[0].detail).toMatchObject({ folderId: 'copy' });
  await apply([copies[0].id]);
  expect(await objects()).toHaveLength(selected.length);
  source.editions.push({
    ...source.editions[0],
    version: '2',
    validFrom: 2,
    text: '25',
  });
  source.dossier.packages[1].name = 'neue-ausgabe.json';
  await write({ expectedRevision: 1, source });
  await supply();
  const changed = await view();
  if (!('choices' in changed)) throw Error('Missing current version');
  expect(changed.dossier?.publications[0].changed).toBe(true);
  expect(changed.dossier?.questions.every((q) => !q.reviewed)).toBe(true);
  expect(
    changed.choices.some(
      (c) => (c.detail as { packetId?: string }).packetId === 'external',
    ),
  ).toBe(false);
});

it('limits private research to accessible sources, persists phase A and requires a distinct B decision', async () => {
  const { source, write, supply, view, stage, objects } = await setup();
  const work = {
    id: 'research',
    version: '1',
    purpose: 'Suche',
    expires: source.expiresAt,
    revoked: false,
    allowed: ['research'],
  };
  const plan = {
    sources: ['index'],
    excluded: [],
    limit: 10,
    finalIds: ['a', 'b'],
    processed: [],
    approved: false,
    stopped: false,
    privateProfile: true,
  };
  const rows = ['a', 'b'].map((id) => ({
    id,
    source: 'index',
    location: 'S. 2',
    consent: true,
    blocked: false,
    complete: true,
  }));
  source.rows.push('a', 'b');
  source.casePlans = [
    {
      work,
      revision: 0,
      command: { kind: 'research', plan: { ...plan, phase: 'A' }, rows },
    },
    {
      work,
      revision: 1,
      command: {
        kind: 'research',
        plan: { ...plan, phase: 'B', approved: true },
        rows: [rows[0], { ...rows[1], blocked: true }],
      },
    },
  ];
  await write({ expectedRevision: 0, source });
  await supply();
  const read = async () => {
    const v = await view();
    if (!('choices' in v)) throw Error('Missing results');
    return v.caseView;
  };
  const initial = await read();
  expect(initial.candidates).toEqual([]);
  await stage(initial.choices[0].token);
  const a = await read();
  expect(a.candidates).toEqual([
    {
      id: 'a',
      source: 'index',
      location: 'S. 2',
      approved: false,
      privateProfile: true,
    },
  ]);
  await expect(stage(initial.choices[0].token)).rejects.toThrow();
  await stage(a.choices[0].token);
  expect((await read()).candidates[0].approved).toBe(true);
  expect(await objects()).toHaveLength(0);
});

it.each(['single', 'accepted', 'declined', 'counter', 'automatic'] as const)(
  'handles calendar response %s only in its thread and keeps unrelated slots',
  async (kind) => {
    const {
      source,
      full,
      nativeMessages,
      write,
      supply,
      view,
      propose,
      review,
      objects,
      origin,
    } = await setup();
    source.actions.push('reservation', 'note');
    source.services.push('reservation', 'note');
    const at = source.messages[0].at - 60000;
    source.relation.from = at - 1;
    source.messages[0].threadId = 'visit-thread';
    source.messages[0].automatic = kind === 'automatic';
    Object.assign(full, { conversationId: 'visit-thread' });
    const sent = {
      ...full,
      id: 'sent',
      sentAt: new Date(at).toISOString(),
      folderIds: ['sent'],
      from: full.to[0],
      to: [full.from],
      text: 'Terminoptionen',
      attachments: [],
    };
    nativeMessages.set('sent', sent);
    source.messages.push({
      ...source.messages[0],
      messageId: 'sent',
      folderId: 'sent',
      direction: 'out',
      automatic: false,
      text: sent.text,
      at,
    });
    source.folderIds.push('sent');
    source.rows.push('sent');
    const slot = {
      day: '2028-04-04',
      time: '09:00',
      zone: 'Europe/Berlin',
      minutes: 30,
      id: 'a',
    };
    source.visits = [
      {
        request: 'sent',
        calendar: 'cal',
        slots: [
          slot,
          { ...slot, id: 'b', time: '11:00' },
          { ...slot, id: 'collision', time: '12:00' },
          { ...slot, id: 'gap', day: '2028-03-26', time: '02:10' },
        ],
        busy: [
          {
            start: Date.parse('2028-04-04T10:00:00Z'),
            end: Date.parse('2028-04-04T11:00:00Z'),
          },
        ],
      },
    ];
    await write({ expectedRevision: 0, source });
    await supply();
    const read = async () => {
      const v = await view();
      if (!('choices' in v)) throw Error('Missing calendar');
      return v;
    };
    async function apply(ids: string[]) {
      const p = await propose(ids);
      if (!('id' in p)) throw Error('Missing review');
      await review(p.id, 1, 'confirm');
      await review(p.id, 2, 'execute');
    }
    const tentative = (await read()).choices.filter(
      (c) => c.operation === 'reservation',
    );
    expect(tentative).toHaveLength(2);
    for (const c of tentative)
      expect(c.detail).toMatchObject({ guests: [], status: 'tentative' });
    if (kind === 'single') {
      await apply([tentative[0].id]);
      const notes = (await read()).choices.filter(
        (c) => c.operation === 'note',
      );
      expect(notes).toHaveLength(1);
      expect(notes[0].detail).toMatchObject({
        companyId: source.relation.companyId,
      });
      await apply([notes[0].id]);
      expect(await objects()).toHaveLength(2);
      expect(await origin((await read()).savedWork[0].messageId)).toMatchObject(
        { original: { id: 'sent' } },
      );
      return;
    }
    await apply(tentative.map((c) => c.id));
    const notes = (await read()).choices.filter((c) => c.operation === 'note');
    expect(notes).toHaveLength(2);
    await apply([notes[0].id]);
    expect(await objects()).toHaveLength(3);
    source.visits[0].response = { messageId: 'm1', kind, slotId: 'a' };
    await write({ expectedRevision: 1, source });
    await supply();
    const resolution = (await read()).choices.filter(
      (c) => c.operation === 'reservation',
    );
    if (kind === 'automatic' || kind === 'counter')
      expect(resolution).toHaveLength(0);
    else {
      expect(
        resolution.map((c) => (c.detail as { status: string }).status),
      ).toEqual([kind === 'accepted' ? 'confirmed' : 'released', 'released']);
      await apply(resolution.map((c) => c.id));
    }
    const result = await read();
    expect(
      result.savedWork.filter((w) => w.operation === 'reservation'),
    ).toHaveLength(2);
    expect(
      result.choices.filter((c) => c.operation === 'reservation'),
    ).toHaveLength(0);
    expect(await origin(result.savedWork[0].messageId)).toMatchObject({
      original: { id: 'sent' },
    });
    expect(await objects()).toHaveLength(3);
  },
);

it('binds a single priority to the selected request, rejects a foreign priority and cancels without writing', async () => {
  const { source, write, supply, view, review, objects, call, flowId } =
    await setup();
  await write({ expectedRevision: 0, source });
  await supply();
  const display = await view();
  if (!('choices' in display)) throw Error('Missing tasks');
  const tasks = display.choices.filter((c) => c.operation === 'task');
  expect(tasks).toHaveLength(2);
  const command = {
    action: 'propose',
    profileId: scope.profileId,
    relationshipId: scope.relationshipId,
    revision: 1,
    sequence: 1,
    flowId,
    choices: [tasks[1].id],
    priorityChoice: tasks[1].id,
  };
  await expect(
    call({ ...command, priorityChoice: tasks[0].id }),
  ).rejects.toThrow();
  const first = await call(command);
  if (!('id' in first)) throw Error('Missing proposal');
  expect(await objects()).toHaveLength(0);
  await review(first.id, 1, 'confirm');
  await review(first.id, 2, 'execute');
  const saved = await objects();
  expect(saved).toHaveLength(1);
  expect(JSON.stringify(saved)).toContain('Hoch');
  expect(JSON.stringify(saved)).toContain('disponieren');
  const other = await call({
    ...command,
    choices: [tasks[0].id],
    priorityChoice: undefined,
  });
  if (!('id' in other)) throw Error('Missing second proposal');
  await review(other.id, 1, 'cancel');
  await expect(review(other.id, 2, 'execute')).rejects.toThrow();
  expect(await objects()).toHaveLength(1);
});

it('keeps matching customer and message IDs in separate profiles and rejects reuse of a confirmed selection', async () => {
  const { source, q, call, write, supply, view, propose, review, objects } =
    await setup();
  const other = randomUUID();
  const second = JSON.parse(
    JSON.stringify(source).replaceAll(scope.profileId, other),
  ) as EvidenceSource;
  source.readPrices = true;
  second.readPrices = true;
  const profiles = [source, second];
  for (const [index, d] of profiles.entries()) {
    d.rows.push('po4711');
    d.editions = [
      {
        ...d.scope,
        documentId: 'po4711',
        version: '1',
        approvedAt: 1,
        validFrom: 1,
        allowed: true,
        location: 'Pos. 01',
        text: index === 0 ? '120 EUR' : '250 EUR',
      },
    ];
  }
  const profile = await q
    .selectFrom('officeProfileData')
    .select('model')
    .executeTakeFirstOrThrow();
  await q
    .insertInto('officeProfileData')
    .values({
      ownerId: scope.userId,
      profileId: other,
      revision: 1,
      model: profile.model,
    })
    .execute();
  await q
    .insertInto('userPreferences')
    .values({
      userId: scope.userId,
      key: 'office.r14.' + other + '.2.0',
      value: JSON.stringify({ 'Verbundene Dienste': 'Mail, Drive' }),
    })
    .execute();
  for (const d of profiles) {
    const key = 'office.r14.' + d.scope.profileId + '.5.0';
    await q.deleteFrom('userPreferences').where('key', '=', key).execute();
    await q
      .insertInto('userPreferences')
      .values({
        userId: scope.userId,
        key,
        value: JSON.stringify({
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil':
            'Wissen, Preis, Tabelle lesen, Tabelle ändern, Mailtext, Anhänge, Datei ablegen, Aufgabe, Entwurf, Freigeben',
        }),
      })
      .execute();
  }
  await write(...profiles.map((d) => ({ source: d, expectedRevision: 0 })));
  await supply();
  const display = await view();
  if (!('choices' in display)) throw Error('Missing first profile');
  const proposal = await propose([display.choices[0].id]);
  if (!('id' in proposal)) throw Error('Missing proposal');
  await review(proposal.id, 1, 'confirm');
  const relationshipId = scope.relationshipId;
  await call({
    action: 'supply',
    profileId: other,
    relationshipId,
    confirmed: true,
  });
  for (const d of profiles) {
    const data = await call({
      action: 'view',
      profileId: d.scope.profileId,
      relationshipId,
      filter: { phrase: '', party: '', documentId: 'po4711' },
    });
    expect(data).toMatchObject({ knowledge: { text: d.editions[0].text } });
    expect(JSON.stringify(data)).not.toContain(
      d === source ? '250 EUR' : '120 EUR',
    );
  }
  await expect(
    call({
      action: 'view',
      profileId: other,
      relationshipId: 'foreign',
      filter: { phrase: '', party: '' },
    }),
  ).rejects.toThrow();
  await expect(
    call({
      action: 'review',
      command: { id: proposal.id, revision: 2, action: 'execute' },
    }),
  ).rejects.toThrow();
  await expect(
    call({
      action: 'review',
      profileId: other,
      relationshipId,
      command: { id: proposal.id, revision: 2, action: 'execute' },
    }),
  ).rejects.toThrow();
  expect(await objects()).toHaveLength(0);
});

it('limits incoming mail and expands sent history while keeping labels separate from removal', async () => {
  const { source, nativeMessages, full, write, supply, call, propose, review } =
    await setup();
  const at = source.messages[0].at + 1000;
  const sent = {
    ...full,
    id: 'out',
    sentAt: new Date(at).toISOString(),
    folderIds: ['sent'],
    from: full.to[0],
    to: [full.from],
    text: 'Bitte disponieren',
    attachments: [],
  };
  nativeMessages.set('out', sent);
  source.messages.push({
    ...source.messages[0],
    messageId: 'out',
    folderId: 'sent',
    direction: 'out',
    text: sent.text,
    at,
  });
  source.folderIds.push('sent');
  source.rows.push('out');
  source.actions.push('label');
  source.services.push('label');
  source.move = true;
  source.labelId = 'buyer';
  await write({ expectedRevision: 0, source });
  await supply();
  const read = async (direction?: string) => {
    const data = await call({
      action: 'view',
      profileId: scope.profileId,
      relationshipId: scope.relationshipId,
      filter: { phrase: 'disponieren', party: 'Werk', days: 1, direction },
    });
    if (!('choices' in data)) throw Error('Missing view');
    return data;
  };
  expect((await read('in')).mail.hits.map((h) => h.messageId)).toEqual(['m1']);
  const all = await read();
  expect(all.mail.hits.map((h) => h.messageId)).toEqual(['m1', 'out']);
  const labels = all.choices.filter((c) => c.operation === 'label');
  expect(labels).toHaveLength(2);
  const p = await propose(labels.map((c) => c.id));
  if (!('id' in p)) throw Error('Missing labels');
  await review(p.id, 1, 'confirm');
  await review(p.id, 2, 'execute');
  const next = await read();
  expect(next.labels).toEqual([
    { messageId: 'm1', labelId: 'buyer', inbox: true },
    { messageId: 'out', labelId: 'buyer', inbox: false },
  ]);
  expect(
    next.choices.filter((c) => c.operation === 'label').map((c) => c.detail),
  ).toEqual([expect.objectContaining({ messageId: 'm1', removeInbox: true })]);
  source.context = {
    purpose: 'Postfach',
    bindings: [],
    sources: [],
    mailRights: { label: true, remove: false },
  };
  await write({ expectedRevision: 1, source });
  await supply();
  expect((await read()).choices.filter((c) => c.operation === 'label')).toEqual(
    [],
  );
  source.services = source.services.filter((op) => op !== 'label');
  await write({ expectedRevision: 2, source });
  await supply();
  expect((await read()).caseView.blockedMail).toBe(true);
  expect((await read()).choices.filter((c) => c.operation === 'label')).toEqual(
    [],
  );
});

async function nativeTaskSetup() {
  const { CrmService } = await import('../../server/providers/crm/service.js');
  const { fieldsFor } = await import('../../server/providers/crm/schema.js');
  const { db, q, source, mail, write, flowId, objects, full, nativeMessages } =
    await setup();
  const builder = db.builder();
  // CRM writes bind native authorization revisions before entering the transaction.
  await builder.createCollection('user', (c) => {
    c.string('id');
    c.primary('id');
    c.datetimeTz('disabledAt').nullable();
    c.datetimeTz('deletedAt').nullable();
  });
  await q.insertInto('user').values({id:scope.userId}).execute();
  await db.createMigrator({sources:[{
    packageName:'authorization',
    directory:join(process.cwd(),'node_modules/@nocobase/app-plugin-authorization/dist/database/migrations'),
  }]}).latest();

  for (const entity of [
    'tasks',
    'companies',
    'contacts',
    'opportunities',
  ] as const) {
    await builder.createCollection(
      {
        tasks: 'crmTasks',
        companies: 'crmCompanies',
        contacts: 'crmContacts',
        opportunities: 'crmOpportunities',
      }[entity],
      (c) => {
        for (const field of fieldsFor(entity)) {
          if (field === 'employed') c.boolean(field);
          else c.string(field);
        }
        c.primary('id');
      },
    );
  }
  await builder.createCollection('crmHistory', (c) => {
    for (const field of [
      'id',
      'entity',
      'recordId',
      'actorId',
      'action',
      'fromValue',
      'toValue',
      'changes',
      'previous',
      'source',
      'origin',
      'createdAt',
      'replyToId',
    ])
      c.string(field);
    c.primary('id');
  });
  await builder.createCollection('crmSettings', (c) => {
    c.string('id');
    c.json('value');
  });
  await q
    .insertInto('crmCompanies')
    .values({ id: source.relation.companyId, name: 'Werk' })
    .execute();
  await q
    .insertInto('crmContacts')
    .values({
      id: source.relation.contactId,
      companyId: source.relation.companyId,
      email: source.relation.address,
      employed: true,
    })
    .execute();
  const service = new CrmService(db, {} as never);
  const grant = (
    entity: 'tasks' | 'companies' | 'contacts' | 'opportunities',
  ) => ({
    scope: true,
    fields: fieldsFor(entity),
  });
  const decisions = {
    'companies.read': grant('companies'),
    'contacts.read': grant('contacts'),
    'tasks.create': grant('tasks'),
    'tasks.update': grant('tasks'),
    'tasks.read': grant('tasks'),
  };
  const actor = {
    id: scope.userId,
    capabilities: { 'settings.manage': true },
    decisions,
    users: [{ id: scope.userId, roles: ['sales-representative'] }],
  };
  const run = (input: unknown) =>
    evidenceAction(
      service,
      actor as never,
      mail as never,
      evidenceInput.parse(input),
    );
  const base = {
    profileId: scope.profileId,
    relationshipId: scope.relationshipId,
  };
  source.taskTarget = 'synthetic-crm';
  return {
    db,
    service,
    actor,
    q,
    source,
    mail,
    write,
    flowId,
    objects,
    full,
    nativeMessages,
    run,
    base,
    decisions,
    grant,
  };
}
it('records a synthetic native CRM task and history in the same transaction, once across replay', async () => {
  const {
    q,
    source,
    write,
    flowId,
    objects,
    full,
    nativeMessages,
    run,
    base,
    decisions,
    grant,
  } = await nativeTaskSetup();
  source.noteTarget = 'synthetic-crm';
  source.actions.push('note');
  source.services.push('note');
  source.rows.push('record');
  source.dossier = {
    purpose: 'Prüfung',
    cutoff: '2026-03-01',
    required: [],
    records: [
      {
        id: 'record',
        version: '1',
        source: 'Akte',
        section: 'Seite 4',
        eventDay: '2025-12-31',
        documentDay: '2026-01-03',
        subject: 'Werk',
        aliases: [],
        type: 'Vertrag',
        excerpt: 'Abschnitt Vier',
        expires: source.expiresAt,
        allowed: true,
        original: true,
        messageId: 'm1',
        correction: { subject: 'Werk Ost', reason: 'Werknummer geprüft' },
      },
    ],
    questions: [],
    publications: [],
    packages: [],
  };
  await write({ expectedRevision: 0, source });
  await run({ ...base, action: 'supply', confirmed: true });
  const v = await run({
    ...base,
    action: 'view',
    filter: { phrase: '', party: '' },
  });
  if (!('choices' in v)) throw Error('Missing tasks');
  const task = v.choices.find((c) => c.operation === 'task')!;
  const p = await run({
    ...base,
    action: 'propose',
    revision: 1,
    sequence: 1,
    flowId,
    choices: [task.id],
    priorityChoice: task.id,
  });
  if (!('id' in p)) throw Error('No review');
  await run({
    ...base,
    action: 'review',
    command: { id: p.id, revision: 1, action: 'confirm' },
  });
  const execute = () =>
    run({
      ...base,
      action: 'review',
      command: { id: p.id, revision: 2, action: 'execute' },
    });
  decisions['tasks.create'].fields = [];
  await expect(execute()).rejects.toThrow();
  expect(await objects()).toHaveLength(0);
  decisions['tasks.create'] = grant('tasks');
  const receipt = await execute();
  expect(await execute()).toEqual(receipt);
  const tasks = await q.selectFrom('crmTasks').selectAll().execute();
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({
    name: 'Bitte prüfen',
    priority: 'p1',
    companyId: source.relation.companyId,
    ownerId: scope.userId,
  });
  expect(receipt).toMatchObject({ receipts: [tasks[0].id] });
  expect(await q.selectFrom('crmHistory').selectAll().execute()).toHaveLength(
    1,
  );
  const note = v.choices.find((c) => c.operation === 'note')!;
  const next = await run({
    ...base,
    action: 'propose',
    revision: 1,
    sequence: 1,
    flowId,
    choices: [note.id],
  });
  if (!('id' in next)) throw Error('Missing second review');
  await run({
    ...base,
    action: 'review',
    command: { id: next.id, revision: 1, action: 'confirm' },
  });
  await run({
    ...base,
    action: 'review',
    command: { id: next.id, revision: 2, action: 'execute' },
  });
  const comments = await q
    .selectFrom('crmHistory')
    .selectAll()
    .where('action', '=', 'comment')
    .execute();
  expect(comments).toHaveLength(1);
  expect(comments[0].recordId).toBe(source.relation.companyId);
  expect(JSON.stringify(comments)).toContain('Werknummer geprüft');
  source.assignment = { messageId: 'm1', providerId: 'provider-1' };
  await write({ expectedRevision: 1, source });
  await run({ ...base, action: 'supply', confirmed: true });
  const pending = await run({
    ...base,
    action: 'view',
    filter: { phrase: '', party: '' },
  });
  if (!('pending' in pending)) throw Error('missing assignment');
  const assignment = pending.pending;
  if (!assignment) throw Error('assignment');
  const assign = () =>
    run({
      ...base,
      action: 'choose',
      token: assignment.token,
      confirmed: true,
      recordInCrm: true,
    });
  await assign();
  await expect(assign()).rejects.toThrow();
  const linked = await q
    .selectFrom('crmHistory')
    .selectAll()
    .where('action', '=', 'comment')
    .execute();
  expect(linked).toHaveLength(2);
  expect(JSON.stringify(linked)).toContain('Mailzuordnung · m1');
  const at = source.messages[0].at + 1000;
  const sent = {
    ...full,
    id: 'calendar-request',
    sentAt: new Date(at).toISOString(),
    folderIds: ['sent'],
    from: full.to[0],
    to: [full.from],
    text: 'Terminoption',
    attachments: [],
  };
  nativeMessages.set(sent.id, sent);
  source.rows.push(sent.id);
  source.folderIds.push('sent');
  source.messages.push({
    ...source.messages[0],
    direction: 'out',
    folderId: 'sent',
    messageId: sent.id,
    text: sent.text,
    at,
  });
  source.actions.push('reservation');
  source.services.push('reservation');
  source.visits = [
    {
      request: sent.id,
      calendar: 'cal',
      slots: [
        {
          day: '2028-04-04',
          time: '09:00',
          zone: 'Europe/Berlin',
          minutes: 30,
          id: 'a',
        },
        {
          day: '2028-04-04',
          time: '10:00',
          zone: 'Europe/Berlin',
          minutes: 30,
          id: 'occupied',
        },
        {
          day: '2028-10-29',
          time: '02:30',
          zone: 'Europe/Berlin',
          minutes: 30,
          id: 'ambiguous',
        },
      ],
      busy: [
        {
          start: Date.parse('2028-04-04T08:15:00Z'),
          end: Date.parse('2028-04-04T09:00:00Z'),
        },
      ],
    },
  ];
  await write({ expectedRevision: 2, source });
  await run({ ...base, action: 'supply', confirmed: true });
  for (const op of ['reservation', 'note']) {
    const current = await run({
      ...base,
      action: 'view',
      filter: { phrase: '', party: '' },
    });
    if (!('choices' in current)) throw Error('missing');
    const matches = current.choices.filter(
      (c) =>
        c.operation === op &&
        (c.detail as { request?: string }).request === sent.id,
    );
    expect(matches).toHaveLength(1);
    const [one] = matches;
    if (op === 'reservation')
      expect(one.detail).toMatchObject({
        id: 'a',
        start: Date.parse('2028-04-04T07:00:00Z'),
        end: Date.parse('2028-04-04T07:30:00Z'),
      });
    if (op === 'note') {
      const reservation = await q
        .selectFrom('officeEvidenceObjects')
        .select(['id', 'data'])
        .execute();
      expect(one.detail).toMatchObject({
        externalId: reservation.find((r) =>
          JSON.stringify(r.data).includes('tentative'),
        )!.id,
        companyId: source.relation.companyId,
      });
    }
    const approval = await run({
      ...base,
      action: 'propose',
      revision: 1,
      sequence: 1,
      flowId,
      choices: [one.id],
    });
    if (!('id' in approval)) throw Error('missing');
    await run({
      ...base,
      action: 'review',
      command: { id: approval.id, revision: 1, action: 'confirm' },
    });
    const execute = () =>
      run({
        ...base,
        action: 'review',
        command: { id: approval.id, revision: 2, action: 'execute' },
      });
    const receipt = await execute();
    expect(await execute()).toEqual(receipt);
  }
  const reservations = (await objects()).filter((row) =>
    JSON.stringify(row.data).includes('tentative'),
  );
  expect(reservations).toHaveLength(1);
  const notes = await q
    .selectFrom('crmHistory')
    .selectAll()
    .where('action', '=', 'comment')
    .execute();
  expect(notes).toHaveLength(3);
  expect(JSON.stringify(notes)).toContain('calendar-request');
});

it('recovers a deferred reminder once after the native window and discards reassigned or completed tasks', async () => {
  const { deferNotice, resumeNotices } =
    await import('../../server/providers/crm/office-vorgang-notice.js');
  const { db, q } = await setup();
  await db.builder().createCollection('crmTasks', (c) => {
    for (const key of [
      'id',
      'status',
      'ownerId',
      'dueAt',
      'internalParticipants',
    ])
      c.string(key);
  });
  const dueAt = '2026-03-01T04:30:00Z';
  await q
    .insertInto('userPreferences')
    .values([
      {
        userId: 'owner',
        key: 'office.r14.default',
        value: JSON.stringify({ profile: 'profile' }),
      },
      {
        userId: 'owner',
        key: 'office.r14.profile.4.1',
        value: JSON.stringify({
          Ereignis: 'Aufgabe fällig',
          Kanäle: 'In der App',
          Zeitzone: 'UTC',
          'Ruhezeit ab': '22:00',
          'Ruhezeit bis': '07:00',
        }),
      },
    ])
    .execute();
  for (const id of ['valid', 'done', 'reassigned']) {
    await q
      .insertInto('crmTasks')
      .values({
        id,
        status: id === 'done' ? 'completed' : 'open',
        ownerId: id === 'reassigned' ? 'other' : 'owner',
        dueAt,
      })
      .execute();
    await deferNotice(q, id, dueAt, 'owner');
    await deferNotice(q, id, dueAt, 'owner');
  }
  const deliver = vi.fn(async () => true);
  expect(await resumeNotices(q, Date.parse(dueAt), deliver)).toBe(0);
  expect(deliver).not.toHaveBeenCalled();
  const after = Date.parse('2026-03-01T07:01:00Z');
  expect(await resumeNotices(q, after, deliver)).toBe(1);
  expect(await resumeNotices(q, after, deliver)).toBe(0);
  expect(deliver).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: 'valid' }),
    'owner',
  );
});

it('waits for reconciliation of unknown delivery and keeps a separate eligible order actionable', async () => {
  const { source, write, supply, view, nativeMessages, full } = await setup();
  source.actions.push('draft');
  source.services.push('draft');
  source.rows.push('o1', 'o2', source.relation.contactId);
  source.drafts = [
    {
      ...scope,
      orderId: 'o1',
      accountId: source.accountId,
      signature: 'Team',
      recipientIds: [source.relation.contactId],
      originalIds: ['f1'],
      lines: ['01'],
    },
  ];
  source.drafts.push({
    ...source.drafts[0],
    orderId: 'o2',
    originalIds: ['missing'],
  });
  source.submissions = [{ orderId: 'o1', messageId: 'sent', state: 'unknown' }];
  await write({ expectedRevision: 0, source });
  await supply();
  const read = async () => {
    const v = await view();
    if (!('choices' in v)) throw Error('Missing shipment');
    return v;
  };
  const first = await read();
  expect(first.draftIssues).toEqual(['o2']);
  expect(first.delivery[0].state).toBe('unknown');
  expect(first.choices.some((c) => c.operation === 'draft')).toBe(false);
  source.submissions[0].state = 'not-sent';
  await write({ expectedRevision: 1, source });
  await supply();
  expect(
    (await read()).choices.filter((c) => c.operation === 'draft'),
  ).toHaveLength(1);
  const at = source.messages[0].at + 1000;
  const sent = {
    ...full,
    id: 'sent',
    sentAt: new Date(at).toISOString(),
    folderIds: ['sent'],
    from: full.to[0],
    to: [full.from],
    text: 'Beleg',
    attachments: [],
  };
  nativeMessages.set('sent', sent);
  source.messages.push({
    ...source.messages[0],
    messageId: 'sent',
    folderId: 'sent',
    direction: 'out',
    text: sent.text,
    at,
  });
  source.folderIds.push('sent');
  source.rows.push('sent');
  await write({ expectedRevision: 2, source });
  await supply();
  const result = await read();
  expect(result.delivery[0].state).toBe('sent');
  expect(result.choices.some((c) => c.operation === 'draft')).toBe(false);
});

it('retains the archived contact for old originals while the reused address belongs to the new contact', async () => {
  const { source, full, write, supply, view, origin, nativeMessages } =
    await setup();
  const old = source.messages[0];
  const change = old.at + 1000;
  const prior = {
    ...source.relation,
    contactId: 'old',
    until: change,
    archived: true,
    mergedInto: source.relation.contactId,
  };
  source.relation.from = change;
  source.relations = [prior, source.relation];
  old.historical = {
    contactId: 'old',
    address: prior.address,
    role: prior.role,
  };
  const next = {
    ...full,
    id: 'new',
    receivedAt: new Date(change).toISOString(),
    attachments: [],
  };
  nativeMessages.set(next.id, next);
  source.rows.push('new');
  source.messages.push({
    ...old,
    messageId: 'new',
    at: change,
    historical: undefined,
  });
  await write({ expectedRevision: 0, source });
  await supply();
  const display = await view();
  if (!('choices' in display)) throw Error('Missing customer');
  expect(display.mail.hits.map((h) => h.messageId)).toEqual(['m1', 'new']);
  expect(await origin('m1')).toMatchObject({
    original: { historical: { contactId: 'old' } },
  });
  expect(
    display.choices.filter((c) => c.operation === 'task').map((c) => c.detail),
  ).toEqual([
    expect.objectContaining({ messageId: 'new' }),
    expect.objectContaining({ messageId: 'new' }),
  ]);
  source.relation.archived = true;
  await write({ expectedRevision: 1, source });
  await supply();
  expect(await view()).toMatchObject({ choices: [] });
  old.historical.contactId = 'unrelated';
  await write({ expectedRevision: 2, source });
  await expect(supply()).rejects.toThrow();
});

it('checks the forwarding contact on every approval and preserves the order company', async () => {
  const {
    source,
    remote,
    write,
    supply,
    view,
    review,
    propose,
    objects,
    origin,
  } = await setup();
  source.actions.push('draft');
  source.services.push('draft');
  source.rows.push('o1', 'U-90', 'C-90');
  source.drafts = [
    {
      ...scope,
      orderId: 'o1',
      accountId: source.accountId,
      signature: 'Team',
      recipientIds: ['C-90'],
      originalIds: ['f1'],
      lines: ['01'],
    },
  ];
  await write({ expectedRevision: 0, source });
  await supply();
  const read = async () => {
    const v = await view();
    if (!('choices' in v)) throw Error('Missing proposals');
    return v.choices;
  };
  expect((await read()).some((c) => c.operation === 'draft')).toBe(false);
  source.forwarding = [
    {
      contactId: 'C-90',
      companyId: 'U-90',
      role: 'Versand',
      orderId: 'o1',
      address: remote.email,
      from: Date.now() - 1,
      until: source.expiresAt,
    },
  ];

  source.rows.push('t1', '01', 'plant', 'owner', 'buyer', 'visit');
  source.invitations = [
    {
      externalId: 'visit',
      messageId: 'm1',
      revision: 1,
      at: 1,
      role: 'Verkauf',
    },
  ];
  source.context = {
    purpose: 'Weiterleitung',
    sources: [],
    bindings: [
      {
        id: 't1',
        order: 'o1',
        position: '01',
        message: 'm1',
        period: '2026-03',
        stage: 'Angebot',
        priceMissing: false,
        visit: 'visit',
        plant: 'plant',
        buyer: 'buyer',
        owner: 'owner',
        mailbox: source.alias,
        recipient: 'C-90',
        version: '1',
        root: 'root',
        folder: 'folder',
        account: source.accountId,
        original: ['Alt', 'Eingang'],
        file: 'f1',
      },
    ],
  };
  await write({ expectedRevision: 1, source });
  await supply();
  const choices = await read();
  const draft = choices.find((c) => c.operation === 'draft')!;
  expect(draft.messages).toEqual(['m1']);
  expect(choices.filter((c) => c.operation === 'draft')).toHaveLength(1);
  expect(draft.detail).toMatchObject({
    recipientId: 'C-90',
    recipientCompanyId: 'U-90',
    companyId: source.relation.companyId,
    recipientAddress: remote.email,
  });
  const proposal = await propose([draft.id]);
  if (!('id' in proposal)) throw Error('Missing review');
  await review(proposal.id, 1, 'confirm');
  remote.companyId = 'wrong';
  await expect(review(proposal.id, 2, 'execute')).rejects.toThrow();
  expect(await objects()).toHaveLength(0);
  remote.companyId = 'U-90';
  remote.employed = undefined;
  await expect(review(proposal.id, 2, 'execute')).rejects.toThrow();
  expect(await objects()).toHaveLength(0);
  remote.employed = true;
  await review(proposal.id, 2, 'execute');
  expect(await objects()).toHaveLength(1);
  remote.employed = false;
  await expect(review(proposal.id, 2, 'execute')).rejects.toThrow();
  expect(await objects()).toHaveLength(1);
  remote.employed = true;
  const back = await view();
  if (!('choices' in back)) throw Error('no view');
  const binding = back.context!.bindings.find(
    (b) => b.visit === back.invitations[0].externalId,
  )!;
  expect(binding).toMatchObject({
    position: '01',
    company: source.relation.companyId,
    order: 'o1',
    recipient: 'C-90',
  });
  expect(await origin(binding.message)).toMatchObject({
    original: { id: 'm1' },
  });
  source.readMail = false;
  await write({ expectedRevision: 2, source });
  await expect(supply()).rejects.toThrow();
  await write({ expectedRevision: 2, source: { scope, active: false } });
  await supply();
  await expect(view()).rejects.toThrow();
  await expect(origin(binding.message)).rejects.toThrow();
});

it('binds selected mail, follow-ups, archive, order, visit and price history and strips review payloads', async () => {
  const {
    source,
    full,
    view,
    write,
    supply,
    review,
    propose,
    call,
    q,
    bytes,
    origin,
  } = await setup();
  full.text = full.text.replace(
    'Bitte disponieren!',
    'Bitte disponieren! Preis 917,35 EUR.',
  );
  source.messages[0].text = full.text;
  source.readPrices = true;
  await q
    .updateTable('userPreferences')
    .set({
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil':
          'Wissen, Preis, Tabelle lesen, Tabelle ändern, Mailtext, Anhänge, Datei ablegen, Aufgabe, Entwurf, Freigeben',
      }),
    })
    .where('key', '=', 'office.r14.' + scope.profileId + '.5.0')
    .execute();
  source.rows.push(
    't1',
    'o1',
    '01',
    'plant',
    'buyer',
    'owner',
    source.relation.contactId,
    'visit',
  );
  source.invitations = [
    {
      externalId: 'visit',
      messageId: 'm1',
      revision: 1,
      at: 1,
      role: 'Verkauf',
    },
  ];
  source.context = {
    purpose: 'Preisrunde',
    sources: [
      { id: 'Mail', kind: 'intern', complete: true, allowed: true },
      { id: 'Katalog', kind: 'extern', complete: false, allowed: true },
      { id: 'gesperrt', kind: 'extern', complete: true, allowed: false },
    ],
    bindings: [
      {
        id: 't1',
        order: 'o1',
        position: '01',
        message: 'm1',
        period: '2026-03',
        stage: 'Angebot',
        priceMissing: true,
        visit: 'visit',
        plant: 'plant',
        buyer: 'buyer',
        owner: 'owner',
        mailbox: source.alias,
        recipient: source.relation.contactId,
        version: '1',
        root: 'root',
        folder: 'folder',
        account: source.accountId,
        original: ['Alt', 'Eingang'],
        file: 'f1',
        totalCents: 500,
        invoiceCents: 250,
        currency: 'EUR',
      },
    ],
  };
  const b = source.context.bindings[0];
  for (const changes of [
    { account: 'other' },
    { folder: 'absent' },
    { recipient: 'other' },
    { original: ['..'] },
  ]) {
    await write({
      expectedRevision: 0,
      source: {
        ...source,
        context: { ...source.context, bindings: [{ ...b, ...changes }] },
      },
    });
    await expect(supply()).rejects.toThrow();
  }
  await write({ expectedRevision: 0, source });
  await supply();
  const v = await view();
  if (!('choices' in v)) throw Error('view');
  expect(v.context?.bindings[0]).toMatchObject({
    stage: 'Angebot',
    visit: 'visit',
    priceMissing: true,
    amount: undefined,
  });
  expect(JSON.stringify(v.context)).not.toContain('gesperrt');
  const base = {
    profileId: scope.profileId,
    relationshipId: scope.relationshipId,
  };
  const selection = {
    messages: ['m1'],
    question: 'prüfen',
    includeSent: false,
    until: Date.now(),
    from: 0,
  };
  const ask = (changes: object) =>
    call({
      ...base,
      action: 'correspondence',
      selection: { ...selection, ...changes },
    });
  const first = await ask({});
  if (!('correspondence' in first) || !first.correspondence)
    throw Error('missing');
  expect(first.correspondence.answer?.facts[0].excerpt).toContain('prüfen');
  expect(JSON.stringify(first)).not.toContain('Altfall');
  const previous = first.correspondence.answer!.stamp;
  expect(await ask({ previous, question: 'disponieren' })).toMatchObject({
    correspondence: {
      answer: {
        facts: [{ excerpt: 'Bitte disponieren!' }],
        gaps: ['Katalog', 'Gesendet nicht belegt'],
      },
    },
  });
  await expect(ask({ previous, messages: ['denied'] })).rejects.toThrow();
  const file = () => call({ ...base, action: 'archive', fileId: 'f1' });
  await expect(file()).rejects.toThrow();
  const proposal = await propose(v.choices.map((c) => c.id));
  if (!('id' in proposal)) throw Error('proposal');
  await review(proposal.id, 1, 'confirm');
  const effects = await q.selectFrom('officeEditorLedger').selectAll().execute();
  const preference = q
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', scope.userId)
    .where('key', '=', 'office.r14.' + scope.profileId + '.5.0');
  const rights = await preference.executeTakeFirstOrThrow();
  const setRights = (value: string) =>
    q.updateTable('userPreferences')
      .set({ value })
      .where('userId', '=', scope.userId)
      .where('key', '=', 'office.r14.' + scope.profileId + '.5.0')
      .execute();
  await setRights(String(rights.value).replace('Wissen, Preis, ', 'Wissen, '));
  for (const read of [() => origin('m1'), file, view, () => ask({ previous })])
    await expect(read()).rejects.toMatchObject({ status: 403 });
  await expect(review(proposal.id, 2, 'execute')).rejects.toMatchObject({
    status: 403,
  });
  expect(
    await q.selectFrom('officeEditorLedger').selectAll().execute(),
  ).toEqual(effects);
  await setRights(String(rights.value));
  await review(proposal.id, 2, 'execute');
  expect(
    JSON.stringify(
      await q.selectFrom('officeEditorLedger').selectAll().execute(),
    ),
  ).not.toContain('disponieren');
  expect(await file()).toMatchObject({
    archived: { base64: bytes.toString('base64') },
  });
  expect(await origin(v.context!.bindings[0].message)).toMatchObject({
    original: { id: 'm1' },
  });

  expect(JSON.stringify(await origin('m1'))).toContain('917,35 EUR');
  source.readPrices = false;
  await write({ expectedRevision: 1, source });
  await supply();
  await expect(file()).rejects.toThrow();
  expect(await view()).toMatchObject({ archive: [] });
  expect(await origin('m1')).toMatchObject({
    original: { text: 'Originaltext ohne Preisrecht ausgeblendet.' },
  });
  const restricted = await ask({});
  if (!('correspondence' in restricted) || !restricted.correspondence?.answer)
    throw Error('missing');
  const follow = await ask({
    previous: restricted.correspondence.answer.stamp,
    question: 'disponieren',
  });
  for (const response of [restricted, follow, await view(), await origin('m1')])
    expect(JSON.stringify(response)).not.toContain('917,35');
  for (const response of [restricted, follow]) {
    expect(response).toMatchObject({
      correspondence: {
        answer: {
          facts: [{ id: 'm1', excerpt: 'Nachricht ohne Preisdetails' }],
        },
      },
    });
    expect(JSON.stringify(response)).not.toContain('disponieren');
  }
  source.readPrices = true;
  source.fields.push('Rechnung', 'Betrag');
  await write({ expectedRevision: 2, source });
  await supply();
  await expect(ask({ previous })).rejects.toThrow();
  expect(await view()).toMatchObject({
    context: {
      bindings: [{ amount: { open: 250, invoice: 250, currency: 'EUR' } }],
    },
  });
});

it('rejects conflicting retention, stops on withdrawal and erases only expired scoped synthetic targets', async () => {
  const { source, view, write, supply, objects, review, propose, events } =
    await setup();
  const now = Date.now();
  const lifetime = {
    retainUntil: now + 20000,
    waitUntil: now + 10000,
    eraseAt: now + 1000,
  };
  source.context = { purpose: 'Prüfung', sources: [], bindings: [], lifetime };
  await write({ expectedRevision: 0, source });
  await expect(supply()).rejects.toThrow();
  lifetime.eraseAt = now + 30000;
  await write({ expectedRevision: 0, source });
  await supply();
  const v = await view();
  if (!('choices' in v)) throw Error('view');
  const result = await propose(v.choices.map((c) => c.id));
  if (!('id' in result)) throw Error('proposal');
  await review(result.id, 1, 'confirm');
  await review(result.id, 2, 'execute');
  await write({ expectedRevision: 1, source: { scope, active: false } });
  await supply();
  await expect(view()).rejects.toThrow();
  expect((await objects()).length).toBeGreaterThan(0);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now + 31000);
  try {
    await write({ expectedRevision: 2, source: { scope, active: false } });
    await supply();
    expect(await objects()).toEqual([]);
    expect(await events()).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it('isolates an unreadable page by original and version and rechecks the replacement', async () => {
  const { source, write, supply, view } = await setup();
  source.files[0].unreadablePages = [2];
  await write({ expectedRevision: 0, source });
  await supply();
  const current = await view();
  if (!('choices' in current)) throw Error('view');
  expect(current.questions).toEqual([
    { fileId: 'f1', name: 'original.pdf', version: '1', pages: [2] },
  ]);
  expect(current.choices.some((c) => c.operation === 'file')).toBe(false);
  expect(current.choices.some((c) => c.operation === 'task')).toBe(true);
  source.files[0].version = '2';
  source.files[0].unreadablePages = [];
  await write({ expectedRevision: 1, source });
  await supply();
  const next = await view();
  if (!('choices' in next)) throw Error('view');
  expect(next.questions).toEqual([]);
  expect(next.choices.some((c) => c.operation === 'file')).toBe(true);
});
it('isolates the winter round and keeps the CRM task across concurrent reviews', async () => {
  const { officeRound, roundCommand } =
    await import('../../server/providers/crm/office-round.js');
  const { service, actor, q, decisions } = await nativeTaskSetup();
  const run = (command: unknown) =>
    officeRound(
      service,
      actor as never,
      roundCommand.parse({ action: 'winterRound', command }).command,
    );
  const read = { type: 'read' };
  vi.stubEnv('OFFICE_SAMPLE_ROUND', '0');
  await expect(run(read)).rejects.toThrow();
  vi.stubEnv('OFFICE_SAMPLE_ROUND', '1');
  vi.stubEnv('APP_SAMPLE_DATA', 'true');
  expect((await run(read)).revision).toBe(0);
  const save = { type: 'task', contact: 1, revision: 0, confirmed: true };
  for (const contact of [2, 3, 4])
    await expect(run({ ...save, contact })).rejects.toThrow();
  const results = await Promise.allSettled([run(save), run(save)]);
  expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  const first = (await run(read)).tasks[1];
  expect(first).toHaveProperty('sourceKey');
  expect(first.dueAt).toBe('2027-01-11T08:00:00.000Z');
  await run({
    type: 'plan',
    plan: { goal: 'Besuch', holiday: true, delay: 1 },
    revision: 1,
    confirmed: true,
  });
  const second = (await run({ ...save, revision: 2 })).tasks[1];
  expect(second).toMatchObject({
    id: first.id,
    dueAt: '2027-01-12T08:00:00.000Z',
  });
  await run({ ...save, type: 'block', revision: 3 });
  await expect(run({ ...save, revision: 4 })).rejects.toThrow();
  const done = await run({ ...save, type: 'complete', revision: 4 });
  expect(done.tasks[1].status).toBe('completed');
  expect(await q.selectFrom('crmTasks').selectAll().execute()).toHaveLength(1);
  await run({ ...save, contact: 5, revision: 5 });
  await q
    .updateTable('crmTasks')
    .set({ name: 'Manuell' })
    .where('status', '=', 'open')
    .execute();
  expect((await run(read)).tasks[5].manual).toBe(true);
  await expect(
    run({ ...save, type: 'complete', contact: 5, revision: 6 }),
  ).rejects.toThrow();
  Reflect.deleteProperty(decisions, 'tasks.read');
  await expect(run(read)).rejects.toThrow();
});
it('separates real visit outcomes from plans and technical discussions in the synthetic round', async () => {
  const { officeRound, roundCommand } =
    await import('../../server/providers/crm/office-round.js');
  const { service, actor, q } = await nativeTaskSetup();
  vi.stubEnv('OFFICE_SAMPLE_ROUND', '1');
  vi.stubEnv('APP_SAMPLE_DATA', 'true');
  const run = (type: string, revision: number, contact = 1, proof?: string) =>
    officeRound(
      service,
      actor as never,
      roundCommand.parse({
        action: 'winterRound',
        command: {
          type,
          revision,
          confirmed: true,
          ...(type === 'plan'
            ? {
                plan: {
                  goal: 'Vorstellungstermin vorschlagen',
                  holiday: false,
                  delay: 1,
                },
              }
            : { contact, ...(proof ? { proof, date: '2027-01-11' } : {}) }),
        },
      }).command,
    );
  await expect(run('visited', 0)).rejects.toThrow();
  await run('technical', 0, 5);
  await run('inquiry', 1, 5);
  const next = await run('plan', 2);
  expect(next.progress).toEqual({ 5: 'inquiry' });
  await expect(run('proposed', 3, 4)).rejects.toThrow();
  await expect(run('agreed', 3)).rejects.toThrow();
  expect((await run('proposed', 3)).progress[1]).toBeUndefined();
  await expect(run('visited', 4)).rejects.toThrow();
  await run('reply', 4);
  await expect(run('agreed', 5)).rejects.toThrow();
  await run('agreed', 5, 1, 'Kundenbestätigung');
  expect((await run('visited', 6, 1, 'Besuchsnotiz')).progress[1]).toBe(
    'visited',
  );
  await expect(run('task', 7)).rejects.toThrow();
  expect(await q.selectFrom('crmTasks').selectAll().execute()).toHaveLength(0);
});

it('binds NEXT examples to native CRM records with scoped rights and independent mail formats', async () => {
  const { officeRound } =
    await import('../../server/providers/crm/office-round.js');
  const { service, actor, q, grant, decisions } = await nativeTaskSetup();
  vi.stubEnv('OFFICE_SAMPLE_ROUND', '1');
  vi.stubEnv('APP_SAMPLE_DATA', 'true');
  const run = (c: Parameters<typeof officeRound>[2]) =>
    officeRound(service, actor as never, c);
  const init = { type: 'connect', confirmed: true, revision: 0 } as const;
  await expect(run(init)).rejects.toThrow();
  for (const entity of ['companies', 'contacts', 'opportunities'] as const)
    for (const op of ['read', 'create', 'update'])
      Reflect.set(decisions, entity + '.' + op, grant(entity));
  const view = await run(init);
  expect(view.records).toHaveLength(32);
  expect(new Set(view.records.map((r) => r.companyId)).size).toBe(16);
  expect(view.records.filter((r) => r.opportunityId)).toHaveLength(8);
  expect(view.records[2].messages[2].file).toContain('Rev. B');
  expect(view.records[1].messages[1].ref).toBe('R-2');
  await expect(run({ ...init, revision: 1 })).rejects.toThrow();
  const saved = await run({
    type: 'task',
    contact: 1,
    revision: 1,
    confirmed: true,
  });
  expect(
    (await service.get(actor as never, 'tasks', saved.tasks[1].id)).companyId,
  ).toBe(view.records[0].companyId);
  await q
    .updateTable('crmContacts')
    .set({ name: 'Neuer Testname' })
    .where('id', '=', view.records[0].contactId)
    .execute();
  expect((await run({ type: 'read' })).records[0].name).toBe('Neuer Testname');
  await run({ ...init, type: 'reply', contact: 1, revision: 2 });
  await run({ ...init, type: 'block', contact: 1, revision: 3 });
  const after = await run({ type: 'read' });
  expect(after.signals[1]).toBe('block');
  expect(after.records[0].messages.at(-1)?.kind).toBe('Persönlich');
  Reflect.deleteProperty(decisions, 'contacts.read');
  await expect(run({ type: 'read' })).rejects.toThrow();
});

it('serializes evidence publication with field edits and rolls back a failed publication fence', async () => {
  const { q, source, supply, write } = await setup();
  await fenceFlow(q, source.scope.userId, 'profile:' + source.scope.profileId);
  const fences = () =>
    q
      .selectFrom('officeEditorLedger')
      .select(['stream', 'revision'])
      .where('kind', '=', 'fence')
      .orderBy('revision')
      .execute();
  const initial = await fences();
  await write({ expectedRevision: 0, source });
  await supply();
  const committed = await fences();
  expect(committed).toEqual([
    ...initial,
    { stream: initial[0].stream, revision: 2 },
  ]);
  await expect(supply()).rejects.toThrow();
  expect(await fences()).toEqual(committed);
});

it.each([
  {
    start: '2026-03-28T09:00:00.000Z',
    due: '2026-03-29T08:00:00.000Z',
    unit: 'days',
    holidays: [],
    revoke: false,
  },
  {
    start: '2026-03-31T08:00:00.000Z',
    due: '2026-04-01T08:00:00.000Z',
    unit: 'days',
    holidays: [],
    revoke: false,
  },
  {
    start: '2026-04-30T08:00:00.000Z',
    due: '2026-05-04T08:00:00.000Z',
    unit: 'business',
    holidays: ['2026-05-01'],
    revoke: false,
  },
  {
    start: '2026-04-30T08:00:00.000Z',
    due: '2026-05-04T08:00:00.000Z',
    unit: 'business',
    holidays: ['2026-05-01'],
    revoke: true,
  },
] as const)(
  'checks the reviewed follow-up at $due from a saved $unit wait (revoked: $revoke)',
  async (scenario) => {
    const { start, due, unit, holidays, revoke } = scenario;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(start));
    const { actor, service, source, write, run, base, q, flowId, objects } =
      await nativeTaskSetup();
    const dueTime = Date.parse(due);
    source.expiresAt = dueTime + 60_000;
    source.casePlans = [
      {
        work: {
          id: 'check-price-run',
          version: 'v1',
          purpose: 'Preisrunde',
          expires: source.expiresAt,
          revoked: false,
          allowed: ['plan', 'resume'],
        },
        revision: 0,
        command: {
          kind: 'plan',
          reference: {
            customer: scope.relationshipId,
            period: start.slice(0, 7),
            thread: 'th',
            object: 'Preisliste',
            started: Date.parse(start),
          },
          rule: {
            version: 'v1',
            unit,
            count: 1,
            zone: 'Europe/Berlin',
            holidays: [...holidays],
          },
          proof: 'm1',
        },
      },
    ];
    const { work, command } = source.casePlans[0];
    if (command.kind !== 'plan') throw Error('Expected plan');
    const ignoredReplies = [
      { ...command.reference, kind: 'automatic', at: Date.parse(start) },
      {
        ...command.reference,
        kind: 'answer',
        thread: 'another-thread',
        at: Date.parse(start),
      },
    ];
    const resume = {
      kind: 'resume',
      replies: ignoredReplies,
      cancel: false,
    } as const;
    source.casePlans.push(
      { work, revision: 1, command: resume },
      { work, revision: 2, command: resume },
    );
    const deliver = vi.fn(async () => true);
    service.deliver = deliver;
    const view = async () => {
      const result = await run({
        ...base,
        action: 'view',
        filter: { phrase: '', party: '' },
      });
      if (!('choices' in result)) throw Error('Missing workflow');
      return result;
    };
    const stage = async () => {
      const [choice, ...others] = (await view()).caseView.choices;
      expect(others).toEqual([]);
      expect(choice).toBeDefined();
      return run({
        ...base,
        action: 'case',
        token: choice.token,
        confirmed: true,
      });
    };
    const calendar = (from: string, to: string) =>
      service.list(actor, 'tasks', { dueFrom: from, dueTo: to });
    await write({ expectedRevision: 0, source });
    await run({ ...base, action: 'supply', confirmed: true });
    await stage();
    expect((await view()).caseView.status).toEqual([
      expect.objectContaining({ due: dueTime, revision: 1 }),
    ]);
    vi.setSystemTime(dueTime - 1);
    await stage();
    expect((await view()).caseView.status).toEqual([
      expect.objectContaining({ decision: 'wait', revision: 2 }),
    ]);
    const reminders = async () =>
      (await view()).choices.filter(
        (choice) =>
          choice.operation === 'task' &&
          (choice.detail as { source?: string }).source === 'm1',
      );
    expect(await reminders()).toEqual([]);
    expect(await calendar(start, due)).toMatchObject({ total: 0 });
    expect(await objects()).toEqual([]);
    expect(deliver).not.toHaveBeenCalled();

    vi.setSystemTime(dueTime);
    expect(await reminders()).toEqual([]);
    await stage();
    const choices = await reminders();
    expect(choices).toEqual([
      expect.objectContaining({
        detail: expect.objectContaining({ dueAt: dueTime }),
      }),
    ]);
    const approval = await run({
      ...base,
      action: 'propose',
      revision: 1,
      sequence: 1,
      flowId,
      choices: [choices[0].id],
    });
    if (!('id' in approval)) throw Error('Missing review');
    const review = (revision: number, action: string) =>
      run({
        ...base,
        action: 'review',
        command: { id: approval.id, revision, action },
      });
    await review(1, 'confirm');
    expect(await calendar(start, due)).toMatchObject({ total: 0 });
    if (revoke) {
      await write({ expectedRevision: 1, source: { scope, active: false } });
      await expect(
        run({ ...base, action: 'supply', confirmed: true }),
      ).resolves.toMatchObject({ revoked: true });
      await expect(review(2, 'execute')).rejects.toThrow();
      expect(await calendar(start, due)).toMatchObject({ total: 0 });
      expect(await objects()).toEqual([]);
      expect(deliver).not.toHaveBeenCalled();
      return;
    }
    const receipt = await review(2, 'execute');
    expect(await review(2, 'execute')).toEqual(receipt);
    const tasks = await q.selectFrom('crmTasks').selectAll().execute();
    expect(tasks).toEqual([
      expect.objectContaining({
        name: 'Wiedervorlage · Preisliste',
        dueAt: due,
        ownerId: scope.userId,
      }),
    ]);
    expect(receipt).toMatchObject({ receipts: [tasks[0].id] });
    expect(
      await calendar(start, new Date(dueTime - 1).toISOString()),
    ).toMatchObject({ total: 0 });
    expect(await calendar(due, due)).toMatchObject({
      total: 1,
      data: [expect.objectContaining({ id: tasks[0].id })],
    });
    expect(await objects()).toHaveLength(1);
    expect(
      await q.selectFrom('crmHistory').select('recordId').execute(),
    ).toEqual([{ recordId: tasks[0].id }]);
    expect(deliver).not.toHaveBeenCalled();
    expect(await reminders()).toEqual([]);
  },
);
