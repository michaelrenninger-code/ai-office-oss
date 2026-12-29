// @vitest-environment node
import {
  casePlanFixture,
  caseTitles,
  seedCaseCopy,
} from '../setup/office-case-dialog.js';
import { localDeveloperModel } from '../setup/office-local-model.js';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';
import type { Table } from '../../client/pages/settings/use-office-profile.js';
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { it, expect, vi } from 'vitest';
import {
  editorSession,
  flows,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { compareFieldNames } from '../../server/providers/crm/office-field-comparison.js';
import { caseColumns } from '../../client/pages/settings/office-case-mapping.js';
import {
  caseMappingText,
  type MappingKey,
} from '../../client/locales/office-case-mapping.js';
import { senderFlow } from '../setup/office-sender-flow.js';
import { runTrial } from '../../server/providers/crm/office-trials.js';
import { senderPreview } from '../../server/providers/crm/mail-review.js';
import { prepareSenderCase } from '../../server/providers/crm/mail-sender-specialist.js';
import type { HistoryMessage } from '../../server/providers/crm/mail-history-review.js';
import { caseDay } from '../../client/pages/settings/office-case-day.js';
register();

async function data(response: Promise<Response>) {
  const result = await response;
  const payload = await result.json();
  expect({ status: result.status, payload }).toMatchObject({ status: 200 });
  return payload.data;
}

it('P05 links two synthetic EML copies after a corrected gateway proposal, draft reopening and separate activation', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('offline'));
  try {
    const session = await editorSession(app);
    const local = process.env.OFFICE_SYNTHETIC_QWEN === '1';
    const { command, goal, proposal } = await casePlanFixture(
      app,
      session.user.id,
      local,
    );
    const desk = '/workspace/profileDesk';
    const native = '/systemSettings/officeProfile';
    const post = (path: string, body: unknown) => mutate(session, path, body);
    const run = (body: unknown) => data(post(desk, body));
    const answer = vi.fn(async (call: ModelCall) => {
      expect(call.prompt).toContain(goal);
      return JSON.stringify(proposal);
    });

    const gateway =
      app.application.container.resolve(agentsToken).models.gateway;
    vi.spyOn(gateway, 'catalog').mockResolvedValue({
      services: [
        {
          name: 'local',
          title: 'Test',
          provider: 'local',
          models: [
            {
              value: local ? 'qwen3-8b-test' : 'test',
              label: 'Test',
              kind: 'chat',
              dimensions: null,
            },
          ],
        },
      ],
    });
    // Looking up a handle is free and can happen again on a replay.
    // Count generation at the adapter, after the operation's budget gate.
    const real = local ? localDeveloperModel() : undefined;
    const generation = real ? vi.spyOn(real, 'doGenerate') : answer;
    vi.spyOn(gateway, 'languageModel').mockImplementation(
      async (ref) => real ?? languageModelOf(ref, answer),
    );

    const question = await run(command);
    expect(question.status).toBe(local ? 'preview' : 'question');
    expect((await run(command)).status).toBe('blocked');
    const choice = question.choices[local ? 0 : 1];
    if (local) {
      expect(
        choice.profile.labels.map((l: { name: string }) => l.name),
      ).toEqual(['Vorgang', 'Rechnungsfrist', 'Termin']);
      expect(
        choice.review.columns.map((c: { type: string }) => c.type),
      ).toEqual(['Datum', 'Datum']);
    }
    const labels = [...choice.profile.labels];
    labels[2] = { ...labels[2], name: 'Mahnfrist' };
    const corrected = await run({
      action: 'recheckProfilePlan',
      profile: { ...choice.profile, labels },
      columns: choice.review.columns,
      context: choice.review.context,
    });
    expect(corrected.review.proof).not.toBe(choice.review.proof);
    const save = { action: 'save', ...corrected };
    expect((await post(desk, { ...save, review: choice.review })).status).toBe(
      409,
    );
    expect(
      (
        await post(desk, {
          ...save,
          profile: { ...save.profile, draft: false },
        })
      ).status,
    ).toBe(403);
    expect((await run({ action: 'catalog' })).profiles).toEqual([]);
    const saved = await run(save);
    expect((await post(desk, save)).status).toBe(409);
    const catalog = await run({ action: 'catalog' });
    expect(catalog.profiles).toEqual([saved]);
    const [draft] = catalog.profiles;
    expect(draft.draft).toBe(true);
    const profileId = draft.id;
    const read = () => session.fetch(native + '?profileId=' + profileId);
    const cases = (profileRevision: number) => ({
      action: 'profileModules',
      profileId,
      profileRevision,
      module: 'cases',
    });
    expect((await read()).status).toBe(403);
    expect((await post(desk, cases(draft.revision))).status).toBe(403);
    const active = await run({
      action: 'save',
      profile: { ...draft, draft: false },
    });
    const rights = (actions: string, role = 'Eigentümer') =>
      app.application.container
        .resolve(userPreferencesServiceToken)
        .set(session.user.id, profileRightsKey(profileId), {
          'Rolle der Testperson': role,
          'Aktionen je Profil': actions,
        });
    await rights('Tabelle lesen, Tabelle ändern, Anhänge');

    const db = app.database.query();
    const foreign = await run({
      action: 'save',
      profile: {
        ...draft,
        id: '',
        revision: 0,
        name: 'Anderes Profil',
        labels: [],
        draft: false,
      },
    });
    let revision = active.revision;
    const text = caseMappingText('de');
    const ids: string[] = [];
    const messages: HistoryMessage[] = [];
    for (const i of caseTitles.keys()) {
      const { id, part, metadata } = await seedCaseCopy(
        app,
        session.user.id,
        profileId,
        i,
        new Date('2026-04-11T08:04:12Z'),
      );
      ids.push(id);
      messages.push({
        id,
        direction: 'inbound',
        from: metadata.from,
        to: metadata.to,
        subject: metadata.subject,
        date: metadata.date!,
        hasAttachments: metadata.parts.length > 0,
      });
      const current: Table = (await data(read())).model.tables[0];
      const field = current.fields[i];
      expect(field.name).toBe(i ? 'Mahnfrist' : 'Rechnungsfrist');
      const updated = await data(
        post(native, {
          profileId,
          revision,
          change: {
            action: 'reviseColumn',
            table: current.id,
            field: field.id,
            name: field.name,
            options: {
              fieldEN: i ? 'notice' : 'bill',
              choices: '',
              mandatory: false,
              initial: '',
              relation: '',
              legacy: false,
              visible: ['Leitung'],
              currency: '',
              recordValue: i ? '2027-02-09' : '2027-02-02',
            },
          },
        }),
      );
      const table: Table = updated.model.tables[0];
      const extra = caseColumns(
        profileId,
        table,
        field.id,
        {
          subject: 'R-5',
          purpose: 'Fristen',
          source: 'archive:' + id,
          section: '1',
          version: part.hash,
          day: metadata.date!.slice(0, 10),
          expires: '2099-01-01',
        },
        randomUUID,
        (k) => 'Akte · ' + text(k as MappingKey),
      );
      expect(extra).toHaveLength(15);
      const tables = [{ ...table, fields: [...table.fields, ...extra] }];
      const comparisons = compareFieldNames(table, extra);
      const probe = { profileId, revision: updated.revision, tables };
      if (i === 1) {
        expect(comparisons.length).toBeGreaterThan(0);
        expect((await post(native + '/probe', probe)).status).toBe(409);
        expect((await data(read())).revision).toBe(updated.revision);
      }
      const purposes = Object.fromEntries(
        comparisons.map((item) => [
          item.id,
          'Eigener Beleg für ' + field.name + ' · ' + item.name,
        ]),
      );
      await data(post(native + '/probe', { ...probe, purposes }));
      const link = {
        profileId,
        revision: updated.revision,
        change: { action: 'schema', tables, purposes },
      };
      revision = (await data(post(native, link))).revision;
      if (i === 1)
        expect((await data(read())).model.fieldPurposes).toMatchObject(
          purposes,
        );
      expect((await post(native, link)).status).toBe(409);
    }
    const open = () => run(cases(revision));
    const rows = (await open()).cases;
    expect(rows).toMatchObject(
      ids.map((id, i) => ({
        id: draft.labels[i ? 2 : 0].id,
        source: 'archive:' + id,
        proof: { name: (i ? 'Mahnung' : 'Rechnung') + '.pdf', pages: [1] },
      })),
    );
    expect((await open()).cases).toEqual(rows);
    expect(
      caseDay(rows, '2027-02-02', false)
        .items.map((x) => x.status)
        .sort(),
    ).toEqual(['today', 'upcoming']);
    // Reuse the same corrected profile and its actual permissions. No second
    // profile, permission assignment or external agent is needed for this flow.
    const workflow = await senderFlow(app, session, {
      profileId,
      profileName: draft.name,
    });
    const { flowId, saved: version, skills, actor } = workflow;
    expect(version.definition.profileId).toBe(profileId);
    expect((await data(read())).revision).toBe(revision);
    const preview = senderPreview(
      messages,
      { id: 'synthetic', address: messages[0].to[0] },
      randomUUID(),
      0,
    );
    expect(preview.rows).toMatchObject([
      { category: 'protected', count: 2, exceptions: 2, rule: 'none' },
    ]);
    const sender = prepareSenderCase(
      preview.accountId,
      preview.rows[0].id,
      () => preview,
    )!;
    const { reference, evidence, source } = sender;
    expect(source).not.toMatch(/@|Rechnung|Mahnung|R-5/u);
    const comparison = JSON.stringify({
      category: 'SCHÜTZEN',
      evidence,
      values: [
        {
          field: 'Absenderkennung',
          value: reference,
          quote: 'Absenderkennung ' + reference,
        },
        { field: 'Beleglage', value: evidence, quote: evidence },
      ],
    });
    const input = {
      eventId: randomUUID(),
      revision: version.revision,
      profileId,
      flowId,
      trigger: 'manual',
      source,
    };
    let step = 0;
    const result = await runTrial(
      workflow.db,
      actor,
      input,
      undefined,
      undefined,
      async (brief) => {
        const index = step++;
        expect(brief).toMatchObject({
          action: 'Lesen',
          skills: [skills[index]],
          source: { content: index === 2 ? comparison : source },
        });
        return {
          stepId: brief.stepId,
          text: index === 0 ? source : comparison,
        };
      },
    );
    expect(step).toBe(3);
    expect(result).toMatchObject({
      status: 'completed',
      outputs: [{ goal: 'O1', channel: 'Bericht', text: comparison }],
    });
    expect(
      sender.forPersonalReview(JSON.parse(result.outputs[0].text)),
    ).toBeUndefined();
    const replay = vi.fn(async () => ({ stepId: 'unused', text: 'unused' }));
    await expect(
      runTrial(workflow.db, actor, input, undefined, undefined, replay),
    ).rejects.toMatchObject({ status: 409 });
    expect(replay).not.toHaveBeenCalled();
    const history = (id: string) =>
      session.fetch(
        flows +
          '/trial?' +
          new URLSearchParams({
            profileId: id,
            flowId,
            revision: String(version.revision),
          }),
      );
    expect(await data(history(profileId))).toMatchObject([
      { eventId: input.eventId, outputs: result.outputs },
    ]);
    expect((await history(foreign.id)).status).toBe(409);
    expect((await open()).cases).toEqual(rows);
    expect(await data(session.fetch(flows))).toMatchObject([
      { flowId, active: false },
    ]);
    await rights('Tabelle lesen, Anhänge', 'Team');
    expect((await open()).cases).toEqual([]);
    await rights('Tabelle lesen, Tabelle ändern, Anhänge');
    await db
      .updateTable('officeProfileHistory')
      .set({ profileId: foreign.id })
      .where('profileId', '=', profileId)
      .execute();
    expect((await open()).cases).toMatchObject([
      { evidenceIssue: 'missing' },
      { evidenceIssue: 'missing' },
    ]);
    expect(
      (await run({ ...cases(revision), caseFiles: true })).caseFiles,
    ).toEqual([]);
    await rights('Tabelle lesen');
    expect((await open()).cases).toEqual([]);
    expect(
      (await post(desk, { ...cases(revision), caseFiles: true })).status,
    ).toBe(403);
    const current = (await run({ action: 'catalog' })).profiles.find(
      (p: { id: string }) => p.id === profileId,
    );
    const paused = await run({
      action: 'save',
      profile: { ...current, draft: true },
    });
    expect((await post(desk, cases(paused.revision))).status).toBe(403);
    expect((await history(profileId)).status).toBe(403);
    expect(generation).toHaveBeenCalledOnce();
    expect(answer).toHaveBeenCalledTimes(local ? 0 : 1);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.close();
  }
}, 180000);
