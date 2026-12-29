import {
  orderedPage,
  orderRecords,
} from '../../server/providers/crm/list-order.js';
import { overviewLinks } from '../../client/components/crm/view-state.js';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  companyColumnOrder,
  applyView,
  asDay,
  monthQuery,
  readViews,
  savedQuery,
  taskRange,
  viewKey,
  visibleColumns,
} from '../../client/components/crm/view-state.js';
import { viewConditions } from '../../server/providers/crm/view-filters.js';
import { listSort } from '../../client/components/crm/list-navigation.js';

test('columns drop duplicates and forbidden fields; name remains accessible', () => {
  const keys = ['name', 'country', 'industry'];
  assert.deepEqual(
    visibleColumns('industry,amount,industry,country', [], keys),
    ['name', 'industry', 'country'],
  );
  assert.deepEqual(visibleColumns('name', ['country'], ['country']), [
    'country',
  ]);
  assert.equal(listSort('-amount', keys), undefined);
  assert.deepEqual(listSort('-country', keys), {
    key: 'country',
    direction: 'desc',
  });
});

test('named views isolate accounts, paths and entities and only restore approved query values', () => {
  const key = viewKey('/x', '1', 'tasks');
  assert.notEqual(key, viewKey('/x', '2', 'tasks'));
  assert.notEqual(key, viewKey('/y', '1', 'tasks'));
  assert.notEqual(key, viewKey('/x', '1', 'contacts'));
  assert.throws(() => readViews('[["x",false]]'));
  const current = new URLSearchParams(
    'ids=1,2&page=3&metric=m&status=open&found=test',
  );
  const query = savedQuery(
    new URLSearchParams(
      'companyId=001&search=M%C3%BCller&sort=-dueAt&ids=3&token=no',
    ),
  ).toString();
  const views = readViews(JSON.stringify([['A', query]]));
  applyView(current, views[0]![1] + '&other=ignored');
  assert.deepEqual(Object.fromEntries(current), {
    companyId: '001',
    search: 'Müller',
    sort: '-dueAt',
  });
});

test('business day boundaries follow both Berlin clock transitions', () => {
  assert.equal(asDay('2026-02-29'), undefined);
  for (const [date, hours] of [
    ['2026-03-29', 23],
    ['2026-10-25', 25],
  ] as const) {
    const range = taskRange(
      new URLSearchParams({ dueStart: date, dueEnd: date }),
      'Europe/Berlin',
    );
    assert.equal(
      Date.parse(range.dueTo!) - Date.parse(range.dueFrom!) + 1,
      hours * 3600000,
    );
  }
});

test('month intersection keeps the narrower user bounds, identity and sort', () => {
  const raw = new URLSearchParams(
    'page=8&leadId=20&orderBy=-name&dueFrom=2026-04-04T00:00:00.000Z&dueTo=2026-05-30T00:00:00.000Z',
  );
  const scoped = monthQuery(raw, Date.UTC(2026, 3, 1), Date.UTC(2026, 4, 1));
  assert.equal(scoped.has('page'), false);
  assert.equal(raw.get('page'), '8');
  assert.equal(scoped.get('dueTo'), '2026-05-02T00:00:00.000Z');
  for (const key of ['leadId', 'orderBy', 'dueFrom'])
    assert.equal(scoped.get(key), raw.get(key));
});

test('deny unreadable fields, currency-free bounds, invalid decimals and missing amount permission', () => {
  assert.equal(viewConditions('contacts', { primary: 'false' }, []), null);
  assert.equal(
    viewConditions('companies', { minimum: '0' }, ['annualRevenue']),
    null,
  );
  assert.equal(
    viewConditions('opportunities', { currency: 'EUR', minimum: '0.001' }, [
      'amount',
      'currency',
    ]),
    null,
  );
  assert.equal(
    viewConditions('opportunities', { currency: 'EUR', minimum: '0' }, [
      'currency',
    ]),
    null,
  );
  assert.deepEqual(
    viewConditions('contacts', { primary: 'false' }, ['primary']),
    [['primary', '=', false]],
  );
  assert.deepEqual(
    viewConditions('companies', { minimum: '0', currency: 'EUR' }, [
      'annualRevenue',
      'currency',
    ]),
    [
      ['currency', '=', 'EUR'],
      ['annualRevenue', '>=', '0'],
    ],
  );
});

test('SQLite applies bounded filters before paging, with ties, nulls and separate owners', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(
      'CREATE TABLE deals (id INTEGER PRIMARY KEY,ownerId TEXT,amount NUMERIC,currency TEXT,expectedCloseAt TEXT)',
    );
    const insert = db.prepare('INSERT INTO deals VALUES(?,?,?,?,?)');
    const date = '2026-12-16T00:00:00.000Z';
    db.exec('BEGIN');
    for (let i = 1; i <= 20005; i++)
      insert.run(i, 'A', i === 1 ? 0 : 12.34, 'EUR', date);
    insert.run(20006, 'B', 1, 'EUR', date);
    insert.run(20007, 'A', 2, 'USD', date);
    insert.run(20008, 'A', null, 'EUR', date);
    insert.run(20009, 'A', 3, 'EUR', null);
    insert.run(20010, 'A', 13, 'EUR', date);
    db.exec('COMMIT');
    const predicates = viewConditions(
      'opportunities',
      {
        currency: 'EUR',
        minimum: '0',
        maximum: '12.34',
        closeFrom: '2026-12-16',
        closeTo: '2026-12-16',
      },
      ['amount', 'currency', 'expectedCloseAt'],
    );
    assert.ok(predicates);
    const sql = predicates
      .map(([field, op]) => field + ' ' + op + ' ?')
      .join(' AND ');
    const page = db.prepare(
      'SELECT id FROM deals WHERE ownerId=? AND ' +
        sql +
        ' ORDER BY amount,id LIMIT 4 OFFSET ?',
    );
    const rows = (offset: number) =>
      page
        .all('A', ...predicates.map(([, , v]) => String(v)), offset)
        .map((r) => r.id);
    assert.deepEqual(rows(0), [1, 2, 3, 4]);
    assert.deepEqual(rows(19999), [20000, 20001, 20002, 20003]);
    assert.deepEqual(rows(20003), [20004, 20005]);
  } finally {
    db.close();
  }
});

test('overview paths keep the team scope and omit inaccessible destinations', () => {
  assert.deepEqual(
    overviewLinks(() => false),
    [],
  );
  assert.equal(overviewLinks(() => true).length, 4);
  const links = overviewLinks((entity) => entity === 'tasks');
  assert.equal(links.length, 2);
  for (const { path } of links) {
    const params = new URL(path, 'https://example.test').searchParams;
    assert.equal(params.get('status'), 'open');
    assert.equal(params.get('scope'), 'all');
  }
  assert.equal(
    overviewLinks((entity, key) => entity === 'tasks' && key === 'status')
      .length,
    0,
  );
});

test('ordering stays stable across the 20,000 row boundary in either direction', () => {
  for (const total of [0, 1, 39, 20000, 20001, 21017]) {
    const rows = Array.from({ length: total }, (_, i) => ({
      id: String(i),
      createdAt: new Date((i % 5) * 60000).toISOString(),
    }));
    for (const direction of ['asc', 'desc'] as const) {
      const keys = new Map(
        rows.map((row, i) => [
          row.id,
          i % 11 === 0 ? undefined : 'Client ' + (i % 37),
        ]),
      );
      const ordered = orderRecords(rows, keys, direction, 'de-DE');
      if (total > 0) expectBlankLast(ordered, keys);
      for (const page of [
        1,
        2,
        Math.max(1, Math.ceil(total / 74)),
        Math.max(1, Math.ceil(total / 37)),
        Math.ceil(total / 37) + 1,
      ]) {
        const window = orderedPage(total, page, 37, direction, 'de-DE');
        for (const row of rows) window.add(row, keys.get(row.id));
        assert.deepEqual(
          window.ids(),
          ordered.slice((page - 1) * 37, page * 37),
        );
      }
    }
  }
});
function expectBlankLast(ids: string[], keys: Map<string, string | undefined>) {
  assert.equal(keys.get(ids[ids.length - 1]!), undefined);
}

test('contact and company column filters remain permission-scoped and saveable', () => {
  const values = { name: 'Fischer GmbH', type: 'partner' };
  assert.deepEqual(viewConditions('companies', values, ['name', 'type']), [
    ['name', '=', 'Fischer GmbH'],
    ['type', '=', 'partner'],
  ]);
  assert.equal(viewConditions('companies', values, ['name']), null);
  const contactValues = { email: 'sales@example.invalid', phone: '+49 1234' };
  assert.deepEqual(
    viewConditions('contacts', contactValues, ['email', 'phone']),
    [
      ['email', '=', contactValues.email],
      ['phone', '=', contactValues.phone],
    ],
  );
  assert.equal(viewConditions('contacts', contactValues, ['phone']), null);
  const query = savedQuery(new URLSearchParams(contactValues));
  const current = new URLSearchParams('name=old&page=4');
  applyView(current, query.toString());
  assert.deepEqual(Object.fromEntries(current), contactValues);
});

test('places the company website immediately before updated, preserving hidden fields and saved views', () => {
  const keys = ['name', 'website', 'age', 'updatedAt', 'ownerId'];
  assert.deepEqual(companyColumnOrder(keys), [
    'name',
    'age',
    'website',
    'updatedAt',
    'ownerId',
  ]);
  assert.equal(keys[1], 'website');
  assert.deepEqual(
    companyColumnOrder(['name', 'demometalProfile', 'demometalContacts', 'updatedAt']),
    ['name', 'demometalContacts', 'demometalProfile', 'updatedAt'],
  );
  assert.deepEqual(companyColumnOrder(['name', 'website', 'region']), [
    'name',
    'region',
    'website',
  ]);
  assert.deepEqual(companyColumnOrder(['name', 'region']), ['name', 'region']);
});

test('the company timestamp label cannot change sort keys or reveal a restricted shortcut', () => {
  const personal = 'nativeFields.companies.updatedAt';
  const visible = overviewLinks((entity) => entity === 'companies', personal);
  assert.deepEqual(visible[0].labels, [
    'entities.companies',
    'options.customer',
    personal,
  ]);
  assert.equal(
    visible[0].path,
    '/companies?view=list&scope=all&status=customer&sort=-updatedAt',
  );
  assert.deepEqual(
    overviewLinks(
      (entity, key) => entity === 'companies' && key !== 'updatedAt',
      personal,
    ),
    [],
  );
  assert.equal(
    overviewLinks((entity) => entity === 'companies')[0].labels[2],
    'fields.updatedAt',
  );
});
