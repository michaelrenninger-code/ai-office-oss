// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { profile } from '../../server/providers/crm/c-profile.js';
import { profileReview } from '../../server/providers/crm/c-profile-planner.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import {
  profileModel,
  profileModelForReader,
} from '../../server/providers/crm/office-profile.js';
import { jsonValue } from '../../server/providers/crm/values.js';
import {
  data,
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';
import { localDeveloperModel } from '../setup/office-local-model.js';
import { provisionSyntheticSeller } from './acquisition-owner.js';

register();

const choice = z.object({
  label: z.string(),
  consequence: z.string(),
  profile,
  review: profileReview,
});
const amendment = z.object({
  status: z.enum(['preview', 'question']),
  choices: choice.array().min(1),
  question: z.string().optional(),
  recommended: z.number().optional(),
});

const local = process.env.OFFICE_SYNTHETIC_QWEN === '1';
it('reviews and revises existing profiles while preserving ownership, sources and schema links', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const session = await editorSession(app);
    await provisionSyntheticSeller(session);
    const personId = session.user.id;
    const q = app.database.query();
    const scope = 'a'.repeat(64);
    const endpoint = '/workspace/profileDesk';
    const post = (body: unknown) => mutate(session, endpoint, body);
    const read = async (result: Promise<Response>) => data(await result);
    const save = ({ profile, review }: z.infer<typeof choice>) => ({
      action: 'save',
      profile,
      review,
    });
    const profiles = async () =>
      z
        .object({ profiles: profile.array() })
        .parse(await read(post({ action: 'catalog' }))).profiles;
    const nativeModel = async (id: string) => {
      const row = await q
        .selectFrom('officeProfileData')
        .select(['model', 'revision'])
        .where('ownerId', '=', personId)
        .where('profileId', '=', id)
        .executeTakeFirstOrThrow();
      return {
        revision: row.revision,
        model: profileModel.parse(jsonValue(row.model)),
      };
    };

    await q
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'synthetic-workshop',
        label: 'Synthetische Werkstatt',
        ownerId: personId,
        programIndustries: '[]',
      })
      .execute();
    const company = await mutate(session, '/companies', {
      name: 'Synthetisches Prüflabor',
    });
    expect(company.status).toBe(201);
    const { id: companyId } = z
      .object({ data: z.object({ id: z.string() }) })
      .parse(await company.json()).data;
    const memberId = randomUUID();
    const member = {
      id: memberId,
      mandateId: scope,
      companyId,
      externalId: memberId,
      industry: 'textile',
    };
    const assignCompany = () =>
      q.insertInto('officeAcqMembers').values(member).execute();
    await assignCompany();

    const creation = amendment.parse(
      await read(
        post({
          action: 'reviewProfilePlan',
          scope,
          proposal: {
            name: 'Werkstatt Alt',
            subtitle: 'Erstprüfung',
            labels: [
              {
                key: 'material',
                kind: 'area',
                name: 'Material',
                related: ['grade'],
              },
              { key: 'grade', kind: 'field', name: 'Qualität', type: 'Text' },
              {
                key: 'role',
                kind: 'role',
                name: 'Material',
                related: ['contact'],
              },
              { key: 'contact', kind: 'contact', name: 'Dokumentation' },
            ],
            sources: [{ kind: 'companies', name: 'Synthetisches Prüflabor' }],
          },
        }),
      ),
    );
    expect(creation.status).toBe('preview');
    const created = profile.parse(await read(post(save(creation.choices[0]))));
    expect(created).toMatchObject({
      scope,
      revision: 1,
      draft: true,
      companies: [companyId],
    });
    const duplicate = (name: string) => ({
      id: randomUUID(),
      kind: 'contact' as const,
      name,
      active: true,
      icon: 'neutral',
      color: 'copper',
      related: [],
    });
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';
    const original = profile.parse(
      await read(
        post({
          action: 'save',
          profile: {
            ...created,
            logo: { png },
            labels: [
              ...created.labels,
              duplicate('Abnahme'),
              duplicate('Abnahme'),
              { ...duplicate('Qualität'), kind: 'field' },
            ],
          },
        }),
      ),
    );
    expect(original.logo).toMatchObject({
      png,
      id: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    const profileId = original.id;
    const removal = {
      profile: { id: profileId, revision: original.revision, scope },
      removeLogoId: original.logo!.id,
    };
    expect(
      (await post({ ...removal, action: 'save', removeLogoId: '0'.repeat(64) }))
        .status,
    ).toBe(409);
    expect(
      (await post({ ...removal, action: 'save', profile: original })).status,
    ).toBe(403);
    const removedPreview = await read(
      post({ ...removal, action: 'draftPreview' }),
    );
    expect(removedPreview).not.toHaveProperty('logo');
    expect(await profiles()).toEqual([original]);
    const binding = async () => {
      const row = await q
        .selectFrom('officeProfileBindings')
        .select('config')
        .where('id', '=', profileId)
        .where('ownerId', '=', personId)
        .executeTakeFirstOrThrow();
      return profile.parse(jsonValue(row.config));
    };
    const stored = await nativeModel(profileId);
    expect(stored.model.tables).toMatchObject([
      {
        id: original.labels[0].id,
        name: 'Material',
        restricted: 'Eigentümer',
        fields: [
          {
            id: original.labels[1].id,
            name: 'Qualität',
            type: 'Text',
            read: true,
            write: false,
          },
        ],
      },
    ]);
    const native = '/systemSettings/officeProfile?profileId=' + profileId;
    expect((await session.fetch(native)).status).toBe(403);

    const gateway =
      app.application.container.resolve(agentsToken).models.gateway;
    const modelName = local ? 'qwen3-8b-test' : 'test';
    const modelId = 'local/' + modelName;
    const reply = vi.fn(async (_call: ModelCall) => '{}');
    vi.spyOn(gateway, 'catalog').mockResolvedValue({
      services: [
        {
          name: 'local',
          title: 'Test',
          provider: 'local',
          models: [
            {
              value: modelName,
              label: 'Test',
              kind: 'chat',
              dimensions: null,
            },
          ],
        },
      ],
    });
    vi.spyOn(gateway, 'languageModel').mockImplementation(async (ref) =>
      languageModelOf(ref, reply),
    );
    const operationId = randomUUID();
    const grantId = modelAuthorizationId(
      {
        personId,
        mandateId: scope,
        profileId,
        runId: 'profile:' + profileId,
        operationId,
      },
      'developer-plan',
    );
    const write = (id: string, value: unknown) =>
      q
        .insertInto('crmSettings')
        .values({
          id,
          value: JSON.stringify(value),
          updatedAt: new Date().toISOString(),
        })
        .execute();
    const grant = {
      enabled: true,
      personId,
      profileId,
      mandateId: scope,
      price: { version: 'v1', modelId, input: '1', output: '1', tools: '0' },
      limits: {
        day: '900000',
        mandate: '900000',
        profile: '900000',
        person: '900000',
        run: '900000',
      },
      maximum: { input: 40000, output: 1800 },
      timeoutMs: 120000,
    };
    await write(officeModelPolicyId('editor'), {
      version: 1,
      primary: modelId,
      fallbacks: [],
      regions: ['test'],
      grants: [
        {
          key: modelId,
          provider: 'local',
          region: 'test',
          contexts: ['manual'],
          dataTypes: ['crm', 'text'],
          tools: [],
        },
      ],
    });

    const ask = (revision: number, goal: string) => ({
      action: 'developProfile',
      scope,
      existing: { id: profileId, revision },
      goal,
      operationId: randomUUID(),
    });
    const propose = (revision: number, goal: string, output: unknown) => {
      reply.mockResolvedValueOnce(JSON.stringify(output));
      return read(post(ask(revision, goal)));
    };
    const goal =
      'Nenne das Profil Werkstatt Neu mit Untertitel Zweitprüfung, die Rolle Material künftig Materialprüfung und die Kontaktart Dokumentation künftig Berichtskontakt.';
    const plan = {
      name: 'Werkstatt Neu',
      subtitle: 'Zweitprüfung',
      rename: [
        { kind: 'role', from: 'Material', to: 'Materialprüfung' },
        { kind: 'contact', from: 'Dokumentation', to: 'Berichtskontakt' },
      ],
    };
    expect(await read(post(ask(original.revision, goal)))).toMatchObject({
      status: 'blocked',
    });
    expect(reply).not.toHaveBeenCalled();
    await write(grantId, grant);

    for (const [kind, from, to] of [
      ['contact', 'Abnahme', 'Kontakt für Abnahme'],
      ['area', 'Material', 'Materiallager'],
      ['field', 'Qualität', 'Belegqualität'],
    ]) {
      const blocked = await propose(
        original.revision,
        `Benenne ${from} in ${to} um.`,
        { rename: [{ kind, from, to }] },
      );
      expect(blocked).toMatchObject({ status: 'blocked' });
      expect(blocked).not.toHaveProperty('choices');
    }
    expect(reply).toHaveBeenCalledTimes(3);
    expect(await profiles()).toEqual([original]);
    expect(await nativeModel(profileId)).toEqual(stored);

    const proposed = amendment.parse(
      await propose(original.revision, goal, plan),
    );
    expect(proposed.status).toBe('preview');
    const prompt = reply.mock.calls.at(-1)?.[0].prompt;
    expect(prompt).toContain(goal);
    expect(prompt).not.toContain(profileId);
    expect(prompt).not.toContain(companyId);
    for (const label of original.labels) expect(prompt).not.toContain(label.id);
    const amended = {
      ...original,
      name: plan.name,
      subtitle: plan.subtitle,
      labels: original.labels.map((label) =>
        label.kind === 'role'
          ? { ...label, name: 'Materialprüfung' }
          : label.name === 'Dokumentation'
            ? { ...label, name: 'Berichtskontakt' }
            : label,
      ),
    };
    const reviewed = save(proposed.choices[0]);
    expect(reviewed.review).toMatchObject({ existing: true, columns: [] });
    expect(reviewed.profile).toEqual(amended);
    expect(await profiles()).toEqual([original]);
    expect(
      (
        await post({
          ...reviewed,
          profile: { ...reviewed.profile, name: 'Ungeprüfte Änderung' },
        })
      ).status,
    ).toBe(409);
    expect([403, 409]).toContain(
      (
        await post({
          ...reviewed,
          profile: { ...reviewed.profile, draft: false },
        })
      ).status,
    );
    const updated = profile.parse(await read(post(reviewed)));
    expect(updated).toEqual({ ...amended, revision: original.revision + 1 });
    expect(await profiles()).toEqual([updated]);
    expect(await nativeModel(profileId)).toEqual({
      revision: updated.revision,
      model: {
        ...stored.model,
        info: { ...stored.model.info, name: amended.name },
      },
    });

    const questionGoal =
      'Kläre, ob das Profil Laborprüfung oder Werkstoffprüfung heißen soll.';
    const decision = {
      question: 'Welcher Name passt zur Werkstatt?',
      reason: 'Der Name richtet sich nach dem Prüfumfang.',
      recommended: 0,
      choices: [
        {
          label: 'Laborprüfung',
          consequence: 'Allgemeine Prüfung',
          plan: { name: 'Laborprüfung' },
        },
        {
          label: 'Werkstoffprüfung',
          consequence: 'Prüfung der Werkstoffe',
          plan: { name: 'Werkstoffprüfung' },
        },
      ],
    };
    for (const [request, result] of [
      [
        'Ändere nur den Untertitel in „Eingang“.',
        { subtitle: 'Eingang', name: 'Fremder Titel' },
      ],
      [
        'Change only the profile name. Ask which one.',
        {
          ...decision,
          choices: [
            decision.choices[0],
            {
              ...decision.choices[1],
              plan: { name: 'Werkstoffprüfung', subtitle: 'Unerwünscht' },
            },
          ],
        },
      ],
    ] as const) {
      expect(await propose(updated.revision, request, result)).toMatchObject({
        status: 'blocked',
      });
      expect(await binding()).toEqual(updated);
    }
    const askName = async (revision: number) => {
      const result = amendment.parse(
        await propose(revision, questionGoal, decision),
      );
      expect(result).toMatchObject({
        status: 'question',
        question: decision.question,
        recommended: 0,
      });
      expect(result.choices.map(({ profile }) => profile)).toEqual(
        decision.choices.map(({ plan }) => ({
          ...updated,
          revision,
          name: plan.name,
        })),
      );
      return save(result.choices[1]);
    };

    const hiddenSource = await askName(updated.revision);
    await q.deleteFrom('officeAcqMembers').where('id', '=', memberId).execute();
    expect(await profiles()).toEqual([{ ...updated, companies: [] }]);
    expect([403, 409]).toContain((await post(hiddenSource)).status);
    const callsBeforeHidden = reply.mock.calls.length;
    expect([403, 409]).toContain(
      (await post(ask(updated.revision, questionGoal))).status,
    );
    expect(reply).toHaveBeenCalledTimes(callsBeforeHidden);
    expect(await binding()).toEqual(updated);
    await assignCompany();
    expect(await profiles()).toEqual([updated]);

    const setRole = (role: string) =>
      app.application.container
        .resolve(userPreferencesServiceToken)
        .set(session.user.id, profileRightsKey(profileId), {
          'Rolle der Testperson': role,
          'Aktionen je Profil': '',
        });
    await setRole('Team');
    const beforeRoleChange = await askName(updated.revision);
    await setRole('Leser');
    const callsBeforeReader = reply.mock.calls.length;
    expect((await post(beforeRoleChange)).status).toBe(403);
    expect((await post(ask(updated.revision, questionGoal))).status).toBe(403);
    expect(reply).toHaveBeenCalledTimes(callsBeforeReader);
    expect(await binding()).toEqual(updated);
    await setRole('Team');

    const revoked = await askName(updated.revision);
    await q.deleteFrom('crmSettings').where('id', '=', grantId).execute();
    expect([403, 409]).toContain((await post(revoked)).status);
    expect(await profiles()).toEqual([updated]);
    await write(grantId, grant);
    const stale = await askName(updated.revision);
    const concurrent = profile.parse(
      await read(
        post({
          action: 'save',
          profile: {
            id: profileId,
            revision: updated.revision,
            scope,
            subtitle: 'Zwischenstand aus dem Formular',
          },
        }),
      ),
    );
    expect(concurrent).toEqual({
      ...updated,
      revision: updated.revision + 1,
      subtitle: 'Zwischenstand aus dem Formular',
    });
    const patch = {
      id: profileId,
      revision: concurrent.revision,
      scope,
      subtitle: '',
    };
    expect(
      await read(post({ action: 'draftPreview', profile: patch })),
    ).toEqual({ ...concurrent, subtitle: '' });
    expect(
      (
        await post({
          action: 'save',
          profile: { ...patch, scope: randomUUID() },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await post({
          action: 'save',
          profile: { ...patch, revision: updated.revision },
        })
      ).status,
    ).toBe(409);
    expect(await binding()).toEqual(concurrent);
    expect((await post(stale)).status).toBe(409);
    const callCount = reply.mock.calls.length;
    expect((await post(ask(updated.revision, questionGoal))).status).toBe(409);
    expect(reply).toHaveBeenCalledTimes(callCount);

    const checked = amendment.parse(
      await propose(concurrent.revision, questionGoal, decision),
    );
    expect(checked.status).toBe('question');
    const selected = save(checked.choices[1]);
    expect(selected.profile).toEqual({
      ...concurrent,
      name: decision.choices[1].plan.name,
    });
    const final = profile.parse(await read(post(selected)));
    expect(final).toEqual({
      ...selected.profile,
      revision: concurrent.revision + 1,
    });
    expect(await profiles()).toEqual([final]);
    expect(await binding()).toEqual(final);
    expect(await nativeModel(profileId)).toEqual({
      revision: final.revision,
      model: {
        ...stored.model,
        info: { ...stored.model.info, name: final.name },
      },
    });
    expect((await session.fetch(native)).status).toBe(403);
    expect(
      await q.selectFrom('officeFlowStates').selectAll().execute(),
    ).toEqual([]);
    const entry = z.object({ profileId: z.uuid(), revision: z.int() }).parse(
      await read(
        mutate(session, '/systemSettings/officeDirectory', {
          action: 'new',
          kind: 2,
          private: false,
          name: 'Werkstatt lokal',
          blank: true,
        }),
      ),
    );
    const id = entry.profileId;
    const before = await nativeModel(id);
    const target = { owner: personId, private: false };
    const design = {
      action: 'save',
      local: target,
      profile: {
        ...original,
        logo: undefined,
        labels: [duplicate('Service')],
        name: 'Werkstatt lokal',
        id,
        revision: entry.revision,
        draft: false,
      },
    };
    expect(
      (await post({ ...design, local: { ...target, owner: randomUUID() } }))
        .status,
    ).toBe(403);
    expect(
      (
        await post({
          ...design,
          profile: { ...design.profile, scope: '', accounts: ['not-scoped'] },
        })
      ).status,
    ).toBe(403);
    const offlineDesign = {
      ...design,
      profile: { ...design.profile, companies: [], scope: '' },
    };
    const savedLocal = z
      .object({ revision: z.int(), scope: z.literal('') })
      .parse(await read(post(offlineDesign)));
    expect(await read(post({ action: 'localProfile', id }))).toMatchObject({
      current: savedLocal,
    });
    design.profile.revision = savedLocal.revision;
    const configured = profile.parse(await read(post(design)));
    expect(configured.id).toBe(id);
    expect((await post(design)).status).toBe(409);
    expect(await read(post({ action: 'localProfile', id }))).toMatchObject({
      current: configured,
    });
    const request = {
      ...ask(
        configured.revision,
        'Ändere nur den Untertitel in Service vor Ort',
      ),
      existing: { id, revision: configured.revision },
    };
    await write(
      modelAuthorizationId(
        {
          personId,
          mandateId: scope,
          profileId: id,
          runId: 'profile:' + id,
          operationId: request.operationId,
        },
        'developer-plan',
      ),
      { ...grant, profileId: id },
    );
    reply.mockResolvedValueOnce(
      JSON.stringify({ subtitle: 'Service vor Ort' }),
    );
    const localChoice = amendment.parse(await read(post(request))).choices[0];
    const localAmended = profile.parse(
      await read(post({ ...save(localChoice), local: target })),
    );
    expect(localAmended.subtitle).toBe('Service vor Ort');
    expect((await nativeModel(id)).model.tables).toEqual(before.model.tables);
    expect(await profiles()).toEqual([final]);
    reply.mockResolvedValueOnce(JSON.stringify({ subtitle: '' }));
    const clearRequest = {
      ...request,
      goal: 'Leere nur den Untertitel.',
      operationId: randomUUID(),
      existing: { id, revision: localAmended.revision },
    };
    const clearChoice = amendment.parse(await read(post(clearRequest)))
      .choices[0];
    expect(clearChoice.profile).toEqual({ ...localAmended, subtitle: '' });
    const cleared = profile.parse(
      await read(post({ ...save(clearChoice), local: target })),
    );
    expect(cleared).toEqual({
      ...localAmended,
      revision: localAmended.revision + 1,
      subtitle: '',
    });
    const hidden = profile.parse(
      await read(
        post({
          action: 'save',
          local: { ...target, private: true },
          profile: cleared,
        }),
      ),
    );
    expect(
      (
        await post({
          ...request,
          operationId: randomUUID(),
          existing: { id, revision: hidden.revision },
        })
      ).status,
    ).toBe(403);
    if (!local) {
      const removed = profile.parse(
        await read(
          post({
            ...removal,
            action: 'save',
            profile: { ...removal.profile, revision: final.revision },
          }),
        ),
      );
      expect(removed).toEqual({
        ...final,
        logo: undefined,
        revision: final.revision + 1,
      });
      expect(await binding()).not.toHaveProperty('logo');
      const activated = profile.parse(
        await read(
          post({
            action: 'save',
            profile: {
              id: profileId,
              revision: removed.revision,
              scope,
              draft: false,
            },
          }),
        ),
      );
      const labels = {
        rename: [
          { kind: 'area', from: 'Material', to: 'Materiallager' },
          {
            kind: 'field',
            table: 'Material',
            from: 'Qualität',
            to: 'Belegqualität',
          },
        ],
      };
      const renameGoal =
        'Benenne Bereich Material in Materiallager und Feld Qualität in der Tabelle Material in Belegqualität um.';
      const tableRole = async (actions: string) =>
        app.application.container
          .resolve(userPreferencesServiceToken)
          .set(session.user.id, profileRightsKey(profileId), {
            'Rolle der Testperson': 'Eigentümer',
            'Aktionen je Profil': actions,
          });
      await tableRole('Tabelle lesen, Tabelle ändern');
      for (const change of [
        { kind: 'field', from: 'Qualität', to: 'Belegqualität' },
        {
          kind: 'field',
          table: 'Andere Tabelle',
          from: 'Qualität',
          to: 'Belegqualität',
        },
        {
          kind: 'field',
          table: 'Material',
          from: 'Qualität',
          to: 'Fremder Begriff',
        },
        { kind: 'role', from: 'Materialprüfung', to: 'Materiallager' },
        { kind: 'area', from: 'Material', to: 'Belegqualität' },
      ])
        expect(
          await propose(activated.revision, renameGoal, { rename: [change] }),
        ).toEqual({ status: 'blocked' });
      const prepareRename = async () =>
        save(
          amendment.parse(await propose(activated.revision, renameGoal, labels))
            .choices[0],
        );
      const firstRename = await prepareRename();
      expect((await nativeModel(profileId)).model.tables).toEqual(
        stored.model.tables,
      );
      await tableRole('Tabelle lesen');
      expect([403, 409]).toContain((await post(firstRename)).status);
      expect(
        (await post({ action: 'save', profile: firstRename.profile })).status,
      ).toBe(403);
      expect(await binding()).toEqual(activated);
      await tableRole('Tabelle lesen, Tabelle ändern');
      const renamed = profile.parse(await read(post(await prepareRename())));
      const table = stored.model.tables[0];
      expect((await nativeModel(profileId)).model.tables).toEqual([
        {
          ...table,
          name: 'Materiallager',
          fields: [{ ...table.fields[0], name: 'Belegqualität' }],
        },
      ]);
      expect(renamed.labels.map((l) => l.id)).toEqual(
        activated.labels.map((l) => l.id),
      );
      expect(
        renamed.labels.filter(
          (l) => l.kind === 'field' && l.name === 'Qualität',
        ),
      ).toHaveLength(1);
      expect(
        renamed.labels.find((l) => l.id === table.fields[0].id)?.name,
      ).toBe('Belegqualität');
      for (const field of [
        'companies',
        'contacts',
        'scope',
        'accounts',
      ] as const)
        expect(renamed[field]).toEqual(activated[field]);
      expect(await binding()).toEqual(renamed);
      const settings = '/systemSettings/officeProfile';
      const businessSchema = settings + '/businessRecordSchema';
      const records = settings + '/businessRecords';
      const field = table.fields[0];
      const schemaPlan = {
        schema: {
          table: 'Materiallager',
          field: 'Belegqualität',
          type: 'Ganzzahl',
        },
      };
      const schemaGoal =
        'Ändere das Feld Belegqualität im Materiallager von Text zu Ganzzahl.';
      expect(await propose(renamed.revision, schemaGoal, schemaPlan)).toEqual({
        status: 'blocked',
      });
      const { revision: schemaRevision } = z
        .object({ revision: z.int() })
        .parse(
          await read(
            mutate(session, settings, {
              profileId,
              revision: renamed.revision,
              change: {
                action: 'schema',
                tables: [
                  {
                    ...table,
                    name: 'Materiallager',
                    fields: [{ ...field, name: 'Belegqualität', write: true }],
                  },
                ],
              },
            }),
          ),
        );
      const recordScope = { profileId, tableId: table.id, schemaRevision };
      const writeRecord = (value: string, recordId?: string, revision = 0) =>
        read(
          mutate(session, records, {
            ...recordScope,
            recordId,
            revision,
            name: 'Synthetische Prüfmenge',
            values: { [field.id]: value },
          }),
        ).then((value) =>
          z.object({ id: z.uuid(), revision: z.int() }).parse(value),
        );
      const sample = await writeRecord('12.5');
      expect(await propose(schemaRevision, schemaGoal, schemaPlan)).toEqual({
        status: 'blocked',
      });
      const valid = await writeRecord('12', sample.id, sample.revision);
      const reviewSchema = async () =>
        save(
          amendment.parse(await propose(schemaRevision, schemaGoal, schemaPlan))
            .choices[0],
        );
      const firstSchema = await reviewSchema();
      expect(firstSchema.profile).toEqual({
        ...renamed,
        revision: schemaRevision,
      });
      expect(firstSchema.review.schema).toMatchObject({
        tableId: table.id,
        fieldId: field.id,
        table: 'Materiallager',
        field: 'Belegqualität',
        from: 'Text',
        to: 'Ganzzahl',
        affected: 1,
      });
      expect(
        (await nativeModel(profileId)).model.tables[0].fields[0].type,
      ).toBe('Text');
      const currentRow = await writeRecord('13', sample.id, valid.revision);
      expect((await post(firstSchema)).status).toBe(409);
      const freshSchema = await reviewSchema();
      expect(
        (
          await post({
            ...freshSchema,
            review: {
              ...freshSchema.review,
              schema: { ...freshSchema.review.schema!, affected: 2 },
            },
          })
        ).status,
      ).toBe(409);
      await tableRole('Tabelle lesen');
      expect((await post(freshSchema)).status).toBe(403);
      await tableRole('Tabelle lesen, Tabelle ändern');
      const review = await reviewSchema();
      const key = Date.now() + '.' + randomUUID();
      const commit = () =>
        session.fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': key,
            Origin: origin,
          },
          body: JSON.stringify(review),
        });
      const migrated = profile.parse(await read(commit()));
      expect(migrated).toEqual({ ...renamed, revision: schemaRevision + 1 });
      expect(await read(commit())).toEqual(migrated);
      const rowQuery = q
        .selectFrom('officeBusinessRecords')
        .select(['values', 'revision', 'schemaRevision'])
        .where('id', '=', sample.id);
      const migratedRow = await rowQuery.executeTakeFirstOrThrow();
      expect(jsonValue(migratedRow.values)).toEqual({ [field.id]: '13' });
      expect(migratedRow.revision).toBe(currentRow.revision + 1);
      expect(migratedRow.schemaRevision).toBe(migrated.revision);
      expect(
        (await nativeModel(profileId)).model.tables[0].fields[0].type,
      ).toBe('Ganzzahl');
      await tableRole('Tabelle lesen');
      expect((await commit()).status).toBe(403);
      await tableRole('Tabelle lesen, Tabelle ändern');
      const undoInput = {
        ...recordScope,
        fieldId: field.id,
        schemaRevision: migrated.revision,
      };
      const undoPreview = z.object({ proof: z.string() }).parse(
        await read(
          mutate(session, businessSchema, {
            ...undoInput,
            action: 'undoPreview',
          }),
        ),
      );
      expect(
        await read(
          mutate(session, businessSchema, {
            ...undoInput,
            action: 'undo',
            proof: undoPreview.proof,
          }),
        ),
      ).toMatchObject({ schemaRevision: migrated.revision + 1, affected: 1 });
      const restored = await rowQuery.executeTakeFirstOrThrow();
      expect(restored.revision).toBe(currentRow.revision + 2);
      expect(jsonValue(restored.values)).toEqual({ [field.id]: '13' });
      expect(
        (await nativeModel(profileId)).model.tables[0].fields[0].type,
      ).toBe('Text');

      const currentTables = (await nativeModel(profileId)).model.tables;
      const newTable = (name: string) => ({
        id: randomUUID(),
        kind: 'Eigene Tabelle',
        name,
        fields: [
          {
            id: randomUUID(),
            name: 'Zone',
            type: 'Text',
            read: true,
            write: true,
          },
        ],
      });
      const oldTarget = newTable('Altbestand');
      const newTarget = newTable('Neubestand');
      const relation = {
        id: randomUUID(),
        name: 'Lagerstelle',
        type: 'Beziehung',
        read: true,
        write: true,
        options: {
          fieldEN: '',
          choices: '',
          currency: '',
          relation: oldTarget.name,
          relationTableId: oldTarget.id,
          mandatory: false,
          initial: '',
          recordValue: '',
          visible: ['Vertrieb', 'Leitung'],
          legacy: false,
        },
      };
      const targetRevision = z.object({ revision: z.int() }).parse(
        await read(
          mutate(session, settings, {
            profileId,
            revision: migrated.revision + 1,
            change: {
              action: 'schema',
              tables: [
                {
                  ...currentTables[0],
                  fields: [...currentTables[0].fields, relation],
                },
                oldTarget,
                newTarget,
              ],
            },
          }),
        ),
      ).revision;
      const relatedRecord = (
        tableId: string,
        name: string,
        values: Record<string, string>,
        existing?: { id: string; revision: number },
      ) =>
        read(
          mutate(session, records, {
            profileId,
            tableId,
            schemaRevision: targetRevision,
            recordId: existing?.id,
            revision: existing?.revision ?? 0,
            name,
            values,
          }),
        ).then((value) =>
          z.object({ id: z.uuid(), revision: z.int() }).parse(value),
        );
      const from = await relatedRecord(oldTarget.id, 'Fach Nord', {});
      const to = await relatedRecord(newTarget.id, 'Fach Süd', {});
      const duplicateTarget = await relatedRecord(newTarget.id, 'Fach Süd', {});
      const assignment = await relatedRecord(
        table.id,
        'Synthetische Lagerung',
        {
          [relation.id]: from.id,
        },
      );
      const relationGoal =
        'Ändere die Lagerstelle im Materiallager auf Neubestand und ordne Fach Nord dem Fach Süd zu.';
      const relationProposal = {
        schema: {
          table: 'Materiallager',
          field: 'Lagerstelle',
          target: 'Neubestand',
          mapping: [{ from: 'Fach Nord', to: 'Fach Süd' }],
        },
      };
      expect(
        await propose(targetRevision, relationGoal, relationProposal),
      ).toEqual({ status: 'blocked' });
      await relatedRecord(newTarget.id, 'Fach West', {}, duplicateTarget);
      expect(
        await propose(targetRevision, relationGoal, {
          schema: { ...relationProposal.schema, mapping: [] },
        }),
      ).toEqual({ status: 'blocked' });
      expect(
        await propose(
          targetRevision,
          'Ändere die Lagerstelle im Materiallager auf Neubestand.',
          relationProposal,
        ),
      ).toEqual({ status: 'blocked' });
      const reviewRelation = async () =>
        save(
          amendment.parse(
            await propose(targetRevision, relationGoal, relationProposal),
          ).choices[0],
        );
      const beforeTargetEdit = await reviewRelation();
      expect(beforeTargetEdit.profile).toEqual({
        ...renamed,
        revision: targetRevision,
      });
      expect(beforeTargetEdit.review.schema).toMatchObject({
        fieldId: relation.id,
        affected: 1,
        relation: {
          from: { id: oldTarget.id, name: oldTarget.name },
          to: { id: newTarget.id, name: newTarget.name },
          mapping: [
            {
              from: { id: from.id, name: 'Fach Nord' },
              to: { id: to.id, name: 'Fach Süd' },
            },
          ],
        },
      });
      const tableRecord = await relatedRecord(
        newTarget.id,
        'Fach Mitte',
        {},
        to,
      );
      expect((await post(beforeTargetEdit)).status).toBe(409);
      await relatedRecord(newTarget.id, 'Fach Süd', {}, tableRecord);
      const changedRelation = profile.parse(
        await read(post(await reviewRelation())),
      );
      expect(changedRelation).toEqual({
        ...renamed,
        revision: targetRevision + 1,
      });
      const relationRow = await q
        .selectFrom('officeBusinessRecords')
        .select(['values', 'revision'])
        .where('id', '=', assignment.id)
        .executeTakeFirstOrThrow();
      expect(jsonValue(relationRow.values)).toEqual({ [relation.id]: to.id });
      expect(relationRow.revision).toBe(assignment.revision + 1);
      expect(
        (await nativeModel(profileId)).model.tables[0].fields.find(
          ({ id }) => id === relation.id,
        )?.options?.relationTableId,
      ).toBe(newTarget.id);

      const fieldRequest = {
        schema: {
          table: 'Materiallager',
          field: 'Gezählte Packstücke',
          add: 'Ganzzahl',
        },
      };
      const fieldGoal =
        'Ergänze im Materiallager das Feld Gezählte Packstücke vom Typ Ganzzahl.';
      const proposeField = async () =>
        save(
          amendment.parse(
            await propose(changedRelation.revision, fieldGoal, fieldRequest),
          ).choices[0],
        );
      const originalRows = await q
        .selectFrom('officeBusinessRecords')
        .selectAll()
        .where('profileId', '=', profileId)
        .orderBy('id')
        .execute();
      const revokedField = await proposeField();
      await tableRole('Tabelle lesen');
      expect((await post(revokedField)).status).toBe(403);
      await tableRole('Tabelle lesen, Tabelle ändern');
      const fieldSuggestion = await proposeField();
      const label = fieldSuggestion.profile.labels.at(-1)!;
      expect(fieldSuggestion.review.schema).toMatchObject({
        fieldId: label.id,
        tableId: table.id,
        field: 'Gezählte Packstücke',
        addition: { type: 'Ganzzahl' },
      });
      expect(label).toMatchObject({
        name: 'Gezählte Packstücke',
        kind: 'field',
        active: true,
        related: [table.id],
      });
      expect(fieldSuggestion.profile.labels.slice(0, -1)).toEqual(
        changedRelation.labels,
      );
      expect(
        (await nativeModel(profileId)).model.tables[0].fields.some(
          ({ id }) => id === label.id,
        ),
      ).toBe(false);
      expect(
        (
          await post({
            ...fieldSuggestion,
            profile: { ...fieldSuggestion.profile, companies: [] },
          })
        ).status,
      ).toBe(409);
      const withField = profile.parse(await read(post(fieldSuggestion)));
      expect(withField).toEqual({
        ...fieldSuggestion.profile,
        revision: changedRelation.revision + 1,
      });
      expect(await binding()).toEqual(withField);
      expect(
        (await nativeModel(profileId)).model.tables[0].fields.at(-1),
      ).toEqual({
        id: label.id,
        name: label.name,
        type: 'Ganzzahl',
        read: true,
        write: false,
      });
      expect(
        await q
          .selectFrom('officeBusinessRecords')
          .selectAll()
          .where('profileId', '=', profileId)
          .orderBy('id')
          .execute(),
      ).toEqual(originalRows);
      expect(
        await propose(withField.revision, fieldGoal, fieldRequest),
      ).toEqual({ status: 'blocked' });
      const options = [
        {
          name: 'Warenwert',
          type: 'Währung',
          mention: 'in EUR mit englischem Namen Goods value',
          settings: { currency: 'EUR', fieldEN: 'Goods value' },
          stored: { currency: 'EUR', fieldEN: 'Goods value' },
        },
        {
          name: 'Bezugsort',
          type: 'Beziehung',
          mention: 'mit dem Beziehungsziel Neubestand',
          settings: { relation: 'Neubestand' },
          stored: { relation: 'Neubestand', relationTableId: newTarget.id },
        },
        {
          name: 'Bearbeitungsschritt',
          type: 'Auswahlliste',
          mention:
            'mit den Optionen Einlagern und Ausliefern, Vorgabe Einlagern',
          settings: {
            labels: ['Einlagern', 'Ausliefern'],
            initialLabels: ['Einlagern'],
          },
          stored: { choices: 'Einlagern, Ausliefern', initial: 'Einlagern' },
        },
        {
          name: 'Kontrollmerkmale',
          type: 'Mehrfachauswahl',
          mention: 'mit den Optionen Etikett und Menge',
          settings: { labels: ['Etikett', 'Menge'] },
          stored: { choices: 'Etikett, Menge', initial: '' },
        },
        {
          name: 'Messgewicht',
          type: 'Dezimalzahl',
          mention:
            'mit Originaleinheit kg, Anzeigeeinheit t, 3 Nachkommastellen und Vorgabe 1,25',
          settings: {
            initial: '1,25',
            measure: { version: 1, original: 'kg', display: 't', precision: 3 },
          },
          stored: {
            initial: '1,25',
            measure: { version: 1, original: 'kg', display: 't', precision: 3 },
          },
        },
      ];
      let current = withField;
      for (const option of options) {
        const requested = {
          schema: {
            table: 'Materiallager',
            field: option.name,
            add: option.type,
            settings: option.settings,
          },
        };
        const proposal =
          'Lege im Materiallager ' +
          option.name +
          ' als ' +
          option.type +
          ' an';
        expect(await propose(current.revision, proposal, requested)).toEqual({
          status: 'blocked',
        });
        const reviewedField = save(
          amendment.parse(
            await propose(
              current.revision,
              proposal + ' ' + option.mention,
              requested,
            ),
          ).choices[0],
        );
        const reviewed = reviewedField.review.schema;
        if (!reviewed || !('addition' in reviewed))
          throw Error('Missing configured field');
        expect(reviewed.addition.type).toBe(option.type);
        const beforeAdd = current;
        current = profile.parse(await read(post(reviewedField)));
        expect(current).toEqual({
          ...reviewedField.profile,
          revision: beforeAdd.revision + 1,
        });
        const field = (await nativeModel(profileId)).model.tables[0].fields.at(
          -1,
        )!;
        expect(field).toMatchObject({
          id: reviewed.fieldId,
          name: option.name,
          type: option.type,
          options: option.stored,
          write: false,
        });
        if (reviewed.addition.settings?.items) {
          expect(field.options?.selection?.items).toEqual(
            reviewed.addition.settings.items.map(({ id, label }) => ({
              id,
              label,
            })),
          );
          expect(field.options?.selection?.initialIds).toEqual(
            reviewed.addition.settings.items
              .filter(({ initial }) => initial)
              .map(({ id }) => id),
          );
        }
      }
      expect(await binding()).toEqual(current);
      expect(
        await q
          .selectFrom('officeBusinessRecords')
          .selectAll()
          .where('profileId', '=', profileId)
          .orderBy('id')
          .execute(),
      ).toEqual(originalRows);

      const requestEdit = (goal: string, field: string, edit: unknown) =>
        propose(current.revision, goal, {
          schema: { table: 'Materiallager', field, edit },
        });
      const settingsPreview = async (
        goal: string,
        field: string,
        edit: unknown,
      ) =>
        save(amendment.parse(await requestEdit(goal, field, edit)).choices[0]);
      const choiceField = (
        await nativeModel(profileId)
      ).model.tables[0].fields.find(
        ({ name }) => name === 'Bearbeitungsschritt',
      )!;
      const chosen = choiceField.options!.selection!.items;
      const beforeSettings = current;
      const selectionGoal =
        'Ändere im Materiallager die Vorgabe für Bearbeitungsschritt auf Ausliefern.';
      expect(
        await requestEdit(selectionGoal, 'Bearbeitungsschritt', {
          initialLabels: ['Einlagern', 'Ausliefern'],
        }),
      ).toEqual({ status: 'blocked' });
      const selectionPreview = await settingsPreview(
        selectionGoal,
        'Bearbeitungsschritt',
        { initialLabels: ['Ausliefern'] },
      );
      expect(selectionPreview.profile).toEqual(beforeSettings);
      expect(selectionPreview.review.schema).toMatchObject({
        fieldId: choiceField.id,
        settingsChange: {
          differences: [
            { key: 'initial', before: 'Einlagern', after: 'Ausliefern' },
          ],
        },
      });
      await tableRole('Tabelle lesen');
      expect((await post(selectionPreview)).status).toBe(403);
      await tableRole('Tabelle lesen, Tabelle ändern');
      current = profile.parse(
        await read(
          post(
            await settingsPreview(selectionGoal, 'Bearbeitungsschritt', {
              initialLabels: ['Ausliefern'],
            }),
          ),
        ),
      );
      expect(current).toEqual({
        ...beforeSettings,
        revision: beforeSettings.revision + 1,
      });
      const configured = (
        await nativeModel(profileId)
      ).model.tables[0].fields.find(({ id }) => id === choiceField.id)!;
      expect(configured.options?.selection).toMatchObject({
        items: chosen,
        initialIds: [chosen[1].id],
        recordIds: [],
      });
      expect(
        await requestEdit(selectionGoal, 'Bearbeitungsschritt', {
          initialLabels: [],
        }),
      ).toEqual({ status: 'blocked' });
      const clearedSelection = await settingsPreview(
        'Entferne die Vorgabe für Bearbeitungsschritt im Materiallager.',
        'Bearbeitungsschritt',
        { initialLabels: [] },
      );
      current = profile.parse(await read(post(clearedSelection)));
      const restoreRequest = (field: string) => ({
        schema: { table: 'Materiallager', field, restoreOptions: true },
      });
      const restoreField = async (field: string) =>
        save(
          amendment.parse(
            await propose(
              current.revision,
              'Stelle im Materiallager die vorherigen Einstellungen für ' +
                field +
                ' wieder her.',
              restoreRequest(field),
            ),
          ).choices[0],
        );
      const priorSelection = await restoreField('Bearbeitungsschritt');
      expect(priorSelection.review.schema).toMatchObject({
        settingsChange: {
          restoring: true,
          differences: [{ key: 'initial', before: '', after: 'Ausliefern' }],
        },
      });
      current = profile.parse(await read(post(priorSelection)));
      const restoredSelection = (
        await nativeModel(profileId)
      ).model.tables[0].fields.find(({ id }) => id === choiceField.id)!;
      expect(restoredSelection.options?.selection).toMatchObject({
        items: chosen,
        initialIds: [chosen[1].id],
        recordIds: [],
      });
      expect(
        await propose(
          current.revision,
          'Stelle im Materiallager die vorherigen Einstellungen für Bearbeitungsschritt wieder her.',
          restoreRequest('Bearbeitungsschritt'),
        ),
      ).toEqual({ status: 'blocked' });

      const displayGoal =
        'Ändere im Materiallager für Messgewicht die Anzeigeeinheit auf g mit 0 Nachkommastellen und den englischen Namen Unit weight.';
      const display = await settingsPreview(displayGoal, 'Messgewicht', {
        fieldEN: 'Unit weight',
        display: 'g',
        precision: 0,
      });
      expect(display.review.schema).toMatchObject({
        settingsChange: {
          differences: [
            { key: 'fieldEN', before: '', after: 'Unit weight' },
            { key: 'display', before: 't', after: 'g' },
            { key: 'precision', before: '3', after: '0' },
          ],
        },
      });
      current = profile.parse(await read(post(display)));
      expect(
        (await nativeModel(profileId)).model.tables[0].fields.find(
          ({ name }) => name === 'Messgewicht',
        )?.options,
      ).toMatchObject({
        fieldEN: 'Unit weight',
        initial: '1,25',
        measure: { original: 'kg', display: 'g', precision: 0 },
      });
      expect(
        await requestEdit(
          'Ändere im Materiallager die Anzeigeeinheit von Messgewicht auf cm.',
          'Messgewicht',
          { display: 'cm' },
        ),
      ).toEqual({ status: 'blocked' });
      const staleRestore = await restoreField('Messgewicht');
      current = profile.parse(
        await read(
          post({
            action: 'save',
            profile: {
              id: profileId,
              revision: current.revision,
              scope,
              subtitle: 'Neuere Bezeichnung',
            },
          }),
        ),
      );
      expect((await post(staleRestore)).status).toBe(409);
      expect(
        await propose(
          current.revision,
          'Stelle im Materiallager die vorherigen Einstellungen für Messgewicht wieder her.',
          restoreRequest('Messgewicht'),
        ),
      ).toEqual({ status: 'blocked' });
      expect(
        (await nativeModel(profileId)).model.tables[0].fields.find(
          ({ name }) => name === 'Messgewicht',
        )?.options?.measure,
      ).toEqual({
        version: 1,
        original: 'kg',
        display: 'g',
        precision: 0,
      });

      expect(
        await q
          .selectFrom('officeBusinessRecords')
          .selectAll()
          .where('profileId', '=', profileId)
          .orderBy('id')
          .execute(),
      ).toEqual(originalRows);

      const mobile = save(
        amendment.parse(
          await propose(
            current.revision,
            'Lege im Materiallager das Feld Mobilnummer als Text an.',
            {
              schema: {
                table: 'Materiallager',
                field: 'Mobilnummer',
                add: 'Text',
              },
            },
          ),
        ).choices[0],
      );
      current = profile.parse(await read(post(mobile)));
      const mobileId = current.labels.at(-1)!.id;
      const setAlias = async (label: string) => {
        const updated = z.object({ revision: z.int() }).parse(
          await read(
            mutate(session, settings, {
              profileId,
              revision: current.revision,
              change: {
                action: 'fieldAlias',
                table: table.id,
                field: mobileId,
                label,
              },
            }),
          ),
        );
        current = { ...current, revision: updated.revision };
      };
      await setAlias('Handy');
      const aliasGoal =
        'Ändere im Materiallager den englischen Namen für Handy zu Mobile phone.';
      const reviewedAlias = await settingsPreview(aliasGoal, 'Handy', {
        fieldEN: 'Mobile phone',
      });
      expect(reviewedAlias.review.schema).toMatchObject({
        fieldId: mobileId,
        field: 'Handy',
      });
      await setAlias('Mobiltelefon');
      expect((await post(reviewedAlias)).status).toBe(409);
      expect(
        await requestEdit(aliasGoal, 'Handy', { fieldEN: 'Mobile phone' }),
      ).toEqual({ status: 'blocked' });
      const currentAlias = await settingsPreview(
        'Ändere im Materiallager den englischen Namen für Mobiltelefon zu Mobile phone.',
        'Mobiltelefon',
        { fieldEN: 'Mobile phone' },
      );
      expect(currentAlias.review.schema).toMatchObject({
        fieldId: mobileId,
        field: 'Mobiltelefon',
      });
      current = profile.parse(await read(post(currentAlias)));
      const native = (await nativeModel(profileId)).model;
      expect(native.fieldAliases?.[mobileId]).toBe('Mobiltelefon');
      expect(
        native.tables[0].fields.find(({ id }) => id === mobileId),
      ).toMatchObject({
        name: 'Mobilnummer',
        options: { fieldEN: 'Mobile phone' },
      });
      const aliasRequest = (alias: string) => ({
        schema: { table: 'Materiallager', field: 'Mobiltelefon', alias },
      });
      expect(
        await propose(
          current.revision,
          'Ändere den Alias von Mobiltelefon im Materiallager zu Stadt.',
          aliasRequest('Stadt'),
        ),
      ).toEqual({ status: 'blocked' });
      const aliasChange = save(
        amendment.parse(
          await propose(
            current.revision,
            'Ändere den Alias von Mobiltelefon im Materiallager zu Mobile.',
            aliasRequest('Mobile'),
          ),
        ).choices[0],
      );
      expect(aliasChange.review.schema).toMatchObject({
        fieldId: mobileId,
        field: 'Mobiltelefon',
        aliasChange: { to: 'Mobile' },
      });
      expect(
        (await nativeModel(profileId)).model.fieldAliases?.[mobileId],
      ).toBe('Mobiltelefon');
      current = profile.parse(await read(post(aliasChange)));
      expect(
        (await nativeModel(profileId)).model.fieldAliases?.[mobileId],
      ).toBe('Mobile');

      const mobileOptions = async () => {
        const native = (await nativeModel(profileId)).model;
        const original = native.tables[0].fields.find(
          ({ name }) => name === 'Mobilnummer',
        )!;
        return {
          id: original.id,
          name: original.name,
          options: original.options,
          alias: native.fieldAliases?.[original.id],
        };
      };
      const beforeCombined = await mobileOptions();
      const combinedGoal =
        'Ändere im Materiallager für Mobile den Alias zu Handynummer, den englischen Namen zu Mobile number und die Vorgabe zu Musterkontakt.';
      expect(
        await requestEdit(combinedGoal, 'Mobile', {
          alias: 'Stadt',
          fieldEN: 'Mobile number',
          initial: 'Musterkontakt',
        }),
      ).toEqual({ status: 'blocked' });
      expect(
        await requestEdit(
          combinedGoal.replace('Handynummer', 'Stadt'),
          'Mobile',
          {
            alias: 'Stadt',
            fieldEN: 'Mobile number',
            initial: 'Musterkontakt',
          },
        ),
      ).toEqual({ status: 'blocked' });
      const combined = await settingsPreview(combinedGoal, 'Mobile', {
        alias: 'Handynummer',
        fieldEN: 'Mobile number',
        initial: 'Musterkontakt',
      });
      expect(combined.review.schema).toMatchObject({
        fieldId: beforeCombined.id,
        settingsChange: {
          differences: [
            { key: 'fieldEN', before: 'Mobile phone', after: 'Mobile number' },
            { key: 'initial', before: '', after: 'Musterkontakt' },
            { key: 'alias', before: 'Mobile', after: 'Handynummer' },
          ],
        },
      });
      expect(await mobileOptions()).toEqual(beforeCombined);
      current = profile.parse(await read(post(combined)));
      expect(await mobileOptions()).toMatchObject({
        id: beforeCombined.id,
        name: 'Mobilnummer',
        alias: 'Handynummer',
        options: { fieldEN: 'Mobile number', initial: 'Musterkontakt' },
      });
      expect(await restoreField('Handynummer')).toMatchObject({
        review: { schema: { settingsChange: { restoring: true } } },
      });
      current = profile.parse(
        await read(
          post({
            action: 'save',
            profile: {
              id: profileId,
              revision: current.revision,
              scope,
              subtitle: 'Neuerer Zusatz bleibt erhalten',
            },
          }),
        ),
      );
      const restoreCombined = await restoreField('Handynummer');
      expect(restoreCombined.review.schema).toMatchObject({
        field: 'Handynummer',
        settingsChange: {
          restoring: true,
          differences: [
            { key: 'fieldEN', before: 'Mobile number', after: 'Mobile phone' },
            { key: 'initial', before: 'Musterkontakt', after: '' },
            { key: 'alias', before: 'Handynummer', after: 'Mobile' },
          ],
        },
      });
      current = profile.parse(await read(post(restoreCombined)));
      expect(current.subtitle).toBe('Neuerer Zusatz bleibt erhalten');
      expect(await mobileOptions()).toEqual(beforeCombined);

      const oldZone = oldTarget.fields[0];
      const zoneBasis = z.object({ revision: z.int() }).parse(
        await read(
          mutate(session, settings, {
            profileId,
            revision: current.revision,
            change: {
              action: 'reviseColumn',
              table: oldTarget.id,
              field: oldZone.id,
              name: oldZone.name,
              options: {
                fieldEN: '',
                choices: '',
                relation: '',
                currency: '',
                initial: '  Alter Zonenwert  ',
                recordValue: '',
                visible: ['Leitung', 'Vertrieb'],
                mandatory: false,
                legacy: false,
              },
            },
          }),
        ),
      );
      current = { ...current, revision: zoneBasis.revision };
      const optionsBatchGoal =
        'Ändere im Materiallager für Mobile den englischen Namen zu Mobile number und den Alias zu Handynummer; ändere im Materiallager für Messgewicht die Anzeigeeinheit zu t und die Nachkommastellen zu 2; ändere im Altbestand für Zone den englischen Namen zu Former area und die Vorgabe zu Neuer Zonenwert.';
      const optionsBatch = {
        editFields: [
          {
            table: 'Materiallager',
            field: 'Mobile',
            edit: { fieldEN: 'Mobile number', alias: 'Handynummer' },
          },
          {
            table: 'Materiallager',
            field: 'Messgewicht',
            edit: { display: 't', precision: 2 },
          },
          {
            table: oldTarget.name,
            field: oldZone.name,
            edit: { fieldEN: 'Former area', initial: 'Neuer Zonenwert' },
          },
        ],
      };
      const requestOptionsBatch = (
        goal = optionsBatchGoal,
        schema = optionsBatch,
      ) => propose(current.revision, goal, { schema });
      expect(
        await requestOptionsBatch(
          optionsBatchGoal.replace(
            'im Materiallager für Messgewicht',
            'im Materiallager Nord für Messgewicht',
          ),
        ),
      ).toEqual({ status: 'blocked' });
      expect(
        await requestOptionsBatch(
          optionsBatchGoal.replace(
            'Nachkommastellen zu 2',
            'Nachkommastellen zu 3',
          ),
        ),
      ).toEqual({ status: 'blocked' });
      expect(
        await requestOptionsBatch(
          optionsBatchGoal.replace(
            'Anzeigeeinheit zu t',
            'Anzeigeeinheit zu cm',
          ),
          {
            editFields: [
              optionsBatch.editFields[0],
              {
                ...optionsBatch.editFields[1],
                edit: { display: 'cm', precision: 2 },
              },
              optionsBatch.editFields[2],
            ],
          },
        ),
      ).toEqual({ status: 'blocked' });
      const deniedOptions = save(
        amendment.parse(await requestOptionsBatch()).choices[0],
      );
      await tableRole('Tabelle lesen');
      expect((await post(deniedOptions)).status).toBe(403);
      await tableRole('Tabelle lesen, Tabelle ändern');
      const beforeZoneRestriction = save(
        amendment.parse(await requestOptionsBatch()).choices[0],
      );
      const restrictZone = async (restricted: '' | 'Team') => {
        const changed = z.object({ revision: z.int() }).parse(
          await read(
            mutate(session, settings, {
              profileId,
              revision: current.revision,
              change: {
                action: 'reviseTable',
                table: oldTarget.id,
                name: oldTarget.name,
                restricted,
              },
            }),
          ),
        );
        current = { ...current, revision: changed.revision };
      };
      await restrictZone('Team');
      expect((await post(beforeZoneRestriction)).status).toBe(403);
      expect(await requestOptionsBatch()).toEqual({ status: 'blocked' });
      await restrictZone('');
      const approvedOptions = save(
        amendment.parse(await requestOptionsBatch()).choices[0],
      );
      const group = approvedOptions.review.schema;
      if (!group || !('fieldSettingsBatch' in group))
        throw Error('Expected exact field settings review');
      const [mobileReview, measurementReview, crossTableReview] =
        group.fieldSettingsBatch.fields;
      expect(crossTableReview).toMatchObject({
        tableId: oldTarget.id,
        fieldId: oldZone.id,
        settings: {
          differences: [
            { key: 'fieldEN', before: '', after: 'Former area' },
            {
              key: 'initial',
              before: '  Alter Zonenwert  ',
              after: 'Neuer Zonenwert',
            },
          ],
        },
      });
      expect(mobileReview).toMatchObject({
        tableId: table.id,
        fieldId: mobileId,
        settings: {
          differences: [
            { key: 'fieldEN', before: 'Mobile phone', after: 'Mobile number' },
            { key: 'alias', before: 'Mobile', after: 'Handynummer' },
          ],
        },
      });
      expect(measurementReview.settings.differences).toEqual([
        { key: 'display', before: 'g', after: 't' },
        { key: 'precision', before: '0', after: '2' },
      ]);
      expect(await mobileOptions()).toEqual(beforeCombined);
      const batchOptionsRevision = current.revision;
      current = profile.parse(await read(post(approvedOptions)));
      expect(current.revision).toBe(batchOptionsRevision + 1);
      expect(await mobileOptions()).toMatchObject({
        alias: 'Handynummer',
        options: { fieldEN: 'Mobile number' },
      });
      const requestUndoOptions = () =>
        propose(
          current.revision,
          'Mache die letzten gemeinsamen Feldeinstellungen rückgängig.',
          { schema: { undoFieldSettingsBatch: true } },
        );
      const stagedUndo = save(
        amendment.parse(await requestUndoOptions()).choices[0],
      );
      const reviseMobileOptions = async (
        option: 'initial' | 'fieldEN',
        value: string,
      ) => {
        const native = await mobileOptions();
        const result = z.object({ revision: z.int() }).parse(
          await read(
            mutate(session, settings, {
              profileId,
              revision: current.revision,
              change: {
                action: 'reviseColumn',
                table: table.id,
                field: mobileId,
                name: native.name,
                options: { ...native.options, [option]: value },
              },
            }),
          ),
        );
        current = { ...current, revision: result.revision };
      };
      await reviseMobileOptions('initial', 'Neuer Originalwert');
      expect((await post(stagedUndo)).status).toBe(409);
      await reviseMobileOptions('fieldEN', 'Distinct newer label');
      expect(await requestUndoOptions()).toEqual({ status: 'blocked' });
      expect(await mobileOptions()).toMatchObject({
        alias: 'Handynummer',
        options: {
          fieldEN: 'Distinct newer label',
          initial: 'Neuer Originalwert',
        },
      });
      await reviseMobileOptions('fieldEN', 'Mobile number');
      const reviewedUndoOptions = save(
        amendment.parse(await requestUndoOptions()).choices[0],
      );
      expect(reviewedUndoOptions.review.schema).toMatchObject({
        fieldSettingsBatch: {
          restoredRevision: batchOptionsRevision + 1,
          fields: [
            {
              fieldId: mobileId,
              field: 'Handynummer',
              settings: {
                differences: [
                  {
                    key: 'fieldEN',
                    before: 'Mobile number',
                    after: 'Mobile phone',
                  },
                  { key: 'alias', before: 'Handynummer', after: 'Mobile' },
                ],
              },
            },
            { fieldId: measurementReview.fieldId },
            { fieldId: oldZone.id, tableId: oldTarget.id },
          ],
        },
      });
      const beforeOptionsUndo = current.revision;
      current = profile.parse(await read(post(reviewedUndoOptions)));
      expect(current.revision).toBe(beforeOptionsUndo + 1);
      expect(await mobileOptions()).toMatchObject({
        alias: 'Mobile',
        options: { fieldEN: 'Mobile phone', initial: 'Neuer Originalwert' },
      });
      expect(
        (await nativeModel(profileId)).model.tables[0].fields.find(
          ({ id }) => id === measurementReview.fieldId,
        )?.options?.measure,
      ).toEqual({ version: 1, original: 'kg', display: 'g', precision: 0 });
      const zoneAfter = (await nativeModel(profileId)).model.tables
        .find(({ id }) => id === oldTarget.id)
        ?.fields.find(({ id }) => id === oldZone.id);
      expect(zoneAfter?.options).toMatchObject({
        fieldEN: '',
        initial: '  Alter Zonenwert  ',
      });
      expect(await requestUndoOptions()).toEqual({ status: 'blocked' });
      await reviseMobileOptions('initial', '');

      const mixedGoal =
        'Lege Sichtprotokoll als Text im Materiallager an; Ändere im Materiallager für Mobile den englischen Namen zu Work mobile.';
      const mixedRequest = {
        mixedFields: {
          additions: [
            { table: 'Materiallager', field: 'Sichtprotokoll', add: 'Text' },
          ],
          edits: [
            {
              table: 'Materiallager',
              field: 'Mobile',
              edit: { fieldEN: 'Work mobile' },
            },
          ],
        },
      };
      const proposeMixed = (goal = mixedGoal) =>
        propose(current.revision, goal, { schema: mixedRequest });
      const previewMixed = async () =>
        save(amendment.parse(await proposeMixed()).choices[0]);
      const requestMixedUndo = () =>
        propose(
          current.revision,
          'Mache die letzte gemischte Feldänderung rückgängig.',
          {
            schema: { undoMixedFields: true },
          },
        );
      expect(
        await proposeMixed(
          mixedGoal.replace(
            'Sichtprotokoll als Text',
            'Sichtprotokoll als Datum',
          ),
        ),
      ).toEqual({ status: 'blocked' });
      expect(
        await proposeMixed(
          mixedGoal.replace('für Mobile', 'für Belegqualität'),
        ),
      ).toEqual({ status: 'blocked' });
      const mixedBeforeRoleChange = await previewMixed();
      await tableRole('Tabelle lesen');
      expect((await post(mixedBeforeRoleChange)).status).toBe(403);
      await tableRole('Tabelle lesen, Tabelle ändern');
      const mixed = await previewMixed();
      const mixedSchema = mixed.review.schema;
      if (!mixedSchema || !('mixedFields' in mixedSchema))
        throw Error('Expected mixed structure proposal');
      const [mixedAdded] = mixedSchema.mixedFields.additions;
      expect(mixedSchema.mixedFields.edits).toMatchObject([
        {
          fieldId: mobileId,
          tableId: table.id,
          settings: {
            differences: [
              { key: 'fieldEN', before: 'Mobile phone', after: 'Work mobile' },
            ],
          },
        },
      ]);
      expect(
        (await nativeModel(profileId)).model.tables[0].fields.some(
          ({ id }) => id === mixedAdded.fieldId,
        ),
      ).toBe(false);
      expect(await mobileOptions()).toMatchObject({
        options: { fieldEN: 'Mobile phone' },
      });
      const beforeMixed = current.revision;
      current = profile.parse(await read(post(mixed)));
      expect(current.revision).toBe(beforeMixed + 1);
      expect(current.labels).toContainEqual(
        expect.objectContaining({
          id: mixedAdded.fieldId,
          active: true,
          related: [table.id],
        }),
      );
      expect(await mobileOptions()).toMatchObject({
        options: { fieldEN: 'Work mobile' },
      });
      const mixedNative = (await nativeModel(profileId)).model;
      const mixedWritable = z.object({ revision: z.int() }).parse(
        await read(
          mutate(session, settings, {
            profileId,
            revision: current.revision,
            change: {
              action: 'schema',
              tables: mixedNative.tables.map((candidate) =>
                candidate.id === table.id
                  ? {
                      ...candidate,
                      fields: candidate.fields.map((column) =>
                        column.id === mixedAdded.fieldId
                          ? { ...column, write: true }
                          : column,
                      ),
                    }
                  : candidate,
              ),
            },
          }),
        ),
      );
      current = { ...current, revision: mixedWritable.revision };
      await reviseMobileOptions('initial', 'Spätere Vorgabe');
      await reviseMobileOptions('fieldEN', 'Später bearbeitetes Original');
      expect(await requestMixedUndo()).toEqual({ status: 'blocked' });
      await reviseMobileOptions('fieldEN', 'Work mobile');
      const stagedMixedUndo = save(
        amendment.parse(await requestMixedUndo()).choices[0],
      );
      const mixedRow = z.object({ id: z.uuid() }).parse(
        await read(
          mutate(session, records, {
            profileId,
            tableId: table.id,
            schemaRevision: current.revision,
            revision: 0,
            name: 'Synthetisches Protokoll',
            values: { [mixedAdded.fieldId]: 'Originalwert später erfasst' },
          }),
        ),
      );
      expect((await post(stagedMixedUndo)).status).toBe(409);
      const mixedUndo = save(
        amendment.parse(await requestMixedUndo()).choices[0],
      );
      expect(mixedUndo.review.schema).toMatchObject({
        undoMixedFields: {
          originalRevision: beforeMixed + 1,
          retained: 1,
          archives: [
            expect.objectContaining({
              fieldId: mixedAdded.fieldId,
              tableId: table.id,
            }),
          ],
          edits: [
            expect.objectContaining({
              fieldId: mobileId,
              settings: expect.objectContaining({
                differences: [
                  {
                    key: 'fieldEN',
                    before: 'Work mobile',
                    after: 'Mobile phone',
                  },
                ],
              }),
            }),
          ],
        },
      });
      const beforeMixedUndo = current.revision;
      current = profile.parse(await read(post(mixedUndo)));
      expect(current.revision).toBe(beforeMixedUndo + 1);
      expect(current.labels).toContainEqual(
        expect.objectContaining({ id: mixedAdded.fieldId, active: false }),
      );
      expect(
        (await nativeModel(profileId)).model.tables[0].fields,
      ).toContainEqual(
        expect.objectContaining({ id: mixedAdded.fieldId, archived: true }),
      );
      expect(await mobileOptions()).toMatchObject({
        options: { fieldEN: 'Mobile phone', initial: 'Spätere Vorgabe' },
      });
      const retainedMixedRow = await q
        .selectFrom('officeBusinessRecords')
        .select('values')
        .where('id', '=', mixedRow.id)
        .executeTakeFirstOrThrow();
      expect(jsonValue(retainedMixedRow.values)).toMatchObject({
        [mixedAdded.fieldId]: 'Originalwert später erfasst',
      });
      expect(await requestMixedUndo()).toEqual({ status: 'blocked' });
      await reviseMobileOptions('initial', '');

      const beforeOptionArchive = current.revision;
      const selectionArchive = await read(
        mutate(session, settings, {
          profileId,
          revision: beforeOptionArchive,
          change: {
            action: 'fieldLifecycle',
            table: table.id,
            field: choiceField.id,
            state: 'archived',
            confirm: true,
          },
        }),
      );
      current = {
        ...current,
        revision: z.object({ revision: z.int() }).parse(selectionArchive)
          .revision,
      };
      current = profile.parse(await binding());
      const companion = save(
        amendment.parse(
          await propose(
            current.revision,
            'Lege im Materiallager das Feld Aktenhinweis als Text an.',
            {
              schema: {
                table: 'Materiallager',
                field: 'Aktenhinweis',
                add: 'Text',
              },
            },
          ),
        ).choices[0],
      );
      current = profile.parse(await read(post(companion)));
      const retainedOption = (
        await nativeModel(profileId)
      ).model.tables[0].fields.find(({ id }) => id === choiceField.id);
      expect(retainedOption).toMatchObject({
        archived: true,
        options: {
          initial: 'Ausliefern',
          selection: { initialIds: [chosen[1].id] },
        },
      });
      const restoredOption = z.object({ revision: z.int() }).parse(
        await read(
          mutate(session, settings, {
            profileId,
            revision: current.revision,
            change: {
              action: 'fieldLifecycle',
              table: table.id,
              field: choiceField.id,
              state: 'active',
              confirm: true,
            },
          }),
        ),
      );
      current = profile.parse(await binding());
      expect(current.revision).toBe(restoredOption.revision);
      const beforeLifecycle = (await nativeModel(profileId)).model;
      const writeEnabled = z.object({ revision: z.int() }).parse(
        await read(
          mutate(session, settings, {
            profileId,
            revision: current.revision,
            change: {
              action: 'schema',
              tables: beforeLifecycle.tables.map((candidate) =>
                candidate.id === table.id
                  ? {
                      ...candidate,
                      fields: candidate.fields.map((column) =>
                        column.id === mobileId
                          ? { ...column, write: true }
                          : column,
                      ),
                    }
                  : candidate,
              ),
            },
          }),
        ),
      );
      current = { ...current, revision: writeEnabled.revision };
      const saveMobileRow = (
        values: Record<string, string>,
        existing?: { id: string; revision: number },
      ) =>
        read(
          mutate(session, records, {
            profileId,
            tableId: table.id,
            schemaRevision: current.revision,
            revision: existing?.revision ?? 0,
            recordId: existing?.id,
            name: 'Synthetische Nummer',
            values,
          }),
        ).then((value) =>
          z.object({ id: z.uuid(), revision: z.int() }).parse(value),
        );
      const mobileRow = await saveMobileRow({
        [mobileId]: '00017',
        [field.id]: '29',
      });
      const storedMobileRow = () =>
        q
          .selectFrom('officeBusinessRecords')
          .select(['id', 'revision', 'values'])
          .where('id', '=', mobileRow.id)
          .executeTakeFirstOrThrow();
      const nativeLifecycle = (state: 'archived' | 'active') =>
        mutate(session, settings, {
          profileId,
          revision: current.revision,
          change: {
            action: 'fieldLifecycle',
            table: table.id,
            field: mobileId,
            state,
            confirm: true,
          },
        });
      const lifecycleRequest = (state: 'archived' | 'active') => ({
        schema: { table: 'Materiallager', field: 'Mobile', lifecycle: state },
      });
      const archiveGoal = 'Archiviere das Feld Mobile im Materiallager.';
      const reactivateGoal = 'Reaktiviere das Feld Mobile im Materiallager.';
      const previewLifecycle = async (
        goal: string,
        state: 'archived' | 'active',
      ) =>
        save(
          amendment.parse(
            await propose(current.revision, goal, lifecycleRequest(state)),
          ).choices[0],
        );
      expect(
        await propose(
          current.revision,
          'Lösche das Feld Mobile im Materiallager.',
          lifecycleRequest('archived'),
        ),
      ).toEqual({ status: 'blocked' });
      const archive = await previewLifecycle(archiveGoal, 'archived');
      expect(archive.review.schema).toMatchObject({
        fieldId: mobileId,
        lifecycle: { state: 'archived', retained: 1, writable: false },
      });
      expect(
        archive.profile.labels.find(({ id }) => id === mobileId)?.active,
      ).toBe(false);
      expect(jsonValue((await storedMobileRow()).values)).toEqual({
        [mobileId]: '00017',
        [field.id]: '29',
      });
      const changedRow = await saveMobileRow({ [field.id]: '31' }, mobileRow);
      expect((await post(archive)).status).toBe(409);
      current = profile.parse(
        await read(post(await previewLifecycle(archiveGoal, 'archived'))),
      );
      const hidden = (await nativeModel(profileId)).model.tables[0].fields.find(
        ({ id }) => id === mobileId,
      )!;
      expect(hidden).toMatchObject({ archived: true, write: false });
      expect(
        (await binding()).labels.find(({ id }) => id === mobileId)?.active,
      ).toBe(false);
      const hiddenView = await read(
        session.fetch(
          records +
            '?' +
            new URLSearchParams({
              profileId,
              tableId: table.id,
              recordId: mobileRow.id,
            }),
        ),
      );
      expect(JSON.stringify(hiddenView)).not.toContain('00017');
      const whileArchived = await saveMobileRow(
        { [field.id]: '32' },
        changedRow,
      );
      expect(jsonValue((await storedMobileRow()).values)).toEqual({
        [mobileId]: '00017',
        [field.id]: '32',
      });
      expect((await storedMobileRow()).revision).toBe(whileArchived.revision);

      const reactivate = await previewLifecycle(reactivateGoal, 'active');
      expect(reactivate.review.schema).toMatchObject({
        fieldId: mobileId,
        lifecycle: { state: 'active', retained: 1, writable: true },
      });
      await tableRole('Tabelle lesen');
      expect((await post(reactivate)).status).toBe(403);
      expect((await nativeLifecycle('active')).status).toBe(403);
      await tableRole('Tabelle lesen, Tabelle ändern');
      current = profile.parse(
        await read(post(await previewLifecycle(reactivateGoal, 'active'))),
      );
      expect(
        (await binding()).labels.find(({ id }) => id === mobileId)?.active,
      ).toBe(true);
      expect(
        (await nativeModel(profileId)).model.tables[0].fields.find(
          ({ id }) => id === mobileId,
        ),
      ).toMatchObject({
        archived: false,
        write: true,
      });
      expect(jsonValue((await storedMobileRow()).values)).toEqual({
        [mobileId]: '00017',
        [field.id]: '32',
      });

      for (const state of ['archived', 'active'] as const) {
        const updated = z
          .object({ revision: z.int() })
          .parse(await read(nativeLifecycle(state)));
        current = profile.parse(await binding());
        expect(current.revision).toBe(updated.revision);
        expect(current.labels.find(({ id }) => id === mobileId)?.active).toBe(
          state === 'active',
        );
        expect(
          (await nativeModel(profileId)).model.tables[0].fields.find(
            ({ id }) => id === mobileId,
          ),
        ).toMatchObject({
          archived: state === 'archived',
          write: state === 'active',
        });
      }
      expect((await storedMobileRow()).revision).toBe(whileArchived.revision);

      const batchGoal =
        'Lege im Materiallager die Felder Prüfphase als Auswahlliste mit Eingang und Ausgang sowie Prüfmenge als Ganzzahl mit Vorgabe 7 an.';
      const batchInput = {
        table: 'Materiallager',
        addFields: [
          {
            field: 'Prüfphase',
            add: 'Auswahlliste',
            settings: {
              labels: ['Eingang', 'Ausgang'],
              initialLabels: ['Eingang'],
            },
          },
          { field: 'Prüfmenge', add: 'Ganzzahl', settings: { initial: '7' } },
        ],
      };
      const undoBatchGoal =
        'Mache im Materiallager die letzte gemeinsame Anlage der Felder rückgängig.';
      const undoBatchInput = {
        schema: { table: 'Materiallager', undoFieldBatch: true },
      };
      const planBatch = (goal: string, schema: unknown) =>
        propose(current.revision, goal, { schema });
      expect(
        await planBatch(batchGoal, {
          ...batchInput,
          addFields: [
            ...batchInput.addFields,
            { field: 'Nicht gewünscht', add: 'Text' },
          ],
        }),
      ).toEqual({ status: 'blocked' });
      expect(
        await planBatch(batchGoal, {
          ...batchInput,
          addFields: [
            batchInput.addFields[0],
            { ...batchInput.addFields[1], field: 'Prüfphase' },
          ],
        }),
      ).toEqual({ status: 'blocked' });
      expect(
        await planBatch(batchGoal, {
          ...batchInput,
          addFields: [
            { ...batchInput.addFields[1], field: 'Prüfphase' },
            { ...batchInput.addFields[0], field: 'Prüfmenge' },
          ],
        }),
      ).toEqual({ status: 'blocked' });
      const batch = save(
        amendment.parse(await planBatch(batchGoal, batchInput)).choices[0],
      );
      const reviewed = batch.review.schema;
      if (!reviewed || !('additions' in reviewed))
        throw Error('Expected reviewed field batch');
      const [phase, quantity] = reviewed.additions;
      expect(phase.addition.settings?.items).toMatchObject([
        { label: 'Eingang', initial: true },
        { label: 'Ausgang', initial: false },
      ]);
      expect(
        (await nativeModel(profileId)).model.tables[0].fields.some(
          ({ id }) => id === phase.fieldId || id === quantity.fieldId,
        ),
      ).toBe(false);
      const revisionBeforeBatch = current.revision;
      current = profile.parse(await read(post(batch)));
      expect(current.revision).toBe(revisionBeforeBatch + 1);
      const activeAfterBatch = (await nativeModel(profileId)).model;
      expect(
        activeAfterBatch.tables[0].fields.filter(
          ({ id }) => id === phase.fieldId || id === quantity.fieldId,
        ),
      ).toEqual([
        expect.objectContaining({
          id: phase.fieldId,
          name: phase.field,
          write: false,
          options: expect.objectContaining({
            selection: expect.objectContaining({
              initialIds: [phase.addition.settings!.items![0].id],
            }),
          }),
        }),
        expect.objectContaining({
          id: quantity.fieldId,
          name: quantity.field,
          write: false,
          options: expect.objectContaining({ initial: '7' }),
        }),
      ]);
      const unrelatedLabel = {
        ...duplicate('Spätere unabhängige Notiz'),
        related: [quantity.fieldId],
      };
      current = profile.parse(
        await read(
          post({
            action: 'save',
            profile: {
              ...current,
              labels: [...current.labels, unrelatedLabel],
            },
          }),
        ),
      );
      expect(
        await propose(current.revision, undoBatchGoal, undoBatchInput),
      ).toEqual({ status: 'blocked' });
      expect(
        (await nativeModel(profileId)).model.tables[0].fields
          .filter(({ id }) => id === phase.fieldId || id === quantity.fieldId)
          .every(({ archived }) => !archived),
      ).toBe(true);
      current = profile.parse(
        await read(
          post({
            action: 'save',
            profile: {
              ...current,
              subtitle: 'Erhaltene spätere Profilangabe',
              labels: current.labels.map((label) =>
                label.id === unrelatedLabel.id
                  ? { ...label, related: [] }
                  : label,
              ),
            },
          }),
        ),
      );
      const beforeWriteRights = (await nativeModel(profileId)).model;
      const withWrite = z.object({ revision: z.int() }).parse(
        await read(
          mutate(session, settings, {
            profileId,
            revision: current.revision,
            change: {
              action: 'schema',
              tables: beforeWriteRights.tables.map((candidate) =>
                candidate.id === table.id
                  ? {
                      ...candidate,
                      fields: candidate.fields.map((column) =>
                        column.id === quantity.fieldId
                          ? { ...column, write: true }
                          : column,
                      ),
                    }
                  : candidate,
              ),
            },
          }),
        ),
      );
      current = { ...current, revision: withWrite.revision };
      const planUndoBatch = async () =>
        save(
          amendment.parse(
            await propose(current.revision, undoBatchGoal, undoBatchInput),
          ).choices[0],
        );
      const outdatedUndo = await planUndoBatch();
      const newData = await saveMobileRow({ [quantity.fieldId]: '0009' });
      expect((await post(outdatedUndo)).status).toBe(409);
      const freshUndo = await planUndoBatch();
      expect(freshUndo.review.schema).toMatchObject({
        undoFieldBatch: {
          addedRevision: revisionBeforeBatch + 1,
          retained: 1,
          fields: [{ id: phase.fieldId }, { id: quantity.fieldId }],
        },
      });
      expect(
        freshUndo.profile.labels
          .filter(({ id }) => id === phase.fieldId || id === quantity.fieldId)
          .every(({ active }) => !active),
      ).toBe(true);
      const batchKey = Date.now() + '.' + randomUUID();
      const confirmBatch = () =>
        session.fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': batchKey,
            Origin: origin,
          },
          body: JSON.stringify(freshUndo),
        });
      current = profile.parse(await read(confirmBatch()));
      expect(current.revision).toBe(withWrite.revision + 1);
      expect(current.subtitle).toBe('Erhaltene spätere Profilangabe');
      expect(current.labels).toContainEqual({ ...unrelatedLabel, related: [] });
      expect(profile.parse(await read(confirmBatch()))).toEqual(current);
      expect((await nativeModel(profileId)).revision).toBe(current.revision);
      await tableRole('Tabelle lesen');
      expect((await confirmBatch()).status).toBe(403);
      await tableRole('Tabelle lesen, Tabelle ändern');
      expect(
        await propose(current.revision, undoBatchGoal, undoBatchInput),
      ).toEqual({ status: 'blocked' });
      const retainedBatch = (
        await nativeModel(profileId)
      ).model.tables[0].fields.filter(
        ({ id }) => id === phase.fieldId || id === quantity.fieldId,
      );
      expect(retainedBatch).toEqual([
        expect.objectContaining({
          id: phase.fieldId,
          archived: true,
          write: false,
        }),
        expect.objectContaining({
          id: quantity.fieldId,
          archived: true,
          write: false,
        }),
      ]);
      const batchRow = await q
        .selectFrom('officeBusinessRecords')
        .select(['values', 'revision'])
        .where('id', '=', newData.id)
        .executeTakeFirstOrThrow();
      expect(batchRow.revision).toBe(newData.revision);
      expect(jsonValue(batchRow.values)).toMatchObject({
        [quantity.fieldId]: '0009',
      });

      current = profile.parse(
        await read(
          post({
            action: 'save',
            profile: {
              ...current,
              labels: [
                ...current.labels,
                {
                  id: oldTarget.id,
                  name: oldTarget.name,
                  kind: 'area',
                  active: true,
                  color: 'copper',
                  icon: 'neutral',
                  related: [],
                },
              ],
            },
          }),
        ),
      );
      const zone = oldTarget.fields[0];
      const retainedOld = z.object({ id: z.uuid(), revision: z.int() }).parse(
        await read(
          mutate(session, records, {
            profileId,
            tableId: oldTarget.id,
            schemaRevision: current.revision,
            revision: 0,
            name: 'Synthetischer Altbestand',
            values: { [zone.id]: 'Originalwert 001' },
          }),
        ),
      );
      const archiveTableGoal = 'Archiviere den Datenbereich Altbestand.';
      const tableRequest = (state: 'archived' | 'active') => ({
        schema: { table: oldTarget.name, tableLifecycle: state },
      });
      const previewTable = async (goal: string, state: 'archived' | 'active') =>
        save(
          amendment.parse(
            await propose(current.revision, goal, tableRequest(state)),
          ).choices[0],
        );
      const status = (action: object) =>
        mutate(session, settings, {
          profileId,
          revision: current.revision,
          change: action,
        });
      const fieldState = async (state: 'archived' | 'active') => {
        const receipt = z.object({ revision: z.int() }).parse(
          await read(
            status({
              action: 'fieldLifecycle',
              table: oldTarget.id,
              field: zone.id,
              state,
              confirm: true,
            }),
          ),
        );
        current = { ...current, revision: receipt.revision };
      };
      expect(
        await propose(
          current.revision,
          archiveTableGoal,
          tableRequest('archived'),
        ),
      ).toEqual({ status: 'blocked' });
      await fieldState('archived');
      const archiveArea = await previewTable(archiveTableGoal, 'archived');
      expect(archiveArea.review.schema).toMatchObject({
        tableId: oldTarget.id,
        tableLifecycle: { state: 'archived', retained: 2, fields: 1 },
      });
      expect(
        archiveArea.profile.labels.find(({ id }) => id === oldTarget.id)
          ?.active,
      ).toBe(false);
      current = profile.parse(await read(post(archiveArea)));
      const archivedState = (await nativeModel(profileId)).model;
      expect(archivedState.tables.some(({ id }) => id === oldTarget.id)).toBe(
        false,
      );
      expect(
        archivedState.archivedTables?.find(({ id }) => id === oldTarget.id)
          ?.fields[0],
      ).toMatchObject({
        id: zone.id,
        archived: true,
      });
      expect(
        (await binding()).labels.find(({ id }) => id === oldTarget.id)?.active,
      ).toBe(false);
      // Ordinary saves and historical previews cannot bypass the native archive.
      const area = current.labels.find((label) => label.id === oldTarget.id)!;
      for (const labels of [
        current.labels.map((label) =>
          label === area ? { ...label, active: true } : label,
        ),
        [
          ...current.labels,
          {
            ...area,
            kind: 'field',
            name: zone.name,
            id: zone.id,
            active: true,
          },
        ],
      ]) {
        expect(
          (await post({ action: 'save', profile: { ...current, labels } }))
            .status,
        ).toBe(403);
      }
      expect(
        (
          await post({
            action: 'previousProfile',
            id: profileId,
            revision: current.revision,
            version: current.revision - 1,
          })
        ).status,
      ).toBe(409);
      expect(await binding()).toMatchObject({ revision: current.revision });
      const oldRowRaw = () =>
        q
          .selectFrom('officeBusinessRecords')
          .select(['values', 'revision'])
          .where('id', '=', retainedOld.id)
          .executeTakeFirstOrThrow();
      expect(jsonValue((await oldRowRaw()).values)).toEqual({
        [zone.id]: 'Originalwert 001',
      });
      await tableRole('Tabelle lesen');
      expect(
        (
          await status({
            action: 'restoreTable',
            table: oldTarget.id,
            confirm: true,
          })
        ).status,
      ).toBe(403);
      await tableRole('Tabelle lesen, Tabelle ändern');

      const restoreArea = await previewTable(
        'Reaktiviere den Datenbereich Altbestand.',
        'active',
      );
      expect(
        restoreArea.profile.labels.find(({ id }) => id === oldTarget.id)
          ?.active,
      ).toBe(true);
      current = profile.parse(await read(post(restoreArea)));
      expect(
        (await nativeModel(profileId)).model.tables.find(
          ({ id }) => id === oldTarget.id,
        )?.fields[0],
      ).toMatchObject({
        id: zone.id,
        archived: true,
        write: false,
      });
      await fieldState('active');
      expect(
        (await nativeModel(profileId)).model.tables.find(
          ({ id }) => id === oldTarget.id,
        )?.fields[0],
      ).toMatchObject({
        id: zone.id,
        archived: false,
        write: true,
      });
      expect(jsonValue((await oldRowRaw()).values)).toEqual({
        [zone.id]: 'Originalwert 001',
      });
      expect((await oldRowRaw()).revision).toBe(retainedOld.revision);
      const restoredView = await read(
        session.fetch(
          records +
            '?' +
            new URLSearchParams({
              profileId,
              tableId: oldTarget.id,
              recordId: retainedOld.id,
            }),
        ),
      );
      expect(JSON.stringify(restoredView)).toContain('Originalwert 001');

      const crossGoal = `Lege Sichtbefund als Text im Materiallager und in ${oldTarget.name} das Feld Abholmenge als Ganzzahl an.`;
      const crossInput = {
        addAcrossTables: [
          { table: 'Materiallager', field: 'Sichtbefund', add: 'Text' },
          { table: oldTarget.name, field: 'Abholmenge', add: 'Ganzzahl' },
        ],
      };
      const crossPlan = (schema: unknown = crossInput) =>
        propose(current.revision, crossGoal, { schema });
      const previewCross = async () =>
        save(amendment.parse(await crossPlan()).choices[0]);
      expect(
        await crossPlan({
          addAcrossTables: [
            { ...crossInput.addAcrossTables[0], table: oldTarget.name },
            { ...crossInput.addAcrossTables[1], table: 'Materiallager' },
          ],
        }),
      ).toEqual({ status: 'blocked' });
      expect(
        await propose(
          current.revision,
          crossGoal.replace('im Materiallager und', 'im Materiallager Süd und'),
          { schema: crossInput },
        ),
      ).toEqual({ status: 'blocked' });
      const restricted = await previewCross();
      async function restrictSecond(restricted: '' | 'Team') {
        const revised = z.object({ revision: z.int() }).parse(
          await read(
            mutate(session, settings, {
              profileId,
              revision: current.revision,
              change: {
                action: 'reviseTable',
                table: oldTarget.id,
                name: oldTarget.name,
                restricted,
              },
            }),
          ),
        );
        current = { ...current, revision: revised.revision };
      }
      await restrictSecond('Team');
      expect((await post(restricted)).status).toBe(403);
      expect(await crossPlan()).toEqual({ status: 'blocked' });
      expect(
        (await nativeModel(profileId)).model.tables.some(({ fields }) =>
          fields.some(({ name }) =>
            ['Sichtbefund', 'Abholmenge'].includes(name),
          ),
        ),
      ).toBe(false);
      await restrictSecond('');
      const cross = await previewCross();
      if (
        !cross.review.schema ||
        !('crossTableAdditions' in cross.review.schema)
      )
        throw Error('Expected cross-table preview');
      const ids = cross.review.schema.crossTableAdditions;
      const [observation, pickup] = ids;
      expect(ids).toMatchObject([
        { tableId: table.id, field: 'Sichtbefund' },
        { tableId: oldTarget.id, field: 'Abholmenge' },
      ]);
      expect(cross.profile.labels.slice(-2)).toMatchObject([
        { id: observation.fieldId, related: [table.id] },
        { id: pickup.fieldId, related: [oldTarget.id] },
      ]);
      const beforeCross = current.revision;
      current = profile.parse(await read(post(cross)));
      expect(current.revision).toBe(beforeCross + 1);
      const crossModel = (await nativeModel(profileId)).model;
      expect(
        crossModel.tables.find(({ id }) => id === table.id)?.fields.at(-1),
      ).toMatchObject({ id: observation.fieldId, type: 'Text' });
      expect(
        crossModel.tables.find(({ id }) => id === oldTarget.id)?.fields.at(-1),
      ).toMatchObject({ id: pickup.fieldId, type: 'Ganzzahl' });
      const crossRelated = {
        ...duplicate('Abhängigkeit an zweitem Ziel'),
        related: [pickup.fieldId],
      };
      current = profile.parse(
        await read(
          post({
            action: 'save',
            profile: { ...current, labels: [...current.labels, crossRelated] },
          }),
        ),
      );
      const undoCrossGoal =
        'Mache die letzte tabellenübergreifende Feldanlage rückgängig.';
      const undoCross = () =>
        propose(current.revision, undoCrossGoal, {
          schema: { undoAcrossTables: true },
        });
      expect(await undoCross()).toEqual({ status: 'blocked' });
      expect(
        (await nativeModel(profileId)).model.tables
          .flatMap(({ fields }) => fields)
          .filter(({ id }) => ids.some(({ fieldId }) => fieldId === id))
          .every(({ archived }) => !archived),
      ).toBe(true);
      current = profile.parse(
        await read(
          post({
            action: 'save',
            profile: {
              ...current,
              subtitle: 'Anderer aktueller Profilstand',
              labels: current.labels.map((label) =>
                label.id === crossRelated.id
                  ? { ...label, related: [] }
                  : label,
              ),
            },
          }),
        ),
      );
      const beforeRights = profileModelForReader(
        (await nativeModel(profileId)).model,
        false,
        { canReadTables: true, role: 'Eigentümer' },
      );
      const nativeWriteRev = z.object({ revision: z.int() }).parse(
        await read(
          mutate(session, settings, {
            profileId,
            revision: current.revision,
            change: {
              action: 'schema',
              tables: beforeRights.tables.map((candidate) => ({
                ...candidate,
                fields: candidate.fields.map((column) =>
                  column.id === pickup.fieldId
                    ? { ...column, write: true }
                    : column,
                ),
              })),
            },
          }),
        ),
      );
      current = { ...current, revision: nativeWriteRev.revision };
      const staleUndoCross = save(
        amendment.parse(await undoCross()).choices[0],
      );
      const changedCrossRecord = z.object({ revision: z.int() }).parse(
        await read(
          mutate(session, records, {
            profileId,
            tableId: oldTarget.id,
            schemaRevision: current.revision,
            recordId: retainedOld.id,
            revision: retainedOld.revision,
            name: 'Synthetische Altzeile',
            values: { [pickup.fieldId]: '0004' },
          }),
        ),
      );
      expect((await post(staleUndoCross)).status).toBe(409);
      expect((await nativeModel(profileId)).revision).toBe(current.revision);
      const approvedUndoCross = save(
        amendment.parse(await undoCross()).choices[0],
      );
      expect(approvedUndoCross.review.schema).toMatchObject({
        undoAcrossTables: {
          addedRevision: beforeCross + 1,
          retained: 1,
          fields: [
            { id: observation.fieldId, tableId: table.id },
            { id: pickup.fieldId, tableId: oldTarget.id },
          ],
        },
      });
      current = profile.parse(await read(post(approvedUndoCross)));
      expect(current.revision).toBe(nativeWriteRev.revision + 1);
      expect(current.subtitle).toBe('Anderer aktueller Profilstand');
      expect(await undoCross()).toEqual({ status: 'blocked' });
      expect(
        current.labels
          .filter(({ id }) => ids.some(({ fieldId }) => fieldId === id))
          .map(({ active }) => active),
      ).toEqual([false, false]);
      const crossSaved = (await nativeModel(profileId)).model;
      expect(
        crossSaved.tables.find(({ id }) => id === table.id)?.fields.at(-1),
      ).toMatchObject({ id: observation.fieldId, archived: true });
      expect(
        crossSaved.tables.find(({ id }) => id === oldTarget.id)?.fields.at(-1),
      ).toMatchObject({ id: pickup.fieldId, archived: true });
      const retainedCrossRecord = await oldRowRaw();
      expect(retainedCrossRecord.revision).toBe(changedCrossRecord.revision);
      expect(jsonValue(retainedCrossRecord.values)).toMatchObject({
        [zone.id]: 'Originalwert 001',
        [pickup.fieldId]: '0004',
      });

      const newTableName = 'Wareneingangsprüfungen';
      const tableCreationGoal = `Lege die Tabelle ${newTableName} mit Sichtstatus als Auswahlliste mit Eingang und Geprüft sowie Prüfstückzahl als Ganzzahl und Ursprungsfach als Beziehung zur Tabelle ${oldTarget.name} an. Ergänze Rückbezug als Beziehung im Materiallager zur Tabelle ${newTableName}.`;
      const creationSchema = {
        table: newTableName,
        createTable: [
          {
            field: 'Sichtstatus',
            add: 'Auswahlliste',
            settings: {
              labels: ['Eingang', 'Geprüft'],
              initialLabels: ['Eingang'],
            },
          },
          { field: 'Prüfstückzahl', add: 'Ganzzahl' },
          {
            field: 'Ursprungsfach',
            add: 'Beziehung',
            settings: { relation: oldTarget.name },
          },
        ],
        linkFrom: [{ field: 'Rückbezug', table: 'Materiallager' }],
      };
      const proposeCreation = (
        goal = tableCreationGoal,
        schema = creationSchema,
      ) => propose(current.revision, goal, { schema });
      expect(
        await proposeCreation(
          tableCreationGoal.replace(newTableName, newTableName + ' Nord'),
        ),
      ).toEqual({ status: 'blocked' });
      expect(
        await proposeCreation(
          tableCreationGoal.replace(' sowie Prüfstückzahl als Ganzzahl', ''),
        ),
      ).toEqual({ status: 'blocked' });
      expect(
        await proposeCreation(
          tableCreationGoal.replace(newTableName, 'Materiallager'),
          { ...creationSchema, table: 'Materiallager' },
        ),
      ).toEqual({ status: 'blocked' });
      expect(
        await proposeCreation(
          tableCreationGoal.replace(
            'im Materiallager zur Tabelle',
            'im Materiallager Nord zur Tabelle',
          ),
        ),
      ).toEqual({ status: 'blocked' });
      expect(
        await proposeCreation(
          tableCreationGoal.replace(
            `zur Tabelle ${oldTarget.name}`,
            'zur Tabelle Materiallager',
          ),
        ),
      ).toEqual({ status: 'blocked' });
      const deniedCreation = save(
        amendment.parse(await proposeCreation()).choices[0],
      );
      await tableRole('Tabelle lesen');
      expect((await post(deniedCreation)).status).toBe(403);
      await tableRole('Tabelle lesen, Tabelle ändern');
      const beforeTargetLoss = save(
        amendment.parse(await proposeCreation()).choices[0],
      );
      await restrictSecond('Team');
      expect((await post(beforeTargetLoss)).status).toBe(403);
      expect(await proposeCreation()).toEqual({ status: 'blocked' });
      await restrictSecond('');
      const reviewedCreation = save(
        amendment.parse(await proposeCreation()).choices[0],
      );
      const creation = reviewedCreation.review.schema;
      if (!creation || !('tableCreation' in creation))
        throw Error('Expected new table preview');
      const [inspectionStatus, inspectionCount, inspectionSource] =
        creation.tableCreation;
      const backLink = creation.linkedFields?.[0];
      if (!backLink)
        throw Error('Expected bundled relationship from existing table');
      expect(backLink).toMatchObject({
        tableId: table.id,
        field: 'Rückbezug',
        addition: {
          type: 'Beziehung',
          settings: { relationId: creation.tableId },
        },
      });
      expect(inspectionSource.addition.settings?.relationId).toBe(oldTarget.id);
      expect(creation).toMatchObject({
        table: newTableName,
        tableCreation: [
          {
            field: 'Sichtstatus',
            addition: {
              type: 'Auswahlliste',
              settings: {
                items: [
                  { label: 'Eingang', initial: true },
                  { label: 'Geprüft', initial: false },
                ],
              },
            },
          },
          { field: 'Prüfstückzahl', addition: { type: 'Ganzzahl' } },
          { field: 'Ursprungsfach', addition: { type: 'Beziehung' } },
        ],
      });
      expect(reviewedCreation.profile.labels.slice(-5)).toMatchObject([
        {
          id: creation.tableId,
          kind: 'area',
          name: newTableName,
          active: true,
        },
        {
          id: inspectionStatus.fieldId,
          kind: 'field',
          related: [creation.tableId],
        },
        {
          id: inspectionCount.fieldId,
          kind: 'field',
          related: [creation.tableId],
        },
        {
          id: inspectionSource.fieldId,
          kind: 'field',
          related: [creation.tableId],
        },
        { id: backLink.fieldId, kind: 'field', related: [table.id] },
      ]);
      expect(
        (await nativeModel(profileId)).model.tables.some(
          ({ id }) => id === creation.tableId,
        ),
      ).toBe(false);
      expect(
        (
          await post({
            ...reviewedCreation,
            review: {
              ...reviewedCreation.review,
              schema: { ...creation, tableId: randomUUID() },
            },
          })
        ).status,
      ).toBe(409);
      const beforeCreate = current.revision;
      current = profile.parse(await read(post(reviewedCreation)));
      expect(current.revision).toBe(beforeCreate + 1);
      const createdTable = (await nativeModel(profileId)).model.tables.find(
        ({ id }) => id === creation.tableId,
      )!;
      expect(createdTable).toMatchObject({
        name: newTableName,
        kind: 'Eigene Tabelle',
        fields: [
          { id: inspectionStatus.fieldId, write: false },
          { id: inspectionCount.fieldId, write: false },
          {
            id: inspectionSource.fieldId,
            write: false,
            options: { relationTableId: oldTarget.id },
          },
        ],
      });
      expect(await proposeCreation()).toEqual({ status: 'blocked' });
      const addedDependency = {
        ...duplicate('Verwendet die neue Tabelle'),
        related: [backLink.fieldId],
      };
      current = profile.parse(
        await read(
          post({
            action: 'save',
            profile: {
              ...current,
              labels: [...current.labels, addedDependency],
            },
          }),
        ),
      );
      const undoCreation = () =>
        propose(
          current.revision,
          `Mache die Anlage der Tabelle ${newTableName} rückgängig.`,
          { schema: { table: newTableName, undoTableCreation: true } },
        );
      expect(await undoCreation()).toEqual({ status: 'blocked' });
      expect(
        (await nativeModel(profileId)).model.tables.find(
          ({ id }) => id === creation.tableId,
        ),
      ).toEqual(createdTable);
      current = profile.parse(
        await read(
          post({
            action: 'save',
            profile: {
              ...current,
              subtitle: 'Profilangabe nach der Tabellenanlage',
              labels: current.labels.map((label) =>
                label.id === addedDependency.id
                  ? { ...label, related: [] }
                  : label,
              ),
            },
          }),
        ),
      );
      const inspectionTables = profileModelForReader(
        (await nativeModel(profileId)).model,
        false,
        { canReadTables: true, role: 'Eigentümer' },
      ).tables;
      const enabled = z.object({ revision: z.int() }).parse(
        await read(
          mutate(session, settings, {
            profileId,
            revision: current.revision,
            change: {
              action: 'schema',
              tables: inspectionTables.map((candidate) => ({
                ...candidate,
                fields: candidate.fields.map((column) =>
                  [
                    inspectionCount.fieldId,
                    inspectionSource.fieldId,
                    backLink.fieldId,
                  ].includes(column.id)
                    ? { ...column, write: true }
                    : column,
                ),
              })),
            },
          }),
        ),
      );
      current = { ...current, revision: enabled.revision };
      const staleUndoCreation = save(
        amendment.parse(await undoCreation()).choices[0],
      );
      const newInspection = z.object({ id: z.uuid(), revision: z.int() }).parse(
        await read(
          mutate(session, records, {
            profileId,
            tableId: creation.tableId,
            schemaRevision: current.revision,
            revision: 0,
            name: 'Synthetische Prüfung',
            values: {
              [inspectionCount.fieldId]: '0005',
              [inspectionSource.fieldId]: retainedOld.id,
            },
          }),
        ),
      );
      const newBacklink = await saveMobileRow(
        { [backLink.fieldId]: newInspection.id },
        whileArchived,
      );
      expect((await post(staleUndoCreation)).status).toBe(409);
      expect((await nativeModel(profileId)).revision).toBe(current.revision);
      const approvedUndoCreation = save(
        amendment.parse(await undoCreation()).choices[0],
      );
      expect(approvedUndoCreation.review.schema).toMatchObject({
        tableId: creation.tableId,
        undoTableCreation: {
          addedRevision: beforeCreate + 1,
          retained: 1,
          retainedLinked: 1,
          links: [{ id: backLink.fieldId, tableId: table.id }],
          fields: [
            { id: inspectionStatus.fieldId },
            { id: inspectionCount.fieldId },
            { id: inspectionSource.fieldId },
          ],
        },
      });
      const archiveCreationKey = Date.now() + '.' + randomUUID();
      const confirmCreationArchive = () =>
        session.fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': archiveCreationKey,
            Origin: origin,
          },
          body: JSON.stringify(approvedUndoCreation),
        });
      current = profile.parse(await read(confirmCreationArchive()));
      expect(current.revision).toBe(enabled.revision + 1);
      expect(profile.parse(await read(confirmCreationArchive()))).toEqual(
        current,
      );
      await tableRole('Tabelle lesen');
      expect((await confirmCreationArchive()).status).toBe(403);
      await tableRole('Tabelle lesen, Tabelle ändern');
      expect(current.subtitle).toBe('Profilangabe nach der Tabellenanlage');
      const archivedCreation = (await nativeModel(profileId)).model;
      expect(
        archivedCreation.tables.some(({ id }) => id === creation.tableId),
      ).toBe(false);
      expect(
        archivedCreation.archivedTables?.find(
          ({ id }) => id === creation.tableId,
        ),
      ).toMatchObject({
        fields: [
          { id: inspectionStatus.fieldId, archived: true },
          { id: inspectionCount.fieldId, archived: true },
          { id: inspectionSource.fieldId, archived: true },
        ],
      });
      expect(
        current.labels
          .filter(({ id }) =>
            [
              creation.tableId,
              inspectionStatus.fieldId,
              inspectionCount.fieldId,
              inspectionSource.fieldId,
              backLink.fieldId,
            ].includes(id),
          )
          .map(({ active }) => active),
      ).toEqual([false, false, false, false, false]);
      expect(await undoCreation()).toEqual({ status: 'blocked' });
      expect(await proposeCreation()).toEqual({ status: 'blocked' });
      const restoreRelationship = (
        tableId: string,
        fieldId: string,
        revision: number,
      ) =>
        mutate(session, settings, {
          profileId,
          revision,
          change: {
            action: 'fieldLifecycle',
            table: tableId,
            field: fieldId,
            state: 'active',
            confirm: true,
          },
        });
      const archivedTarget = await restoreRelationship(
        table.id,
        backLink.fieldId,
        current.revision,
      );
      expect(archivedTarget.status).toBe(409);
      expect(await archivedTarget.json()).toMatchObject({
        error: { metadata: { detail: 'relationshipTargetArchived' } },
      });
      const restoredTableRevision = z.object({ revision: z.int() }).parse(
        await read(
          mutate(session, settings, {
            profileId,
            revision: current.revision,
            change: {
              action: 'restoreTable',
              table: creation.tableId,
              confirm: true,
            },
          }),
        ),
      );
      await read(
        mutate(session, settings, {
          profileId,
          revision: restoredTableRevision.revision,
          change: {
            action: 'fieldLifecycle',
            table: creation.tableId,
            field: inspectionCount.fieldId,
            state: 'active',
            confirm: true,
          },
        }),
      );
      current = profile.parse(await binding());
      const outgoingRestored = z
        .object({ revision: z.int() })
        .parse(
          await read(
            restoreRelationship(
              creation.tableId,
              inspectionSource.fieldId,
              current.revision,
            ),
          ),
        );
      await read(
        restoreRelationship(
          table.id,
          backLink.fieldId,
          outgoingRestored.revision,
        ),
      );
      current = profile.parse(await binding());
      const restoredTableModel = (
        await nativeModel(profileId)
      ).model.tables.find(({ id }) => id === creation.tableId)!;
      expect(
        restoredTableModel.fields.find(
          ({ id }) => id === inspectionCount.fieldId,
        ),
      ).toMatchObject({ archived: false, write: true });
      const reopenedRecord = await read(
        session.fetch(
          records +
            '?' +
            new URLSearchParams({
              profileId,
              tableId: creation.tableId,
              recordId: newInspection.id,
            }),
        ),
      );
      expect(JSON.stringify(reopenedRecord)).toContain('0005');
      expect(JSON.stringify(reopenedRecord)).toContain(retainedOld.id);
      const reopenedLink = await read(
        session.fetch(
          records +
            '?' +
            new URLSearchParams({
              profileId,
              tableId: table.id,
              recordId: newBacklink.id,
            }),
        ),
      );
      expect(JSON.stringify(reopenedLink)).toContain(newInspection.id);
      expect(
        (
          await post({
            ...removal,
            action: 'save',
            profile: { ...removal.profile, revision: removed.revision },
          })
        ).status,
      ).toBe(409);
    }
    if (local) {
      const calls = reply.mock.calls.length;
      vi.mocked(gateway.languageModel).mockImplementationOnce(async () =>
        localDeveloperModel(),
      );
      const proposal = amendment.parse(
        await read(
          post(
            ask(
              final.revision,
              'Ändere den Profilnamen in „Prüfatelier Nord“ und den Untertitel in „Material und Freigabe“. Benenne auch die Kontaktart „Berichtskontakt“ in „Prüfkontakt“ um. Alles andere bleibt gleich.',
            ),
          ),
        ),
      );
      expect(reply).toHaveBeenCalledTimes(calls);
      expect(proposal.status).toBe('preview');
      expect(proposal.choices).toHaveLength(1);
      const review = save(proposal.choices[0]);
      const expected = {
        ...final,
        name: 'Prüfatelier Nord',
        subtitle: 'Material und Freigabe',
        labels: final.labels.map((l) =>
          l.kind === 'contact' && l.name === 'Berichtskontakt'
            ? { ...l, name: 'Prüfkontakt' }
            : l,
        ),
      };
      expect(review.profile).toEqual(expected);
      expect(await binding()).toEqual(final);
      const next = profile.parse(await read(post(review)));
      expect(next).toEqual({ ...expected, revision: final.revision + 1 });
      expect((await post(review)).status).toBe(409);
      expect(await profiles()).toEqual([next]);
      expect(await binding()).toEqual(next);
      expect(await nativeModel(profileId)).toEqual({
        revision: next.revision,
        model: {
          ...stored.model,
          info: { ...stored.model.info, name: expected.name },
        },
      });
      vi.mocked(gateway.languageModel).mockImplementationOnce(async () =>
        localDeveloperModel(),
      );
      const options = amendment.parse(
        await read(
          post(
            ask(
              next.revision,
              'Ändere ausschließlich den Untertitel. Ich schwanke zwischen „Wareneingang“ und „Materialprüfung“. Frage mich vor der Änderung, welche der beiden Varianten ich möchte, und begründe deine Empfehlung.',
            ),
          ),
        ),
      );
      expect(options.status).toBe('question');
      expect(options.question).toBeTruthy();
      expect(options.choices.map((c) => c.profile.subtitle).sort()).toEqual([
        'Materialprüfung',
        'Wareneingang',
      ]);
      expect(options.recommended).toBeDefined();
      for (const option of options.choices) {
        expect(option.profile).toEqual({
          ...next,
          subtitle: option.profile.subtitle,
        });
        expect(option.consequence.trim()).not.toBe('');
      }
      expect(await binding()).toEqual(next);
      const alternative = options.choices[options.recommended === 0 ? 1 : 0];
      const accepted = profile.parse(await read(post(save(alternative))));
      expect(accepted).toEqual({
        ...alternative.profile,
        revision: next.revision + 1,
      });
      expect(await profiles()).toEqual([accepted]);
      expect(
        (await post(save(options.choices[options.recommended!]))).status,
      ).toBe(409);
      expect(await binding()).toEqual(accepted);
      if (process.env.OFFICE_PROFILE_BROWSER === '1') {
        const { reviewProfileInBrowser } =
          await import('../playwright/office-profile-model.js');
        vi.mocked(gateway.languageModel).mockImplementation(async () =>
          localDeveloperModel(),
        );
        await reviewProfileInBrowser(
          app,
          session,
          accepted.name,
          async () => (await binding()).revision,
          async () => {
            await q
              .deleteFrom('crmSettings')
              .where('id', '=', grantId)
              .execute();
          },
        );
        expect(await binding()).toEqual({
          ...accepted,
          revision: accepted.revision + 1,
          subtitle: 'Freigabe nach Sichtprüfung',
        });
      }
      expect(reply).toHaveBeenCalledTimes(calls);
    }
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.close();
  }
}, 300_000);
