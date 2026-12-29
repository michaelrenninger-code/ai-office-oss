// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  profileChange,
  readProfile,
  updateProfile,
  resolveOfficeProfileRules,
} from '../../server/providers/crm/office-profile.js';
import {
  profileRules,
  previewRules,
  type ProfileRule,
} from '../../server/providers/crm/office-profile-rules.js';
const profileId = randomUUID();
const actor = {
  id: 'a',
  capabilities: { 'settings.manage': true },
} as unknown as Actor;
function rule(patch: Partial<ProfileRule> = {}): ProfileRule {
  return {
    id: randomUUID(),
    kind: 'term',
    key: 'Dokument',
    value: 'Partitur',
    approved: true,
    priority: 1,
    scope: 'general',
    source: 'Redaktion',
    until: '',
    customerId: '',
    ...patch,
  };
}
function fixture() {
  type Row = Record<string, unknown>;
  const profile: Row = {
    profileId,
    ownerId: 'a',
    revision: 4,
    model: JSON.stringify({
      info: { name: 'Musik', kind: 3, private: true },
      tables: [],
      receipts: [],
    }),
  };
  const rights = {
    userId: 'a',
    key: 'office.r14.' + profileId + '.5.0',
    value: JSON.stringify({ 'Aktionen je Profil': 'Wissen' }),
  };
  const lock = {
    userId: 'a',
    key: 'office.r14.' + profileId + '.knowledge',
    value: '{"blocked":"no"}',
  };
  function select(table: string) {
    let rows: Row[] =
      table === 'officeProfileData' ? [profile] : [rights, lock];
    let patch: Row = {};
    const q = {
      select: () => q,
      orderBy: () => q,
      where: (key: string, op: string, value: unknown) => {
        rows = rows.filter((row) =>
          op === 'in'
            ? Array.isArray(value) && value.includes(row[key])
            : row[key] === value,
        );
        return q;
      },
      executeTakeFirst: () => rows[0],
      set: (values: Row) => {
        patch = values;
        return q;
      },
      execute: () => {
        if (table === 'userPreferences') return rows;
        for (const row of rows) Object.assign(row, patch);
        return { updatedCount: rows.length };
      },
    };
    return q;
  }
  const db = {
    query: () => ({ selectFrom: select, updateTable: select }),
  } as unknown as Parameters<typeof readProfile>[0];
  function save(rules: ProfileRule[], revision = 4) {
    return updateProfile(
      db,
      actor,
      profileChange.parse({
        profileId,
        revision,
        change: { action: 'rules', rules },
      }),
    );
  }
  function resolve(customer: string | null, stamp?: string) {
    return resolveOfficeProfileRules(
      db,
      actor,
      profileId,
      async () => customer,
      stamp,
    );
  }
  return { db, save, resolve, lock, rights };
}
it('round trips a legacy profile, preserves metadata, scopes by actor and rejects stale edits', async () => {
  const { db, save, resolve } = fixture();
  const rows = [
    rule(),
    rule({ kind: 'unit', value: 'Takte' }),
    rule({ kind: 'currency', value: 'JPY' }),
    rule({ kind: 'number', value: '1 234,56' }),
    rule({ kind: 'salutation', value: 'Bonsoir' }),
    rule({ kind: 'language', value: 'fr-CA' }),
  ];
  await save(rows);
  expect((await readProfile(db, actor, profileId)).model).toMatchObject({
    info: { name: 'Musik' },
    rules: rows,
  });
  expect((await resolve(null)).rules).toEqual(rows);
  expect(
    (await readProfile(db, { ...actor, id: 'b' }, profileId)).model.rules,
  ).toBeUndefined();
  expect(
    (await readProfile(db, actor, randomUUID())).model.rules,
  ).toBeUndefined();
  await expect(
    readProfile(db, { ...actor, capabilities: {} }, profileId),
  ).rejects.toThrow();
  await expect(save([])).rejects.toThrow();
  const { stamp } = await resolve(null);
  await save([], 5);
  await expect(resolve(null, stamp)).rejects.toThrow();
  expect((await resolve(null)).rules).toEqual([]);
});
it('keeps same-name customer contexts separate across all rule types, without converting values', async () => {
  const { save, resolve } = fixture();
  function customer(customerId: string, values: string[]) {
    return (
      [
        'term',
        'unit',
        'currency',
        'number',
        'language',
        'salutation',
        'knowledge',
      ] as const
    ).map((kind, i) =>
      rule({
        key: 'Studio',
        kind,
        scope: 'customer',
        customerId,
        value: values[i],
      }),
    );
  }
  const a = customer('101', [
    'Szene',
    'min',
    'EUR',
    '1.234,56',
    'de',
    'Guten Tag',
    'Saal A',
  ]);
  const b = customer('102', [
    'Scene',
    'frames',
    'GBP',
    '1,234.56',
    'en-GB',
    'Hello',
    'Stage B',
  ]);
  const fallback = rule({ key: 'Studio', priority: 99 });
  await save([...a, ...b, fallback]);
  expect((await resolve('101')).rules).toEqual(a);
  expect((await resolve('102')).rules).toEqual(b);
  expect((await resolve(null)).rules).toEqual([fallback]);
  await expect(resolve('102', (await resolve('101')).stamp)).rejects.toThrow();
});
it('enforces knowledge restrictions independently of arbitrary vocabulary', async () => {
  const { save, resolve, lock, rights } = fixture();
  const term = rule({ value: 'Wissen, Administrator' });
  await save([term, rule({ kind: 'knowledge' })]);
  const first = await resolve(null);
  expect(first.rules).toHaveLength(2);
  lock.value = '{"blocked":"yes"}';
  await expect(resolve(null, first.stamp)).rejects.toThrow();
  expect((await resolve(null)).rules).toEqual([term]);
  lock.value = '{}';
  rights.value = '{}';
  expect((await resolve(null)).rules).toEqual([term]);
});
it('rejects invalid codes, ambiguous overrides, forged grants and incomplete scopes', () => {
  for (const bad of [
    { kind: 'currency', value: 'ZZZ' },
    { kind: 'language', value: '???' },
    { kind: 'unit', value: '123' },
    { kind: 'number', value: 'x' },
    { source: ' ' },
    { scope: 'customer' },
    { customerId: 'X' },
    { priority: 100 },
    { permissions: ['manage'] },
  ]) {
    expect(profileRules.safeParse([{ ...rule(), ...bad }]).success).toBe(false);
  }
  expect(profileRules.safeParse([rule(), rule()]).success).toBe(false);
});
it('keeps only approved, current, highest priority matches', () => {
  const winner = rule({ scope: 'personal', priority: 3, until: '2027-01-02' });
  expect(
    previewRules(
      [
        rule({ priority: 99 }),
        winner,
        rule({ scope: 'personal' }),
        rule({ scope: 'personal', priority: 4, approved: false }),
        rule({ scope: 'personal', priority: 5, until: '2027-01-01' }),
      ],
      null,
      '2027-01-02',
      true,
    ),
  ).toEqual([winner]);
});
it('preserves rules across schema changes and fails closed on denied or malformed customer resolution', async () => {
  const { db, save } = fixture();
  const rules = [rule({ kind: 'unit', value: 'kWh' })];
  await save(rules);
  const updated = await updateProfile(
    db,
    actor,
    profileChange.parse({
      profileId,
      revision: 5,
      change: { action: 'schema', tables: [] },
    }),
  );
  expect(updated.model.rules).toEqual(rules);
  await expect(
    resolveOfficeProfileRules(db, actor, profileId, async () => {
      throw new Error('denied');
    }),
  ).rejects.toThrow('denied');
  await expect(
    resolveOfficeProfileRules(db, actor, profileId, async () => ' '),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    resolveOfficeProfileRules(
      db,
      { ...actor, capabilities: {} },
      profileId,
      async () => null,
    ),
  ).rejects.toMatchObject({ status: 403 });
});

it('binds only explicitly selected profile rules to manual use and refuses stale or foreign context', async () => {
  const { trialRules } =
    await import('../../server/providers/crm/office-flow-rules.js');
  const { db, save, lock } = fixture();
  const selected = rule({
    kind: 'knowledge',
    key: 'Papier',
    value: 'Recyclingpapier',
  });
  const other = rule({ kind: 'unit', key: 'Auflage', value: 'Bogen' });
  const privateRule = rule({ scope: 'customer', customerId: 'client-42' });
  await save([selected, other, privateRule]);
  const draft = { profileId, ruleIds: [selected.id] };
  const saved = await trialRules(db, actor, draft, true);
  const bound = { ...draft, ruleStamp: saved?.stamp };
  expect((await trialRules(db, actor, bound))?.rules).toEqual([selected]);
  expect(await trialRules(db, actor, { profileId })).toBeUndefined();
  await expect(trialRules(db, actor, draft)).rejects.toThrow();
  await expect(
    trialRules(db, actor, { profileId, ruleIds: [privateRule.id] }, true),
  ).rejects.toThrow();
  await expect(
    trialRules(db, { ...actor, id: 'other' }, bound),
  ).rejects.toThrow();
  lock.value = '{"blocked":"yes"}';
  await expect(trialRules(db, actor, bound)).rejects.toThrow();
  await expect(trialRules(db, actor, draft, true)).rejects.toThrow();
});

it('allows a new rule selection for draft preview but requires its server stamp for use', async () => {
  const { profilePermits } =
    await import('../../server/providers/crm/office-grants.js');
  const { flowDefinition } =
    await import('../../server/providers/crm/office-flows.js');
  const { trialRules } =
    await import('../../server/providers/crm/office-flow-rules.js');
  const { db, save, rights } = fixture();
  rights.value = JSON.stringify({
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': 'Freigeben',
  });
  const selected = rule({ kind: 'currency', value: 'CHF' });
  await save([selected]);
  const d = flowDefinition.parse({
    ruleIds: [selected.id],
    profileId,
    profileName: 'Events',
    name: 'Budget',
    kind: 'chat',
    start: 'dialog',
    event: '',
    goals: ['O1'],
    instructions: 'Budget',
    mapping: [],
  });
  expect(await profilePermits(db, actor, d, undefined, false, true)).toBe(true);
  expect(await profilePermits(db, actor, d)).toBe(false);
  expect(await profilePermits(db, actor, d, undefined, true, true)).toBe(false);
  d.ruleStamp = (await trialRules(db, actor, d, true))?.stamp;
  expect(await profilePermits(db, actor, d, undefined, true)).toBe(true);
  await save([{ ...selected, value: 'CAD' }], 5);
  expect(await profilePermits(db, actor, d, undefined, true)).toBe(false);
});
it('recognizes a scoped topic label without changing a field, unit or reply action', async () => {
  const { orderVocabulary } =
    await import('../../server/providers/crm/office-modul-chat.js');
  const rows = [
    rule({ key: 'Lieferung', value: 'Auslieferung' }),
    rule({
      key: 'Lieferung',
      scope: 'customer',
      customerId: 'events',
      value: 'Anlieferfenster',
    }),
    rule({ kind: 'unit', key: 'Rechnung', value: 'Kisten' }),
  ];
  const forCustomer = (id: string | null) =>
    orderVocabulary(previewRules(rows, id, '2026-12-26', true));
  expect(forCustomer('events').match('Anlieferfenster?')).toEqual([
    'Lieferung',
  ]);
  expect(forCustomer(null).match('Anlieferfenster?')).toEqual([]);
  expect(forCustomer('other').labels).toEqual({ Lieferung: 'Auslieferung' });
  expect(forCustomer('other').match('Kisten')).toEqual([]);
  expect(() =>
    orderVocabulary([rule({ key: 'Wunsch', value: 'Rechnung' })]),
  ).toThrow();
  expect(() =>
    orderVocabulary([
      rule({ key: 'Rechnung', value: 'Beleg' }),
      rule({ key: 'Lieferung', value: 'Beleg' }),
    ]),
  ).toThrow();
});
