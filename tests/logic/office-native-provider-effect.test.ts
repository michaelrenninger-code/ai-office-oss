import { randomUUID } from 'node:crypto';
import {
  AGENTS_MIGRATIONS,
  AGENTS_PACKAGE,
  createAgents,
} from '@nocobase/app-plugin-agents/testing';
import {
  createDatabaseManager,
  createMigrator,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite, sqliteDriver } from '@nocobase/db-sqlite';
import { expect, it, vi } from 'vitest';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  manageProvider,
  providerInput,
  providerResult,
  scopedNativeEditorBinding,
} from '../../server/providers/crm/office-editor-provider.js';

it('A-212 rereads the persisted binding after a switch and withdrawal before use', async () => {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    drivers: { sqlite: sqliteDriver },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  const agents = createAgents({
    database: db,
    idGenerator: { generateString: randomUUID },
  });
  const dispatch = vi.fn(() => {
    throw new Error('Unexpected provider dispatch');
  });
  const provider = 'office-binding-status-test';
  const deregister = agents.models.providers.register({
    type: provider,
    title: 'Synthetic provider',
    defaultBaseUrl: 'http://localhost',
    kinds: ['chat'],
    create: dispatch,
  });
  try {
    await db.connect();
    await createMigrator({
      database: db,
      sources: [{ packageName: AGENTS_PACKAGE, directory: AGENTS_MIGRATIONS }],
      taskFilter: ({ name }) =>
        [
          '202610020008_ag_create_conversations',
          '202610020010_ag_create_model_services',
        ].includes(name),
    }).latest();
    const builder = db.builder();
    for (const migration of [profiles, ledger]) {
      await migration.up({ builder } as never);
    }
    await builder.createCollection('userPreferences', (c) => {
      c.string('userId');
      c.string('key');
      c.json('value');
    });
    await builder.createCollection('crmSettings', (c) => {
      c.string('id').primary();
      c.json('value');
    });
    const q = db.query();

    const id = randomUUID();
    const actor = {
      id,
      capabilities: { 'settings.manage': true },
      scope: {
        identity: { principal: { type: 'user', id } },
        can: async () => true,
      },
    } as unknown as Actor;
    const profileId = randomUUID();
    await q
      .insertInto('officeProfileData')
      .values({
        ownerId: id,
        profileId,
        revision: 1,
        model: '{}',
      })
      .execute();
    const addService = (title: string) =>
      agents.models.services.create({
        title,
        provider,
        models: [{ value: 'text', kind: 'chat' }],
      });
    const first = await addService('First synthetic connection');
    const second = await addService('Second synthetic connection');
    const command = async (input: Record<string, unknown>) =>
      providerResult.parse(
        await manageProvider(
          db,
          actor,
          providerInput.parse({ profileId, slot: '', ...input }),
          agents,
        ),
      );
    const inspect = () => command({ action: 'read' });
    const candidateFor = (modelService: string) => ({
      kind: 'native',
      modelService,
      models: [{ alias: 'Lokal', model: 'text' }],
      tasks: ['Chat'],
    });
    const check = (candidate: ReturnType<typeof candidateFor>) =>
      command({ action: 'check', candidate });
    const replace = (
      candidate: ReturnType<typeof candidateFor>,
      proof: Awaited<ReturnType<typeof check>>,
    ) =>
      command({
        action: 'replace',
        candidate,
        evidence: proof.evidence,
        expectedRevision: proof.revision,
      });
    const resolveForUse = (name: string) =>
      scopedNativeEditorBinding(q, id, profileId, name + '/text', 'Chat');

    const original = candidateFor(first.name);
    await replace(original, await check(original));
    const replacement = candidateFor(second.name);
    const proof = await check(replacement);
    expect(proof.bindingStatus).toBeUndefined();
    expect(await inspect()).toMatchObject({
      bindingStatus: 'current',
      selection: { modelService: first.name },
      revision: 1,
    });

    expect(await replace(replacement, proof)).toMatchObject({
      bindingStatus: 'current',
      selection: { modelService: second.name },
      revision: 2,
    });
    expect(await inspect()).toMatchObject({
      bindingStatus: 'current',
      selection: { modelService: second.name },
      revision: 2,
    });
    expect(await resolveForUse(first.name)).toBeUndefined();
    expect(await resolveForUse(second.name)).toBeTruthy();

    await command({ action: 'revoke', expectedRevision: 2 });
    expect(await inspect()).toMatchObject({
      bindingStatus: 'revoked',
      bound: false,
      revision: 3,
    });
    expect(await resolveForUse(second.name)).toBeUndefined();
    expect(dispatch).not.toHaveBeenCalled();
  } finally {
    deregister();
    await agents.onlineAgent.shutdown();
    await db.destroy();
  }
});
