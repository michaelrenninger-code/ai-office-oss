import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { afterEach, it, expect } from 'vitest';
import {
  authorizedSource,
  publishEvidence,
  type EvidenceSource,
} from '../../server/providers/crm/office-beleg-target.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import {
  caseStep,
  selectCase,
  inspectCases,
  packetReview,
  prepareSeries,
  type CasePlan,
} from '../../server/providers/crm/office-fall-operations.js';
import {
  personalNotice,
  checkSelections,
} from '../../server/providers/crm/office-fall-policy.js';
const databases: ReturnType<typeof createDatabaseManager>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.destroy();
});
const scope = {
  tenantId: 'tenant',
  profileId: 'profile',
  userId: 'owner',
  relationshipId: 'buyer',
};
const work = {
  id: 'case',
  version: '1',
  purpose: 'review',
  expires: Date.parse('2090-01-01'),
  revoked: false,
  allowed: ['research', 'plan', 'resume', 'answer', 'visit'],
};
async function connect(filename: string) {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  databases.push(db);
  await db.connect();
  return db;
}
async function setup(plans: CasePlan[], filename = ':memory:') {
  const db = await connect(filename);
  const builder = db.builder();
  await evidenceMigration.up({ builder } as never);
  await builder.createCollection('officeEditorLedger', (c) => {
    c.string('stream', { length: 64 }).notNull();
    c.integer('revision', { nullable: false });
    c.string('kind', { length: 24 }).notNull();
    c.string('createdAt', { length: 32 }).notNull();
    c.json('entry').notNull();
    c.primary(['stream', 'revision'], { name: 'pk_case_test' });
  });
  await builder.createCollection('userPreferences', (c) => {
    c.string('userId');
    c.string('key');
    c.json('value');
  });
  const relation = {
    ...scope,
    sourceId: 'erp',
    numberRangeId: 'range',
    customerNumber: '1',
    address: 'buyer@example.invalid',
    direction: 'in' as const,
    role: 'buyer',
    companyId: 'co',
    contactId: 'contact',
    from: 0,
    archived: false,
  };
  const msg = {
    ...scope,
    messageId: 'msg',
    accountId: 'a',
    threadId: 't',
    folderId: 'f',
    direction: 'in' as const,
    revision: 1,
    text: 'Bitte prüfen!',
    automatic: false,
    readable: true,
    party: 'buyer',
    at: 10,
  };
  const d: EvidenceSource & {
    casePlans: CasePlan[];
    caseEvents: Parameters<
      typeof import('../../server/providers/crm/office-fall-process.js').correspondence
    >[0];
  } = {
    scope,
    active: true,
    ruleVersion: '1',
    expiresAt: work.expires,
    accountId: 'a',
    alias: 'me@example.invalid',
    inboxId: 'f',
    folderIds: ['f'],
    labelId: 'lab',
    move: true,
    actions: ['task', 'label', 'reservation', 'note'],
    services: ['task', 'label', 'reservation', 'note'],
    rows: ['a', 'b', 'msg', 'sent'],
    fields: [],
    readMail: true,
    readFiles: false,
    readPrices: false,
    relation,
    relations: [relation],
    messages: [msg, { ...msg, messageId: 'sent', direction: 'out' }],
    files: [],
    rootId: 'root',
    folders: [],
    drafts: [],
    lines: [],
    evidence: [],
    editions: [],
    tasks: { owner: 'owner', zone: 'UTC', owners: ['owner'], existing: [] },
    visits: [
      {
        calendar: 'cal',
        request: 'sent',
        busy: [],
        slots: ['a', 'b'].map((id, i) => ({
          id,
          day: '2027-01-02',
          time: i ? '12:00' : '10:00',
          zone: 'UTC',
          minutes: 30,
        })),
      },
    ],
    casePlans: plans,
    caseEvents: [{ firm: 'buyer', message: 'msg', kind: 'paid-review', at: 1 }],
  };
  const q = db.query();
  await publishEvidence(q, d, 0);
  const actions = new Set(['Freigeben', 'Tabelle lesen', 'Aufgabe']);
  const inspect = () => inspectCases(db.query(), scope, actions);
  const run = async (i: number) => {
    const selected = plans[i];
    const siblings = plans
      .slice(0, i)
      .filter(
        (p) =>
          p.work.id === selected.work.id &&
          p.revision === selected.revision &&
          p.command.kind === selected.command.kind,
      ).length;
    const choice = (await inspect()).caseView.choices.filter(
      (x) =>
        x.id === selected.work.id &&
        x.revision === selected.revision &&
        x.kind === selected.command.kind,
    )[siblings];
    if (!choice) throw new Error('Nicht mehr angeboten');
    return db.transaction(({ query }) =>
      selectCase(query, scope, actions, choice.token),
    );
  };
  return { db, q, d, actions, run, inspect };
}
it('T12 · Abbruch und Wiederöffnung über dauerhaftes Protokoll, Phase B einmal', async () => {
  const rows = [
    {
      id: 'a',
      source: 's',
      location: 'l',
      consent: true,
      blocked: false,
      complete: true,
    },
    {
      id: 'b',
      source: 's',
      location: 'l',
      consent: true,
      blocked: true,
      complete: true,
    },
  ];
  const plan = {
    phase: 'A' as const,
    sources: ['s'],
    excluded: [],
    limit: 3,
    finalIds: ['a', 'b'],
    processed: [],
    approved: true,
    stopped: false,
    privateProfile: false,
  };
  const sequence: CasePlan[] = [0, 1, 1, 2].map((revision, i) => ({
    work,
    revision,
    command: {
      kind: 'research',
      rows,
      plan: { ...plan, stopped: i === 1, phase: i < 2 ? 'A' : 'B' },
    },
  }));
  const x = await setup(sequence);
  expect((await x.run(0)).output).toMatchObject({ contacts: [], imports: [] });
  expect((await x.run(1)).output).toEqual([rows[0]]);
  expect((await x.run(2)).output).toMatchObject({
    contacts: ['a'],
    imports: ['a'],
  });
  const ledger = () =>
    x.q.selectFrom('officeEditorLedger').selectAll().execute();
  const before = await ledger();
  expect(await x.run(3)).toMatchObject({
    revision: 2,
    output: { contacts: [], imports: [] },
  });
  expect(await ledger()).toEqual(before);
  const source = await authorizedSource(x.q, scope);
  const repeat = async (
    change: Partial<typeof plan>,
    candidates = rows,
    version = source.version,
    revoked = false,
  ) =>
    x.db.transaction(({ query }) =>
      caseStep(
        query,
        {
          work: { ...work, scope, revoked },
          source: { ...source, version },
          now: Date.now(),
        },
        2,
        {
          kind: 'research',
          rows: candidates,
          plan: { ...plan, ...change, phase: 'B' },
        },
      ),
    );
  for (const change of [
    { approved: false },
    { finalIds: [] },
    { finalIds: ['a'] },
    { sources: ['elsewhere'] },
    { privateProfile: true },
  ])
    await expect(repeat(change)).rejects.toMatchObject({ status: 409 });
  for (const candidates of [
    [],
    [{ ...rows[0], blocked: true }],
    [{ ...rows[0], complete: false }],
    [{ ...rows[0], location: 'changed' }],
  ])
    await expect(repeat({}, candidates)).rejects.toMatchObject({ status: 409 });
  await expect(repeat({}, rows, 'changed')).rejects.toMatchObject({
    status: 409,
  });
  await expect(repeat({}, rows, source.version, true)).rejects.toMatchObject({
    status: 403,
  });
  expect(await ledger()).toEqual(before);
  expect((await x.inspect()).caseView.status).toMatchObject([
    { processed: 1, remaining: 0 },
  ]);
  await expect(x.run(2)).rejects.toThrow();
  x.actions.delete('Freigeben');
  expect((await x.inspect()).caseView.choices).toHaveLength(0);
});
it('N07 O5 · letzter Preisbeleg, Wiederanlauf und Antwortkorrelation', async () => {
  const ref = {
    customer: 'buyer',
    object: 'price',
    period: 'jan',
    thread: 't',
  };
  const started = Date.parse('2025-01-01');
  const x = await setup(
    ['automatic', 'answer'].flatMap((kind) => {
      const w = { ...work, id: kind };
      return [
        {
          work: w,
          revision: 0,
          command: {
            kind: 'plan',
            reference: { ...ref, started },
            proof: 'msg',
            rule: {
              unit: 'days',
              count: 1,
              version: '1',
              zone: 'UTC',
              holidays: [],
            },
          },
        },
        {
          work: w,
          revision: 1,
          command: {
            kind: 'resume',
            replies: [{ ...ref, kind, at: started + 1000 }],
            cancel: false,
          },
        },
      ] as CasePlan[];
    }),
  );
  const stale = (await x.inspect()).caseView.choices[0].token;
  await x.run(0);
  await expect(selectCase(x.q, scope, x.actions, stale)).rejects.toThrow();
  expect((await x.inspect()).caseView.status[0].due).toBe(started + 86400000);
  expect((await x.run(1)).output).toMatchObject({
    proof: 'msg',
    decision: 'remind',
  });
  await x.run(2);
  expect((await x.run(3)).output).toMatchObject({ decision: 'answered' });
  await expect(x.run(1)).rejects.toThrow();
});
it('AK-06 AK-07 N10 H03 F02 · Quelle, Auswahl, Gegenantwort und Berichtsbezug', async () => {
  const answer = {
    kind: 'answer' as const,
    choice: 'a',
    request: 'sent',
    calendar: 'cal',
    accepted: true,
  };
  const report = {
    id: 'msg',
    subject: 'buyer',
    version: '1',
    confirmed: true,
    commitments: [
      { id: 'one', title: 'Termin', closed: false },
      { id: 'two', title: 'Preis', closed: false },
    ],
  };
  const x = await setup([
    { work, revision: 0, command: answer },
    { work, revision: 1, command: { ...answer, accepted: false } },
    {
      work: { ...work, id: 'report' },
      revision: 0,
      command: { kind: 'visit', report, selected: ['one'] },
    },
  ]);
  const { effects, caseView } = await x.inspect();
  expect(effects.filter((e) => e.operation === 'reservation')).toHaveLength(2);
  expect(effects.find((e) => e.operation === 'task')?.payload).toMatchObject({
    messageId: 'msg',
    owner: 'owner',
  });
  expect(caseView.history).toMatchObject([
    { firm: 'buyer', status: 'paid-review' },
  ]);
  expect(caseView.steps.map((x) => x.effect)).toContain('archive');
  expect((await x.run(0)).output).toEqual({ confirmed: 'a', release: ['b'] });
  await expect(x.run(1)).rejects.toThrow();
  expect((await x.run(2)).output).toMatchObject([
    { source: 'msg', title: 'Termin' },
  ]);
  const token = caseView.choices[0].token;
  await publishEvidence(x.q, { ...x.d, active: false }, 1);
  await expect(selectCase(x.q, scope, x.actions, token)).rejects.toThrow();
});
it.each([
  'task service',
  'task operation',
  'report subject',
  'report confirmation',
  'commitment status',
] as const)(
  'T10 hides visit actions and refuses an old selection after changing the %s',
  async (change) => {
    const report = {
      id: 'msg',
      subject: scope.relationshipId,
      version: '1',
      confirmed: true,
      commitments: [{ id: 'follow-up', title: 'Mustertermin', closed: false }],
    };
    const command = { kind: 'visit' as const, report, selected: ['follow-up'] };
    const plan = { work, revision: 0, command };
    const f = await setup([plan]);
    const [available] = (await f.inspect()).caseView.choices;
    expect(available).toMatchObject({ kind: 'visit', detail: 'Mustertermin' });
    const evidence = { ...f.d };
    if (change === 'task service')
      evidence.services = evidence.services.filter((key) => key !== 'task');
    if (change === 'task operation')
      evidence.actions = evidence.actions.filter((key) => key !== 'task');
    if (change === 'report subject')
      evidence.casePlans = [
        {
          ...plan,
          command: {
            ...command,
            report: { ...report, subject: 'foreign-buyer' },
          },
        },
      ];
    if (change === 'report confirmation')
      evidence.casePlans = [
        {
          ...plan,
          command: { ...command, report: { ...report, confirmed: false } },
        },
      ];
    if (change === 'commitment status')
      evidence.casePlans = [
        {
          ...plan,
          command: {
            ...command,
            report: {
              ...report,
              commitments: report.commitments.map((entry) => ({
                ...entry,
                closed: true,
              })),
            },
          },
        },
      ];
    await publishEvidence(f.q, evidence, 1);
    expect((await f.inspect()).caseView.choices).toEqual([]);
    await expect(
      selectCase(f.q, scope, f.actions, available.token),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await f.q.selectFrom('officeEditorLedger').selectAll().execute(),
    ).toEqual([]);
  },
);
it('E05 · Empfängerpräferenzen aus Datenbank, Nacht und E-Mail-Grenze', async () => {
  const { q } = await setup([]);
  const now = Date.parse('2025-01-01');
  for (const userId of ['app', 'mail']) {
    const pref = async (key: string, value: unknown) =>
      q
        .insertInto('userPreferences')
        .values({
          userId,
          key: 'office.r14.' + key,
          value: JSON.stringify(value),
        })
        .execute();
    await pref('default', { profile: 'p' });
    await pref('p.4.1', {
      Ereignis: 'Aufgabe fällig',
      Kanäle: userId === 'app' ? 'In der App' : 'E-Mail',
      Zeitzone: 'UTC',
      'Ruhezeit ab': '22:00',
      'Ruhezeit bis': '07:00',
    });
  }
  expect(await personalNotice(q, 'app', now)).toBe('defer');
  expect(await personalNotice(q, 'app', now + 7 * 3600000)).toBe('deliver');
  expect(await personalNotice(q, 'mail', now + 7 * 3600000)).toBe('blocked');
});
it('E08 · ungültige zweite Person oder Rolle blockiert', async () => {
  const eligible = async (roles: string[], ids: string[]) =>
    new Set(roles.includes('valid') || ids.includes('ok') ? ['ok'] : []);
  await checkSelections({ roles: ['valid'], users: ['ok'] }, eligible);
  await expect(
    checkSelections({ roles: ['valid'], users: ['ok', 'invalid'] }, eligible),
  ).rejects.toThrow();
  await expect(
    checkSelections({ roles: ['invalid'], users: ['ok'] }, eligible),
  ).rejects.toThrow();
});
it('T19 H04 Z04 · nur geprüfte externe Fassung mit Fachfreigabe', () => {
  const packet = {
    id: 'd',
    recipient: 'a@example.invalid',
    sender: 's',
    version: 'v',
    selected: ['a', 'b', 'c', 'd', 'e'],
    fields: (['text', 'filename', 'source', 'attachment', 'text'] as const).map(
      (kind, i) => ({
        kind,
        id: 'abcde'[i],
        value: i === 4 ? 'public' : 'secret',
        external: i === 4,
      }),
    ),
  };
  const cfg = {
    target: 'mail' as const,
    sender: 's',
    testRecipient: 'test@example.invalid',
    selected: ['d'],
    sent: [],
    scheduled: [],
  };
  const rule = {
    priority: 1,
    blocked: false,
    role: 'r',
    person: 'ok',
    delegate: 'alt',
    escalateAt: 10,
    limit: '1',
  };
  const ctx = {
    actor: 'u',
    people: ['ok'],
    roles: ['r'],
    agents: [],
    absent: [],
    blocked: false,
    now: 1,
    value: '2',
  };
  const review = { id: 'd', stamp: packetReview(packet).stamp, person: 'ok' };
  const run = (p: typeof packet, rules = [rule], reviews = [review]) =>
    prepareSeries([p], cfg, reviews, [rules, ctx, { r: ['ok'] }]);
  expect(run(packet)).toHaveLength(1);
  expect(JSON.stringify(run(packet))).not.toContain('secret');
  expect(run({ ...packet, recipient: 'b@example.invalid' })).toHaveLength(0);
  expect(run(packet, [rule, rule])).toHaveLength(0);
  expect(run(packet, [rule], [])).toHaveLength(0);
});
it('F01 N14 S04 · Originalversion und Kopierwiederholung nur für das fehlende Ziel', async () => {
  const { createHash } = await import('node:crypto');
  const { evidenceTarget } =
    await import('../../server/providers/crm/office-beleg-target.js');
  const { executeReviewed } =
    await import('../../server/providers/crm/office-beleg-adapter.js');
  const x = await setup([]);
  const files = ['order', 'invoice'].map((id, i) => ({
    ...scope,
    id,
    kind: i ? ('invoice' as const) : ('order' as const),
    version: 'v2',
    messageId: 'msg',
    orderId: 'doc',
    mime: 'text/plain',
    readable: true,
    name: id + '.txt',
    base64: Buffer.from(id).toString('base64'),
    digest: createHash('sha256').update(id).digest('hex'),
  }));
  x.actions.add('Datei ablegen');
  const d = x.d;
  d.actions.push('file');
  d.services.push('file');
  d.rows.push('order', 'invoice', 'doc');
  d.files = files;
  d.folders = files.map((f) => ({
    ...scope,
    kind: f.kind,
    id: 'dst-' + f.id,
    rootId: d.rootId,
    writable: true,
  }));
  d.readFiles = true;
  await publishEvidence(x.q, d, 1);
  const { effects, caseView } = await x.inspect();
  expect(caseView.refresh).toMatchObject([
    { id: 'order', version: 'v2', target: 'dst-order' },
    { id: 'invoice', version: 'v2', target: 'dst-invoice' },
  ]);
  const effect = effects.find((e) => e.operation === 'file')!;
  await x.db.transaction(({ query }) =>
    executeReviewed(
      { effect, confirmedBy: scope.userId },
      () => evidenceTarget.reload(query, effect),
      (key, e) => evidenceTarget.apply(query, key, e),
    ),
  );
  expect((await x.inspect()).caseView.refresh).toMatchObject([
    { id: 'invoice', version: 'v2', target: 'dst-invoice' },
  ]);
  d.folders[1].rootId = 'other';
  await publishEvidence(x.q, d, 2);
  expect((await x.inspect()).caseView.refresh).toEqual([]);
});
it('Timer AK-06 · B-Aufgabe und C-Cursor atomar über Berliner Zeitlücke', async () => {
  const { randomUUID } = await import('node:crypto');
  const { default: versions } =
    await import('../../database/main/migrations/202612180001_office_flow_versions.js');
  const { default: states } =
    await import('../../database/main/migrations/202612180006_office_flow_states.js');
  const { proposeReviewed, transactReviewed } =
    await import('../../server/providers/crm/office-editor-ledger.js');
  const { evidenceTarget } =
    await import('../../server/providers/crm/office-beleg-target.js');
  const { db, q, d, actions } = await setup([]);
  const profileId = randomUUID(),
    flowId = randomUUID(),
    actor = {
      id: scope.userId,
      capabilities: { 'settings.manage': true },
    } as unknown as Parameters<typeof proposeReviewed>[1];
  const s = { ...scope, profileId },
    relation = { ...d.relation, profileId };
  await publishEvidence(
    q,
    {
      ...d,
      scope: s,
      relation,
      relations: [relation],
      messages: d.messages.map((m) => ({ ...m, profileId })),
    },
    0,
  );
  for (const migration of [versions, states])
    await migration.up({ builder: db.builder() } as never);
  const definition = {
    profileId,
    profileName: 'Werk',
    name: 'Aufgabe',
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
      ownerId: actor.id,
      flowId,
      revision: 1,
      definition: JSON.stringify(definition),
      savedAt: new Date().toISOString(),
    })
    .execute();
  await q
    .insertInto('officeFlowStates')
    .values({
      ownerId: actor.id,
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
      userId: actor.id,
      key: 'office.r14.' + profileId + '.5.0',
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Aufgabe, Freigeben',
      }),
    })
    .execute();
  const cursor = { id: 'daily', revision: 1, at: '2025-03-29T01:30:00.000Z' };
  const effects = (await inspectCases(q, s, actions)).effects.filter(
    (e) => e.operation === 'task',
  );
  const proposal = {
    start: {
      flowId,
      revision: 1,
      sequence: 1,
      profileId,
      actorId: actor.id,
      tenantId: s.tenantId,
      cursor,
      eventId: JSON.stringify([cursor.id, cursor.revision, cursor.at]),
    },
    effects,
    expiresAt: Date.now() + 60000,
    schedule: {
      start: '2025-03-29',
      end: '2025-04-02',
      time: '02:30',
      zone: 'Europe/Berlin',
      everyDays: 1,
      except: [],
      gap: 'skip' as const,
      fold: 'stop' as const,
    },
  };
  const pending = await proposeReviewed(
    db,
    actor,
    s.tenantId,
    proposal,
    evidenceTarget,
  );
  const approved = await transactReviewed(
    db,
    actor,
    s.tenantId,
    { id: pending.id, revision: pending.revision, action: 'confirm' },
    evidenceTarget,
  );
  const result = await transactReviewed(
    db,
    actor,
    s.tenantId,
    { id: approved.id, revision: approved.revision, action: 'execute' },
    evidenceTarget,
  );
  expect(result.receipts).toHaveLength(1);
  const ticks = await q
    .selectFrom('officeEditorLedger')
    .select('entry')
    .where('kind', '=', 'cursor')
    .execute();
  expect(ticks).toHaveLength(1);
  expect(JSON.stringify(ticks)).toContain('2025-03-31T00:30:00.000Z');
  await expect(
    proposeReviewed(db, actor, s.tenantId, proposal, evidenceTarget),
  ).rejects.toThrow();
  expect(
    await q.selectFrom('officeEvidenceObjects').select('id').execute(),
  ).toHaveLength(1);
});
it('F03 H02 · nur einzelne freigegebene offene Fassung, keine Adressweitergabe', async () => {
  const sender = 'me@example.invalid';
  const packets = ['a', 'b'].map((id) => ({
    id,
    version: 'v',
    sender,
    recipient: id + '@example.invalid',
    fields: [
      {
        id: 'letter',
        kind: 'text' as const,
        value: 'Bitte prüfen',
        external: true,
      },
    ],
    selected: ['letter'],
  }));
  const reviews = packets.map((p) => ({
    id: p.id,
    stamp: packetReview(p).stamp,
    person: 'check',
  }));
  const rule = {
    role: 'team',
    priority: 2,
    blocked: false,
    limit: '1',
    person: 'check',
    delegate: 'alt',
    escalateAt: work.expires,
  };
  const ctx = {
    actor: 'owner',
    agents: [],
    roles: ['team'],
    people: ['check'],
    value: '3',
    now: 1,
    blocked: false,
    absent: [],
  };
  const command: CasePlan['command'] = {
    kind: 'series',
    packets,
    reviews,
    policy: [[rule], ctx, { team: ['check'] }],
    config: {
      sender,
      testRecipient: 'test@example.invalid',
      target: 'mail',
      selected: ['a', 'b'],
      sent: ['b'],
      scheduled: [],
    },
  };
  const plan = { work: { ...work, allowed: ['series'] }, revision: 0, command };
  const x = await setup([plan, { ...plan, revision: 1 }]);
  x.d.actions.push('draft');
  x.d.services.push('draft');
  x.actions.add('Entwurf');
  await publishEvidence(x.q, x.d, 1);
  const first = (await x.run(0)).output;
  expect(first).toMatchObject([{ id: 'a', to: ['a@example.invalid'] }]);
  expect(JSON.stringify(first)).not.toContain('b@example.invalid');
  await expect(x.run(1)).rejects.toThrow();
});

it('F1 · recovers the confirmed run and latest receipt from the original database', async () => {
  const { randomUUID, createHash } = await import('node:crypto');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { DatabaseSync } = await import('node:sqlite');
  const { default: versions } =
    await import('../../database/main/migrations/202612180001_office_flow_versions.js');
  const { default: states } =
    await import('../../database/main/migrations/202612180006_office_flow_states.js');
  const { proposeReviewed, transactReviewed } =
    await import('../../server/providers/crm/office-editor-ledger.js');
  const { evidenceTarget } =
    await import('../../server/providers/crm/office-beleg-target.js');
  const { archiveReviewedOriginal } =
    await import('../../server/providers/crm/office-beleg-adapter.js');
  const dir = mkdtempSync(join(tmpdir(), 'office-fall-recovery-'));
  const filename = join(dir, 'office.sqlite');
  const targetFile = join(dir, 'test-service.sqlite');
  const openTarget = () => new DatabaseSync(targetFile);
  let remote = openTarget();
  try {
    remote.exec(
      'CREATE TABLE files (key TEXT PRIMARY KEY, name TEXT, digest TEXT)',
    );
    const { db: first, d } = await setup([], filename);
    let db = first;
    const s = { ...scope, profileId: randomUUID() };
    const flowId = randomUUID();
    const actor = {
      id: s.userId,
      locale: 'de-DE',
      get scope(): never {
        throw Error('Unexpected authorization lookup in receipt recovery');
      },
      capabilities: { 'settings.manage': true },
    } satisfies Parameters<typeof proposeReviewed>[1];
    const relation = { ...d.relation, ...s };
    const files = ['first', 'second'].map((id, i) => ({
      ...s,
      id,
      orderId: 'case-order',
      version: 'v1',
      kind: i === 0 ? ('order' as const) : ('invoice' as const),
      messageId: 'msg',
      mime: 'text/plain',
      readable: true,
      name: id + '.txt',
      base64: Buffer.from(id).toString('base64'),
      digest: createHash('sha256').update(id).digest('hex'),
    }));
    const source: EvidenceSource = {
      ...d,
      scope: s,
      relation,
      relations: [relation],
      messages: d.messages.map((m) => ({ ...m, ...s })),
      actions: [...d.actions, 'file'],
      services: [...d.services, 'file'],
      rows: [...d.rows, 'case-order', ...files.map(({ id }) => id)],
      files,
      readFiles: true,
      folders: files.map((file) => ({
        ...s,
        kind: file.kind,
        id: 'target-' + file.id,
        rootId: d.rootId,
        writable: true,
      })),
    };
    await publishEvidence(db.query(), source, 0);
    for (const migration of [versions, states])
      await migration.up({ builder: db.builder() } as never);
    const definition = {
      profileId: s.profileId,
      profileName: 'Test',
      name: 'Belege ablegen',
      instructions: 'Belege prüfen',
      goals: ['O3'],
      event: '',
      kind: 'automation',
      mapping: [],
      start: 'manual',
    };
    const saveDefinition = async (revision: number) => {
      await db
        .query()
        .insertInto('officeFlowVersions')
        .values({
          id: randomUUID(),
          ownerId: s.userId,
          flowId,
          revision,
          definition: JSON.stringify(definition),
          savedAt: new Date().toISOString(),
        })
        .execute();
      await db
        .query()
        .insertInto('officeFlowStates')
        .values({
          ownerId: s.userId,
          flowId,
          revision,
          sequence: revision,
          state: 'active',
          changedAt: new Date().toISOString(),
        })
        .execute();
    };
    await saveDefinition(1);
    const rightsKey = 'office.r14.' + s.profileId + '.5.0';
    const rights = (allow: boolean) =>
      JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil':
          'Tabelle lesen, Mailtext, Datei ablegen' +
          (allow ? ', Freigeben' : ''),
      });
    await db
      .query()
      .insertInto('userPreferences')
      .values({
        userId: s.userId,
        key: rightsKey,
        value: rights(true),
      })
      .execute();
    const actions = new Set([
      'Tabelle lesen',
      'Mailtext',
      'Datei ablegen',
      'Freigeben',
    ]);
    const read = async () =>
      (await inspectCases(db.query(), s, actions)).caseView.recovery?.reviews;
    const proposal = async () => ({
      start: {
        flowId,
        revision: 1,
        sequence: 1,
        profileId: s.profileId,
        actorId: s.userId,
        tenantId: s.tenantId,
        eventId: randomUUID(),
      },
      effects: (await inspectCases(db.query(), s, actions)).effects.filter(
        (e) => e.operation === 'file',
      ),
      expiresAt: Date.now() + 600000,
    });
    let outcome: 'before' | 'after' | 'unknown' | 'available' = 'before';
    const attempts: string[] = [];
    const archive = {
      id: 'synthetic-archive',
      resolveWithinRoot: async () => true,
      async lookup(
        _scope: unknown,
        _root: string,
        _folder: string,
        key: string,
      ) {
        if (outcome === 'unknown') return { status: 'unknown' as const };
        const row = remote
          .prepare('SELECT name, digest FROM files WHERE key = ?')
          .get(key);
        return row
          ? {
              status: 'found' as const,
              child: {
                id: key,
                name: String(row.name),
                digest: String(row.digest),
              },
            }
          : { status: 'missing' as const };
      },
      async createIfAbsent(
        _scope: unknown,
        _root: string,
        folder: string,
        key: string,
        name: string,
        bytes: Buffer,
      ) {
        attempts.push(folder);
        if (outcome === 'before') throw Error('before acceptance');
        const digest = createHash('sha256').update(bytes).digest('hex');
        remote
          .prepare('INSERT INTO files VALUES (?, ?, ?)')
          .run(key, name, digest);
        if (outcome === 'after') throw Error('acknowledgement lost');
        return { id: key, name, digest };
      },
    };
    const target: Parameters<typeof transactReviewed>[4] = {
      ...evidenceTarget,
      async canReplay(q, e) {
        const { version, d } = await authorizedSource(q, e);
        return e.sourceVersion === version && e.ruleVersion === d.ruleVersion;
      },
      async apply(q, key, e) {
        const { fileId, folderId } = e.payload as {
          fileId: string;
          folderId: string;
        };
        const f = files.find((item) => item.id === fileId)!;
        if (
          !(await archiveReviewedOriginal(
            archive,
            s,
            d.rootId,
            folderId,
            key,
            f.name,
            f.digest,
            Buffer.from(f.base64, 'base64'),
            () => true,
          ))
        )
          throw Error('unresolved acceptance');
        return evidenceTarget.apply(q, key, e);
      },
    };
    const run = (id: string, revision: number, action: 'confirm' | 'execute') =>
      transactReviewed(db, actor, s.tenantId, { id, revision, action }, target);
    const confirm = async () => {
      const proposed = await proposeReviewed(
        db,
        actor,
        s.tenantId,
        await proposal(),
        target,
      );
      return run(proposed.id, proposed.revision, 'confirm');
    };
    const old = await confirm();
    const pending = await confirm();
    const execute = () => run(pending.id, pending.revision, 'execute');
    const remoteCount = () =>
      remote.prepare('SELECT COUNT(*) AS count FROM files').get()?.count;
    expect((await read())?.map((row) => row.id)).toEqual(
      expect.arrayContaining([old.id, pending.id]),
    );
    expect(attempts).toEqual([]);

    async function restart() {
      await db.destroy();
      databases.splice(databases.indexOf(db), 1);
      db = await connect(filename);
      remote.close();
      remote = openTarget();
    }
    await expect(execute()).rejects.toThrow('before acceptance');
    await restart();
    expect(remoteCount()).toBe(0);
    expect(attempts).toHaveLength(1);
    expect((await read())?.find((row) => row.id === pending.id)?.status).toBe(
      'confirmed',
    );

    outcome = 'after';
    await expect(execute()).rejects.toThrow('acknowledgement lost');
    await restart();
    expect(remoteCount()).toBe(1);
    expect((await read())?.find((row) => row.id === pending.id)).toMatchObject({
      id: pending.id,
      definitionRevision: 1,
      sequence: 1,
      sourceVersions: ['1'],
      ruleVersions: ['1'],
      status: 'confirmed',
    });
    expect(
      (await read())?.find((row) => row.id === pending.id)?.lastReceipt,
    ).toBeUndefined();
    expect(attempts).toHaveLength(2);
    outcome = 'unknown';
    await expect(execute()).rejects.toThrow('unresolved acceptance');
    expect(attempts).toHaveLength(2);

    const changeGrant = (allow: boolean) =>
      db
        .query()
        .updateTable('userPreferences')
        .set({ value: rights(allow) })
        .where('userId', '=', s.userId)
        .where('key', '=', rightsKey)
        .execute();
    await changeGrant(false);
    actions.delete('Freigeben');
    expect((await read())?.find((row) => row.id === pending.id)?.status).toBe(
      'forbidden',
    );
    await expect(execute()).rejects.toMatchObject({ status: 403 });
    expect(attempts).toHaveLength(2);

    await changeGrant(true);
    actions.add('Freigeben');
    outcome = 'available';
    const completed = await execute();
    expect(remoteCount()).toBe(2);
    expect(attempts).toHaveLength(3);
    expect(attempts[0]).toBe(attempts[1]);
    expect(attempts[2]).not.toBe(attempts[1]);
    expect(new Set(completed.receipts).size).toBe(2);
    expect(await execute()).toEqual(completed);
    expect(attempts).toHaveLength(3);

    await saveDefinition(2);
    const result = await read();
    expect(result?.find((row) => row.id === pending.id)).toMatchObject({
      id: pending.id,
      status: 'completed',
      definitionRevision: 1,
      lastReceipt: completed.receipts.at(-1),
    });
    expect(result?.find((row) => row.id === old.id)).toMatchObject({
      id: old.id,
      status: 'versionChanged',
      definitionRevision: 1,
    });
    await expect(run(old.id, old.revision, 'execute')).rejects.toMatchObject({
      status: 409,
    });
    expect(remoteCount()).toBe(2);
    expect(attempts).toHaveLength(3);
    const { recoverCaseReviews } =
      await import('../../server/providers/crm/office-fall-recovery.js');
    expect(
      await recoverCaseReviews(
        db.query(),
        { ...s, relationshipId: 'foreign' },
        source,
        '1',
        actions,
        [],
      ),
    ).toBeUndefined();
  } finally {
    remote.close();
    for (const db of databases.splice(0)) await db.destroy();
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(['declined', 'counter', 'revoked', 'missing-original'] as const)(
  'F1/E1 · pauses a staged reminder for %s and keeps it paused after reopening SQLite',
  async (kind) => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { evidenceTarget } =
      await import('../../server/providers/crm/office-beleg-target.js');
    const dir = mkdtempSync(join(tmpdir(), 'office-fall-reply-'));
    const filename = join(dir, 'office.sqlite');
    let database: Awaited<ReturnType<typeof connect>> | undefined;
    try {
      const now = Date.now();
      const reference = {
        customer: scope.relationshipId,
        object: 'Preisliste',
        period: 'Testperiode',
        thread: 't',
        started: now - 7_200_000,
      };
      const plans: CasePlan[] = [
        {
          work,
          revision: 0,
          command: {
            kind: 'plan',
            reference,
            proof: 'msg',
            rule: {
              version: work.version,
              unit: 'hours',
              count: 1,
              zone: 'UTC',
              holidays: [],
            },
          },
        },
        {
          work,
          revision: 1,
          command: { kind: 'resume', replies: [], cancel: false },
        },
        {
          work,
          revision: 2,
          command: { kind: 'resume', replies: [], cancel: true },
        },
      ];
      const { db, d, actions } = await setup(plans, filename);
      database = db;
      const inspect = () => inspectCases(database!.query(), scope, actions);
      const choose = (token: string) =>
        database!.transaction(({ query }) =>
          selectCase(query, scope, actions, token),
        );
      const original = d.messages.find((m) => m.messageId === 'msg')!;
      if (kind === 'counter') {
        // A separate conversation cannot stop this wait.
        d.rows.push('other-thread');
        d.messages.push({
          ...original,
          messageId: 'other-thread',
          threadId: 'unrelated',
          at: now - 1000,
        });
        await publishEvidence(database.query(), d, 1);
      }
      const version = kind === 'counter' ? 2 : 1;
      await choose((await inspect()).caseView.choices[0].token);
      await choose((await inspect()).caseView.choices[0].token);
      const staged = await inspect();
      const reminder = staged.effects.find(
        (e) =>
          e.operation === 'task' &&
          (e.payload as { title?: string }).title ===
            'Wiedervorlage · Preisliste',
      )!;
      expect(reminder).toBeDefined();
      expect(
        await evidenceTarget.reload(database.query(), reminder),
      ).toBeDefined();
      const oldCancel = staged.caseView.choices.find(
        (c) => c.kind === 'resume',
      )!.token;

      if (kind === 'missing-original') {
        d.rows = d.rows.filter((id) => id !== original.messageId);
      } else {
        d.rows.push('incoming-reply');
        d.messages.push({
          ...original,
          messageId: 'incoming-reply',
          text: 'Synthetische Rückmeldung',
          at: now,
          direction: 'in',
        });
        // Keep the stale resume command to cover more than one proposal for
        // the same wait. The classification is supplied by the test source.
        d.casePlans!.push({
          work,
          revision: 2,
          command: {
            kind: 'resume',
            cancel: false,
            replies: [{ ...reference, at: now, kind }],
          },
        });
      }
      await publishEvidence(database.query(), d, version);
      await expect(choose(oldCancel)).rejects.toMatchObject({ status: 409 });
      expect(
        await evidenceTarget.reload(database.query(), reminder),
      ).toBeUndefined();
      const assertPaused = async (reason: 'reply' | 'source') => {
        const view = await inspect();
        expect(
          view.effects.some((e) => e.businessId === reminder.businessId),
        ).toBe(false);
        expect(view.caseView.recovery?.pauses).toEqual([
          { id: work.id, reason },
        ]);
        expect(view.caseView.status.every((s) => s.revision === 2)).toBe(true);
        expect(
          await database!
            .query()
            .selectFrom('officeEvidenceObjects')
            .select('id')
            .execute(),
        ).toEqual([]);
      };
      const reason = kind === 'missing-original' ? 'source' : 'reply';
      await assertPaused(reason);
      await db.destroy();
      databases.splice(databases.indexOf(db), 1);
      database = await connect(filename);
      await assertPaused(reason);

      // Later publication with the original evidence but without the reply
      // does not silently rearm the old staged effect.
      d.rows = [
        ...d.rows.filter(
          (id) => id !== 'incoming-reply' && id !== original.messageId,
        ),
        original.messageId,
      ];
      d.messages = d.messages.filter((m) => m.messageId !== 'incoming-reply');
      d.casePlans = plans.slice(0, 3);
      await publishEvidence(database.query(), d, version + 1);
      await assertPaused('source');
      const [cancel] = (await inspect()).caseView.choices;
      expect((await inspect()).caseView.choices).toHaveLength(1);
      expect(cancel.detail).toBe('Abbrechen');
      await expect(choose(cancel.token)).resolves.toMatchObject({
        revision: 3,
        output: { decision: 'stop' },
      });
      const stopped = await inspect();
      expect(
        stopped.effects.some((e) => e.businessId === reminder.businessId),
      ).toBe(false);
      expect(stopped.caseView.choices).toEqual([]);
      expect(stopped.caseView.status).toMatchObject([
        { decision: 'stop', revision: 3 },
      ]);
    } finally {
      if (database) {
        await database.destroy();
        databases.splice(databases.indexOf(database), 1);
      }
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

it('F1/E1 · leaves a counteroffer for manual review and refuses to confirm the previous slot', async () => {
  const plan: CasePlan = {
    work,
    revision: 0,
    command: {
      kind: 'answer',
      choice: 'a',
      request: 'sent',
      calendar: 'cal',
      accepted: true,
    },
  };
  const x = await setup([plan]);
  const old = await x.inspect();
  expect(
    old.effects.filter((effect) => effect.operation === 'reservation'),
  ).toHaveLength(2);
  const oldToken = old.caseView.choices[0].token;
  x.d.visits[0].response = {
    messageId: 'counteroffer',
    kind: 'counter',
    slotId: 'b',
  };
  const original = x.d.messages.find((m) => m.messageId === 'msg')!;
  x.d.messages.push({
    ...original,
    messageId: 'counteroffer',
    at: original.at + 1,
    text: 'Synthetischer Gegenvorschlag',
  });
  x.d.rows.push('counteroffer');
  await publishEvidence(x.q, x.d, 1);
  const pending = await x.inspect();
  expect(
    pending.effects.filter((effect) => effect.operation === 'reservation'),
  ).toEqual([]);
  expect(pending.caseView.choices).toEqual([]);
  expect(pending.caseView.recovery?.pauses).toEqual([
    { id: 'sent', reason: 'reply' },
  ]);
  await expect(
    selectCase(x.q, scope, x.actions, oldToken),
  ).rejects.toMatchObject({ status: 409 });

  x.d.rows = x.d.rows.filter((id) => id !== 'counteroffer');
  await publishEvidence(x.q, x.d, 2);
  const missing = await x.inspect();
  expect(
    missing.effects.filter((effect) => effect.operation === 'reservation'),
  ).toEqual([]);
  expect(missing.caseView.recovery?.pauses).toEqual([
    { id: 'sent', reason: 'source' },
  ]);
  expect(
    await x.q.selectFrom('officeEvidenceObjects').select('id').execute(),
  ).toEqual([]);
});

it('F1/E1 · an uncorrelated new inbound persists a manual review before any reminder is staged', async () => {
  const started = Date.now() - 3_600_000;
  const reference = {
    customer: scope.relationshipId,
    object: 'Preisliste',
    period: 'Testperiode',
    thread: 't',
    started,
  };
  const x = await setup([
    {
      work,
      revision: 0,
      command: {
        kind: 'plan',
        reference,
        proof: 'msg',
        rule: {
          unit: 'hours',
          count: 1,
          version: work.version,
          zone: 'UTC',
          holidays: [],
        },
      },
    },
    {
      work,
      revision: 1,
      command: { kind: 'resume', replies: [], cancel: false },
    },
    {
      work,
      revision: 2,
      command: { kind: 'resume', replies: [], cancel: true },
    },
  ]);
  await x.run(0);
  const proof = x.d.messages.find((item) => item.messageId === 'msg')!;
  x.d.messages.push({
    ...proof,
    messageId: 'without-thread',
    threadId: '',
    at: Date.now(),
    text: 'Synthetische Nachricht ohne eindeutigen Bezug',
  });
  x.d.rows.push('without-thread');
  await publishEvidence(x.q, x.d, 1);
  const review = await x.run(1);
  expect(review).toMatchObject({ revision: 2, output: { decision: 'wait' } });
  expect(review.output).toHaveProperty('reminderId', undefined);

  x.d.messages = x.d.messages.filter((m) => m.messageId !== 'without-thread');
  x.d.rows = x.d.rows.filter((id) => id !== 'without-thread');
  await publishEvidence(x.q, x.d, 2);
  const paused = await x.inspect();
  expect(paused.caseView.recovery?.pauses).toEqual([
    { id: work.id, reason: 'source' },
  ]);
  expect(paused.caseView.choices.map((choice) => choice.detail)).toEqual([
    'Abbrechen',
  ]);
  expect(paused.effects).not.toContainEqual(
    expect.objectContaining({
      payload: expect.objectContaining({ title: 'Wiedervorlage · Preisliste' }),
    }),
  );
});
