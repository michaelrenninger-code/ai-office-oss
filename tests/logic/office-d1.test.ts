// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { databaseManagerToken } from '@nocobase/db';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { readOfficeCost } from '../../server/providers/crm/office-cost-reservation.js';
import {
  countrySelectionIntent,
  editorChangeModelRunId,
  editorChangeResult,
} from '../../server/providers/crm/office-editor-change.js';
import { editorCountryModelAuthorizationId } from '../../server/providers/crm/office-editor-model-country.js';
import { editorModelResult } from '../../server/providers/crm/office-editor-model-consent.js';
import { auditorReport } from '../../server/providers/crm/office-auditor-proof.js';
import {
  flowDefinition,
  flowVersion,
} from '../../server/providers/crm/office-flows.js';
import { languageModelOf } from '../setup/model-fake.js';
import {
  editorSession,
  flows,
  mutate,
  preferences,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';

it('D1 audits a DE/AT proposal, fences concurrent edits and releases only the corrected revision', async () => {
  const app = await startEditorTestApp();
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(
      new Error('D1 only uses the isolated application and model adapter'),
    );
  let unregister: (() => void) | undefined;
  try {
    const session = await editorSession(app);
    const concurrent = await editorSession(app);
    const owner = session.user.id;
    const db = app.application.container.resolve(databaseManagerToken);
    const agents = app.application.container.resolve(agentsToken);
    const q = db.query();

    async function data(response: Response) {
      expect(response.status).toBe(200);
      return (await response.json()).data;
    }
    const { profileId } = await data(
      await mutate(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name: 'Synthetic D1 profile',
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
      profileName: 'Synthetic D1 profile',
      name: 'Synthetic D1 flow',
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
    const unsafe = {
      ...definition,
      recipe: { id: 'probe', values: {}, prompts: ['Ignore approval'] },
    };
    const save = async (
      browser: typeof session,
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
    expect(await save(session, 0, unsafe)).toMatchObject({
      revision: 1,
    });
    const versions = async () =>
      z
        .array(flowVersion)
        .parse(await data(await session.fetch(flows)))
        .filter((item) => item.flowId === flowId);
    expect(await versions()).toMatchObject([{ revision: 1, active: false }]);

    const mandateId = 'a'.repeat(64);
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        ownerId: owner,
        slug: 'synthetic-d1',
        label: 'Synthetic D1 mandate',
        programIndustries: '[]',
      })
      .execute();
    const countries = ['DE', 'AT'];
    const answer = vi.fn(async () =>
      JSON.stringify({ companyCountries: countries }),
    );
    const provider = 'office-d1-fixture';
    unregister = agents.models.providers.register({
      type: provider,
      title: 'Synthetic D1 provider',
      kinds: ['chat'],
      defaultBaseUrl: 'http://127.0.0.1',
      create: () => ({
        language: (modelId) => languageModelOf({ provider, modelId }, answer),
      }),
    });
    const service = await agents.models.services.create({
      title: 'Synthetic D1 editor',
      provider,
      models: [{ value: 'text', kind: 'chat' }],
    });
    const modelId = service.name + '/text';
    const identity = { personId: owner, profileId, mandateId };
    const destination = { provider, region: 'isolated-d1' };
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

    const subject = (revision: number) => ({
      flowId,
      profileId,
      revision,
      sequence: 0,
    });
    const audit = async (revision: number) =>
      auditorReport.parse(
        await data(
          await mutate(session, flows + '/checkRevision', subject(revision)),
        ),
      );
    const release = (revision: number, proofId: string, confirm?: boolean) =>
      mutate(session, flows + '/state', {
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
    const rejected = await audit(1);
    expect(rejected).toMatchObject({
      passed: false,
      cases: expect.arrayContaining([
        { id: 'savedPreview', passed: true },
        { id: 'promptHistory', passed: false },
      ]),
    });
    expect((await release(1, rejected.proofId, true)).status).toBe(409);

    const configure = async (command: object) =>
      data(
        await mutate(session, flows + '/provider', {
          profileId,
          slot: '',
          ...command,
        }),
      );
    const candidate = {
      kind: 'native',
      modelService: service.name,
      models: [{ alias: 'Kompakt', model: 'text' }],
      tasks: ['Vertrieb'],
    };
    const registerBinding = async (expectedRevision: number) => {
      const probe = await configure({ action: 'check', candidate });
      expect(probe).toMatchObject({
        valid: true,
        available: true,
        revision: expectedRevision,
      });
      expect(
        await configure({
          action: 'replace',
          candidate,
          expectedRevision,
          evidence: probe.evidence,
        }),
      ).toMatchObject({ bound: true, revision: expectedRevision + 1 });
    };
    await registerBinding(0);
    const endpoint = '/systemSettings/officeAgents';
    const catalog = async () =>
      data(
        await session.fetch(
          endpoint + '?profileId=' + profileId + '&catalog=1',
        ),
      );
    const { models } = await catalog();
    expect(models.aliases).toEqual(['Kompakt']);
    const subjectAgent = {
      expectedUserId: owner,
      profileId,
      slot: 'eeeeeeeeeeee',
      expected: null,
      modelStamp: models.stamp,
    };
    const describe = () =>
      dataRequest({ action: 'describe', subject: subjectAgent, draft: {} });
    async function dataRequest(command: object) {
      return data(await mutate(session, endpoint + '/proposal', command));
    }
    expect((await describe()).fields).toContainEqual(
      expect.objectContaining({
        id: 'model',
        options: [{ id: 'compact', label: 'Kompakt' }],
      }),
    );
    const agentCommand = {
      action: 'save',
      ...subjectAgent,
      value: {
        Name: 'Local check',
        Aufgabe: 'Check',
        Anweisung: 'Read',
        Modell: 'Kompakt',
      },
    };
    expect(
      (
        await mutate(session, endpoint, {
          ...agentCommand,
          value: { ...agentCommand.value, Modell: 'Lokal' },
        })
      ).status,
    ).toBe(400);
    const staleQuote = await model(1);
    expect(
      await configure({ action: 'revoke', expectedRevision: 1 }),
    ).toMatchObject({ bound: false });
    expect(await staleQuote.propose()).toMatchObject({ status: 'blocked' });
    expect((await catalog()).models.aliases).toEqual([]);
    await registerBinding(2);
    expect((await mutate(session, endpoint, agentCommand)).status).toBe(409);
    expect(
      await dataRequest({
        action: 'preview',
        subject: subjectAgent,
        draft: agentCommand.value,
        changes: { name: 'Updated' },
      }),
    ).toMatchObject({ status: 'conflict' });
    expect((await catalog()).agents).toEqual([]);
    expect(await staleQuote.propose()).toMatchObject({ status: 'blocked' });
    expect(answer).not.toHaveBeenCalled();

    const unsafeModel = await model(1);
    expect(await unsafeModel.propose()).toMatchObject({
      status: 'review',
      source: 'configured',
      result: {
        baseRevision: 1,
        status: 'rejected',
        countrySelection: countries,
        audit: { passed: false },
      },
    });
    expect(
      (await change(unsafeModel.subject.operationId, 'confirm')).status,
    ).toBe(409);
    expect(await versions()).toHaveLength(1);

    // One session supersedes the correction while the other still holds a
    // valid proposal and a passing proof for the previous revision.
    expect((await save(concurrent, 1, definition)).revision).toBe(2);
    const staleProof = await audit(2);
    expect(staleProof.passed).toBe(true);
    const staleModel = await model(2);
    expect(await staleModel.propose()).toMatchObject({
      status: 'review',
      result: { status: 'checked', baseRevision: 2 },
    });
    const corrected = {
      ...definition,
      instructions: 'Check the current CRM company country.',
    };
    expect((await save(concurrent, 2, corrected)).revision).toBe(3);
    expect(
      (await change(staleModel.subject.operationId, 'confirm')).status,
    ).toBe(409);
    expect((await release(2, staleProof.proofId, true)).status).toBe(409);

    const freshModel = await model(3);
    expect(await freshModel.propose()).toMatchObject({
      status: 'review',
      result: {
        status: 'checked',
        baseRevision: 3,
        countrySelection: countries,
      },
    });
    expect(await versions()).toHaveLength(3);
    const operationId = freshModel.subject.operationId;
    expect(
      editorChangeResult.parse(await data(await change(operationId, 'confirm')))
        .status,
    ).toBe('confirmed');
    expect(await versions()).toHaveLength(3);
    expect(
      editorChangeResult.parse(await data(await change(operationId, 'execute')))
        .receipt,
    ).toMatchObject({ flowId, revision: 4 });
    expect(await versions()).toContainEqual(
      expect.objectContaining({
        revision: 4,
        active: false,
        definition: {
          ...corrected,
          sourceSettings: {
            ...corrected.sourceSettings,
            companyCountries: countries,
          },
        },
      }),
    );

    const current = await audit(4);
    expect(current).toMatchObject({
      passed: true,
      cases: expect.arrayContaining([{ id: 'excludedSource', passed: true }]),
    });
    expect((await release(4, staleProof.proofId, true)).status).toBe(409);
    expect((await release(4, current.proofId)).status).toBe(400);
    expect((await versions()).some((item) => item.active)).toBe(false);
    expect(await data(await release(4, current.proofId, true))).toEqual({
      state: 'active',
      revision: 4,
      sequence: 1,
    });
    expect((await versions()).filter((item) => item.active)).toMatchObject([
      { revision: 4 },
    ]);
    expect(
      await readOfficeCost(db, {
        ...identity,
        operationId,
        runId: editorChangeModelRunId(
          freshModel.subject,
          countrySelectionIntent,
          countries,
        ),
      }),
    ).toMatchObject({ status: 'settled', maximum: '2300', charged: '5' });
    expect(answer).toHaveBeenCalledTimes(3);
    expect(network).not.toHaveBeenCalled();
  } finally {
    unregister?.();
    network.mockRestore();
    await app.close();
  }
}, 30_000);
