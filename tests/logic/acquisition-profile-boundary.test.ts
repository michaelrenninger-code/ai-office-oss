// @vitest-environment node
import { provisionSyntheticSeller } from './acquisition-owner.js';
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import { fixture } from './acquisition-fixture.js';
// The real migrator loads historical TS migrations with .js specifiers.
// Use the project's existing TS loader convention rather than editing history.
register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '1');
vi.stubEnv('OFFICE_ACQUISITION_MANDATE', 'synthetic');
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'test-auth-secret-at-least-32-characters',
      trustedOrigins: ['http://localhost'],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: 'localhost',
          port: 465,
          secure: true,
          auth: { user: 'test@example.test', pass: 'test-password' },
          from: 'test@example.test',
        },
      },
    },
  },
});

import { profileDraft } from './helpers/coding06-mail-context.js';
test('Company membership, contact evidence and project selection stay profile-bound after rename, revocation and employer change', async ({
  testApp,
  connection,
}) => {
  const u = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await provisionSyntheticSeller(u);
  const base = '/workspace/acquisition',
    url = base + '/projects';
  async function request(
    path: string,
    body?: unknown,
    expected = 200,
    key = Date.now() + '.' + randomUUID(),
  ) {
    const r = await u.fetch(
      path,
      body
        ? {
            method: 'POST',
            headers: {
              Origin: 'http://localhost',
              'content-type': 'application/json',
              'Idempotency-Key': key,
            },
            body: JSON.stringify(body),
          }
        : {},
    );
    const data = await r.json();
    expect(r.status).toBe(expected);
    return data.data;
  }

  const bundle = fixture('metal');
  bundle.companies[0].facts[0].contactExternalId = 'Pmetal';
  const token = (await request(base + '/import', { action: 'preview', bundle }))
    .token;
  await request(base + '/import', {
    action: 'commit',
    bundle,
    confirmation: token,
  });
  const q = connection.query;
  const m = await q
    .selectFrom('officeAcqMandates')
    .select('id')
    .executeTakeFirstOrThrow();
  type Firma = { id: string; contacts: { id: string }[] };
  const rows: Firma[] = (await request(base + '?mandate=synthetic')).rows;
  expect(rows).toHaveLength(2);
  const a = rows.find((r) => r.contacts.length)!;
  const b = rows.find((r) => !r.contacts.length)!;
  const cid = a.contacts[0].id;
  const task = await request(
    '/tasks',
    { name: 'Firm Rückfrage', companyId: a.id, dueAt: '2026-12-29T10:00:00Z' },
    201,
  );
  const deal = await request(
    '/opportunities?followUp=false',
    { name: 'Firm Bedarf', companyId: b.id, amount: 10, currency: 'EUR' },
    201,
  );
  const lead = await request(
    '/leads?followUp=false',
    { name: 'Firm Unassigned' },
    201,
  );

  const demometal = randomUUID(),
    np = randomUUID(),
    personal = randomUUID();
  const demometalProfile = {
    ...profileDraft('one', 'DEMOMETAL'),
    id: demometal,
    scope: m.id,
    companies: [a.id],
    contacts: [cid],
    tasks: [task.id],
  };
  const npProfile = {
    ...profileDraft('two', 'DEMOPOLY'),
    id: np,
    scope: m.id,
    companies: [b.id],
    contacts: [],
  };
  const home = {
    ...profileDraft('three', 'Privat', true),
    draft: false,
    id: personal,
    scope: m.id,
  };
  for (const config of [demometalProfile, npProfile, home]) {
    await q
      .insertInto('officeProfileBindings')
      .values({
        id: config.id,
        scope: m.id,
        ownerId: u.user.id,
        revision: 1,
        config: JSON.stringify(config),
      })
      .execute();
    if (config.id === demometal) {
      const initial = await request(url + '?picker=1');
      expect(initial.profiles).toMatchObject([{ id: demometal, profileOnly: true }]);
      expect(
        (await request(base + '?profileId=' + demometal)).rows.map(
          (r: Firma) => r.id,
        ),
      ).toEqual([a.id]);
      expect(
        await request(base + '?profileId=' + demometal + '&companyId=' + b.id),
      ).toEqual([]);
    }
  }
  async function crm(path: string, profile?: string, status = 200) {
    const response = await u.fetch(path, {
      headers: profile ? { 'X-Office-Profile': profile } : {},
    });
    expect([path, response.status]).toEqual([path, status]);
    return (await response.json()).data;
  }
  const recent = '/workspace/recentEdits';
  expect(await crm(recent)).toEqual([]);
  const recentIds = async (profile: string) =>
    (await crm(recent, profile)).map((r: Firma) => r.id);
  expect(await recentIds(demometal)).toContain(a.id);
  expect(await recentIds(demometal)).not.toContain(b.id);
  expect(await recentIds(np)).toContain(b.id);
  expect(await recentIds(np)).not.toContain(a.id);
  await crm(recent, personal, 403);
  for (const scope of ['team', 'mine']) {
    const path = '/dashboard?scope=' + scope;
    expect((await crm(path, demometal)).overall.companies).toBe(1);
    expect((await crm(path, np)).overall.companies).toBe(1);
    expect((await crm(path)).overall.companies).toBe(0);
    await crm(path, personal, 403);
  }
  expect(await crm('/companies')).toEqual([]);
  expect(await crm('/leads', demometal)).toEqual([]);
  await crm('/leads/' + lead.id, demometal, 404);
  expect((await crm('/tasks', demometal)).map((r: Firma) => r.id)).toEqual([
    task.id,
  ]);
  expect((await crm('/tasks/' + task.id, demometal)).record.id).toBe(task.id);
  await crm('/tasks/' + task.id, np, 404);
  expect(await crm('/tasks', np)).toEqual([]);
  expect((await crm('/opportunities', np)).map((r: Firma) => r.id)).toEqual([
    deal.id,
  ]);
  expect((await crm('/opportunities/' + deal.id, np)).record.id).toBe(deal.id);
  await crm('/opportunities/' + deal.id, demometal, 404);
  expect(await crm('/opportunities', demometal)).toEqual([]);
  expect(
    (await crm('/workspace')).recordProfiles.map((r: Firma) => r.id).sort(),
  ).toEqual([demometal, np].sort());
  expect((await crm('/companies', demometal)).map((r: Firma) => r.id)).toEqual([
    a.id,
  ]);
  expect((await crm('/companies', np)).map((r: Firma) => r.id)).toEqual([b.id]);
  expect((await crm('/contacts', demometal)).map((r: Firma) => r.id)).toEqual([cid]);
  expect(await crm('/contacts', np)).toEqual([]);
  await crm('/companies/' + a.id, np, 404);
  await crm('/contacts/' + cid, np, 404);
  await crm('/companies', personal, 403);
  await crm('/companies', randomUUID(), 403);
  const own = await crm('/companies/' + a.id, demometal);
  expect(own.record.id).toBe(a.id);
  expect(own.related.contacts.map((r: Firma) => r.id)).toEqual([cid]);
  const hits = await crm('/search?q=Firm', demometal);
  expect(JSON.stringify(hits)).toContain(a.id);
  expect(JSON.stringify(hits)).not.toContain(b.id);
  expect(JSON.stringify(hits)).not.toContain(lead.id);
  expect(JSON.stringify(hits)).not.toContain(deal.id);
  expect(JSON.stringify(hits)).toContain(task.id);
  const options = async (id: string) =>
    (await request(url + '?profileId=' + id)).options;
  for (const suffix of ['', '?mandate=synthetic', '?profileId=' + personal]) {
    expect(await request(base + suffix)).toMatchObject({
      rows: [],
      mandates: [],
      opportunities: [],
      nativeInventory: false,
    });
  }
  expect(await request(base + '?mandate=synthetic&timeline=1')).toEqual([]);
  expect(await request(base + '?mandate=synthetic&companyId=' + a.id)).toEqual(
    [],
  );
  for (const profileId of [undefined, demometal, np, personal]) {
    await request(
      '/officeCampaigns/workspace',
      { type: 'contacts', search: '', page: 1, profileId },
      403,
    );
  }
  const byProfile = (id: string) => base + '?profileId=' + id;
  for (const id of [demometal, np]) {
    expect((await request(byProfile(id))).rows).toEqual([]);
  }
  expect(await request(url + '?picker=1')).toMatchObject({
    profileRequired: true,
    profiles: [],
    projects: [],
  });
  await request(byProfile(np) + '&mandate=alien', undefined, 403);
  expect(await request(byProfile(np) + '&companyId=' + a.id)).toEqual([]);
  expect(await request(byProfile(demometal) + '&timeline=1')).toEqual([]);
  const h = await options(demometal);
  expect(h.contacts).toEqual([expect.objectContaining({ id: cid })]);
  expect(h.events).toHaveLength(1);
  expect(h.sources).toHaveLength(1);
  for (const id of [np, personal]) {
    expect(await options(id)).toMatchObject({
      contacts: [],
      events: [],
      sources: [],
    });
  }

  const processFor = (
    principal: string,
    source: 'companies' | 'events',
    offer: string,
    criteria: string[],
  ) => ({
    principal,
    offer,
    territory: 'DACH',
    roles: 'Einkauf und Technik',
    limits: 'Nur interne Prüfung. Keine Kontaktaufnahme.',
    knowledge: [
      {
        name: 'Anwendung',
        content: offer,
        source: 'Synthetische Leistungsbeschreibung',
        validUntil: '',
        active: true,
      },
    ],
    skills: [
      {
        name: 'Belege',
        instruction: criteria.map((c) => 'Prüfe: ' + c).join('\n'),
        active: true,
      },
    ],
    steps: [
      {
        name: 'Potenzial',
        kind: 'workflow',
        skill: 'Belege',
        active: true,
        source,
        target: 'assessment',
        trigger: 'manual',
      },
      {
        name: 'Bestandsprüfung',
        kind: 'automation',
        after: 'Potenzial',
        skill: 'Belege',
        active: true,
        source,
        target: 'taskProposal',
        trigger: 'onReview',
      },
      {
        name: 'Interne Abstimmung',
        kind: 'workflow',
        skill: 'Belege',
        active: true,
        source,
        target: 'replyBrief',
        trigger: 'manual',
      },
    ],
  });
  const assessment = async (
    profileId: string,
    projectId: string,
    expected: string,
    foreign: string,
  ) => {
    const ref = { profileId, projectId, revision: 1, step: 'Potenzial' };
    const run = url + '/run';
    const list = await request(run, { ...ref, action: 'list' });
    expect(list.total).toBe(1);
    const record = list.records[0].id;
    const review = await request(run, { ...ref, record, action: 'preview' });
    expect(review.result[0].questions).toContain(expected + ' · Beleg fehlt');
    expect(JSON.stringify(review.result)).not.toContain(foreign);
    expect(review.result[1].target).toBe('taskProposal');
    const prep = await request(run, {
      ...ref,
      record,
      step: 'Interne Abstimmung',
      action: 'preview',
    });
    expect(prep.result[0].target).toBe('replyBrief');
    return record;
  };
  const input = {
    profileId: demometal,
    action: 'activate',
    via: 'editor',
    revision: 0,
    definition: {
      name: 'Prüfung',
      process: processFor('DEMOMETAL', 'events', 'Drehteile und Pressteile', [
        'Drehteile',
        'Pressteile',
      ]),
      goal: '',
      description: '',
      filter: { industry: '', country: '', search: '' },
      contacts: [cid],
      events: [h.events[0].id],
      sources: [h.sources[0].id],
    },
  };
  await request(url, { ...input, profileId: np, via: 'developer' }, 403);
  const preview = await request(url, input);
  const project = (
    await request(url, { ...input, confirmation: preview.token })
  ).id;
  const demometalRecord = await assessment(
    demometal,
    project,
    'Drehteile',
    'PET-Verarbeitung',
  );
  const address = base + '?projectId=' + project + '&profileId=' + demometal;
  const picker = url + '?picker=1';
  const summary = await request(picker + '&projectId=' + project);
  expect(summary.profiles).toEqual([expect.objectContaining({ id: demometal })]);
  expect((await request(byProfile(np))).rows).toEqual([]);
  expect(summary.projects).toEqual([
    expect.objectContaining({ id: project, profileId: demometal }),
  ]);
  expect(summary.projects[0]).not.toHaveProperty('definition');
  expect(summary.projects[0]).not.toHaveProperty('history');
  expect(summary).not.toHaveProperty('options');
  for (const suffix of [
    '',
    '&profileId=' + personal,
    '&profileId=' + np,
    '&projectId=' + project + '&profileId=' + np,
    '&profileId=' + randomUUID(),
    '&projectId=' + randomUUID(),
  ]) {
    expect((await request(picker + suffix)).projects).toEqual([]);
  }
  expect((await request(address)).rows).toHaveLength(1);
  expect(await request(address + '&timeline=1')).toHaveLength(1);
  expect(await request(byProfile(demometal))).toEqual(await request(address));
  const assign = async (config: typeof demometalProfile) => {
    await q
      .updateTable('officeProfileBindings')
      .set({ config: JSON.stringify(config) })
      .where('id', '=', demometal)
      .execute();
  };
  await assign({
    ...demometalProfile,
    name: 'Zulieferung',
    labels: demometalProfile.labels.map((x) => ({ ...x, name: 'Kontaktperson' })),
  });
  expect((await request(address)).rows).toHaveLength(1);
  await assign({ ...demometalProfile, contacts: [] });
  expect(await crm('/contacts', demometal)).toEqual([]);
  await crm('/contacts/' + cid, demometal, 404);
  expect((await crm('/companies/' + a.id, demometal)).related.contacts).toEqual([]);
  expect((await request(address)).rows).toEqual([]);
  expect(await request(address + '&timeline=1')).toEqual([]);
  expect(await request(address + '&companyId=' + a.id)).toEqual([]);
  await assign({ ...demometalProfile, companies: [a.id, b.id] });
  for (const id of [demometal, np]) {
    const shared = await crm('/companies/' + b.id, id);
    expect(shared.history).toEqual([]);
    expect(shared.related.opportunities).toEqual([]);
    expect(await crm('/companies/' + b.id + '/mail', id)).toEqual([]);
    await crm('/opportunities/' + deal.id, id, 404);
  }
  await q
    .updateTable('crmContacts')
    .set({ companyId: b.id })
    .where('id', '=', cid)
    .execute();
  expect(await options(demometal)).toMatchObject({
    contacts: [],
    events: [],
    sources: [],
  });
  expect((await request(address)).rows).toEqual([]);
  expect(await request(address + '&timeline=1')).toEqual([]);
  expect(await options(np)).toMatchObject({
    contacts: [],
    events: [],
    sources: [],
  });

  // The same work profile can opt in later, with its own explicitly
  // marked company and no implicit grant for its contacts or events.
  const activate = {
    ...input,
    via: 'developer',
    profileId: np,
    definition: {
      name: 'Kundenentwicklung',
      process: processFor('DEMOPOLY', 'companies', 'PET-Granulat', [
        'PET-Verarbeitung',
        'Anwendung',
        'Bearbeitungsstand',
      ]),
      goal: '',
      description: '',
      filter: { industry: '', country: '', search: '' },
      companies: [b.id],
    },
  };
  const proposal = await request(url, activate);
  const current = await request(url, {
    ...activate,
    confirmation: proposal.token,
  });
  await assessment(np, current.id, 'PET-Verarbeitung', 'Drehteile');
  await request(
    url + '/run',
    {
      profileId: np,
      projectId: current.id,
      revision: 1,
      step: 'Potenzial',
      action: 'preview',
      record: demometalRecord,
    },
    403,
  );
  expect(
    (await request(picker)).profiles.map((p: { id: string }) => p.id).sort(),
  ).toEqual([demometal, np].sort());
  expect((await request(byProfile(np))).rows).toMatchObject([
    { id: b.id, contacts: [] },
  ]);
  expect(await request(byProfile(np) + '&timeline=1')).toEqual([]);
  expect(await request(byProfile(np) + '&companyId=' + a.id)).toEqual([]);
});
