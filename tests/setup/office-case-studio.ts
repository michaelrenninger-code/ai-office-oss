import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  caseTools,
  caseRehearsal,
} from '../../client/pages/profile-preview/case-rehearsal.js';
import {
  runTrial,
  trialInput,
} from '../../server/providers/crm/office-trials.js';
import { reviewStudio } from './office-sender-flow.js';
import {
  flows,
  data,
  type editorSession,
  type startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';

export async function caseStudio(
  app: Awaited<ReturnType<typeof startEditorTestApp>>,
  session: Awaited<ReturnType<typeof editorSession>>,
  profileId: string,
  rows: CaseRow[],
) {
  const prepare = await reviewStudio(
    app,
    session,
    { profileId, profileName: 'Prüfakte' },
    'cases',
  );
  const anchor = rows[0];
  for (const tool of caseTools) {
    const { flowId, db, actor, saved } = await prepare(tool);
    const preview = caseRehearsal(
      rows,
      anchor,
      '2027-01-11',
      Date.now(),
      tool,
      rows.slice(0, 2).map((row) => row.id),
    )!;
    assert.equal(preview.entries.length, tool === 'pr-find' ? 1 : 2);
    assert.ok(preview.entries.every((entry) => entry.check));
    const input = trialInput.parse({
      flowId,
      profileId,
      revision: saved.revision,
      eventId: randomUUID(),
      trigger: saved.definition.start,
      source: preview.source,
    });
    let steps = 0;
    const result = await runTrial(
      db,
      actor,
      input,
      undefined,
      undefined,
      tool === 'pr-index'
        ? undefined
        : async (brief) => {
            steps++;
            assert.equal(brief.action, 'Lesen');
            assert.equal(brief.source.content, input.source);
            return { stepId: brief.stepId, text: input.source };
          },
    );
    assert.equal(result.status, 'completed', tool + ' ' + result.reason);
    assert.equal(steps, tool === 'pr-index' ? 0 : tool === 'pr-find' ? 2 : 3);
    assert.deepEqual(
      result.outputs.map((output) => [output.goal, output.text]),
      [['O1', input.source]],
    );
    const history = await data<Array<{ eventId: string; outputs: unknown }>>(
      await session.fetch(
        flows +
          '/trial?' +
          new URLSearchParams({
            profileId,
            flowId,
            revision: String(saved.revision),
          }),
      ),
    );
    assert.equal(history[0].eventId, input.eventId);
    assert.deepEqual(history[0].outputs, result.outputs);
  }
  const definitions = await data<Array<{ active: boolean }>>(
    await session.fetch(flows),
  );
  assert.equal(definitions.length, 3);
  assert.ok(definitions.every((entry) => entry.active === false));
}
