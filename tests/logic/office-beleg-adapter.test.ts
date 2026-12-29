// @vitest-environment node
import { it, expect } from 'vitest';
import {
  resolveIdentity,
  followSource,
  searchCorrespondence,
  reconcileOrders,
  planDrafts,
  planLabels,
  planFiles,
  executeReviewed,
  knowledgeAt,
  patchRow,
  projectRow,
} from '../../server/providers/crm/office-beleg-adapter.js';
import {
  proposals,
  validTask,
} from '../../server/providers/crm/office-fall-time.js';
const s = {
  tenantId: 'tenant',
  profileId: 'north',
  userId: 'user',
  relationshipId: 'rel',
};
const key = {
  ...s,
  sourceId: 'erp',
  numberRangeId: 'range',
  customerNumber: '007',
  address: 'a@example.invalid',
  direction: 'in' as const,
  role: 'buyer',
};
const relation = {
  ...key,
  companyId: 'old',
  contactId: 'contact',
  from: 1,
  until: 5,
  archived: true,
  mergedInto: 'new',
};
it('identity: half-open historical links, ambiguity and archive', () => {
  const rows = [
    relation,
    {
      ...relation,
      from: 5,
      until: 100,
      archived: false,
      companyId: 'new',
      mergedInto: undefined,
    },
  ];
  expect(resolveIdentity(key, 4, rows)?.companyId).toBe('old');
  expect(resolveIdentity(key, 4, rows, true)).toBeUndefined();
  expect(resolveIdentity(key, 5, rows, true)?.companyId).toBe('new');
  expect(resolveIdentity(key, 4, [...rows, relation])).toBeUndefined();
  for (const delta of [
    { customerNumber: '7' },
    { profileId: 'south' },
    { role: 'recipient' },
    { direction: 'out' as const },
    { userId: 'other' },
  ])
    expect(resolveIdentity({ ...key, ...delta }, 4, rows)).toBeUndefined();
});
const m = {
  ...s,
  messageId: 'msg',
  accountId: 'acc',
  threadId: 'thread',
  folderId: 'inbox',
  direction: 'out' as const,
  revision: 1,
  text: 'x'.repeat(1600) + ' Nachweis\nAm Montag schrieb X:\nalt',
  automatic: false,
  readable: true,
  party: 'Nordwerk',
};
it('search: partial name, beyond 10 and 1500, no quote, hidden body or foreign hit', () => {
  const q = { accountId: 'acc', party: 'werk', phrase: 'Nachweis' };
  const messages = [
    ...Array.from({ length: 11 }, (_, i) => ({
      ...m,
      messageId: String(i),
      text: 'kurz',
    })),
    m,
    m,
    { ...m, messageId: 'other', profileId: 'south' },
    { ...m, messageId: 'secret', readable: false },
  ];
  expect(searchCorrespondence(s, q, messages, true).hits).toEqual([
    { messageId: 'msg', revision: 1, offset: 1601 },
  ]);
  expect(
    searchCorrespondence(s, { ...q, phrase: 'alt' }, messages, false),
  ).toMatchObject({
    hits: [],
    limit: true,
    missing: 'Kein Nachweis im geprüften Bereich',
  });
  expect(followSource(s, { ...m, automatic: true })).toBeUndefined();
});
it('follow: two requests, no quote or ambiguous Berlin task', () => {
  const src = followSource(s, {
    ...m,
    text: 'Bitte liefern! Bitte prüfen!\n> Bitte alt',
  })!;
  expect(proposals(src, 'u', 'Europe/Berlin')).toHaveLength(2);
  expect(
    validTask(
      { owner: 'u', due: '2028-03-26', time: '02:10', zone: 'Europe/Berlin' },
      '',
      false,
    ),
  ).toBe(false);
});
const item = {
  ...key,
  plantId: 'plant',
  orderNumber: 'po',
  lineNumber: '02',
  sku: 'sku',
  quantity: 1,
  unit: 'kg',
  revision: 2,
};
const row = {
  ...item,
  ...relation,
  contactCompanyId: 'old',
  roleAddress: key.address,
  contactActive: true,
  validFrom: 0,
  orderId: 'order',
  lineId: 'line',
  tableId: 'table',
  requestedDateFieldId: 'wish',
  confirmedDateFieldId: 'confirmed',
  confirmedDate: '2027-01-03',
  requestedDate: null,
  writable: true,
};
const e = {
  ...item,
  accountId: 'a',
  messageId: 'm',
  documentId: 'pdf',
  location: 'page 1',
  sender: key.address,
  receivedAt: 1,
  requestedDate: '2027-01-03',
  readable: true,
  quoted: false,
  version: '1',
};
it('C: an authorized sibling cannot substitute for a different actor’s selected line', () => {
  const foreign = { ...row, userId: 'other' };
  const sibling = { ...row, lineId: 'sibling' };
  expect(reconcileOrders(s, ['line'], [e], [foreign, sibling])).toEqual([
    { lineId: 'line', kind: 'clarify' },
  ]);
});
it('C: selecting one line cannot resolve an ambiguous original shared across orders', () => {
  const other = { ...row, orderId: 'other-order', lineId: 'other' };
  const lines = [row, other];
  expect(reconcileOrders(s, ['line'], [e], lines)).toEqual([
    { lineId: 'line', kind: 'clarify' },
  ]);
  const selected = { ...e, orderId: row.orderId };
  expect(
    reconcileOrders(s, ['line', 'other'], [selected], lines),
  ).toMatchObject([
    { lineId: 'line', kind: 'proposal', orderId: row.orderId },
    { lineId: 'other', kind: 'clarify' },
  ]);
  expect(
    reconcileOrders(
      s,
      ['line'],
      [selected],
      [row, { ...other, orderId: row.orderId }],
    )[0].kind,
  ).toBe('clarify');
});
it('order: only selected wish, history, no overwrite or conflicting source', () => {
  const newer = {
    ...e,
    messageId: 'next',
    documentId: 'body',
    receivedAt: 2,
    requestedDate: '2027-01-04',
  };
  const lines = [row, { ...row, lineId: 'other', lineNumber: '01' }];
  expect(
    reconcileOrders(
      s,
      ['line'],
      [e, newer, { ...e, quoted: true, receivedAt: 3 }],
      lines,
    ),
  ).toMatchObject([
    {
      kind: 'proposal',
      target: { fieldId: 'wish', value: newer.requestedDate },
      confirmedDate: e.requestedDate,
      deviation: true,
      history: [{ messageId: 'next' }, { messageId: 'm' }],
    },
  ]);
  for (const delta of [
    { readable: false },
    { sku: 'bad' },
    { revision: 3 },
    { quantity: 2 },
    { requestedDate: '2027-02-30' },
    { plantId: 'bad' },
    { receivedAt: 1 },
  ])
    expect(
      reconcileOrders(s, ['line'], [e, { ...newer, ...delta }], lines)[0].kind,
    ).toBe('clarify');
});
const file = {
  ...s,
  id: 'pdf',
  version: '1',
  digest: 'digest',
  orderId: 'po',
  kind: 'order' as const,
  readable: true,
};
const folder = {
  ...s,
  id: 'dir',
  rootId: 'root',
  kind: 'order' as const,
  writable: true,
};
it('files: separate roots, logo, duplicate and denied folder', () => {
  expect(
    planFiles(
      s,
      'root',
      [
        file,
        file,
        { ...file, kind: 'logo' },
        { ...file, kind: 'unknown' },
        { ...file, kind: 'invoice' },
      ],
      [folder, { ...folder, id: 'inv', kind: 'invoice' }],
    ).map((f) => f.status),
  ).toEqual(['ready', 'duplicate', 'skip', 'clarify', 'ready']);
  for (const delta of [{ rootId: 'other' }, { writable: false }])
    expect(
      planFiles(s, 'root', [file], [{ ...folder, ...delta }])[0].status,
    ).toBe('clarify');
});
it('draft: original per PO, separate recipient and no ambiguous address', () => {
  const d = {
    ...s,
    orderId: 'po',
    accountId: 'a',
    signature: 'S',
    recipientIds: ['C90'],
    originalIds: ['pdf'],
    lines: ['a', 'b'],
  };
  expect(
    planDrafts(
      s,
      [d, { ...d, orderId: 'other' }, { ...d, recipientIds: ['x', 'y'] }],
      [file],
    ),
  ).toMatchObject([
    {
      status: 'draft',
      relationshipId: 'rel',
      recipientId: 'C90',
      attachments: [{ id: 'pdf' }],
    },
    { status: 'clarify' },
    { status: 'clarify' },
  ]);
});
it('labels: only incoming inbox move, missing connector open', () => {
  expect(
    planLabels(
      s,
      [m, { ...m, direction: 'in' }],
      'acc',
      'label',
      'inbox',
      true,
      true,
    ),
  ).toMatchObject([{ removeInbox: false }, { removeInbox: true }]);
  expect(
    planLabels(s, [m], 'acc', 'label', 'inbox', true, false)[0].status,
  ).toBe('open');
});
it('knowledge: approval, history and revocation without fallback', () => {
  const v = {
    ...s,
    documentId: 'doc',
    version: '1',
    approvedAt: 1,
    validFrom: 1,
    allowed: true,
    location: 'p1',
    text: 'old',
  };
  const next = { ...v, version: '2', validFrom: 2, approvedAt: 3, text: 'new' };
  expect(knowledgeAt(s, 'doc', 2, [v, next])?.text).toBe('old');
  expect(knowledgeAt(s, 'doc', 3, [v, next])?.text).toBe('new');
  expect(
    knowledgeAt(s, 'doc', 3, [v, { ...next, allowed: false }]),
  ).toBeUndefined();
});
it('row: stable ID, parent, type, formula, permissions and revision', () => {
  const f = { id: 'f', type: 'Text', read: true, write: true, name: 'Werk' };
  const table = {
    id: 't',
    fields: [
      { ...f, name: 'Neu' },
      { ...f, id: 'price', read: false },
    ],
  };
  const r = {
    ...s,
    tableId: 't',
    rowId: 'r',
    parents: ['parent'],
    revision: 1,
    read: true,
    write: true,
    values: { f: 'A', price: 5 },
  };
  const c = { ...r, fieldId: 'f', type: 'Text', before: 'A', value: 'B' };
  expect(projectRow(s, r, table.fields)).toEqual({ f: 'A' });
  expect(patchRow(s, r, table, c)?.values).toEqual({ f: 'B', price: 5 });
  for (const delta of [
    { parents: [] },
    { revision: 2 },
    { before: 'B' },
    { profileId: 'south' },
  ])
    expect(patchRow(s, r, table, { ...c, ...delta })).toBeUndefined();
  for (const delta of [
    { type: 'Formel' },
    { type: 'Datum' },
    { write: false },
    { protected: true },
  ])
    expect(
      patchRow(s, r, { ...table, fields: [{ ...f, ...delta }] }, c),
    ).toBeUndefined();
});
it('review: fresh permissions and target receipts across users, retry only note', async () => {
  const effect = {
    ...s,
    operation: 'reservation' as const,
    targetId: 'slot',
    businessId: 'request',
    revision: 1,
    ruleVersion: '1',
    sourceVersion: '1',
    payload: { recipient: 'C', file: 'f' },
  };
  const access = {
    actor: true,
    profile: true,
    service: true,
    row: true,
    field: true,
    source: true,
    expiresAt: Date.now() + 60000,
  };
  const receipts = new Set<string>();
  const apply = async (k: string) => {
    receipts.add(k);
    return k;
  };
  const review = { confirmedBy: s.userId, effect };
  for (const delta of [
    { row: false },
    { service: false },
    { field: false },
    { source: false },
    { expiresAt: 1 },
  ])
    await executeReviewed(
      review,
      async () => ({ effect, access: { ...access, ...delta } }),
      apply,
    );
  for (const delta of [
    { targetId: 'x' },
    { payload: { recipient: 'X', file: 'f' } },
    { sourceVersion: '2' },
    { ruleVersion: '2' },
  ])
    await executeReviewed(
      review,
      async () => ({ effect: { ...effect, ...delta }, access }),
      apply,
    );
  expect(receipts.size).toBe(0);
  for (const userId of ['user', 'other', 'user']) {
    const current = { ...effect, userId };
    await executeReviewed(
      { confirmedBy: userId, effect: current },
      async () => ({ effect: current, access }),
      apply,
    );
  }
  expect(receipts.size).toBe(1);
  const note = { ...effect, operation: 'note' as const };
  await executeReviewed(
    { ...review, effect: note },
    async () => ({ effect: note, access }),
    apply,
  );
  expect(receipts.size).toBe(2);
});

import { documentAccess } from '../../server/providers/crm/office-grants.js';
import { visibleItems } from '../../server/providers/crm/office-documents.js';
it('archive: explicit read and price projections, no mutation', () => {
  const grants = (actions: string) =>
    documentAccess({
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': actions,
    });
  const items = [{ position: '02', sku: 'A', quantity: 1, cents: 120 }];
  expect(grants('Anhänge')).toBeUndefined();
  expect(grants('Tabelle lesen, Preis')).toBeUndefined();
  expect(
    visibleItems(items, grants('Tabelle lesen, Anhänge')!.prices)[0],
  ).not.toHaveProperty('cents');
  expect(
    visibleItems(items, grants('Tabelle lesen, Anhänge, Preis')!.prices)[0],
  ).toHaveProperty('cents', 120);
});

import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  archiveOriginal,
  type ArchiveProvider,
} from '../../server/providers/crm/office-beleg-adapter.js';
it('restart: SQLite archive survives downstream rollback and unknown outcome', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(
      'CREATE TABLE files(id TEXT PRIMARY KEY, name TEXT UNIQUE, digest TEXT, data BLOB); CREATE TABLE notes(id TEXT PRIMARY KEY)',
    );
    const bytes = Buffer.from('synthetic original');
    const digest = createHash('sha256').update(bytes).digest('hex');
    const provider: ArchiveProvider = {
      resolveWithinRoot: async (_s, root, id) =>
        root === 'root' && id === 'dir',
      listChildren: async () =>
        db
          .prepare('SELECT id,name,digest FROM files')
          .all()
          .map((r) => ({
            id: String(r.id),
            name: String(r.name),
            digest: String(r.digest),
          })),
      createChild: async () => {
        throw Error('unexpected');
      },
      createIfAbsent: async (_s, _root, _folder, id, name, data) => {
        db.prepare('INSERT INTO files VALUES (?,?,?,?)').run(
          id,
          name,
          digest,
          data,
        );
        throw Error('timeout after commit');
      },
    };
    const save = (name: string) =>
      archiveOriginal(
        provider,
        s,
        'root',
        folder,
        { ...file, digest },
        bytes,
        name,
      );
    expect(await save('../document')).toBeUndefined();
    await expect(save('original.pdf')).rejects.toThrow('timeout');
    const id = await save('original.pdf');
    expect(id).toBeTruthy();
    db.exec('BEGIN');
    db.prepare('INSERT INTO notes VALUES (?)').run(id!);
    db.exec('ROLLBACK');
    expect(await save('renamed.pdf')).toBe(id);
    db.prepare('INSERT INTO notes VALUES (?)').run(id!);
    expect(
      db.prepare('SELECT count(*) AS n FROM files JOIN notes USING(id)').get()
        ?.n,
    ).toBe(1);
    expect(
      Buffer.from(
        db.prepare('SELECT data FROM files').get()?.data as Uint8Array,
      ),
    ).toEqual(bytes);
  } finally {
    db.close();
  }
});
