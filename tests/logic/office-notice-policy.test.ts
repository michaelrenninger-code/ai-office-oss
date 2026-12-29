import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  personalNotice,
  explainPersonalNotice,
  taskNotice,
} from '../../server/providers/crm/office-fall-policy.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import {
  deferNotice,
  resumeNotices,
} from '../../server/providers/crm/office-vorgang-notice.js';

let db: ReturnType<typeof createDatabaseManager>;
beforeEach(async () => {
  db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  await db.connect();
  const builder = db.builder();
  await builder.createCollection('userPreferences', (c) => {
    c.string('userId');
    c.string('key');
    c.json('value');
    c.primary(['userId', 'key']);
  });
});
afterEach(async () => {
  await db.destroy();
});
async function put(key: string, value: unknown, userId = 'owner') {
  await db
    .query()
    .insertInto('userPreferences')
    .values({ userId, key: 'office.r14.' + key, value: JSON.stringify(value) })
    .execute();
}
const profile = { profile: 'P' };
const rule = {
  Ereignis: 'Aufgabe fällig',
  Kanäle: 'In der App',
  Zeitzone: 'UTC',
  'Ruhezeit ab': '22:00',
  'Ruhezeit bis': '06:00',
};
const slot = 'aaaaaaaaaaaa';
const extra = 'p.4.1.' + slot;
const dueAt = '2026-03-01T04:30:00.000Z';
const now = Date.parse(dueAt);
const at = (t: string) =>
  personalNotice(db.query(), 'owner', Date.parse(t + 'Z'));

it('keeps native defaults isolated from other profiles, users, events and invalid keys', async () => {
  const q = db.query();
  expect(await personalNotice(q, '  ', now)).toBe('blocked');
  await put('q.4.1', rule);
  await put('p.4.1', rule, 'other');
  await put('default', profile, 'other');
  await put('p.4.1.bad', rule);
  await put(extra + '.more', rule);
  await put(extra, { Ereignis: 'Freigabe', Kanäle: 'E-Mail' });
  expect(await personalNotice(q, 'owner', now)).toBe('deliver');
  await put('default', profile);
  expect(await explainPersonalNotice(q, 'owner', now)).toMatchObject({
    reason: 'native',
    rules: [{ reason: 'otherEvent' }],
  });
  expect(await personalNotice(q, 'other', now)).toBe('defer');
  await q
    .updateTable('userPreferences')
    .set({ value: JSON.stringify({ profile: 'q' }) })
    .where('userId', '=', 'owner')
    .where('key', '=', 'office.r14.default')
    .execute();
  expect(await personalNotice(q, 'owner', now)).toBe('defer');
});

it('applies extra entries alone and skips archived content before parsing', async () => {
  await put('default', profile);
  await put(extra, rule);
  await put('p.4.1.bbbbbbbbbbbb', null);
  await put('p.archive.4.1', { bbbbbbbbbbbb: '1' });
  expect(await explainPersonalNotice(db.query(), 'owner', now)).toMatchObject({
    decision: 'defer',
    rules: [{ reason: 'quiet' }, { reason: 'archived' }],
  });
});

it('unions overlapping windows across midnight and distinct zones with exclusive ends', async () => {
  await put('default', profile);
  await put('p.4.1', { ...rule, Kanäle: 'Beides' });
  await put(extra, {
    ...rule,
    Kanäle: 'E-Mail, In der App',
    Zeitzone: 'Europe/Berlin',
    'Ruhezeit ab': '02:00',
    'Ruhezeit bis': '09:00',
  });
  expect(await at('2026-02-28T21:59')).toBe('deliver');
  for (const t of [
    '2026-02-28T22:00',
    '2026-03-01T00:00',
    '2026-03-01T01:00',
    '2026-03-01T07:59',
  ])
    expect(await at(t)).toBe('defer');
  expect(await at('2026-03-01T08:00')).toBe('deliver');
});

it('observes both repeated hours and skips nonexistent wall times', async () => {
  await put('default', profile);
  await put(extra, {
    ...rule,
    Zeitzone: 'Europe/Berlin',
    'Ruhezeit ab': '02:15',
    'Ruhezeit bis': '03:15',
  });
  expect(await at('2026-03-29T00:59')).toBe('deliver');
  expect(await at('2026-03-29T01:00')).toBe('defer');
  expect(await at('2026-03-29T01:15')).toBe('deliver');
  for (const h of ['00', '01']) {
    expect(await at('2026-10-25T' + h + ':14')).toBe('deliver');
    expect(await at('2026-10-25T' + h + ':15')).toBe('defer');
  }
});

it.each([true, false])(
  'denies channel conflicts even during quiet hours, base allows %s',
  async (baseAllows) => {
    await put('default', profile);
    const mail = { ...rule, Kanäle: 'E-Mail' };
    await put(extra, baseAllows ? mail : rule);
    await put('p.4.1', baseAllows ? rule : mail);
    expect(await explainPersonalNotice(db.query(), 'owner', now)).toMatchObject(
      { decision: 'blocked', reason: 'channelConflict' },
    );
  },
);

it.each([
  [{ Zeitzone: 'Invalid/Zone' }, 'invalidZone'],
  [{ 'Ruhezeit ab': '06:00' }, 'invalidWindow'],
  [{ 'Ruhezeit bis': '25:30' }, 'invalidWindow'],
  [{ Kanäle: 'In der App, Unknown' }, 'invalidRule'],
] as const)('rejects invalid active fields %j', async (patch, reason) => {
  await put('default', profile);
  await put(extra, { ...rule, ...patch });
  expect(await explainPersonalNotice(db.query(), 'owner', now)).toMatchObject({
    decision: 'blocked',
    rules: [{ reason }],
  });
});

it('does not silently activate entries behind an unreadable archive', async () => {
  await put('default', profile);
  await put(extra, rule);
  await put('p.archive.4.1', null);
  expect(await explainPersonalNotice(db.query(), 'owner', now)).toMatchObject({
    decision: 'blocked',
    reason: 'invalidArchive',
  });
});

it('requires native assignment, closes stale incidents and coalesces only matching deferred identities', async () => {
  const builder = db.builder();
  await evidenceMigration.up({ builder } as never);
  await builder.createCollection('crmTasks', (c) => {
    c.string('id');
    c.primary('id');
    c.string('ownerId');
    c.string('status');
    c.datetimeTz('dueAt');
    c.json('internalParticipants');
  });
  const q = db.query();
  await put('default', profile);
  await put('p.4.0', { Zuständig: 'Team', Vertretung: 'other' });
  await put('p.4.1', { ...rule, Vertretung: 'other' });
  await put(extra, rule);
  await q
    .insertInto('crmTasks')
    .values({
      id: 'a',
      ownerId: 'owner',
      status: 'open',
      dueAt,
      internalParticipants: JSON.stringify(['member']),
    })
    .execute();
  const check = (user: string) => taskNotice(q, 'a', dueAt, user, now);
  expect((await check('owner')).decision).toBe('defer');
  expect((await check('other')).reason).toBe('notAssigned');
  expect((await check('member')).decision).toBe('deliver');
  expect((await taskNotice(q, 'a', 'stale', 'owner', now)).reason).toBe(
    'changedDueAt',
  );
  for (const user of ['owner', 'owner', 'member', 'other'])
    await deferNotice(q, 'a', dueAt, user);
  expect(
    await q.selectFrom('officeEvidenceEvents').select('id').execute(),
  ).toHaveLength(3);
  const send = vi.fn(async () => true);
  expect(await resumeNotices(q, now, send)).toBe(1);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: 'a' }),
    'member',
  );
  await q
    .updateTable('crmTasks')
    .set({ ownerId: 'other' })
    .where('id', '=', 'a')
    .execute();
  expect((await check('other')).decision).toBe('deliver');
  expect((await check('owner')).reason).toBe('notAssigned');
  await deferNotice(q, 'a', dueAt, 'other');
  await q
    .updateTable('crmTasks')
    .set({ status: 'completed' })
    .where('id', '=', 'a')
    .execute();
  expect((await check('other')).reason).toBe('inactiveTask');
  expect(await resumeNotices(q, now + 86400000, send)).toBe(0);
  expect(
    await q.selectFrom('officeEvidenceEvents').selectAll().execute(),
  ).toHaveLength(0);
  expect(send).toHaveBeenCalledTimes(1);
});
