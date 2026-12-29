import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import {
  profileTables,
  readProfile,
  updateProfile,
} from '../../server/providers/crm/office-profile.js';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import {
  allowedAttachment,
  attachmentWitness,
} from '../../server/providers/crm/office-editor-filter.js';
import { permittedPreview } from '../../server/providers/crm/office-grants.js';
import {
  flowDefinition,
  saveOfficeFlow,
} from '../../server/providers/crm/office-flows.js';
import {
  manageProvider,
  providerBindings,
} from '../../server/providers/crm/office-editor-provider.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import trials from '../../database/main/migrations/202612180004_office_trials.js';
import {
  changeOfficeState,
  dispatchOfficeTest,
} from '../../server/providers/crm/office-state.js';
import {
  evaluateTrial,
  runTrial,
  listTrials,
} from '../../server/providers/crm/office-trials.js';
import { changeDirectory } from '../../server/providers/crm/office-directory.js';
import { listOfficeFlows } from '../../server/providers/crm/office-flows.js';
import {
  graphIssue,
  officeStep,
  simulateSteps,
} from '../../server/providers/crm/office-steps.js';
import type { z } from 'zod';
import { sheet } from '../../server/providers/crm/office-knowledge.js';
import { auditDefinition } from '../../server/providers/crm/office-audit.js';

const actor = {
  id: 'editor',
  capabilities: { 'settings.manage': true },
  decisions: {},
} as unknown as Actor;
const definition = flowDefinition.parse({
  name: 'Synthetische Prüfung',
  profileId: randomUUID(),
  profileName: 'Werk',
  kind: 'automation',
  start: 'manual',
  event: '',
  instructions: 'Beleg prüfen',
  goals: ['O1'],
  mapping: [],
});

async function allowActivation(
  db: ReturnType<typeof createDatabaseManager>,
  profileId = definition.profileId,
  actions = 'Freigeben',
  role: 'Team' | 'Eigentümer' = 'Team',
) {
  await db
    .query()
    .insertInto('userPreferences')
    .values({
      userId: actor.id,
      key: 'office.r14.' + profileId + '.5.0',
      value: JSON.stringify({
        'Rolle der Testperson': role,
        'Aktionen je Profil': actions,
      }),
    })
    .execute();
}

async function withDb(
  run: (db: ReturnType<typeof createDatabaseManager>) => Promise<void>,
) {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  await db.connect();
  try {
    const builder = db.builder();
    await evidenceMigration.up({ builder } as never);
    for (const migration of [
      bindingSchema,
      versions,
      ledger,
      states,
      profiles,
      trials,
    ])
      await migration.up({ builder } as never);
    await builder.createCollection('userPreferences', (c) => {
      c.string('id');
      c.string('userId');
      c.string('key');
      c.string('updatedAt');
      c.json('value');
    });
    await run(db);
  } finally {
    await db.destroy();
  }
}

describe('Ablauf- und Profilbindungen', () => {
  it('finds a matching attachment under OR but detects the same clauses under AND', () => {
    const values = {
      startKind: 'E-Mail',
      access: ['Anhang', 'Kundenzuordnung'],
      types: ['pdf'],
      mimeA: 'application/pdf',
      customerA: 'Werk',
      gateA: 'UND',
      mimeB: 'application/pdf',
      customerB: 'Werk',
      gateB: 'UND',
      negB: 'Ausschließen',
      keyword: 'AUF',
      combine: 'UND',
    };
    const plan = { ...definition, recipe: { id: 'mail', values } };
    expect(attachmentWitness(values)).toBeUndefined();
    expect(auditDefinition(plan, [])).toContainEqual({
      code: 'conflictingFilter',
      field: 'flow-except',
    });
    const or = { ...values, combine: 'ODER' };
    const witness = attachmentWitness(or)!;
    expect(allowedAttachment(or, witness.fileName, witness.customer)).toBe(
      true,
    );
    expect(allowedAttachment(or, witness.fileName, '')).toBe(false);
    expect(
      attachmentWitness({ ...or, types: ['png'], negB: 'Einschließen' }),
    ).toBeUndefined();
    expect(attachmentWitness({ ...or, access: ['Anhang'] })).toBeUndefined();
  });

  it('detects an exclusion implied by the search and impossible value transitions', () => {
    const sourceSettings = {
      akLabel: '',
      akView: '4' as const,
      akChat: false,
      origin: 'Tabelle' as const,
      view: 'Auswahl' as const,
      secondary: false,
      depth: 1 as const,
      readTables: [],
      parts: [],
      before: 'Offen',
      after: 'Offen',
      time: '10:00',
      repeat: 'Einmalig' as const,
      wait: 1,
      logic: 'Alle' as const,
      conditions: [],
      filter: 'BESTELLUNG 4711',
      except: 'bestellung',
    };
    const d = {
      ...definition,
      start: 'event' as const,
      event: 'CRM-Änderung',
      sourceSettings,
    };
    expect(auditDefinition(d, [])).toHaveLength(2);
    expect(
      auditDefinition(
        {
          ...d,
          sourceSettings: {
            ...sourceSettings,
            after: 'Geprüft',
            except: 'Storno',
          },
        },
        [],
      ),
    ).toEqual([]);
  });

  it('checks compound inclusion and exclusion on a realistic test event', () => {
    const d = {
      ...definition,
      recipe: {
        id: 'mail',
        groups: [
          { name: 'Einkauf', members: ['@einkauf.example'], shared: false },
        ],
        values: {
          startKind: 'E-Mail',
          keyword: 'AUF',
          access: ['Anhang'],
          types: ['pdf'],
          senders: ['Einkauf'],
        },
      },
    };
    const mail = {
      flowId: randomUUID(),
      profileId: d.profileId,
      revision: 1,
      eventId: randomUUID(),
      trigger: 'manual',
      source: 'Testmail',
      eventFacts: {
        sender: 'a@einkauf.example',
        weekday: 1,
        time: '10:00',
        before: '',
        after: '',
        attachment: true,
        fileName: 'AUF.pdf',
      },
    };
    expect(evaluateTrial(d, mail, 'now').status).toBe('completed');
    expect(
      evaluateTrial(
        d,
        { ...mail, eventFacts: { ...mail.eventFacts, attachment: false } },
        'now',
      ).status,
    ).toBe('ignored');
    expect(
      evaluateTrial(
        d,
        {
          ...mail,
          eventFacts: { ...mail.eventFacts, sender: 'a@fremd.example' },
        },
        'now',
      ).status,
    ).toBe('ignored');
  });

  it('requires a reachable target with shared facts and consumes an answer only once', () => {
    const make = (type: z.infer<typeof officeStep>['type']) =>
      officeStep.parse({
        id: randomUUID(),
        type,
        instruction: 'Prüfen',
        scope: ['Beleg'],
        agent: '',
        model: 'Vom Agenten',
        action: 'Lesen',
        pdf: false,
        rule: 'Eindeutiger Treffer',
        yes: 'Weiter',
        no: 'Stopp',
        many: 'Stopp',
        days: 1,
        stop: 'Fachliche Antwort',
        after: 'Weiter',
      });
    const first = make('Entscheidung');
    const second = {
      ...make('Entscheidung'),
      yes: 'Stopp' as const,
      no: 'Weiter' as const,
    };
    const finish = make('Zielaktion');
    expect(graphIssue([first, second, finish], 'automation')).toContain(
      'derselben Eingabe',
    );
    const question = make('Rückfrage');
    const answered = {
      matches: 1,
      elapsed: 0,
      signal: 'Fachliche Antwort' as const,
    };
    expect(graphIssue([first, question, finish], 'automation')).toBe('');
    expect(simulateSteps([first, question, finish], answered)).toBeUndefined();
    const questionAgain = make('Rückfrage');
    expect(
      simulateSteps([question, questionAgain, finish], answered),
    ).toContain('Schritt 2');
    expect(
      graphIssue([question, questionAgain, finish], 'automation'),
    ).toContain('Kein Pfad');
  });

  it('requires explicit mail access for an agent input in a non-mail flow', () => {
    const d = {
      ...definition,
      steps: [{ scope: ['Mailtext'] }] as NonNullable<typeof definition.steps>,
    };
    const rights = (access: string) => ({
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': access,
    });
    expect(permittedPreview(d, rights('Tabelle lesen, Anhänge'))).toBe(false);
    expect(permittedPreview(d, rights('Mailtext'))).toBe(true);
  });

  it('keeps the profile of an existing flow stable and allows an independent copy', async () => {
    await withDb(async (db) => {
      const flowId = randomUUID();
      await saveOfficeFlow(db, actor, {
        flowId,
        expectedRevision: 0,
        definition,
      });
      const copy = { ...definition, profileId: randomUUID() };
      await expect(
        saveOfficeFlow(db, actor, {
          flowId,
          expectedRevision: 1,
          definition: copy,
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        saveOfficeFlow(db, actor, {
          flowId,
          expectedRevision: 1,
          definition,
        }),
      ).resolves.toMatchObject({ revision: 2 });
      await expect(
        saveOfficeFlow(db, actor, {
          flowId: randomUUID(),
          expectedRevision: 0,
          definition: copy,
        }),
      ).resolves.toMatchObject({ revision: 1, definition: copy });
    });
  });

  it('keeps an active version bound to its table and field IDs through a table rename', async () => {
    await withDb(async (db) => {
      const flowId = randomUUID();
      const table = randomUUID();
      const field = randomUUID();
      const profileId = definition.profileId;
      await updateProfile(db, actor, {
        profileId,
        revision: 0,
        change: {
          action: 'schema',
          tables: [
            {
              id: table,
              name: 'Werke',
              kind: 'Eigene Tabelle',
              fields: [
                {
                  id: field,
                  name: 'Verpackung',
                  type: 'Text',
                  read: true,
                  write: true,
                },
              ],
            },
          ],
        },
      });
      const binding = { table, field, type: 'Text' };
      const d = {
        ...definition,
        goals: ['O2' as const],
        mapping: [
          {
            table: 'Werke',
            field: 'Verpackung',
            source: 'Werke.Verpackung',
            binding,
            sourceBinding: binding,
          },
        ],
      };
      await saveOfficeFlow(db, actor, {
        flowId,
        expectedRevision: 0,
        definition: d,
      });
      await db
        .query()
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
      await updateProfile(db, actor, {
        profileId,
        revision: 1,
        change: {
          action: 'reviseTable',
          table,
          name: 'Versandwerke',
          restricted: '',
        },
      });
      const row = await readProfile(db, actor, profileId);
      expect(row.model.tables[0]).toMatchObject({
        id: table,
        name: 'Versandwerke',
      });
      const projected = profileTables(row.model, profileId, row.role);
      expect(auditDefinition(d, projected).map(({ code }) => code)).toEqual([
        'needsReview',
      ]);
      const revoked = structuredClone(row.model);
      revoked.tables[0].fields[0].read = false;
      expect(
        auditDefinition(d, profileTables(revoked)).map(({ code }) => code),
      ).toEqual(['unknownSource', 'unknownTarget', 'needsReview']);
      expect(
        (await readProfile(db, { ...actor, id: 'foreign' }, profileId)).model
          .tables,
      ).toEqual([]);
    });
  });

  it('copies profile drafts with new identities, no field targets, and explicit empty skills', async () => {
    await withDb(async (db) => {
      const first = await changeDirectory(db, actor, {
        action: 'new',
        blank: false,
        kind: 0,
        name: 'Synthetisches Werk',
        private: false,
      });
      const second = await changeDirectory(db, actor, {
        action: 'copy',
        name: 'Anderes Werk',
        profileId: first.profileId,
        revision: first.revision,
        private: true,
      });
      const flows = await listOfficeFlows(db, actor);
      const source = flows.filter(
        (v) => v.definition.profileId === first.profileId,
      );
      const copy = flows.filter(
        (v) => v.definition.profileId === second.profileId,
      );
      expect(source).toHaveLength(3);
      expect(copy).toHaveLength(3);
      expect(
        copy.every((v) => !v.active && v.definition.mapping.length === 0),
      ).toBe(true);
      expect(
        copy.every((v) => !source.some((other) => other.flowId === v.flowId)),
      ).toBe(true);
      const agents = copy
        .flatMap((v) => v.definition.steps ?? [])
        .filter((step) => step.type === 'Agent');
      expect(agents).toHaveLength(2);
      for (const agent of agents)
        expect(agent).toMatchObject({
          skills: [],
          pdf: false,
          agent: 'Agent neu wählen',
        });
    });
  });

  it('dispatches the active revision despite a newer draft and rejects an obsolete activation', async () => {
    await withDb(async (db) => {
      await allowActivation(db);
      const flowId = randomUUID();
      await saveOfficeFlow(db, actor, {
        flowId,
        expectedRevision: 0,
        definition,
      });
      const state = {
        ownerId: actor.id,
        flowId,
        revision: 1,
        sequence: 1,
        state: 'active',
        changedAt: new Date().toISOString(),
      };
      await db.query().insertInto('officeFlowStates').values(state).execute();
      await saveOfficeFlow(db, actor, {
        flowId,
        expectedRevision: 1,
        definition: { ...definition, name: 'Entwurf' },
      });
      const input = {
        flowId,
        profileId: definition.profileId,
        revision: 1,
        eventId: randomUUID(),
        sequence: 1,
        trigger: 'manual',
        source: 'Synthetische Eingabe',
        startView: 4,
      };
      await expect(dispatchOfficeTest(db, actor, input)).resolves.toMatchObject(
        { status: 'completed' },
      );
      await expect(
        dispatchOfficeTest(db, actor, { ...input, revision: 2 }),
      ).rejects.toMatchObject({ status: 409 });
      await db
        .query()
        .insertInto('officeFlowStates')
        .values({ ...state, sequence: 2, state: 'paused' })
        .execute();
      await db
        .query()
        .insertInto('officeFlowStates')
        .values({ ...state, sequence: 3 })
        .execute();
      await expect(
        dispatchOfficeTest(db, actor, { ...input, eventId: randomUUID() }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        dispatchOfficeTest(
          db,
          actor,
          { ...input, sequence: 3, eventId: randomUUID() },
          async () => {
            throw new Error('revoked before recording');
          },
        ),
      ).rejects.toThrow('revoked before recording');
      const { startView: _startView, sequence: _sequence, ...trial } = input;
      await expect(
        runTrial(db, actor, { ...trial, eventId: randomUUID() }, 1),
      ).rejects.toMatchObject({ status: 409 });
      const stored = await db
        .query()
        .selectFrom('officeTrials')
        .select(['revision', 'eventId'])
        .execute();
      expect(stored).toEqual([{ revision: 1, eventId: input.eventId }]);
    });
  });

  it('checks activation rights against the current profile and appends exactly one state', async () => {
    await withDb(async (db) => {
      const flowId = randomUUID();
      const profileId = definition.profileId;
      await updateProfile(db, actor, {
        profileId,
        revision: 0,
        change: { action: 'schema', sample: 'workshop', tables: [] },
      });
      const grant = (actions: string) =>
        JSON.stringify({
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': actions,
        });
      const key = 'office.r14.' + profileId + '.5.0';
      await db
        .query()
        .insertInto('userPreferences')
        .values({
          userId: actor.id,
          key,
          value: grant('Tabelle lesen'),
        })
        .execute();
      await saveOfficeFlow(db, actor, {
        flowId,
        expectedRevision: 0,
        definition,
      });
      const input = {
        flowId,
        profileId,
        revision: 1,
        sequence: 0,
        state: 'active' as const,
        confirm: true as const,
      };
      await expect(changeOfficeState(db, actor, input)).rejects.toMatchObject({
        status: 409,
      });
      expect(
        await db
          .query()
          .selectFrom('officeFlowStates')
          .select('sequence')
          .execute(),
      ).toEqual([]);
      await db
        .query()
        .updateTable('userPreferences')
        .set({ value: grant('Freigeben') })
        .where('key', '=', key)
        .execute();
      await expect(changeOfficeState(db, actor, input)).resolves.toMatchObject({
        sequence: 1,
        state: 'active',
      });
      await expect(changeOfficeState(db, actor, input)).rejects.toMatchObject({
        status: 409,
      });
      expect(
        await db
          .query()
          .selectFrom('officeFlowStates')
          .select('sequence')
          .execute(),
      ).toEqual([{ sequence: 1 }]);
    });
  });

  it('withdraws an old knowledge stamp when the assigned agent or its profile right is revoked', async () => {
    await withDb(async (db) => {
      const prefix = 'office.r14.' + definition.profileId + '.';
      const agent = officeStep.parse({
        id: randomUUID(),
        type: 'Agent',
        instruction: 'Prüfblatt lesen',
        scope: ['Beleg'],
        agent: 'A',
        model: 'Vom Agenten',
        action: 'Lesen',
        pdf: true,
        rule: 'Eindeutiger Treffer',
        yes: 'Weiter',
        no: 'Stopp',
        many: 'Stopp',
        days: 1,
        stop: 'Nie',
        after: 'Weiter',
      });
      const d = { ...definition, steps: [agent] };
      const slot = 'aabbccddeeff';
      const values = {
        sample: { edition: '1' },
        '5.0': { 'Aktionen je Profil': 'Wissen' },
        ['1.0.' + slot]: {
          Name: 'A',
          Werkzeuge: 'PDF',
          Aktionen: 'lesen',
          Modell: 'Kompakt',
          Wissen: 'Profilwissen',
        },
      };
      for (const [key, value] of Object.entries(values))
        await db
          .query()
          .insertInto('userPreferences')
          .values({
            id: randomUUID(),
            userId: actor.id,
            key: prefix + key,
            value: JSON.stringify(value),
          })
          .execute();
      const approved = await sheet(db, actor, d, false);
      expect(approved).toMatchObject({ edition: '1' });
      const historical = { ...d, knowledgeStamp: approved?.stamp };
      await expect(sheet(db, actor, historical)).resolves.toEqual(approved);
      await expect(
        sheet(db, { ...actor, id: 'foreign' }, historical),
      ).resolves.toBeUndefined();
      await db
        .query()
        .updateTable('userPreferences')
        .set({ value: JSON.stringify({ 'Aktionen je Profil': 'Mailtext' }) })
        .where('key', '=', prefix + '5.0')
        .execute();
      await expect(sheet(db, actor, historical)).resolves.toBeUndefined();
      await db
        .query()
        .updateTable('userPreferences')
        .set({ value: JSON.stringify(values['5.0']) })
        .where('key', '=', prefix + '5.0')
        .execute();
      await db
        .query()
        .insertInto('userPreferences')
        .values({
          id: randomUUID(),
          userId: actor.id,
          key: prefix + 'archive.1.0',
          value: JSON.stringify({ [slot]: '1' }),
        })
        .execute();
      await expect(sheet(db, actor, historical)).resolves.toBeUndefined();
    });
  });

  it('blocks archived provider bindings without falling back to legacy simulation', async () => {
    await withDb(async (db) => {
      const slot = 'aabbccddeeff';
      const agents = [{ Name: 'A', Modell: 'Kompakt', Anweisung: 'Prüfen' }];
      const d = { ...definition, kind: 'chat' as const };
      await manageProvider(db, actor, {
        profileId: d.profileId,
        slot,
        action: 'replace',
        expectedRevision: 0,
        candidate: {
          service: 'OpenAI',
          reference: 'valid',
          models: ['Kompakt'],
          tasks: ['Chat'],
          enabled: true,
        },
      });
      const bound = await providerBindings(db.query(), actor.id, d, agents, [
        slot,
      ]);
      expect(bound.refs[0]?.services).toMatchObject([{ slot, revision: 1 }]);
      const archived = await providerBindings(
        db.query(),
        actor.id,
        d,
        agents,
        [slot],
        new Set([slot]),
      );
      expect(archived.issue).toContain('Kein geprüfter Anbieter');
      const foreign = await providerBindings(
        db.query(),
        actor.id,
        { ...d, profileId: randomUUID() },
        agents,
        [slot],
      );
      expect(foreign.refs[0]?.services).toEqual([]);
    });
  });
});

it('records all dry-run controls per revision and atomically replaces exactly the acknowledged active version', async () => {
  await withDb(async (db) => {
    const profileId = definition.profileId;
    const flowId = randomUUID();
    const secondId = randomUUID();
    const key = 'office.r14.' + profileId + '.5.0';
    await db
      .query()
      .insertInto('userPreferences')
      .values({
        userId: actor.id,
        key,
        value: JSON.stringify({
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': 'Freigeben',
        }),
      })
      .execute();
    const approve = {
      profileId,
      flowId,
      revision: 1,
      sequence: 0,
      state: 'active' as const,
      confirm: true as const,
    };
    for (const id of [flowId, secondId]) {
      await saveOfficeFlow(db, actor, {
        flowId: id,
        expectedRevision: 0,
        definition,
      });
      await changeOfficeState(db, actor, { ...approve, flowId: id });
    }
    await saveOfficeFlow(db, actor, {
      flowId,
      expectedRevision: 1,
      definition: { ...definition, name: 'Zweite Fassung' },
    });
    const current = { ...approve, revision: 2, sequence: 1 };
    await expect(
      changeOfficeState(db, actor, { ...current, sequence: 0 }),
    ).rejects.toMatchObject({ status: 409 });
    await changeOfficeState(db, actor, current);
    const active = (await listOfficeFlows(db, actor)).filter((v) => v.active);
    expect(active).toHaveLength(2);
    expect(active.every((v) => !v.launchBlocked)).toBe(true);
    await expect(
      dispatchOfficeTest(db, actor, {
        flowId,
        profileId,
        revision: 2,
        sequence: 1,
        trigger: 'manual',
        source: 'Auswahl',
        eventId: randomUUID(),
        startView: 4,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(active.find((v) => v.flowId === flowId)?.revision).toBe(2);
    expect(active.find((v) => v.flowId === secondId)?.revision).toBe(1);
    const receipts = await db
      .query()
      .selectFrom('officeEditorLedger')
      .select(['entry', 'revision'])
      .where('kind', '=', 'activation')
      .execute();
    expect(receipts).toHaveLength(3);
    const latest = receipts.find((r) => r.revision === 2)!;
    expect(
      typeof latest.entry === 'string'
        ? JSON.parse(latest.entry)
        : latest.entry,
    ).toMatchObject({
      profileId,
      revision: 2,
      sequence: 2,
      positive: true,
      duplicate: true,
      foreign: true,
      empty: true,
      revoked: true,
      ambiguous: true,
      requiresGrant: true,
    });
    expect(
      await db.query().selectFrom('officeTrials').select('eventId').execute(),
    ).toEqual([]);
    await db
      .query()
      .updateTable('userPreferences')
      .set({
        value: JSON.stringify({
          'Rolle der Testperson': 'Eigentümer',
          'Aktionen je Profil': 'Freigeben, Aufgabe',
        }),
      })
      .where('key', '=', key)
      .execute();
    expect(
      (await listOfficeFlows(db, actor))
        .filter((v) => v.active)
        .every((v) => v.launchBlocked),
    ).toBe(true);
    await db
      .query()
      .deleteFrom('userPreferences')
      .where('key', '=', key)
      .execute();
    expect(
      (await listOfficeFlows(db, actor))
        .filter((v) => v.active)
        .every((v) => v.launchBlocked),
    ).toBe(true);
    await expect(
      dispatchOfficeTest(db, actor, {
        flowId,
        profileId,
        revision: 2,
        sequence: 2,
        trigger: 'manual',
        source: 'Auswahl',
        eventId: randomUUID(),
        startView: 4,
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      listTrials(db, actor, { flowId, profileId, revision: 1 }),
    ).rejects.toMatchObject({ status: 403 });
    await changeOfficeState(db, actor, {
      ...current,
      state: 'paused',
      sequence: 2,
    });
    await changeOfficeState(db, actor, {
      ...current,
      state: 'archived',
      sequence: 3,
    });
    expect(
      (await listOfficeFlows(db, actor)).find(
        (v) => v.flowId === flowId && v.revision === 2,
      )?.archived,
    ).toBe(true);
    await expect(
      changeOfficeState(db, actor, { ...current, sequence: 4 }),
    ).rejects.toMatchObject({ status: 409 });
  });
});

it('pins unambiguous legacy names to visible IDs on explicit save', async () => {
  await withDb(async (db) => {
    const profileId = definition.profileId;
    const field = {
      id: randomUUID(),
      name: 'Original',
      type: 'Text',
      read: true,
      write: true,
    };
    const table = {
      id: randomUUID(),
      name: 'Lager',
      fields: [field],
      kind: 'Eigene Tabelle',
    };
    await updateProfile(db, actor, {
      profileId,
      revision: 0,
      change: { action: 'schema', tables: [table] },
    });
    const saved = await saveOfficeFlow(db, actor, {
      flowId: randomUUID(),
      expectedRevision: 0,
      definition: flowDefinition.parse({
        ...definition,
        goals: ['O2'],
        mapping: [
          { source: 'Lager.Original', table: 'Lager', field: 'Original' },
        ],
      }),
    });
    const binding = { table: table.id, field: field.id, type: 'Text' };
    expect(saved.definition.mapping[0]).toMatchObject({
      binding,
      sourceBinding: binding,
    });
    const revised = await updateProfile(db, actor, {
      profileId,
      revision: 1,
      change: {
        action: 'reviseColumn',
        table: table.id,
        field: field.id,
        name: 'Neu',
      },
    });
    expect(
      auditDefinition(
        saved.definition,
        profileTables(revised.model, profileId),
      ),
    ).toEqual([{ code: 'needsReview', field: 'table0' }]);
    expect(
      (await listOfficeFlows(db, actor))[0].definition.mapping[0].field,
    ).toBe('Original');
  });
});
it('T03/T42 resolves field identities after a rename, isolates incompatible types, and hides restricted child fields', async () => {
  await withDb(async (db) => {
    const profileId = definition.profileId;
    const table = randomUUID(),
      pack = randomUUID(),
      plant = randomUUID();
    const columns = [
      { id: pack, name: 'Verpackung', type: 'Text', read: true, write: true },
      { id: plant, name: 'Werk', type: 'Text', read: true, write: true },
    ];
    const model = {
      id: table,
      kind: 'Eigene Tabelle',
      name: 'Versand',
      fields: columns,
    };
    await updateProfile(db, actor, {
      profileId,
      revision: 0,
      change: { action: 'schema', tables: [model] },
    });
    const mapping = columns.map((f) => {
      const binding = { table, field: f.id, type: f.type };
      return {
        source: 'Versand.' + f.name,
        table: 'Versand',
        field: f.name,
        sourceBinding: binding,
        binding,
      };
    });
    const d = flowDefinition.parse({ ...definition, goals: ['O2'], mapping });
    const flowId = randomUUID();
    await saveOfficeFlow(db, actor, {
      flowId,
      expectedRevision: 0,
      definition: d,
    });
    const audit = async () => {
      const profile = await readProfile(db, actor, profileId);
      return auditDefinition(
        (await listOfficeFlows(db, actor))[0].definition,
        profileTables(profile.model, profileId, profile.role),
      );
    };
    await updateProfile(db, actor, {
      profileId,
      revision: 1,
      change: {
        action: 'reviseTable',
        name: 'Logistik',
        table,
        restricted: '',
      },
    });
    expect(await audit()).toEqual([{ code: 'needsReview', field: 'table0' }]);
    await updateProfile(db, actor, {
      profileId,
      revision: 2,
      change: {
        action: 'reviseColumn',
        table,
        field: plant,
        newType: 'Ganzzahl',
        name: 'Werk',
      },
    });
    expect(await audit()).toEqual([
      { code: 'unknownSource', field: 'source1' },
      { code: 'unknownTarget', field: 'table1' },
      { code: 'needsReview', field: 'table0' },
    ]);
    const linked = {
      ...model,
      fields: [
        {
          ...columns[0],
          options: {
            fieldEN: '',
            choices: '',
            currency: '',
            relation: '',
            mandatory: false,
            initial: '',
            recordValue: '',
            visible: ['Leitung' as const],
            legacy: false,
          },
        },
      ],
    };
    const child = {
      ...model,
      id: randomUUID(),
      name: 'Positionen',
      fields: [columns[1]],
      parent: table,
      remote: pack,
    };
    const data = { tables: [linked, child], receipts: [] };
    expect(
      profileTables(data, profileId, 'Team').flatMap((t) => t.read),
    ).toEqual([]);
    expect(
      profileTables(data, profileId, 'Eigentümer').flatMap((t) => t.read),
    ).toEqual(['Verpackung', 'Werk']);
    expect(
      (await readProfile(db, { ...actor, id: 'other' }, profileId)).model
        .tables,
    ).toEqual([]);
  });
});
import { editorCheck } from '../../server/providers/crm/office-editor-check.js';
it('rejects invalid provider replacements, stale revisions, wrong tasks and oversized prompts and selects the available alternate', async () => {
  await withDb(async (db) => {
    const d = { ...definition, kind: 'chat' as const };
    const base = {
      profileId: d.profileId,
      slot: '',
      action: 'replace' as const,
      expectedRevision: 0,
      candidate: {
        service: 'OpenAI' as const,
        reference: 'valid' as const,
        models: ['Kompakt' as const],
        tasks: ['Chat' as const],
        enabled: true,
      },
    };
    const agent = {
      Name: 'Prüfer',
      Modell: 'Kompakt',
      Anweisung: 'Lesen',
      Aktionen: 'lesen',
      Skills: 'Abgleich',
    };
    const lookup = (def = d) =>
      providerBindings(db.query(), actor.id, def, [agent], ['aabbccddeeff']);
    expect(
      await manageProvider(db, actor, { ...base, action: 'check' }),
    ).toMatchObject({ available: true, revision: 0 });
    expect(await manageProvider(db, actor, base)).toMatchObject({
      revision: 1,
    });
    await expect(
      manageProvider(db, actor, {
        ...base,
        expectedRevision: 1,
        candidate: { ...base.candidate, reference: 'invalid' },
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(manageProvider(db, actor, base)).rejects.toMatchObject({
      status: 409,
    });
    expect((await lookup()).refs[0].services).toHaveLength(1);
    expect(
      (await lookup({ ...d, instructions: 'x'.repeat(8200) })).issue,
    ).toContain('Kontext');
    await manageProvider(db, actor, { ...base, slot: 'aabbccddeeff' });
    await manageProvider(db, actor, {
      ...base,
      expectedRevision: 1,
      candidate: { ...base.candidate, tasks: ['Planung'] },
    });
    expect((await lookup()).refs[0].services).toEqual([
      expect.objectContaining({ slot: 'aabbccddeeff', revision: 1 }),
    ]);
    const target = flowDefinition.parse({
      ...definition,
      goals: ['O6'],
      outputSettings: {
        format: 'Bericht',
        write: 'Ergänzen',
        file: 'Original',
        folder: 'A',
        communication: 'Textvorschlag',
        recipient: '',
        task: 'A',
        owner: 'Ich',
        transfer: 'Prüfer',
        review: 'Einzeln',
        subset: 'Auswahl',
        payload: ['Beleg'],
      },
    });
    expect(editorCheck(target, [{ ...agent, Modell: '' }])).toContain(
      'Modell fehlt',
    );
    expect(
      editorCheck(target, [{ ...agent, Skills: 'Recherche' }], true),
    ).toContain('Abgleich');
    expect(editorCheck(target, [agent], true)).toBe('');
  });
});
it('requires a checked workflow agent then runs the rule, scoped agent and target with a pinned model revision', async () => {
  await withDb(async (db) => {
    const { profileId } = definition;
    const flowId = randomUUID();
    const d = flowDefinition.parse({ ...definition, kind: 'workflow' });
    const activate = {
      flowId,
      profileId,
      revision: 1,
      sequence: 0,
      state: 'active' as const,
      confirm: true as const,
    };
    await saveOfficeFlow(db, actor, {
      flowId,
      expectedRevision: 0,
      definition: d,
    });
    await expect(changeOfficeState(db, actor, activate)).rejects.toMatchObject({
      status: 409,
    });
    const keys = [
      [
        '5.0',
        { 'Rolle der Testperson': 'Team', 'Aktionen je Profil': 'Freigeben' },
      ],
      [
        '1.0.aabbccddeeff',
        {
          Name: 'Leser',
          Anweisung: 'Beleg lesen',
          Modell: 'Kompakt',
          Aktionen: 'lesen',
          Skills: 'Abgleich',
        },
      ],
    ] as const;
    for (const [suffix, record] of keys)
      await db
        .query()
        .insertInto('userPreferences')
        .values({
          id: randomUUID(),
          userId: actor.id,
          key: 'office.r14.' + profileId + '.' + suffix,
          value: JSON.stringify(record),
        })
        .execute();
    const model = {
      profileId,
      slot: '',
      action: 'replace' as const,
      expectedRevision: 0,
      candidate: {
        service: 'OpenAI' as const,
        reference: 'valid' as const,
        models: ['Kompakt' as const],
        tasks: ['Vertrieb' as const],
        enabled: true,
      },
    };
    await manageProvider(db, actor, model);
    const steps = ['Entscheidung', 'Agent', 'Zielaktion'].map((type) =>
      officeStep.parse({
        id: randomUUID(),
        type,
        instruction: type === 'Agent' ? 'Beleg prüfen' : 'Ergebnis prüfen',
        scope: ['Beleg'],
        agent: type === 'Agent' ? 'Leser' : '',
        model: 'Vom Agenten',
        skills: ['Abgleich'],
        action: 'Lesen',
        pdf: false,
        rule: 'Eindeutiger Treffer',
        yes: 'Weiter',
        no: 'Stopp',
        many: 'Rückfrage',
        days: 1,
        stop: 'Nie',
        after: 'Weiter',
      }),
    );
    await saveOfficeFlow(db, actor, {
      flowId,
      expectedRevision: 1,
      definition: flowDefinition.parse({ ...d, steps }),
    });
    await changeOfficeState(db, actor, { ...activate, revision: 2 });
    const trial = {
      flowId,
      profileId,
      sequence: 1,
      revision: 2,
      trigger: 'manual',
      startView: 4,
      source: 'Text als Daten',
      eventId: randomUUID(),
      facts: { matches: 1, elapsed: 0, signal: 'Keines' as const },
      modelReply: JSON.stringify({ text: 'Abgleich' }),
    };
    expect(await dispatchOfficeTest(db, actor, trial)).toMatchObject({
      status: 'completed',
      outputs: [{ goal: 'O1', text: 'Abgleich' }],
    });
    expect(
      await dispatchOfficeTest(db, actor, {
        ...trial,
        eventId: randomUUID(),
        facts: { ...trial.facts, matches: 2 },
      }),
    ).toMatchObject({ status: 'blocked', outputs: [] });
    expect(
      await dispatchOfficeTest(db, actor, {
        ...trial,
        eventId: randomUUID(),
        modelReply: JSON.stringify({ text: 'Abgleich', send: true }),
      }),
    ).toMatchObject({ status: 'blocked', outputs: [] });
    await manageProvider(db, actor, {
      ...model,
      expectedRevision: 1,
      candidate: { ...model.candidate, enabled: false },
    });
    await expect(
      dispatchOfficeTest(db, actor, { ...trial, eventId: randomUUID() }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
it('sichert Bestandswerte, Beziehungen und Schlüssel beim Schemawechsel', async () => {
  await withDb(async (db) => {
    const profileId = definition.profileId;
    const options = {
      fieldEN: '',
      choices: '',
      currency: '',
      relation: '',
      mandatory: true,
      initial: '0',
      recordValue: '12345',
      visible: ['Leitung' as const],
      legacy: true,
    };
    const f = {
      id: randomUUID(),
      name: 'Stückzahl',
      read: true,
      write: true,
      type: 'Ganzzahl',
      options,
    };
    const key = {
      id: randomUUID(),
      name: 'Werk',
      read: true,
      write: true,
      type: 'Text',
    };
    const parent = {
      id: randomUUID(),
      kind: 'Eigene Tabelle',
      name: 'Bestand',
      fields: [key, f],
      key: [key.id],
    };
    const child = {
      id: randomUUID(),
      kind: 'Eigene Tabelle',
      name: 'Teile',
      parent: parent.id,
      remote: key.id,
      fields: [{ ...key, id: randomUUID() }],
    };
    const schema = (
      tables: Awaited<ReturnType<typeof readProfile>>['model']['tables'],
    ) => ({ action: 'schema' as const, tables });
    await updateProfile(db, actor, {
      profileId,
      revision: 0,
      change: schema([parent, child]),
    });
    const revise = {
      action: 'reviseColumn' as const,
      table: parent.id,
      field: f.id,
      name: f.name,
      options,
    };
    const tryChange = (change: Parameters<typeof updateProfile>[2]['change']) =>
      updateProfile(db, actor, { profileId, revision: 1, change });
    for (const change of [
      schema([{ ...parent, key: [f.id] }, child]),
      schema([parent, { ...child, remote: f.id }]),
      schema([
        {
          ...parent,
          fields: [key, { ...f, options: { ...options, recordValue: '' } }],
        },
        child,
      ]),
      { ...revise, newType: 'Datum' as const },
      {
        ...revise,
        newType: 'Text' as const,
        options: {
          ...options,
          recordValue: '',
          initial: '',
          mandatory: false,
          legacy: false,
        },
      },
      {
        ...revise,
        newType: 'Dezimalzahl' as const,
        options: { ...options, recordValue: '7' },
      },
      {
        ...revise,
        newType: 'Dezimalzahl' as const,
        field: key.id,
        name: key.name,
      },
    ])
      await expect(tryChange(change)).rejects.toMatchObject({ status: 409 });
    expect((await readProfile(db, actor, profileId)).revision).toBe(1);
    await tryChange({ ...revise, newType: 'Dezimalzahl' });
    const result = await readProfile(db, actor, profileId);
    expect(result.revision).toBe(2);
    expect(result.model.tables).toMatchObject([
      { ...parent, fields: [key, { ...f, type: 'Dezimalzahl' }] },
      child,
    ]);
    const changeAt = (
      revision: number,
      change: typeof revise & { newType?: 'Ganzzahl' },
    ) => updateProfile(db, actor, { profileId, revision, change });
    const renamed = { ...revise, name: 'Menge' };
    await changeAt(2, renamed);
    const back = await changeAt(3, { ...renamed, newType: 'Ganzzahl' });
    expect(back.model.tables[0].fields[1]).toEqual({ ...f, name: 'Menge' });
    expect(back.model).toMatchObject({
      fieldRevisions: { [f.id]: { display: 3, type: 4, value: 1 } },
    });
    const fractional = { ...options, recordValue: '12345,1' };
    await updateProfile(db, actor, {
      profileId,
      revision: 4,
      change: { ...renamed, newType: 'Dezimalzahl' },
    });
    await changeAt(5, { ...renamed, options: fractional });
    await expect(
      changeAt(6, { ...renamed, options: fractional, newType: 'Ganzzahl' }),
    ).rejects.toMatchObject({ status: 409 });
    const kept = await readProfile(db, actor, profileId);
    expect(kept.model.tables[0].fields[1].options?.recordValue).toBe('12345,1');
    expect(kept.model).toMatchObject({
      fieldRevisions: { [f.id]: { display: 3, type: 5, value: 6 } },
    });
  });
});
it('requires one enabled provider covering every selected duty', async () => {
  await withDb(async (db) => {
    const d = flowDefinition.parse({ ...definition, goals: ['O3', 'O5'] });
    const bind = (
      expectedRevision: number,
      tasks: ('Dokumente' | 'Planung')[],
      enabled = true,
    ) =>
      manageProvider(db, actor, {
        profileId: d.profileId,
        slot: '',
        action: 'replace',
        expectedRevision,
        candidate: {
          service: 'OpenAI',
          reference: 'valid',
          tasks,
          models: ['Kompakt'],
          enabled,
        },
      });
    const check = () =>
      providerBindings(
        db.query(),
        actor.id,
        d,
        [{ Name: 'A', Modell: 'Kompakt', Anweisung: 'Lesen' }],
        [],
      );
    await bind(0, ['Dokumente']);
    expect((await check()).issue).toContain('Anbieter');
    await bind(1, ['Dokumente', 'Planung']);
    expect((await check()).issue).toBe('');
    expect(await bind(2, ['Dokumente', 'Planung'], false)).toMatchObject({
      available: false,
      models: [],
    });
    expect((await check()).issue).toContain('Anbieter');
  });
});
it('binds activations to approval rules, sender and connection variants but isolates unrelated profiles and preferences', async () => {
  await withDb(async (db) => {
    await allowActivation(db);
    const profileId = definition.profileId,
      flowId = randomUUID();
    const set = async (id: string, k: string) =>
      db
        .query()
        .insertInto('userPreferences')
        .values({
          userId: actor.id,
          key: 'office.r14.' + id + '.' + k,
          value: JSON.stringify({ name: 'Test' }),
        })
        .execute();
    await saveOfficeFlow(db, actor, {
      flowId,
      expectedRevision: 0,
      definition,
    });
    await changeOfficeState(db, actor, {
      profileId,
      flowId,
      revision: 1,
      sequence: 0,
      state: 'active',
      confirm: true,
    });
    const blocked = async () =>
      (await listOfficeFlows(db, actor)).find((v) => v.active)?.launchBlocked;
    await set(randomUUID(), '7.1');
    await set(profileId, 'theme');
    expect(await blocked()).toBe(false);
    for (const key of [
      '7.1',
      '2.1.aabbccddeeff',
      'archive.2.1',
      '3.0',
      '5.0',
    ]) {
      if (key === '5.0')
        await db
          .query()
          .deleteFrom('userPreferences')
          .where('key', '=', 'office.r14.' + profileId + '.5.0')
          .execute();
      await set(profileId, key);
      expect(await blocked()).toBe(true);
      await db
        .query()
        .deleteFrom('userPreferences')
        .where('key', '=', 'office.r14.' + profileId + '.' + key)
        .execute();
      if (key === '5.0') {
        expect(await blocked()).toBe(true);
        await allowActivation(db);
      }
      expect(await blocked()).toBe(false);
    }
  });
});
import receipts from '../../database/main/migrations/202611020002_create_mutation_receipts.js';
it('uses native receipts for immutable drafts and state changes without retaining prompts or repeating an activation', async () => {
  await withDb(async (db) => {
    await allowActivation(db);
    await receipts.up({ builder: db.builder() } as never);
    const flowId = randomUUID(),
      key = Date.now() + '.' + randomUUID(),
      activationKey = Date.now() + '.' + randomUUID();
    const input = { flowId, expectedRevision: 0, definition };
    const first = await saveOfficeFlow(db, actor, input, key);
    expect(await saveOfficeFlow(db, actor, input, key)).toEqual(first);
    await expect(
      saveOfficeFlow(
        db,
        actor,
        { ...input, definition: { ...definition, name: 'Fremd' } },
        key,
      ),
    ).rejects.toThrow();
    const state = {
      profileId: definition.profileId,
      flowId,
      revision: 1,
      sequence: 0,
      state: 'active' as const,
      confirm: true as const,
    };
    const activated = await changeOfficeState(db, actor, state, activationKey);
    expect(await changeOfficeState(db, actor, state, activationKey)).toEqual(
      activated,
    );
    await expect(
      changeOfficeState(db, actor, state, Date.now() + '.' + randomUUID()),
    ).rejects.toThrow();
    const rows = await db
      .query()
      .selectFrom('mutationReceipts')
      .selectAll()
      .execute();
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain(definition.instructions);
    const untrusted = { ...actor, via: 'other' } as unknown as Actor;
    await expect(
      saveOfficeFlow(db, untrusted, input, key),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      changeOfficeState(db, untrusted, state, activationKey),
    ).rejects.toMatchObject({ status: 403 });
  });
});

it('invalidates an approved table reader when its parent access changes, even after restoration', async () => {
  await withDb(async (db) => {
    const profileId = randomUUID(),
      flowId = randomUUID();
    await allowActivation(
      db,
      profileId,
      'Tabelle lesen, Tabelle ändern, Freigeben',
      'Eigentümer',
    );
    const table = (name: string) => ({
      id: randomUUID(),
      name,
      kind: 'Eigene Tabelle',
      fields: [
        {
          id: randomUUID(),
          name: 'Eintrag',
          type: 'Text',
          read: true,
          write: true,
        },
      ],
    });
    const parent = table('Werk'),
      other = table('Andere'),
      base = table('Lager');
    const child = {
      ...base,
      parent: parent.id,
      remote: parent.fields[0].id,
      join: base.fields[0].id,
      link: '1 : n' as const,
    };
    await updateProfile(db, actor, {
      profileId,
      revision: 0,
      change: { action: 'schema', tables: [parent, child, other] },
    });
    const d = flowDefinition.parse({
      ...definition,
      profileId,
      sourceSettings: {
        akLabel: '',
        akView: '4',
        akChat: false,
        origin: 'Tabelle',
        view: 'Auswahl',
        secondary: false,
        depth: 1,
        readTables: ['profile:' + child.id],
        parts: [],
        before: 'Offen',
        after: 'Geprüft',
        time: '10:00',
        repeat: 'Einmalig',
        wait: 1,
        logic: 'Alle',
        conditions: [],
        filter: '',
        except: '',
      },
    });
    await saveOfficeFlow(db, actor, {
      flowId,
      expectedRevision: 0,
      definition: d,
    });
    const activate = {
      profileId,
      flowId,
      revision: 1,
      sequence: 0,
      state: 'active' as const,
      confirm: true as const,
    };
    await changeOfficeState(db, actor, activate);
    const blocked = async () =>
      (await listOfficeFlows(db, actor)).find((v) => v.active)?.launchBlocked;
    expect(await blocked()).toBe(false);
    const restrict = (
      t: typeof parent,
      revision: number,
      restricted: 'Team' | '',
    ) =>
      updateProfile(db, actor, {
        profileId,
        revision,
        change: {
          action: 'reviseTable',
          table: t.id,
          name: t.name,
          restricted,
        },
      });
    await restrict(other, 1, 'Team');
    expect(await blocked()).toBe(false);
    const dispatch = (sequence = 1) =>
      dispatchOfficeTest(db, actor, {
        profileId,
        flowId,
        revision: 1,
        sequence,
        trigger: 'manual',
        startView: 4,
        source: 'Synthetic',
        eventId: randomUUID(),
      });
    await restrict(parent, 2, 'Team');
    expect(await blocked()).toBe(true);
    await expect(dispatch()).rejects.toMatchObject({ status: 403 });
    await restrict(parent, 3, '');
    expect(await blocked()).toBe(true);
    await expect(dispatch()).rejects.toMatchObject({ status: 403 });
    expect(
      await db.query().selectFrom('officeTrials').select('eventId').execute(),
    ).toEqual([]);
    await changeOfficeState(db, actor, {
      ...activate,
      sequence: 1,
      state: 'paused',
    });
    await changeOfficeState(db, actor, { ...activate, sequence: 2 });
    await expect(dispatch()).rejects.toMatchObject({ status: 409 });
    await expect(dispatch(3)).resolves.toMatchObject({ status: 'completed' });
    expect(await blocked()).toBe(false);
  });
});

it('keeps an unconfigured profile limited to unconnected drafts and denies activation until an explicit grant', async () => {
  await withDb(async (db) => {
    const { profilePermits } =
      await import('../../server/providers/crm/office-grants.js');
    const { sourceDefaults } =
      await import('../../server/providers/crm/office-flow-defaults.js');
    expect(await profilePermits(db, actor, definition)).toBe(true);
    for (const goal of ['O2', 'O3', 'O4', 'O5', 'O6'] as const)
      expect(
        await profilePermits(db, actor, { ...definition, goals: [goal] }),
      ).toBe(false);
    for (const parts of [[], ['Mailtext'], ['Anhänge']] as const) {
      const mail = flowDefinition.parse({
        ...definition,
        sourceSettings: { ...sourceDefaults, parts },
      });
      expect(await profilePermits(db, actor, mail)).toBe(false);
    }
    expect(await profilePermits(db, actor, definition, undefined, true)).toBe(
      false,
    );
    const flowId = randomUUID();
    await saveOfficeFlow(db, actor, {
      flowId,
      expectedRevision: 0,
      definition,
    });
    const activation = {
      profileId: definition.profileId,
      flowId,
      revision: 1,
      sequence: 0,
      state: 'active' as const,
      confirm: true as const,
    };
    await expect(
      changeOfficeState(db, actor, activation),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await db.query().selectFrom('officeFlowStates').selectAll().execute(),
    ).toHaveLength(0);
    await allowActivation(db);
    await changeOfficeState(db, actor, activation);
    expect(await profilePermits(db, actor, definition, undefined, true)).toBe(
      true,
    );
    expect(
      await profilePermits(db, actor, { ...definition, goals: ['O2'] }),
    ).toBe(false);
    await db
      .query()
      .deleteFrom('userPreferences')
      .where('userId', '=', actor.id)
      .execute();
    expect(await profilePermits(db, actor, definition, undefined, true)).toBe(
      false,
    );
  });
});
