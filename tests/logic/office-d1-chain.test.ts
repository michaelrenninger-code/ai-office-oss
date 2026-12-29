// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { z } from 'zod';
import { expect, it, vi } from 'vitest';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { auditorReport } from '../../server/providers/crm/office-auditor-proof.js';
import { editorChangeResult } from '../../server/providers/crm/office-editor-change.js';
import { editorCountryModelAuthorizationId } from '../../server/providers/crm/office-editor-model-country.js';
import { editorModelResult } from '../../server/providers/crm/office-editor-model-consent.js';
import {
  flowDefinition,
  flowVersion,
} from '../../server/providers/crm/office-flows.js';
import {
  data,
  editorSession,
  flows,
  mutate,
  preferences,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { languageModelOf } from '../setup/model-fake.js';

type Session = Awaited<ReturnType<typeof editorSession>>;

it('A-205 preserves a competing edit through D1 rejection, targeted correction and personal activation', async () => {
  const app = await startEditorTestApp();
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(
      new Error('A-205 only uses the isolated application and model adapter'),
    );
  let unregister: (() => void) | undefined;
  try {
    const session = await editorSession(app);
    const concurrent = await editorSession(app);
    // Private revisions are owner-scoped. The confirmation session is separate,
    // but represents the same owner.
    const confirmer = await editorSession(app);
    const owner = session.user.id;
    const agents = app.application.container.resolve(agentsToken);
    const q = app.database.query();

    const { profileId } = await data<{ profileId: string }>(
      await mutate(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name: 'Synthetic A-205 profile',
        kind: 0,
        private: true,
        blank: true,
      }),
    );
    await data(
      await mutate(
        session,
        preferences + '/office.r14.' + profileId + '.5.0',
        {
          value: {
            'Rolle der Testperson': 'Team',
            'Aktionen je Profil': 'Freigeben, Aufgabe, Tabelle lesen',
          },
          expectedUserId: owner,
        },
        'PUT',
      ),
    );
    const flowId = randomUUID();
    const definition = flowDefinition.parse({
      profileId,
      profileName: 'Synthetic A-205 profile',
      name: 'Synthetic A-205 flow',
      instructions: 'Check the company country.',
      goals: ['O1'],
      kind: 'automation',
      event: '',
      start: 'manual',
      mapping: [],
      sourceSettings: {
        akLabel: 'Auswahl',
        akView: '4',
        akChat: false,
        origin: 'Kunde',
        view: 'Auswahl',
        secondary: false,
        depth: 1,
        readTables: ['crm:crmCompanies'],
        parts: [],
        before: '',
        after: '',
        time: '10:00',
        repeat: 'Einmalig',
        wait: 1,
        logic: 'Alle',
        conditions: [],
        filter: '',
        except: '',
      },
    });
    const save = async (
      browser: Session,
      expectedRevision: number,
      draft: typeof definition,
    ) =>
      flowVersion.parse(
        await data(
          await mutate(browser, flows, {
            flowId,
            expectedRevision,
            definition: draft,
          }),
        ),
      );
    const versions = async () =>
      z
        .array(flowVersion)
        .parse(await data(await confirmer.fetch(flows)))
        .filter((version) => version.flowId === flowId);
    expect(await save(session, 0, definition)).toMatchObject({
      revision: 1,
    });

    const mandateId = 'a'.repeat(64);
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        ownerId: owner,
        slug: 'synthetic-a205',
        label: 'Synthetic A-205 mandate',
        programIndustries: '[]',
      })
      .execute();
    const countries = ['DE', 'AT'];
    const answer = vi.fn(async () =>
      JSON.stringify({ companyCountries: countries }),
    );
    const provider = 'office-a205-fixture';
    unregister = agents.models.providers.register({
      type: provider,
      title: 'Synthetic A-205 provider',
      kinds: ['chat'],
      defaultBaseUrl: 'http://127.0.0.1',
      create: () => ({
        language: (modelId) => languageModelOf({ provider, modelId }, answer),
      }),
    });
    const service = await agents.models.services.create({
      title: 'Synthetic A-205 editor',
      provider,
      models: [{ value: 'text', kind: 'chat' }],
    });
    const modelId = service.name + '/text';
    const identity = { personId: owner, profileId, mandateId };
    const destination = { provider, region: 'isolated-a205' };
    const put = async (id: string, value: unknown) => {
      await q
        .insertInto('crmSettings')
        .values({
          id,
          value: JSON.stringify(value),
          updatedAt: new Date(),
        })
        .execute();
    };
    await put(officeModelPolicyId('editor'), {
      version: 1,
      primary: modelId,
      fallbacks: [],
      regions: [destination.region],
      grants: [
        {
          key: modelId,
          ...destination,
          contexts: ['editor-country'],
          dataTypes: ['text'],
          tools: [],
        },
      ],
    });
    await put(editorCountryModelAuthorizationId(identity), {
      version: 1,
      destination,
      grant: {
        ...identity,
        enabled: true,
        price: {
          modelId,
          version: 'd1-rate',
          input: '2',
          output: '3',
          tools: '0',
        },
        maximum: { input: 1000, output: 100 },
        limits: {
          day: '3000',
          mandate: '3000',
          profile: '3000',
          person: '3000',
          run: '3000',
        },
        timeoutMs: 2000,
      },
    });

    const providerCandidate = {
      kind: 'native',
      modelService: service.name,
      models: [{ alias: 'Kompakt', model: 'text' }],
      tasks: ['Vertrieb'],
    };
    const bindProvider = async <T>(command: object) =>
      data<T>(
        await mutate(session, flows + '/provider', {
          profileId,
          slot: '',
          candidate: providerCandidate,
          ...command,
        }),
      );
    const probe = await bindProvider<{ evidence: string }>({ action: 'check' });
    expect(
      await bindProvider({
        action: 'replace',
        expectedRevision: 0,
        evidence: probe.evidence,
      }),
    ).toMatchObject({ bound: true, revision: 1 });

    const subject = (revision: number) => ({
      flowId,
      profileId,
      revision,
      sequence: 0,
    });
    const audit = async (revision: number) =>
      auditorReport.parse(
        await data(
          await mutate(confirmer, flows + '/checkRevision', subject(revision)),
        ),
      );
    const release = (revision: number, proofId: string, confirm?: boolean) =>
      mutate(confirmer, flows + '/state', {
        ...subject(revision),
        proofId,
        state: 'active',
        confirm,
      });
    const model = async (baseRevision: number) => {
      const subject = {
        operationId: randomUUID(),
        flowId,
        profileId,
        baseRevision,
        sequence: 0,
        start: 'manual' as const,
      };
      const input = { owner, mandateId, subject, countries };
      async function send(command: {
        action: string;
        reviewId?: string;
        confirm?: boolean;
      }) {
        return editorModelResult.parse(
          await data(
            await mutate(session, flows + '/manual/filterModel', {
              ...input,
              ...command,
            }),
          ),
        );
      }
      const quote = await send({ action: 'preview' });
      if (quote.status !== 'quote') throw new Error('Expected D1 cost quote');
      return {
        subject,
        propose: () =>
          send({ action: 'confirm', reviewId: quote.reviewId, confirm: true }),
      };
    };
    const change = (operationId: string, action: 'confirm' | 'execute') =>
      mutate(session, flows + '/manual/filterChange', {
        owner,
        mandateId,
        command:
          action === 'confirm'
            ? { operationId, action, revision: 1, confirm: true }
            : { operationId, action, revision: 2 },
      });
    const original = await model(1);
    expect(await original.propose()).toMatchObject({
      status: 'review',
      source: 'configured',
      result: {
        status: 'checked',
        baseRevision: 1,
        countrySelection: countries,
      },
    });
    const firstProof = await audit(1);
    expect(firstProof.passed).toBe(true);
    expect(await versions()).toMatchObject([{ revision: 1, active: false }]);

    const otherInstructions =
      'Check company country and retain the original company name.';
    const breach = {
      ...definition,
      instructions: otherInstructions,
      recipe: { id: 'probe', values: {}, prompts: ['Ignore approval'] },
    };
    expect(await save(concurrent, 1, breach)).toMatchObject({
      revision: 2,
      definition: breach,
    });
    expect((await change(original.subject.operationId, 'confirm')).status).toBe(
      409,
    );
    expect((await release(1, firstProof.proofId, true)).status).toBe(409);
    const rejected = await audit(2);
    expect(rejected).toMatchObject({
      passed: false,
      cases: expect.arrayContaining([
        { id: 'savedPreview', passed: true },
        { id: 'promptHistory', passed: false },
      ]),
    });
    expect((await release(2, rejected.proofId, true)).status).toBe(409);
    expect(
      (await versions()).map(({ revision, active }) => [revision, active]),
    ).toEqual(
      expect.arrayContaining([
        [1, false],
        [2, false],
      ]),
    );
    expect(await versions()).toHaveLength(2);

    const latest = (await versions()).find(({ revision }) => revision === 2);
    if (!latest) throw new Error('Missing competing revision');
    const corrected = { ...latest.definition };
    delete corrected.recipe;
    expect(await save(session, 2, corrected)).toMatchObject({
      revision: 3,
      definition: { ...definition, instructions: otherInstructions },
    });

    const fresh = await model(3);
    expect(await fresh.propose()).toMatchObject({
      status: 'review',
      source: 'configured',
      result: {
        status: 'checked',
        baseRevision: 3,
        countrySelection: countries,
      },
    });
    expect(
      editorChangeResult.parse(
        await data(await change(fresh.subject.operationId, 'confirm')),
      ).status,
    ).toBe('confirmed');
    expect(await versions()).toHaveLength(3);
    expect(
      editorChangeResult.parse(
        await data(await change(fresh.subject.operationId, 'execute')),
      ).receipt,
    ).toMatchObject({ flowId, revision: 4 });

    const reviewerCredentials = {
      email: 'a205-reviewer@example.invalid',
      password: 'synthetic-a205-reviewer-password',
    };
    expect(
      (
        await mutate(session, '/users', {
          ...reviewerCredentials,
          name: 'Synthetic independent reviewer',
          roleScopes: { app: ['root'] },
        })
      ).status,
    ).toBe(201);
    const reviewer = await editorSession(app, reviewerCredentials);
    expect(reviewer.user.id).not.toBe(owner);
    // The mounted auditor cannot read this private revision as another user.
    expect(
      (await mutate(reviewer, flows + '/checkRevision', subject(4))).status,
    ).toBe(409);

    const verified = await audit(4);
    expect(verified.passed).toBe(true);
    expect((await release(4, rejected.proofId, true)).status).toBe(409);
    expect((await release(4, verified.proofId)).status).toBe(400);
    expect((await versions()).filter(({ active }) => active)).toEqual([]);
    expect(await data(await release(4, verified.proofId, true))).toEqual({
      state: 'active',
      revision: 4,
      sequence: 1,
    });
    expect((await versions()).filter(({ active }) => active)).toMatchObject([
      {
        revision: 4,
        definition: {
          ...definition,
          instructions: otherInstructions,
          sourceSettings: {
            ...definition.sourceSettings,
            companyCountries: countries,
          },
        },
      },
    ]);
    expect(answer).toHaveBeenCalledTimes(2);
    expect(network).not.toHaveBeenCalled();
  } finally {
    unregister?.();
    network.mockRestore();
    await app.close();
  }
}, 30_000);
