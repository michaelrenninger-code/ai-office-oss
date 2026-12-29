import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { databaseManagerToken } from '@nocobase/db';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  sourceDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import {
  officeAgentReceipt,
  officeAgentSnapshot,
} from '../../server/providers/crm/office-editor-store-agents.js';
import {
  flowDefinition,
  flowVersion,
} from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { reviewOfficeInstructions } from '../../server/providers/crm/office-instruction-review.js';
import { manualReceipt } from '../../server/providers/crm/office-manual-context.js';
import type { ProfileRule } from '../../server/providers/crm/office-profile-rules.js';
import { profileView } from '../../server/providers/crm/office-profile.js';
import {
  trialEntry,
  trialReport,
} from '../../server/providers/crm/office-trials.js';
import {
  agents,
  editorSession,
  flows,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';

const profilePath = '/systemSettings/officeProfile';
const directory = '/systemSettings/officeDirectory';
const manual = flows + '/manual';
const trial = flows + '/trial';
const instruction = 'Prüfe die freigegebenen Firmenangaben.';
const companyName = 'Nordstern Partner';
const slot = '000000000001';
const kinds = ['automation', 'workflow', 'chat'] as const;

const profileIdResult = z.object({ profileId: z.uuid() });
const idResult = z.object({ id: z.uuid() });

async function read<T>(response: Response, schema: z.ZodType<T>, status = 200) {
  const { data } = await response.json();
  expect(response.status).toBe(status);
  return schema.parse(data);
}

function industryRules(
  industry: string,
  companyId: string,
  values: { term: string; unit: string; currency: string; knowledge: string },
) {
  function rule(
    kind: ProfileRule['kind'],
    key: string,
    value: string,
    customerId = '',
  ): ProfileRule {
    return {
      id: randomUUID(),
      kind,
      key,
      value,
      scope: customerId ? 'customer' : 'general',
      customerId,
      source: industry,
      priority: 1,
      approved: true,
      until: '',
    };
  }
  return {
    baseline: [
      rule('term', 'Position', 'Belegposition'),
      rule('knowledge', 'Prüfung', 'Menschliche Rückfrage zulässig'),
    ],
    overrides: [
      rule('term', 'Position', values.term, companyId),
      rule('unit', 'Menge', values.unit, companyId),
      rule('currency', 'Preis', values.currency, companyId),
      rule('knowledge', 'Nachweis', values.knowledge, companyId),
    ],
  };
}

it('A-213 reopens two industries and fences their customer rules and effects independently', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const app = await startEditorTestApp();
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('A-213 uses local requests only'));
  try {
    const admin = await editorSession(app);
    const db = app.application.container.resolve(databaseManagerToken);
    const prefs = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    const authz = app.application.container.resolve(authorizationToken);
    const settings = 'a213-settings-operator';
    await authz.permissionSets.create({
      key: settings,
      title: 'A-213 settings operator',
      grants: [
        {
          resource: { type: 'settings', id: 'crm' },
          actions: [{ action: 'manage' }],
        },
        {
          resource: { type: 'crm', id: 'settings' },
          actions: [{ action: 'manage' }],
        },
      ],
    });

    async function prepare(
      slug: string,
      industry: string,
      mandateId: string,
      values: Parameters<typeof industryRules>[2],
    ) {
      const q = db.query();
      await q
        .insertInto('officeAcqMandates')
        .values({
          id: mandateId,
          ownerId: admin.user.id,
          slug,
          label: industry,
          programIndustries: JSON.stringify([industry]),
        })
        .execute();
      const credentials = {
        email: slug + '@a213.example.test',
        password: 'synthetic-a213-password',
      };
      const { id: ownerId } = await read(
        await mutate(admin, '/users', {
          ...credentials,
          name: industry,
          roleScopes: {
            app: ['crm-sales-manager', 'office-acq-read-' + mandateId],
          },
        }),
        z.object({ id: z.string().min(1) }),
        201,
      );
      await authz.permissionSets.assign({
        permissionSet: settings,
        subject: { type: 'user', id: ownerId },
      });
      const session = await editorSession(app, credentials);
      await q
        .updateTable('officeAcqMandates')
        .set({ ownerId })
        .where('id', '=', mandateId)
        .execute();
      const { id: companyId } = await read(
        await mutate(session, '/companies', { name: companyName }),
        idResult,
        201,
      );
      const { id: noOverrideId } = await read(
        await mutate(session, '/companies', {
          name: 'Firma ohne Kundenregeln',
        }),
        idResult,
        201,
      );
      await q
        .insertInto('officeAcqMembers')
        .values([
          {
            id: randomUUID(),
            companyId,
            mandateId,
            externalId: 'customer-101',
            industry,
          },
          {
            id: randomUUID(),
            companyId: noOverrideId,
            mandateId,
            externalId: 'customer-102',
            industry,
          },
        ])
        .execute();

      const { profileId } = await read(
        await mutate(session, directory, {
          action: 'new',
          name: industry,
          kind: 0,
          private: true,
          blank: true,
        }),
        profileIdResult,
      );
      const setKnowledge = (allowed: boolean) =>
        prefs.set(ownerId, profileRightsKey(profileId), {
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': allowed
            ? 'Tabelle lesen, Wissen'
            : 'Tabelle lesen',
        });
      await setKnowledge(true);
      const { baseline, overrides } = industryRules(
        industry,
        companyId,
        values,
      );
      const rules = [...baseline, ...overrides];
      const profile = await read(
        await mutate(session, profilePath, {
          profileId,
          revision: 1,
          change: { action: 'rules', rules },
        }),
        profileView,
      );
      const value = {
        Name: 'Kundenprüfung',
        Aufgabe: instruction,
        Anweisung: instruction,
        Modell: 'Lokal',
        Skills: 'Abgleich',
        Aktionen: 'lesen',
      };
      const agent = await read(
        await mutate(session, agents, {
          action: 'save',
          profileId,
          slot,
          expectedUserId: ownerId,
          expected: null,
          value,
        }),
        officeAgentReceipt,
      );
      const saved = new Map<
        (typeof kinds)[number],
        z.infer<typeof flowVersion>
      >();
      for (const kind of kinds) {
        const definition = flowDefinition.parse({
          kind,
          profileId,
          profileName: industry,
          name: 'Kundenprüfung ' + kind,
          start: kind === 'chat' ? 'dialog' : 'manual',
          event: '',
          instructions: instruction,
          goals: ['O1'],
          mapping: [],
          sourceSettings: {
            ...sourceDefaults,
            akView: '9',
            origin: 'Kunde',
            view: 'Auswahl',
            parts: [],
            secondary: false,
            readTables: ['crm:crmCompanies'],
          },
          ...(kind !== 'automation' && {
            ruleIds: baseline.map((rule) => rule.id),
            steps: [
              {
                ...step('Agent', instruction, value.Name),
                agentSlot: slot,
                action: 'Lesen',
              },
              step('Zielaktion', 'Ergebnis anzeigen.'),
            ],
          }),
        });
        saved.set(
          kind,
          await read(
            await mutate(session, flows, {
              flowId: randomUUID(),
              expectedRevision: 0,
              definition,
            }),
            flowVersion,
          ),
        );
      }
      const automation = saved.get('automation')!;
      // Reuse a legacy active revision as a prerequisite. D1 covers release.
      await q
        .insertInto('officeFlowStates')
        .values({
          ownerId,
          flowId: automation.flowId,
          revision: automation.revision,
          state: 'active',
          sequence: 1,
          changedAt: new Date().toISOString(),
        })
        .execute();
      return {
        credentials,
        ownerId,
        companyId,
        noOverrideId,
        profileId,
        profile,
        baseline,
        overrides,
        rules,
        agent,
        value,
        saved,
        automation,
        setKnowledge,
      };
    }

    const printing = await prepare('printing', 'Druck', 'a'.repeat(64), {
      term: 'Druckbogen',
      unit: 'Bogen',
      currency: 'CHF',
      knowledge: 'Farbfreigabe',
    });
    const energy = await prepare(
      'energy',
      'Energiedienstleistung',
      'b'.repeat(64),
      {
        term: 'Verbrauchszeile',
        unit: 'kWh',
        currency: 'SEK',
        knowledge: 'Zählerbeleg',
      },
    );
    expect(printing.companyId).not.toBe(energy.companyId);

    async function reopen(subject: typeof printing, other: typeof printing) {
      const session = await editorSession(app, subject.credentials);
      const own = '?profileId=' + subject.profileId;
      const foreign = '?profileId=' + other.profileId;
      const profile = await read(
        await session.fetch(profilePath + own),
        profileView,
      );
      expect(profile.model.rules).toEqual(subject.rules);
      const inventory = z.array(officeAgentSnapshot);
      expect(
        await read(await session.fetch(agents + own), inventory),
      ).toMatchObject([{ ...subject.agent, value: subject.value }]);
      const reopened = await read(
        await session.fetch(flows),
        z.array(flowVersion),
      );
      expect(reopened).toHaveLength(3);
      for (const [kind, version] of subject.saved) {
        expect(
          reopened.find((row) => row.definition.kind === kind),
        ).toMatchObject({
          flowId: version.flowId,
          revision: version.revision,
          definition: version.definition,
        });
      }
      expect(
        await read(await session.fetch(agents + foreign), inventory),
      ).toEqual([]);
      const foreignProfile = await read(
        await session.fetch(profilePath + foreign),
        profileView,
      );
      expect(foreignProfile.model.rules).toBeUndefined();
      return session;
    }

    function customerRun(subject: typeof printing, companyId: string) {
      return {
        profileId: subject.profileId,
        flowId: subject.automation.flowId,
        revision: subject.automation.revision,
        sequence: 1,
        start: 'manual' as const,
        startView: 9,
        context: { entity: 'companies' as const, id: companyId },
        selection: { mode: 'marked' as const, ids: [companyId] },
        goals: ['O1'],
        fields: ['name'],
        payload: instruction,
        operationId: randomUUID(),
      };
    }
    const report = z.object({ receipt: manualReceipt });
    async function open(
      session: Awaited<ReturnType<typeof editorSession>>,
      request: ReturnType<typeof customerRun>,
    ) {
      const { receipt } = await read(
        await mutate(session, manual, {
          action: 'start',
          request,
        }),
        report,
      );
      return {
        request,
        runId: receipt.runId,
        expectedRevision: receipt.revision,
      };
    }
    const review = (subject: typeof printing, input: unknown) =>
      reviewOfficeInstructions(
        db,
        async () => crmActor(authz, { id: subject.ownerId }),
        input,
      );

    const printSession = await reopen(printing, energy);
    const energySession = await reopen(energy, printing);
    const printRun = await open(
      printSession,
      customerRun(printing, printing.companyId),
    );
    const energyRun = await open(
      energySession,
      customerRun(energy, energy.companyId),
    );
    const printReview = await review(printing, printRun);
    const energyReview = await review(energy, energyRun);
    for (const [subject, result] of [
      [printing, printReview],
      [energy, energyReview],
    ] as const) {
      expect(result).toMatchObject({
        status: 'ready',
        companyId: subject.companyId,
        profileRevision: subject.profile.revision,
        instruction,
      });
      if (result.status !== 'ready')
        throw new Error('Missing customer context');
      expect(result.rules).toEqual(
        expect.arrayContaining([subject.baseline[1], ...subject.overrides]),
      );
      expect(result.rules).toHaveLength(5);
    }
    const fallback = await open(
      printSession,
      customerRun(printing, printing.noOverrideId),
    );
    expect(await review(printing, fallback)).toMatchObject({
      status: 'ready',
      companyId: printing.noOverrideId,
      rules: printing.baseline,
    });
    for (const companyId of [energy.companyId, randomUUID()]) {
      expect(
        (
          await mutate(printSession, manual, {
            action: 'start',
            request: customerRun(printing, companyId),
          })
        ).status,
      ).toBe(403);
    }

    function ruleTrial(subject: typeof printing, kind: 'workflow' | 'chat') {
      const version = subject.saved.get(kind)!;
      return {
        profileId: subject.profileId,
        flowId: version.flowId,
        revision: version.revision,
        eventId: randomUUID(),
        trigger: kind === 'chat' ? 'dialog' : 'manual',
        source: instruction,
        modelReply: instruction,
      };
    }
    await printing.setKnowledge(false);
    const reopenedPrint = await reopen(printing, energy);
    expect(await review(printing, printRun)).toEqual({
      status: 'blocked',
      reason: 'stale',
    });
    const newRun = await open(
      reopenedPrint,
      customerRun(printing, printing.companyId),
    );
    expect(await review(printing, newRun)).toEqual({
      status: 'blocked',
      reason: 'knowledgeUnavailable',
    });
    expect(await review(energy, energyRun)).toEqual(energyReview);

    for (const kind of ['workflow', 'chat'] as const) {
      const printTrial = ruleTrial(printing, kind);
      const energyTrial = ruleTrial(energy, kind);
      expect(
        await read(await mutate(reopenedPrint, trial, printTrial), trialReport),
      ).toMatchObject({
        status: 'blocked',
        reason: 'Rolle oder Quellenzugriff im Fachprofil gesperrt.',
        outputs: [],
      });
      const effect = await read(
        await mutate(energySession, trial, energyTrial),
        trialReport,
      );
      expect(effect).toMatchObject({
        status: 'completed',
        outputs: [{ text: instruction }],
        ruleContext: { rules: energy.baseline },
      });
      const params = new URLSearchParams({
        flowId: energyTrial.flowId,
        profileId: energyTrial.profileId,
        revision: String(energyTrial.revision),
      });
      const history = await read(
        await energySession.fetch(trial + '?' + params),
        z.array(trialEntry),
      );
      expect(history).toMatchObject([
        { eventId: energyTrial.eventId, status: 'completed' },
      ]);
      expect(history[0]?.ruleContext).toBeUndefined();
    }
    expect(network).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
    try {
      await app.close();
    } finally {
      vi.unstubAllEnvs();
    }
  }
}, 30_000);
