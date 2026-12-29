import { databaseManagerToken } from '@nocobase/db';
import {
  officeSettings,
  settingChange,
} from '../../server/providers/crm/office-b-settings.js';
import { flowProposalResult } from '../../server/providers/crm/office-flow-proposal.js';
import { planModel } from './helpers/coding06-plan-model.js';
import { developerResult } from '../../server/providers/crm/office-developer.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { register } from 'tsx/esm/api';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { auditorReport } from '../../server/providers/crm/office-auditor-contract.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import {
  dispatchInput,
  stateResult,
} from '../../server/providers/crm/office-state.js';
import {
  trialEntry,
  trialReport,
} from '../../server/providers/crm/office-trials.js';
import {
  editorSession,
  flows,
  mutate,
  origin,
} from '../playwright/office-editor-lifecycle-api.js';
import { startCoding06Activated } from './helpers/coding06-activated.js';
import { practiceCases } from './helpers/coding06-cases.js';

type Fixture = Awaited<ReturnType<typeof startCoding06Activated>>;
type Dispatch = z.input<typeof dispatchInput>;
type Scope = Pick<Dispatch, 'profileId' | 'flowId' | 'revision'>;

const sample = practiceCases['demometal-project'];
const source = JSON.stringify(sample.source);
const savedBinding = {
  id: 'demometal-project',
  version: 1,
  requireReleaseDate: true,
} as const;
const envelope = z.object({ data: z.unknown() });
let fixture: Fixture;

register();

beforeAll(async () => {
  fixture = await startCoding06Activated();
}, 120_000);

afterAll(async () => {
  vi.restoreAllMocks();
  await fixture?.close();
});

async function data(response: Promise<Response>): Promise<unknown> {
  const result = await response;
  const text = await result.text();
  assert.equal(result.status, 200, text);
  return envelope.parse(JSON.parse(text)).data;
}

const post = (url: string, value: unknown) =>
  mutate(fixture.session, url, value);
const readVersions = async () =>
  flowVersion.array().parse(await data(fixture.session.fetch(flows)));
const pathForHistory = ({ flowId, profileId, revision }: Scope) =>
  `${flows}/trial?${new URLSearchParams({ flowId, profileId, revision: String(revision) })}`;
const history = async (scope: Scope) =>
  trialEntry
    .array()
    .parse(await data(fixture.session.fetch(pathForHistory(scope))));
const readReport = async (response: Promise<Response>) =>
  trialReport.parse(await data(response));

function project() {
  const match = fixture.business.find(({ id }) => id === 'demometal-project');
  if (!match) throw new Error('The active DEMOMETAL project fixture is required');
  return match;
}

function uniqueRequest(value: unknown): RequestInit {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': `${Date.now()}.${randomUUID()}`,
      Origin: origin,
    },
    body: JSON.stringify(value),
  };
}

it('separates the v1 project result from an activated v2 that requires a release date', async () => {
  const { flowId, profileId, version: v1 } = project();
  const v1Subject = {
    flowId,
    profileId,
    revision: v1.revision,
    sequence: v1.sequence,
  };
  const base = {
    ...v1Subject,
    trigger: v1.definition.start,
    startView: Number(v1.definition.sourceSettings?.akView),
    source,
  };
  const oldEvent = randomUUID();
  const oldDispatch = { ...base, eventId: oldEvent };
  const dispatchPath = flows + '/dispatch';
  const oldReceipt = uniqueRequest(oldDispatch);
  const replayOld = () => fixture.session.fetch(dispatchPath, oldReceipt);
  const first = await readReport(replayOld());
  expect(first).toMatchObject({
    status: 'completed',
    businessReview: {
      branch: sample.branch,
      binding: { id: 'demometal-project', version: 1 },
      source,
      references: ['ANF', 'V1'],
    },
  });
  expect(JSON.parse(first.businessReview!.result)).toMatchObject(
    sample.expected,
  );
  expect(first.outputs).toEqual([
    {
      goal: 'O1',
      channel: expect.any(String),
      text: expect.stringMatching(/Welche offene Menge/u),
    },
  ]);
  expect(await readReport(replayOld())).toEqual(first);
  const q = fixture.app.application.container
    .resolve(databaseManagerToken)
    .query();
  const original = await q
    .selectFrom('officeTrials')
    .select('report')
    .where('eventId', '=', oldEvent)
    .executeTakeFirstOrThrow();
  const raw =
    typeof original.report === 'string'
      ? JSON.parse(original.report)
      : original.report;
  const replace = (report: unknown) =>
    q
      .updateTable('officeTrials')
      .set({ report: JSON.stringify(report) })
      .where('eventId', '=', oldEvent)
      .execute();
  for (const change of [
    { source: 'another document' },
    { binding: { ...savedBinding, version: 2 } },
    { source: undefined },
  ]) {
    await replace({
      ...raw,
      businessReview: { ...raw.businessReview, ...change },
    });
    expect(await history(v1Subject)).toEqual([]);
    expect((await replayOld()).status).toBe(409);
  }
  await replace(raw);
  const originalHistory = await history(v1Subject);
  expect(originalHistory).toMatchObject([
    {
      eventId: oldEvent,
      status: 'completed',
      businessReview: first.businessReview,
      outputs: first.outputs,
    },
  ]);

  const v1AuditRequest = uniqueRequest(v1Subject);
  const replayV1Audit = () =>
    fixture.session.fetch(flows + '/checkRevision', v1AuditRequest);
  const v1Proof = auditorReport.parse(await data(replayV1Audit()));
  expect(v1Proof.passed).toBe(true);

  const initial = {
    flowId,
    expectedRevision: v1.revision,
    definition: v1.definition,
  };
  const review = async (value: unknown) =>
    flowProposalResult.parse(await data(post(flows + '/proposal', value)));
  const settingsFor = async (base: typeof initial) => {
    const description = await review({ ...base, changes: null });
    const settings = officeSettings(description.schema, base);
    const field = settings.fields.find(
      (f) => f.path === 'checkSettings.requireReleaseDate',
    );
    assert.ok(field);
    return { field, guided: { path: field.path, context: settings.context } };
  };
  const manual = await settingsFor(initial);
  expect(manual.field.current).toBe(false);
  const guidedPreview = await review({
    ...initial,
    guided: manual.guided,
    changes: settingChange(manual.field, true),
  });
  const develop = async (value: unknown) =>
    developerResult.parse(await data(post(flows + '/proposal/develop', value)));
  const catalog = await develop(initial);
  expect(catalog.status).toBe('catalog');
  const goal = 'Verlange für die Projektprüfung ein belegtes Freigabedatum.';
  const command = {
    ...initial,
    goal,
    context: catalog.context,
    operationId: randomUUID(),
  };
  const answer = await planModel(
    fixture.app,
    fixture.session.user.id,
    profileId,
    flowId,
    command.operationId,
  );
  answer.mockImplementationOnce(async ({ prompt }) => {
    expect(prompt).toContain(goal);
    expect(prompt).toContain('requireReleaseDate');
    return JSON.stringify({ checkSettings: { requireReleaseDate: true } });
  });
  const proposed = await develop(command);
  if (proposed.status !== 'preview')
    throw Error(
      'reason' in proposed ? String(proposed.reason) : proposed.status,
    );
  expect(proposed.review.definition).toEqual({
    ...v1.definition,
    businessCheck: savedBinding,
  });
  expect(guidedPreview.definition).toEqual(proposed.review.definition);
  const save = (changes: unknown) =>
    post(flows + '/proposal/save', {
      ...initial,
      changes,
      proof: proposed.review.proof,
      confirm: true,
    });
  expect(
    (await save({ checkSettings: { requireReleaseDate: false } })).status,
  ).toBe(409);
  const saved = flowVersion.parse(await data(save(proposed.changes)));
  expect(answer).toHaveBeenCalledTimes(1);
  expect(saved).toMatchObject({
    flowId,
    revision: 2,
    definition: { profileId, businessCheck: savedBinding },
  });
  expect(saved.active).not.toBe(true);
  expect(await data(post(flows + '/audit', saved.definition))).toEqual([]);

  const draft = (await readVersions()).find(
    (version) =>
      version.flowId === flowId && version.revision === saved.revision,
  );
  expect(draft).toMatchObject({
    sequence: v1.sequence,
    active: false,
    definition: { businessCheck: savedBinding },
  });
  const nextSubject = {
    flowId,
    profileId,
    revision: saved.revision,
    sequence: v1.sequence,
  };
  const v2Proof = auditorReport.parse(
    await data(post(flows + '/checkRevision', nextSubject)),
  );
  expect(v2Proof).toMatchObject({ ...nextSubject, passed: true });
  expect(v2Proof.cases.every(({ passed }) => passed !== false)).toBe(true);

  const activate = (proofId: string) =>
    post(flows + '/state', {
      ...nextSubject,
      state: 'active',
      confirm: true,
      proofId,
    });
  expect((await activate(v1Proof.proofId)).status).toBe(409);
  const active = stateResult.parse(await data(activate(v2Proof.proofId)));
  expect(active).toEqual({
    revision: 2,
    sequence: v1.sequence + 1,
    state: 'active',
  });
  const reopened = (await readVersions()).filter(
    (version) => version.flowId === flowId,
  );
  expect(reopened).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        revision: v1.revision,
        active: false,
        definition: v1.definition,
      }),
      expect.objectContaining({
        revision: saved.revision,
        active: true,
        sequence: active.sequence,
        definition: expect.objectContaining({ businessCheck: savedBinding }),
      }),
    ]),
  );

  const next = {
    ...base,
    revision: active.revision,
    sequence: active.sequence,
  };
  const missingEvent = randomUUID();
  const withoutDate = await readReport(
    post(dispatchPath, { ...next, eventId: missingEvent }),
  );
  expect(withoutDate.businessReview).toMatchObject({
    binding: savedBinding,
    branch: 'project-approval-date-missing',
    source,
    references: ['ANF', 'V1'],
  });
  expect(JSON.parse(withoutDate.businessReview!.result)).toMatchObject({
    indexComparison: 'equal',
  });
  expect(JSON.parse(withoutDate.businessReview!.result)).not.toHaveProperty(
    'openQuantity',
  );
  expect(JSON.parse(withoutDate.businessReview!.result)).not.toHaveProperty(
    'approvalDate',
  );
  expect(withoutDate.outputs).toEqual([
    {
      goal: 'O1',
      channel: expect.any(String),
      text: expect.stringMatching(
        /^Für die weitere Bearbeitung ist ein belegtes Freigabedatum erforderlich\./u,
      ),
    },
  ]);
  expect(withoutDate.outputs).not.toEqual(first.outputs);

  const projectSource = z
    .looseObject({ projects: z.array(z.looseObject({})) })
    .parse(sample.source);
  const bypassEvent = randomUUID();
  const bypassSource = JSON.stringify({
    ...projectSource,
    requireApprovalDate: false,
    projects: projectSource.projects.map((project) => ({
      ...project,
      openQuantity: 17,
    })),
  });
  const bypass = await readReport(
    post(dispatchPath, { ...next, eventId: bypassEvent, source: bypassSource }),
  );
  expect(bypass.businessReview).toMatchObject({
    binding: savedBinding,
    branch: 'project-approval-date-missing',
    source: bypassSource,
  });
  expect(JSON.parse(bypass.businessReview!.result)).not.toHaveProperty(
    'openQuantity',
  );
  expect(bypass.outputs).toEqual(withoutDate.outputs);

  const approval = { date: '2025-06-05', ref: 'Freigabe-11' };
  const dateOnlyEvent = randomUUID();
  const dateOnly = await readReport(
    post(dispatchPath, {
      ...next,
      eventId: dateOnlyEvent,
      source: JSON.stringify({
        ...projectSource,
        projects: projectSource.projects.map((project) => ({
          ...project,
          approval,
        })),
      }),
    }),
  );
  expect(dateOnly.businessReview).toMatchObject({
    branch: 'project-quantity-question',
    binding: savedBinding,
    references: ['ANF', 'V1', approval.ref],
  });
  expect(JSON.parse(dateOnly.businessReview!.result)).toMatchObject({
    approvalDate: approval.date,
    indexComparison: 'equal',
  });
  expect(JSON.parse(dateOnly.businessReview!.result)).not.toHaveProperty(
    'openQuantity',
  );

  const completeEvent = randomUUID();
  const fullSource = JSON.stringify({
    ...projectSource,
    projects: projectSource.projects.map((project) => ({
      ...project,
      approval,
      openQuantity: 17,
    })),
  });
  const withDate = await readReport(
    post(dispatchPath, { ...next, eventId: completeEvent, source: fullSource }),
  );
  expect(withDate).toMatchObject({
    status: 'completed',
    businessReview: {
      branch: 'project-matched',
      binding: savedBinding,
      source: fullSource,
      references: ['ANF', 'V1', approval.ref],
    },
  });
  expect(JSON.parse(withDate.businessReview!.result)).toMatchObject({
    approvalDate: approval.date,
    openQuantity: 17,
    indexComparison: 'equal',
  });

  expect((await replayOld()).status).toBe(409);
  expect(
    (await post(dispatchPath, { ...oldDispatch, eventId: randomUUID() }))
      .status,
  ).toBe(409);
  expect(
    (
      await post(dispatchPath, {
        ...next,
        eventId: randomUUID(),
        sequence: v1.sequence,
      })
    ).status,
  ).toBe(409);
  expect((await replayV1Audit()).status).toBe(409);
  expect(await history(v1Subject)).toEqual(originalHistory);
  const v2History = await history(nextSubject);
  expect(v2History.map(({ eventId }) => eventId).sort()).toEqual(
    [missingEvent, bypassEvent, dateOnlyEvent, completeEvent].sort(),
  );
  expect(v2History).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        eventId: missingEvent,
        businessReview: withoutDate.businessReview,
        outputs: withoutDate.outputs,
      }),
      expect.objectContaining({
        eventId: completeEvent,
        businessReview: withDate.businessReview,
        outputs: withDate.outputs,
      }),
    ]),
  );

  const revisionPath = pathForHistory(v1Subject);
  const cached = await fixture.session.fetch(revisionPath);
  expect(cached.headers.get('Cache-Control')).toBe('private, no-store');
  await cached.body?.cancel();
  const outsider = {
    email: 'coding06-revision-outside@example.test',
    password: 'synthetic-coding06-revision-password',
  };
  const account = await post('/users', {
    ...outsider,
    name: 'Synthetische Gegenrolle',
    roleScopes: { app: ['crm-sales-representative'] },
  });
  expect(account.status).toBe(201);
  const session = await editorSession(fixture.app, outsider);
  expect((await session.fetch(revisionPath)).status).toBe(403);
  expect(
    (
      await fixture.app.fetch(
        new Request(
          origin + fixture.app.publicBasePath + '/api' + revisionPath,
        ),
      )
    ).status,
  ).toBe(401);
  expect(
    (
      await fixture.session.fetch(
        pathForHistory({ ...v1Subject, profileId: randomUUID() }),
      )
    ).status,
  ).toBe(409);
  expect((await session.fetch(dispatchPath, oldReceipt)).status).toBe(403);
  const current = {
    flowId,
    expectedRevision: saved.revision,
    definition: saved.definition,
  };
  const reset = await settingsFor(current);
  expect(reset.field.current).toBe(true);
  const restore = {
    ...current,
    guided: reset.guided,
    changes: settingChange(reset.field, false),
  };
  const resetPreview = await review(restore);
  expect(resetPreview.definition.businessCheck?.requireReleaseDate).toBe(false);
  expect(resetPreview.proof).toBeTruthy();
  await fixture.setRights('Tabelle lesen, Anhänge, Preis, Freigeben');
  try {
    expect(
      (
        await post(flows + '/proposal/save', {
          ...restore,
          confirm: true,
          proof: resetPreview.proof,
        })
      ).status,
    ).toBe(403);
    expect((await post(flows + '/proposal', restore)).status).toBe(403);
  } finally {
    await fixture.setRights(
      'Tabelle lesen, Mailtext, Anhänge, Preis, Freigeben',
    );
  }
  expect((await readVersions()).filter((v) => v.flowId === flowId)).toEqual(
    // Restoring grants cannot reinstate the old activation proof.
    reopened.map((v) => (v.active ? { ...v, launchBlocked: true } : v)),
  );
  expect(
    (await post(dispatchPath, { ...next, eventId: randomUUID() })).status,
  ).toBe(403);
}, 120_000);

it('rejects a compatible workplace with the wrong business binding on a native revision update', async () => {
  const { flowId } = project();
  const latest = (await readVersions())
    .filter((version) => version.flowId === flowId)
    .sort((a, b) => b.revision - a.revision)[0];
  expect(latest).toBeDefined();
  const attempt = {
    flowId,
    expectedRevision: latest.revision,
    definition: {
      ...latest.definition,
      businessCheck: { id: 'akquise-ruecklauf', version: 1 },
    },
  };
  expect((await post(flows, attempt)).status).toBe(409);
  expect(
    (await readVersions())
      .filter((version) => version.flowId === flowId)
      .map((version) => version.revision),
  ).not.toContain(latest.revision + 1);
}, 120_000);
