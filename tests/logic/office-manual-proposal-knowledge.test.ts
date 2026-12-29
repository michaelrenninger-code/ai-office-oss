import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { proposalServices } from '../../server/routes/office-manual.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { knowledgeToken } from '@nocobase/app-plugin-knowledge/server/tokens';
import { createKnowledge } from '@nocobase/app-plugin-knowledge/server';
import { createTestDatabase } from '@nocobase/app-testing/server';
import { createMigrator, type Row } from '@nocobase/db';
import { ServiceContainer } from '@nocobase/service-provider';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import acquisition from '../../database/main/migrations/202612240001_office_acquisition.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import type { CrmService } from '../../server/providers/crm/service.js';
import { readOfficeCost } from '../../server/providers/crm/office-cost-reservation.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import {
  knowledgeBindingId,
  knowledgeDefinitionDigest,
} from '../../server/providers/crm/office-knowledge-bindings.js';
import { officeKnowledgeSpace } from '../../server/providers/crm/office-knowledge-sources.js';
import { sheet } from '../../server/providers/crm/office-knowledge.js';
import {
  manualRequest,
  officeManualContext,
} from '../../server/providers/crm/office-manual-context.js';
import { proposalKnowledgeLinkId } from '../../server/providers/crm/office-manual-proposal-knowledge.js';
import {
  manualProposalRequest,
  officeManualProposal,
  previewCompanyProposal,
  readManualCharge,
} from '../../server/providers/crm/office-manual-proposal.js';
import { recordActivation } from '../../server/providers/crm/office-modul-activation.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { fakeModel } from '../setup/model-fake.js';

afterEach(() => vi.unstubAllEnvs());

async function fixture() {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  vi.stubEnv('OFFICE_KNOWLEDGE_BINDINGS_FILE', undefined);
  const store = await createTestDatabase();
  onTestFinished(() => store.destroy());
  const db = store.database;
  const personId = randomUUID(),
    profileId = randomUUID();
  const mandateId = 'a'.repeat(64);
  const builder = db.builder();
  for (const migration of [
    bindingSchema,
    versions,
    profiles,
    states,
    ledger,
    acquisition,
  ])
    await migration.up({ builder } as never);
  for (const [table, fields] of Object.entries({
    user: ['id', 'disabledAt', 'deletedAt', 'updatedAt'],
    authorizationPermissionSetAssignments: [
      'id',
      'subjectId',
      'subjectType',
      'permissionSetKey',
    ],
    authorizationPermissionSets: ['key', 'revision'],
    userPreferences: ['id', 'userId', 'key', 'value', 'updatedAt'],
    crmCompanies: ['id', 'name', 'ownerId', 'updatedAt'],
  })) {
    await builder.createCollection(table, (collection) => {
      for (const field of fields) collection.string(field);
    });
  }

  await builder.createCollection('crmSettings', (collection) => {
    collection.string('id', { length: 64 });
    collection.primary('id');
    collection.json('value');
    collection.string('updatedAt');
  });

  const q = db.query();
  const insert = (table: string, value: Row) =>
    q.insertInto(table).values(value).execute();
  const at = new Date().toISOString();
  const companyId = randomUUID();
  await insert('user', { id: personId });
  await insert('authorizationPermissionSets', { key: 'root', revision: '1' });
  await insert('authorizationPermissionSetAssignments', {
    id: randomUUID(),
    subjectId: personId,
    subjectType: 'user',
    permissionSetKey: 'root',
  });
  await insert('officeAcqMandates', {
    id: mandateId,
    slug: 'synthetic',
    ownerId: personId,
    label: 'Synthetic',
    programIndustries: '[]',
  });
  await insert('crmCompanies', {
    id: companyId,
    name: 'Synthetic',
    ownerId: personId,
    updatedAt: at,
  });
  await insert('officeAcqMembers', {
    id: randomUUID(),
    companyId,
    mandateId,
    externalId: companyId,
    industry: 'X',
  });
  await insert('officeProfileData', {
    ownerId: personId,
    profileId,
    revision: 1,
    model: JSON.stringify({
      info: { name: 'Synthetic', kind: 0, private: false },
      tables: [],
      receipts: [],
    }),
  });
  await insert('userPreferences', {
    userId: personId,
    key: 'office.r14.' + profileId + '.5.0',
    updatedAt: at,
    value: JSON.stringify({
      'Rolle der Testperson': 'Leser',
      'Aktionen je Profil': 'Tabelle lesen, Wissen, Anhänge',
    }),
  });
  const actor = {
    id: personId,
    locale: 'en-US',
    scope: {
      identity: { principal: { type: 'user', id: personId } },
      can: async () => true,
      authorize: async () => ({
        effect: 'conditional',
        conditions: {
          type: 'database',
          scope: true,
          fields: ['id', 'name', 'updatedAt'],
        },
      }),
    },
  } as unknown as Actor;

  await createMigrator({
    database: db,
    directory: join(
      dirname(
        createRequire(import.meta.url).resolve(
          '@nocobase/app-plugin-knowledge/package.json',
        ),
      ),
      'dist/database/migrations',
    ),
  }).latest();
  const admin = { userId: randomUUID() };
  const space = officeKnowledgeSpace(
    { companyId, profileId, mandateId },
    'profile',
  );
  const native = createKnowledge({
    database: db,
    newId: randomUUID,
    access: {
      space: (candidate) =>
        candidate.scope === space.scope && candidate.scopeId === space.scopeId
          ? candidate
          : null,
      inherits: () => [],
      forReader: (reader) => ({
        access: async () => {
          const manage = reader.userId === admin.userId;
          return {
            read: manage || reader.userId === personId,
            propose: manage,
            edit: manage,
            manage,
          };
        },
      }),
      title: async () => null,
      names: async () => new Map(),
    },
  });
  const article = await native.docs.create(admin, {
    ...space,
    title: 'Synthetic agreement',
    content: 'office-fact:amount:quantity=197',
  });
  const service = {
    database: db,
    async get(current: Actor, entity: string, id: string) {
      if (current.id !== personId || entity !== 'companies')
        throw new Error('Unexpected knowledge subject');
      return q
        .selectFrom('crmCompanies')
        .select(['name', 'updatedAt'])
        .where('id', '=', id)
        .where('ownerId', '=', current.id)
        .executeTakeFirstOrThrow();
    },
  } as unknown as CrmService;
  const services = new ServiceContainer();
  services.instance(crmToken, service);
  expect(proposalServices(services, false)).toBeUndefined();
  expect(proposalServices(services, true)?.reader).toBeUndefined();
  services.instance(knowledgeToken, native);
  const ports = proposalServices(services, true)!;
  const flowId = randomUUID();
  const save = async (id: string, rawDefinition: unknown) => {
    const definition = flowDefinition.parse(rawDefinition);
    const flowId = id;

    const version = { flowId, ownerId: personId, revision: 1 };
    await insert('officeFlowVersions', {
      ...version,
      id: randomUUID(),
      definition: JSON.stringify(definition),
      savedAt: at,
    });
    await insert('officeFlowStates', {
      ...version,
      sequence: 1,
      state: 'active',
      changedAt: at,
    });
    await recordActivation(
      q,
      personId,
      { flowId, profileId, revision: 1, sequence: 1 },
      {
        ok: true,
        foreign: true,
        ambiguous: true,
        duplicate: true,
        empty: true,
        revoked: true,
      } as never,
      [],
      definition,
    );
    return definition;
  };
  await save(flowId, {
    name: 'Synthetic review',
    profileId,
    profileName: 'Synthetic',
    instructions: 'Summarize',
    goals: ['O1'],
    start: 'manual',
    kind: 'automation',
    event: '',
    mapping: [],
    sourceSettings: {
      akLabel: '',
      akView: '9',
      akChat: true,
      origin: 'Tabelle',
      view: 'Auswahl',
      depth: 1,
      secondary: false,
      readTables: ['crm:crmCompanies'],
      parts: [],
      before: '',
      after: '',
      time: '09:00',
      repeat: 'Einmalig',
      wait: 1,
      conditions: [],
      logic: 'Alle',
      filter: '',
      except: '',
    },
  });

  const request = manualRequest.parse({
    flowId,
    profileId,
    revision: 1,
    sequence: 1,
    start: 'manual',
    startView: 9,
    context: { entity: 'companies', id: companyId },
    goals: ['O1'],
    fields: ['name'],
    selection: { mode: 'marked', ids: [companyId] },
    payload: 'Summarize the company',
    operationId: randomUUID(),
  });
  const { receipt } = await officeManualContext(db, actor, {
    action: 'start',
    request,
  });
  const command = manualProposalRequest.parse({
    action: 'propose',
    request,
    runId: receipt.runId,
    expectedRevision: receipt.revision,
  });
  const identity = {
    personId,
    mandateId,
    profileId,
    runId: receipt.runId,
    operationId: receipt.runId,
  };
  const sourceFlowId = randomUUID();
  const step = {
    id: randomUUID(),
    type: 'Agent',
    agent: 'Read',
    pdf: true,
    action: 'Lesen',
    scope: ['Anhang'],
    instruction: 'Read',
    model: 'Lokal',
    rule: 'Eindeutiger Treffer',
    yes: 'Weiter',
    no: 'Stopp',
    many: 'Stopp',
    days: 1,
    stop: 'Nie',
    after: 'Weiter',
  };
  for (const [suffix, data] of Object.entries({
    sample: { edition: '1' },
    '1.0.a': {
      Name: 'Read',
      Werkzeuge: 'PDF',
      Wissen: 'Profilwissen',
      Aktionen: 'lesen',
      Modell: 'Lokal',
    },
  })) {
    await insert('userPreferences', {
      id: randomUUID(),
      userId: personId,
      key: 'office.r14.' + profileId + '.' + suffix,
      value: JSON.stringify(data),
      updatedAt: at,
    });
  }
  const definition = flowDefinition.parse({
    name: 'Source review',
    profileId,
    profileName: 'Synthetic',
    kind: 'workflow',
    start: 'manual',
    event: '',
    instructions: 'Read',
    steps: [
      step,
      { ...step, id: randomUUID(), type: 'Zielaktion', pdf: false },
    ],
    goals: ['O1'],
    mapping: [],
  });
  const knowledge = await sheet(db, actor, definition, false);
  if (!knowledge) throw new Error('No approved source sheet');
  const source = await save(sourceFlowId, {
    ...definition,
    knowledgeStamp: knowledge.stamp,
  });
  const bindingId = knowledgeBindingId(personId, sourceFlowId, 1);
  const binding = {
    version: 1,
    activationSequence: 1,
    definitionDigest: knowledgeDefinitionDigest(source),
    plan: {
      ownerId: personId,
      profileId,
      mandateId,
      companyId,
      flowId: sourceFlowId,
      revision: 1,
      stepId: step.id,
      required: [],
      sources: [
        {
          fact: 'amount',
          field: 'quantity',
          scope: 'profile',
          revision: article.version,
          documentId: article.id,
          digest: article.contentHash,
        },
      ],
    },
  };
  const write = (id: string, value: unknown) =>
    insert('crmSettings', { id, value: JSON.stringify(value), updatedAt: at });
  const update = (id: string, value: unknown) =>
    q
      .updateTable('crmSettings')
      .set({ value: JSON.stringify(value), updatedAt: randomUUID() })
      .where('id', '=', id)
      .execute();
  await write(bindingId, binding);
  const linkId = proposalKnowledgeLinkId({
    ownerId: personId,
    companyId,
    flowId,
    revision: 1,
  });
  const link = {
    version: 1,
    profileId,
    mandateId,
    proposalSequence: 1,
    sourceFlowId,
    sourceRevision: 1,
  };
  const price = {
    modelId: 'test/test-model',
    version: 'v1',
    input: '2',
    output: '5',
    tools: '0',
  };
  await write(modelAuthorizationId(identity), {
    enabled: true,
    personId,
    mandateId,
    profileId,
    price,
    maximum: { input: 4000, output: 800 },
    limits: {
      day: '30000',
      mandate: '30000',
      profile: '30000',
      person: '30000',
      run: '30000',
    },
    timeoutMs: 2000,
  });

  const policyId = officeModelPolicyId('editor');
  const policy = (documents: boolean) => ({
    version: 1,
    primary: price.modelId,
    fallbacks: [],
    regions: ['test'],
    grants: [
      {
        key: price.modelId,
        provider: 'test',
        region: 'test',
        contexts: ['manual'],
        dataTypes: documents ? ['crm', 'text', 'document'] : ['crm', 'text'],
        tools: [],
      },
    ],
  });
  await write(policyId, policy(true));
  const resolve = async () => actor;
  const signal = () => new AbortController().signal;
  const withKnowledge = { ...command, includeKnowledge: true as const };
  const container = new ServiceContainer();
  let onAnswer: (() => Promise<void>) | undefined;
  let simulatedReply = '';
  const model = fakeModel(container, async (prompt) => {
    await onAnswer?.();
    return prompt.includes('"value":197') ? simulatedReply : 'CRM only';
  });
  const agents = container.resolve(agentsToken);
  return {
    ...model,
    simulate: (
      source: {
        version: string;
        evidence: { field: string; digest: string; value: string | number }[];
      },
      patch: Record<string, unknown> = {},
    ) => {
      const { field, digest, value } = source.evidence[0];
      simulatedReply = JSON.stringify({
        version: source.version,
        citations: [{ index: 0, field, digest, value, ...patch }],
      });
    },
    command,
    withKnowledge,
    confirm: (reviewId?: string, input: typeof command = withKnowledge) =>
      officeManualProposal(
        db,
        agents,
        resolve,
        input,
        signal(),
        reviewId,
        ports,
      ),
    preview: (
      input: typeof command = withKnowledge,
      services: typeof ports | null = ports,
    ) =>
      previewCompanyProposal(
        db,
        resolve,
        input,
        signal(),
        services ?? undefined,
      ),
    charge: () => readOfficeCost(db, identity),
    readCharge: () => readManualCharge(db, resolve, withKnowledge, signal()),
    link: () => write(linkId, link),
    changeLink: (change: Partial<typeof link>) =>
      update(linkId, { ...link, ...change }),
    changeCompany: (companyId: string) =>
      update(bindingId, { ...binding, plan: { ...binding.plan, companyId } }),
    setDocumentPolicy: (allowed: boolean) => update(policyId, policy(allowed)),
    switchIndex: () =>
      q
        .updateTable('kbIndexingSettings')
        .set({ activeGenerationId: randomUUID() })
        .where('id', '=', 'global')
        .execute(),
    removeBinding: () =>
      q.deleteFrom('crmSettings').where('id', '=', bindingId).execute(),
    restoreBinding: () =>
      insert('crmSettings', {
        id: bindingId,
        value: JSON.stringify(binding),
        updatedAt: new Date().toISOString(),
      }),
    revoke: () =>
      native.permissions.replace(admin, article.id, {
        mode: 'custom',
        entries: [],
      }),
    onAnswer: (callback: () => Promise<void>) => {
      onAnswer = callback;
    },
  };
}

it('R21-W6.1 requires explicit selection and a fresh displayed review before sharing the bound evidence', async () => {
  const f = await fixture();
  expect(await f.preview()).toBeNull();
  expect(await f.confirm()).toEqual({ status: 'blocked' });
  await f.link();
  expect(await f.preview(f.withKnowledge, null)).toBeNull();
  const plain = await f.preview(f.command);
  expect(plain?.knowledge).toBeUndefined();
  expect(plain?.name).toBe('Synthetic');
  const reviewed = await f.preview();
  expect(reviewed).toMatchObject({
    ceiling: '12000',
    knowledge: { evidence: [{ fact: 'amount', scope: 'profile', value: 197 }] },
  });
  expect(reviewed?.reviewId).not.toBe(plain?.reviewId);
  expect(await f.confirm(plain?.reviewId)).toEqual({ status: 'blocked' });
  expect(await f.confirm()).toEqual({ status: 'blocked' });
  expect(await f.charge()).toBeUndefined();
  expect(f.prompts).toEqual([]);

  f.simulate(reviewed!.knowledge!);
  expect(await f.confirm(reviewed?.reviewId)).toMatchObject({
    status: 'ready',
    text: expect.stringContaining('amount · quantity · 197 · '),
    receipt: { charged: '7' },
  });
  expect(f.prompts).toHaveLength(1);
  expect(JSON.parse(f.prompts[0])).toMatchObject({
    documents: reviewed?.knowledge?.evidence,
  });
  await f.revoke();
  expect(await f.confirm(reviewed?.reviewId)).toEqual({ status: 'blocked' });
  expect(await f.readCharge()).toMatchObject({
    status: 'settled',
    charged: '7',
  });
  expect(f.prompts).toHaveLength(1);
});

it('R21-W6.1 rejects another company, profile, mandate, or destination without widening the CRM-only turn', async () => {
  const f = await fixture();
  await f.link();
  const reviewed = await f.preview();
  expect(reviewed?.knowledge?.evidence).toHaveLength(1);
  for (const change of [
    { profileId: randomUUID() },
    { mandateId: 'b'.repeat(64) },
    { proposalSequence: 2 },
  ]) {
    await f.changeLink(change);
    expect(await f.preview()).toBeNull();
    expect(await f.confirm(reviewed?.reviewId)).toEqual({ status: 'blocked' });
  }
  await f.changeLink({});
  await f.setDocumentPolicy(false);
  expect(await f.preview()).toBeNull();
  expect(await f.confirm(reviewed?.reviewId)).toEqual({ status: 'blocked' });
  await f.setDocumentPolicy(true);
  await f.changeCompany(randomUUID());
  expect(await f.preview()).toBeNull();
  expect(await f.confirm(reviewed?.reviewId)).toEqual({ status: 'blocked' });
  expect(f.prompts).toEqual([]);
  expect(await f.charge()).toBeUndefined();

  const plain = await f.preview(f.command);
  expect(await f.confirm(plain?.reviewId, f.command)).toMatchObject({
    status: 'ready',
    text: 'CRM only',
  });
  expect(f.prompts).toHaveLength(1);
  expect(JSON.parse(f.prompts[0])).toMatchObject({ documents: [] });
});

it('R21-W6.1 withholds a reply when the displayed source is revoked during the request', async () => {
  const f = await fixture();
  await f.link();
  const reviewed = await f.preview();
  expect(reviewed?.knowledge?.evidence).toHaveLength(1);
  f.simulate(reviewed!.knowledge!);
  f.onAnswer(async () => {
    await f.revoke();
  });
  expect(await f.confirm(reviewed?.reviewId)).toEqual({ status: 'blocked' });
  expect(await f.charge()).toMatchObject({ status: 'settled', charged: '7' });
  expect(f.prompts).toHaveLength(1);
});

it('R25-W6.1 revalidates the confirmed company and exact source version before and after the cost receipt without another model call', async () => {
  const f = await fixture();
  await f.link();
  const review = await f.preview();
  if (!review?.knowledge) throw new Error('Expected the authorized preview');
  expect(review.knowledge.subject).toEqual({
    companyId: f.command.request.context.id,
    profileId: f.command.request.profileId,
    flowId: f.command.request.flowId,
    revision: f.command.request.revision,
    sequence: f.command.request.sequence,
  });
  const recheck = {
    ...f.withKnowledge,
    revalidateKnowledgeReview: review.reviewId,
  };
  expect(await f.preview(recheck)).toEqual(review);
  expect(
    await f.preview({ ...recheck, revalidateKnowledgeReview: '0'.repeat(64) }),
  ).toBeNull();
  expect(await f.confirm(review.reviewId, recheck)).toEqual({
    status: 'blocked',
  });
  expect(await f.charge()).toBeUndefined();
  expect(f.prompts).toEqual([]);

  f.simulate(review.knowledge);
  expect(await f.confirm(review.reviewId)).toMatchObject({
    status: 'ready',
    text: expect.stringContaining('amount · quantity · 197 · '),
  });
  expect(await f.preview()).toBeNull();
  expect(await f.preview(recheck)).toEqual(review);
  await f.revoke();
  expect(await f.preview(recheck)).toBeNull();
  expect(await f.readCharge()).toMatchObject({
    status: 'settled',
    charged: '7',
  });
  expect(f.prompts).toHaveLength(1);
});

it('requires a new company confirmation after an index switch or binding withdrawal', async () => {
  const f = await fixture();
  await f.link();
  await f.switchIndex();
  const before = await f.preview();
  if (!before?.knowledge) throw new Error('Expected the authorized preview');

  await f.switchIndex();
  expect(await f.confirm(before.reviewId)).toEqual({ status: 'blocked' });
  const after = await f.preview();
  if (!after?.knowledge) throw new Error('Expected a fresh preview');
  expect(after.reviewId).not.toBe(before.reviewId);
  expect(after.knowledge.evidence).toEqual(before.knowledge.evidence);

  await f.removeBinding();
  expect(await f.preview()).toBeNull();
  expect(await f.confirm(after.reviewId)).toEqual({ status: 'blocked' });
  await f.restoreBinding();
  const restored = await f.preview();
  expect(restored?.knowledge?.evidence).toEqual(after.knowledge.evidence);
  expect(restored?.reviewId).not.toBe(after.reviewId);
  expect(await f.confirm(after.reviewId)).toEqual({ status: 'blocked' });

  await f.revoke();
  expect(await f.preview()).toBeNull();
  expect(await f.confirm(restored?.reviewId)).toEqual({ status: 'blocked' });
  expect(f.prompts).toEqual([]);
  expect(await f.charge()).toBeUndefined();
});

it('R09 Simulation rejects an invented citation after metering without showing the answer or retrying', async () => {
  const f = await fixture();
  await f.link();
  const review = await f.preview();
  if (!review?.knowledge) throw Error('Missing source');
  f.simulate(review.knowledge, { value: 198 });
  expect(await f.confirm(review.reviewId)).toEqual({ status: 'blocked' });
  expect(f.prompts).toHaveLength(1);
  expect(await f.readCharge()).toMatchObject({
    status: 'settled',
    charged: '7',
  });
});
