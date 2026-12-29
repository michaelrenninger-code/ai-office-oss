import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { officeModelSetup } from '../../server/providers/crm/office-model-setup.js';
import { chatList } from '../../server/providers/crm/office-chat.js';
import { chatHistory } from '../../server/providers/crm/office-chat-history.js';
import { chatGrantId } from '../../server/providers/crm/office-chat-destination.js';
import { profileDraft } from './helpers/coding06-mail-context.js';
import { languageModelOf } from '../setup/model-fake.js';
import {
  editorSession,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
register();

it('CHAT-179-A Angebot and CHAT-179-B Kalender isolate operator approvals and repeated withdrawals', async () => {
  const app = await startEditorTestApp();
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  const agents = app.application.container.resolve(agentsToken);
  const provider = 'syntheticprofiles';
  const calls: string[] = [];
  const unregister = agents.models.providers.register({
    type: provider,
    title: 'Synthetic Profiles',
    kinds: ['chat'],
    defaultBaseUrl: 'http://127.0.0.1:1',
    create: () => ({
      language: (modelId) =>
        languageModelOf({ provider, modelId }, async () => {
          calls.push(modelId);
          return 'Antwort ' + modelId;
        }),
    }),
  });
  try {
    const admin = await editorSession(app);
    for (const id of ['a'.repeat(64), 'b'.repeat(64)])
      await app.database
        .query()
        .insertInto('officeAcqMandates')
        .values({
          id,
          slug: id.slice(0, 8),
          label: id.slice(0, 8),
          ownerId: admin.user.id,
          programIndustries: '[]',
        })
        .execute();
    const credentials = {
      email: 'sales179@example.test',
      password: randomUUID(),
    };
    expect(
      (
        await mutate(admin, '/users', {
          ...credentials,
          name: 'Vertrieb',
          roleScopes: {
            app: [
              'crm-sales-representative',
              'office-acq-read-' + 'a'.repeat(64),
            ],
          },
        })
      ).status,
    ).toBe(201);
    const sales = await editorSession(app, credentials);
    const db = app.database;
    const q = db.query();
    const scope = {
      db,
      agents,
      authorization: app.application.container.resolve(authorizationToken),
      targetDatabase: ['local-synthetic-179'],
    };
    const service = await agents.models.services.create({
      title: 'Profile Chat',
      provider,
      enabled: true,
      models: ['first', 'second'].map((value) => ({
        value,
        kind: 'chat' as const,
      })),
    });
    const setup = (input: unknown, confirmation?: string) =>
      officeModelSetup(scope, input, confirmation);
    const apply = async (cmd: unknown) => {
      const preview = await setup(cmd);
      expect(preview.status).toBe('preview');
      expect((await setup(cmd, preview.approval)).status).toBe('applied');
      return preview.approval;
    };
    async function prepare(
      owner: typeof admin,
      profileId: string,
      mandateId: string,
      name: string,
      text: string,
    ) {
      const personId = owner.user.id;
      const target = { personId, mandateId, profileId };
      await q
        .insertInto('officeProfileBindings')
        .values({
          id: profileId,
          scope: mandateId,
          ownerId: personId,
          revision: 1,
          config: JSON.stringify({
            ...profileDraft('mail', name),
            id: profileId,
            scope: mandateId,
          }),
        })
        .execute();
      await q
        .insertInto('officeProfileData')
        .values({
          ownerId: personId,
          profileId,
          revision: 1,
          model: JSON.stringify({
            info: { name, private: false, kind: 1 },
            tables: [],
            receipts: [],
          }),
        })
        .execute();
      const list = async (user: typeof admin) =>
        chatList.parse((await (await user.fetch('/officeChat')).json()).data)
          .chats;
      const [room] = await list(owner);
      expect(room.profile).toBe(name);
      const id = room.id;
      const plan = (model = 'first', version = 'v1', rate = '1') => ({
        version: 1,
        action: 'set',
        purpose: 'office-chat',
        destination: { provider, region: 'test' },
        authorization: {
          ...target,
          enabled: true,
          price: {
            modelId: service.name + '/' + model,
            version,
            input: rate,
            output: '1',
            tools: '0',
          },
          limits: {
            day: '900000',
            mandate: '900000',
            profile: '900000',
            person: '900000',
            run: '900000',
          },
          maximum: { input: 40000, output: 2000 },
          timeoutMs: 10000,
        },
      });
      return {
        target,
        plan,
        id,
        list,
        revoke: {
          version: 1,
          action: 'revoke',
          purpose: 'office-chat',
          target,
        },
        send: (user = owner) =>
          mutate(user, '/officeChat/message', {
            id,
            text,
            requestId: randomUUID(),
          }),
        history: (user = owner) => mutate(user, '/officeChat/history', { id }),
        read: () =>
          q
            .selectFrom('crmSettings')
            .select(['value', 'updatedAt'])
            .where('id', '=', chatGrantId(personId, target))
            .executeTakeFirst(),
      };
    }
    const a = await prepare(
      sales,
      '00000179-0000-4000-8000-000000000001',
      'a'.repeat(64),
      'Angebotsvergleich',
      'Vergleiche 438 und 520 EUR je Tonne.',
    );
    const b = await prepare(
      admin,
      '00000179-0000-4000-8000-000000000002',
      'b'.repeat(64),
      'Terminplanung',
      'Formuliere eine Einladung für Donnerstag.',
    );
    for (const [room, other] of [
      [a, admin],
      [b, sales],
    ] as const) {
      const plan = room.plan();
      await expect(
        setup({
          ...plan,
          authorization: { ...plan.authorization, personId: other.user.id },
        }),
      ).rejects.toMatchObject({ code: 'SUBJECT_UNAVAILABLE' });
      expect((await room.history(other)).status).toBe(403);
      expect((await room.send(other)).status).toBe(403);
      expect((await room.send()).status).toBe(403);
      await apply(plan);
      expect((await room.send()).status).toBe(200);
    }
    expect(calls).toEqual(['first', 'first']);
    const original = await b.read();
    const reopened = await editorSession(app, credentials);
    expect((await a.list(reopened)).map((c) => c.id)).toEqual([a.id]);
    expect(
      chatHistory
        .parse((await (await a.history(reopened)).json()).data)
        .messages.map((m) => m.text),
    ).toEqual(['Vergleiche 438 und 520 EUR je Tonne.', 'Antwort first']);
    await expect(setup(a.plan('first', 'v1', '2'))).rejects.toMatchObject({
      code: 'PRICE_CONFLICT',
    });
    await expect(setup(a.plan('absent'))).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
    });
    await expect(
      setup({
        ...a.plan(),
        destination: { provider: 'foreign', region: 'test' },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    const stale = await setup(a.plan('second'));
    await apply(a.plan('first', 'v2', '2'));
    await expect(setup(a.plan('second'), stale.approval)).rejects.toMatchObject(
      { code: 'SETUP_CONFLICT' },
    );
    await apply(a.plan('second'));
    expect((await a.send(reopened)).status).toBe(200);
    expect(calls.at(-1)).toBe('second');
    let previous: string | undefined;
    for (let iteration = 0; iteration < 2; iteration++) {
      await apply(a.revoke);
      expect(await a.read()).toBeUndefined();
      expect((await a.send(reopened)).status).toBe(403);
      expect((await b.send()).status).toBe(200);
      expect(calls.at(-1)).toBe('first');
      if (previous)
        await expect(setup(a.plan(), previous)).rejects.toMatchObject({
          code: 'SETUP_CONFLICT',
        });
      previous = await apply(a.plan());
      expect((await a.send(reopened)).status).toBe(200);
      expect(await b.read()).toEqual(original);
    }
    const savedA = await a.read();
    await apply(b.revoke);
    expect((await b.send()).status).toBe(403);
    expect(await a.read()).toEqual(savedA);
    await apply(b.plan());
    expect((await b.send()).status).toBe(200);
    expect(calls).toEqual([
      'first',
      'first',
      'second',
      'first',
      'first',
      'first',
      'first',
      'first',
    ]);
  } finally {
    unregister();
    vi.unstubAllEnvs();
    await app.close();
  }
}, 60000);
