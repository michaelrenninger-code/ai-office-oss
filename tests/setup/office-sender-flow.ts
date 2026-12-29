import assert from 'node:assert/strict';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { databaseManagerToken } from '@nocobase/db';
import { fresh } from '../../client/pages/settings/office-draft.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import {
  blueprintSettings,
  officeBlueprints,
} from '../../client/pages/settings/office-blueprints.js';
import {
  assignAgents,
  processPlan,
  processAdditions,
} from '../../client/pages/settings/office-process-plan.js';
import { flowProposalResult } from '../../server/providers/crm/office-flow-proposal.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import {
  agents,
  data,
  type editorSession,
  flows,
  mutate,
  type startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';

// Create an inactive, display-only copy of the actual catalog workflow in the
// caller's isolated application. Both the browser and the CSV trial use it.
export async function senderFlow(
  app: Awaited<ReturnType<typeof startEditorTestApp>>,
  session: Awaited<ReturnType<typeof editorSession>>,
  existing?: { profileId: string; profileName: string },
) {
  const container = app.application.container;
  const profileName = existing?.profileName ?? 'Synthetische Eingangsprüfung';
  const { profileId } =
    existing ??
    (await data<{ profileId: string }>(
      await mutate(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name: profileName,
        kind: 0,
        private: true,
        blank: true,
      }),
    ));
  if (!existing)
    await container
      .resolve(userPreferencesServiceToken)
      .set(session.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Tabelle lesen',
      });
  const studio = await reviewStudio(
    app,
    session,
    { profileId, profileName },
    'sender',
  );
  return studio('private-sender-review');
}

export async function reviewStudio(
  app: Awaited<ReturnType<typeof startEditorTestApp>>,
  session: Awaited<ReturnType<typeof editorSession>>,
  { profileId, profileName }: { profileId: string; profileName: string },
  area: 'cases' | 'sender',
) {
  const container = app.application.container;
  const actor = crmActor(container.resolve(authorizationToken), session.user);
  const db = container.resolve(databaseManagerToken);
  const skills = ['Extraktion', 'Abgleich', 'Formulierung'];
  for (const [index, skill] of skills.entries()) {
    const slot = (area === 'cases' ? 'fedcba00000' : 'abcdef00000') + index;
    const value = {
      Name: (area === 'cases' ? 'Aktenprüfung ' : 'Absenderprüfung ') + skill,
      Aufgabe:
        area === 'cases'
          ? 'Prüfe die ausgewählten Aktenbelege.'
          : 'Prüfe den vorgelegten Absender.',
      Anweisung:
        'Nur bereitgestellte Belege lesen. Schutz und Ausnahmen beachten. Keine Sperrung.',
      Modell: 'Lokal',
      Skills: skill,
      Aktionen: 'lesen',
    };
    await data(
      await mutate(session, agents, {
        action: 'save',
        profileId,
        slot,
        expectedUserId: session.user.id,
        expected: null,
        value,
      }),
    );
  }
  return async (
    id: 'private-sender-review' | 'pr-index' | 'pr-record' | 'pr-find',
  ) => {
    const b = officeBlueprints.find((item) => item.id === id)!;
    const { flowId, definition } = fresh(b.kind);
    const base = {
      flowId,
      expectedRevision: 0,
      definition: {
        ...definition,
        ...blueprintSettings(b),
        name: b.title,
        instructions: b.intent,
        profileId,
        profileName,
      },
    };
    const post = async (path: string, body: unknown) =>
      data(await mutate(session, flows + path, body));
    const choices = flowProposalResult.parse(
      await post('/proposal?sourceFor=reviewAgents', {
        ...base,
        changes: null,
      }),
    ).sources;
    const plan = processPlan(b.intent, b.kind, profileName, (de) => de);
    if (typeof plan === 'string') throw Error(plan);
    const request = {
      ...base,
      changes: {
        addSteps: processAdditions(
          assignAgents(plan, choices),
          b.target,
          b.kind,
        ),
      },
    };
    const approved = flowProposalResult.parse(await post('/proposal', request));
    assert.equal(approved.preview.ok, true);
    const saved = flowVersion.parse(
      await post('/proposal/save', {
        ...request,
        proof: approved.proof,
        confirm: true,
      }),
    );
    assert.equal(
      saved.definition.start,
      b.kind === 'chat' ? 'dialog' : 'manual',
    );
    assert.deepEqual(saved.definition.goals, ['O1']);
    assert.deepEqual(saved.definition.sourceSettings?.parts, []);
    assert.equal(saved.definition.outputSettings?.review, 'Einzeln');
    assert.notEqual(saved.active, true);
    return { db, actor, flowId, profileId, saved, skills };
  };
}
