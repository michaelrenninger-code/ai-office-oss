import { it, expect, vi } from 'vitest';
import { patchRow } from '../../server/providers/crm/office-beleg-adapter.js';
import { reviewPolicy } from '../../server/providers/crm/office-fall-policy.js';
import { CrmService } from '../../server/providers/crm/service.js';
it('guards typed writes, options, formula fields, parents, keys, before and revision', () => {
  const scope = {
    tenantId: 'tenant',
    userId: 'owner',
    profileId: 'profile',
    relationshipId: 'buyer',
  };
  const row = {
    ...scope,
    tableId: 't',
    rowId: 'r',
    read: true,
    write: true,
    parents: ['order', 'line'],
    revision: 4,
    values: { v: null },
  };
  function write(
    type: string,
    value: string | number | boolean,
    change: object = {},
    key: string[] = [],
  ) {
    return patchRow(
      scope,
      row,
      {
        id: 't',
        key,
        fields: [
          {
            id: 'v',
            type,
            read: true,
            write: true,
            options: { mandatory: true, currency: 'EUR', choices: 'a,b' },
          },
        ],
      },
      { ...row, fieldId: 'v', before: null, type, value, ...change },
    );
  }
  for (const [type, value] of [
    ['Text', 'test'],
    ['Datum', '2028-02-29'],
    ['Datum und Uhrzeit', '2028-02-29T13:00'],
    ['Ganzzahl', 1],
    ['Dezimalzahl', 1.25],
    ['Währung', 4],
    ['Auswahlliste', 'a'],
    ['Mehrfachauswahl', 'a,b'],
    ['Ja/Nein', true],
  ] as const)
    expect(write(type, value)?.values.v).toBe(value);
  for (const [type, value] of [
    ['Text', ''],
    ['Formel', 'abc'],
    ['Beziehung', 'row'],
    ['Datum', '2027-02-29'],
    ['Ganzzahl', 1.3],
    ['Mehrfachauswahl', 'a,c'],
    ['Auswahlliste', 'a,b'],
  ] as const)
    expect(write(type, value)).toBeUndefined();
  for (const change of [
    { parents: ['line', 'order'] },
    { before: 'old' },
    { revision: 5 },
    { tableId: 'other' },
    { profileId: 'other' },
  ])
    expect(write('Text', 'value', change)).toBeUndefined();
  expect(write('Text', 'value', {}, ['v'])).toBeUndefined();
});
it('validates every role and user before saving the native rule and separately resolves escalation', async () => {
  const users = [
    { id: 'first', roles: ['sales-manager'], disabled: false },
    { id: 'second', roles: ['sales-manager'], disabled: false },
    { id: 'denied', roles: ['sales-representative'], disabled: true },
  ];
  const save = vi.fn(async () => undefined);
  const service = Object.assign(
    Object.create(CrmService.prototype) as CrmService,
    {
      users: async () => users,
      parameters: { save },
      approveCapable: new WeakMap([
        [users, new Set(['first', 'second', 'denied'])],
      ]),
      approverRuleView: async () => ({ revision: 2 }),
    },
  );
  const persist = (roles: string[], ids: string[]) =>
    CrmService.prototype.saveApproverRule.call(
      service,
      { id: 'admin', capabilities: { 'settings.manage': true } } as never,
      { roles, users: ids, requestId: 'save', revision: 1 },
    );
  await expect(persist(['sales-manager'], ['denied'])).rejects.toThrow();
  await expect(persist(['sales-representative'], ['second'])).rejects.toThrow();
  expect(save).not.toHaveBeenCalled();
  expect(await persist(['sales-manager'], ['second'])).toMatchObject({
    revision: 2,
  });
  expect(save).toHaveBeenCalledTimes(1);
  const rule = {
    limit: '10',
    priority: 2,
    blocked: false,
    role: 'sales-manager',
    person: 'first',
    delegate: 'second',
    escalateAt: 200,
  };
  const decide = (now: number, value: string) =>
    reviewPolicy(
      [rule],
      {
        actor: 'admin',
        people: ['first', 'second'],
        roles: ['sales-manager'],
        agents: [],
        blocked: false,
        absent: [],
        value,
        now,
      },
      { 'sales-manager': ['first', 'second'] },
    );
  expect(decide(100, '9')).toEqual({ required: false });
  expect(decide(100, '10')).toMatchObject({ person: 'first' });
  expect(decide(200, '10')).toMatchObject({ person: 'second' });
});

it('projects only permitted standard, extended and owned tables with stable metadata and readable parents', async () => {
  const { officeTables } =
    await import('../../server/providers/crm/office-audit.js');
  const { profileTables, profileModel } =
    await import('../../server/providers/crm/office-profile.js');
  const { randomUUID } = await import('node:crypto');
  const actor = {
    id: 'a',
    capabilities: { 'settings.manage': true },
    decisions: { 'companies.read': { fields: ['name'], scope: true } },
  };
  const native = await officeTables(actor as never);
  expect(
    native.some((t) => t.entity === 'companies' && t.name === 'crmCompanies' && t.read.includes('name')),
  ).toBe(true);
  expect(native.some((t) => t.name === 'crmContacts')).toBe(false);
  const parent = randomUUID(),
    remote = randomUUID(),
    child = randomUUID();
  const model = profileModel.parse({
    receipts: [],
    tables: [
      {
        id: parent,
        name: 'Erweiterung',
        kind: 'Erweiterte Tabelle',
        fields: [
          { id: remote, name: 'Nr', type: 'Text', read: true, write: false },
        ],
      },
      {
        id: child,
        name: 'Belege',
        parent,
        remote,
        kind: 'Eigene Tabelle',
        fields: [
          {
            id: randomUUID(),
            name: 'Datum',
            type: 'Datum',
            read: true,
            write: false,
          },
        ],
      },
    ],
  });
  expect(profileTables(model, undefined, 'Team').map((t) => t.id)).toEqual([
    'profile:' + parent,
    'profile:' + child,
  ]);
  model.tables[0].fields[0].read = false;
  expect(
    profileTables(model, undefined, 'Team').some(
      (t) => t.id === 'profile:' + child,
    ),
  ).toBe(false);
});
