import assert from 'node:assert/strict';

import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { z } from 'zod';

import {
  blueprintSettings,
  officeBlueprints,
  type OfficeBlueprint,
} from '../../../client/pages/settings/office-blueprints.js';
import { fresh } from '../../../client/pages/settings/office-draft.js';
import {
  assignAgents,
  processAdditions,
  processPlan,
} from '../../../client/pages/settings/office-process-plan.js';
import { auditorReport } from '../../../server/providers/crm/office-auditor-contract.js';
import {
  checkId,
  type CheckId,
} from '../../../server/providers/crm/office-check-contract.js';
import { flowProposalResult } from '../../../server/providers/crm/office-flow-proposal.js';
import { flowVersion } from '../../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../../server/providers/crm/office-grants.js';
import { stateResult } from '../../../server/providers/crm/office-state.js';
import { officeSkills } from '../../../server/providers/crm/office-steps.js';
import {
  agents,
  editorSession,
  flows,
  mutate,
  startEditorTestApp,
} from '../../playwright/office-editor-lifecycle-api.js';

type EditorApp = Awaited<ReturnType<typeof startEditorTestApp>>;
type EditorSession = Awaited<ReturnType<typeof editorSession>>;
type Version = z.infer<typeof flowVersion>;
type SavedStep = NonNullable<Version['definition']['steps']>[number];

const readRights = 'Tabelle lesen, Mailtext, Anhänge, Preis';
const profileName = 'Synthetische Katalogprüfung';
const officeProfile = z.object({ profileId: z.uuid() });
const dataEnvelope = z.object({ data: z.unknown() });
const versionsResponse = flowVersion.array();
const slots = new Map(
  officeSkills.map((skill, i) => [skill, 'abcdef10000' + i]),
);

async function jsonData(response: Promise<Response>): Promise<unknown> {
  const result = await response;
  const text = await result.text();
  assert.equal(result.status, 200, text);
  return dataEnvelope.parse(JSON.parse(text)).data;
}

async function readVersions(session: EditorSession): Promise<Version[]> {
  return versionsResponse.parse(await jsonData(session.fetch(flows)));
}

async function saveBlueprint(
  session: EditorSession,
  profileId: string,
  blueprint: OfficeBlueprint,
): Promise<string> {
  const post = (path: string, value: unknown) => mutate(session, path, value);
  const { definition: initial, flowId } = fresh(blueprint.kind);
  const definition = {
    ...initial,
    ...blueprintSettings(blueprint),
    profileId,
    profileName,
    name: blueprint.title,
    instructions: blueprint.intent,
  };
  const base = { flowId, definition, expectedRevision: 0 };
  const choices = flowProposalResult.parse(
    await jsonData(
      post(flows + '/proposal?sourceFor=reviewAgents', {
        ...base,
        changes: null,
      }),
    ),
  ).sources;
  const rows = processPlan(
    blueprint.intent,
    blueprint.kind,
    profileName,
    (de) => de,
  );
  if (typeof rows === 'string') throw new Error(rows);
  const assigned = assignAgents(rows, choices);
  const expectedAgents = assigned.filter((row) => row.type === 'Agent');
  for (const row of expectedAgents) {
    assert.ok(row.skill);
    assert.equal(row.agent, 'agent:' + slots.get(row.skill));
  }
  const request = {
    ...base,
    changes: {
      addSteps: processAdditions(assigned, blueprint.target, blueprint.kind),
    },
  };
  const reviewed = flowProposalResult.parse(
    await jsonData(post(flows + '/proposal', request)),
  );
  assert.equal(reviewed.preview.ok || reviewed.preview.reason, true);
  assert.ok(reviewed.proof);
  assert.match(reviewed.proof, /^[a-f0-9]{64}$/u);
  assert.deepEqual(
    await jsonData(post(flows + '/audit', reviewed.definition)),
    [],
  );
  const swapped = await post(flows + '/proposal/save', {
    ...request,
    changes: { ...request.changes, name: 'Ungeprüfte Änderung' },
    confirm: true,
    proof: reviewed.proof,
  });
  assert.equal(swapped.status, 409);
  const accepted = flowVersion.parse(
    await jsonData(
      post(flows + '/proposal/save', {
        ...request,
        proof: reviewed.proof,
        confirm: true,
      }),
    ),
  );
  assert.equal(accepted.revision, 1);
  assert.notEqual(accepted.active, true);
  const stored = (await readVersions(session)).find(
    (version) => version.flowId === flowId,
  );
  assert.ok(stored);
  assert.deepEqual(stored.definition, accepted.definition);
  assert.deepEqual(stored.definition.businessCheck, definition.businessCheck);
  assert.notEqual(stored.active, true);
  assert.deepEqual(
    stored.definition.steps?.map((row) => ({
      id: row.id,
      routes: row.routes,
      task: row.instruction,
    })),
    request.changes.addSteps.map((row) => ({
      id: row.id,
      routes: row.changes.routes,
      task: row.changes.instruction,
    })),
  );
  assert.equal(stored.definition.steps?.at(-1)?.instruction, blueprint.target);
  assert.deepEqual(stored.definition.sourceSettings, definition.sourceSettings);
  assert.deepEqual(stored.definition.outputSettings, definition.outputSettings);
  for (const row of expectedAgents) {
    assert.ok(row.skill);
    const saved: SavedStep | undefined = stored.definition.steps?.find(
      (step) => step.id === row.id,
    );
    assert.ok(saved);
    assert.deepEqual(
      {
        agentSlot: saved.agentSlot,
        skills: saved.skills,
        instruction: saved.instruction,
        action: saved.action,
      },
      {
        agentSlot: slots.get(row.skill),
        skills: [row.skill],
        instruction: row.task,
        action: 'Lesen',
      },
    );
  }
  return flowId;
}

export async function prepareCoding06Catalog(
  app: EditorApp,
  session: EditorSession,
  scope: 'all' | 'business' = 'all',
  privateProfile = true,
) {
  const { profileId } = officeProfile.parse(
    await jsonData(
      mutate(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name: profileName,
        kind: 0,
        private: privateProfile,
        blank: true,
      }),
    ),
  );
  const setRights = async (actions: string) =>
    app.application.container
      .resolve(userPreferencesServiceToken)
      .set(session.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': actions,
      });
  await setRights(readRights);
  for (const [skill, slot] of slots) {
    await jsonData(
      mutate(session, agents, {
        action: 'save',
        profileId,
        slot,
        expectedUserId: session.user.id,
        expected: null,
        value: {
          Name: 'Katalog ' + skill,
          Aufgabe: 'Prüfe bereitgestellte Daten.',
          Anweisung: 'Nur die übergebenen Belege verwenden.',
          Modell: 'Lokal',
          Werkzeuge: 'Postfach',
          Skills: skill,
          Aktionen: 'lesen',
        },
      }),
    );
  }
  const blueprints =
    scope === 'all'
      ? officeBlueprints
      : officeBlueprints.filter(
          (blueprint) => checkId.safeParse(blueprint.id).success,
        );
  const savedIds: string[] = [];
  const failures: string[] = [];
  for (const blueprint of blueprints) {
    try {
      savedIds.push(await saveBlueprint(session, profileId, blueprint));
    } catch (error) {
      failures.push(
        `${blueprint.id} · ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  assert.deepEqual(failures, []);
  assert.equal(savedIds.length, blueprints.length);
  const versions = await readVersions(session);
  return {
    app,
    session,
    profileId,
    profileName,
    savedIds,
    versions,
    setRights,
  };
}

type Catalog = Awaited<ReturnType<typeof prepareCoding06Catalog>>;
export type ActivatedCoding06Flow = {
  id: CheckId;
  name: string;
  flowId: string;
  profileId: string;
  version: Version & { active: true; sequence: number };
};

export async function activateCoding06Business(
  catalog: Catalog,
): Promise<ActivatedCoding06Flow[]> {
  const candidates = catalog.versions.flatMap((version) => {
    const { definition } = version;
    return definition.profileId === catalog.profileId &&
      definition.businessCheck
      ? [{ id: definition.businessCheck.id, version }]
      : [];
  });
  assert.equal(candidates.length, 9);
  assert.deepEqual(
    candidates.map(({ id }) => id).sort(),
    [...checkId.options].sort(),
  );
  await catalog.setRights(`${readRights}, Freigeben`);
  const activated = new Map<string, z.infer<typeof stateResult>>();
  for (const { id, version } of candidates) {
    const subject = {
      profileId: catalog.profileId,
      flowId: version.flowId,
      revision: version.revision,
      sequence: version.sequence,
    };
    const proof = auditorReport.parse(
      await jsonData(
        mutate(catalog.session, flows + '/checkRevision', subject),
      ),
    );
    assert.deepEqual(
      {
        id,
        passed: proof.passed,
        cases: proof.cases.filter(({ passed }) => passed === false),
      },
      { id, passed: true, cases: [] },
    );
    const state = stateResult.parse(
      await jsonData(
        mutate(catalog.session, flows + '/state', {
          ...subject,
          state: 'active',
          proofId: proof.proofId,
          confirm: true,
        }),
      ),
    );
    assert.equal(state.state, 'active');
    activated.set(version.flowId, state);
  }
  const reopened = await readVersions(catalog.session);
  return candidates.map(({ id, version }) => {
    const active = reopened.find(
      (row) =>
        row.flowId === version.flowId && row.revision === version.revision,
    );
    const state = activated.get(version.flowId);
    assert.ok(state && active);
    assert.equal(active.active, true);
    assert.equal(active.sequence, state.sequence);
    assert.deepEqual(active.definition, version.definition);
    return {
      id,
      name: active.definition.name,
      flowId: active.flowId,
      profileId: catalog.profileId,
      version: { ...active, active: true, sequence: state.sequence },
    };
  });
}

type OfflineFetchGuard = {
  originalFetch: typeof globalThis.fetch;
  offlineFetch: typeof globalThis.fetch;
  users: number;
  attempts: number;
};
let sharedFetchGuard: OfflineFetchGuard | undefined;

function holdOfflineFetch() {
  if (!sharedFetchGuard) {
    const guard: OfflineFetchGuard = {
      originalFetch: globalThis.fetch,
      offlineFetch: async () => {
        guard.attempts++;
        throw new Error(
          'External fetch is disabled for the isolated Coding 06 fixture',
        );
      },
      users: 0,
      attempts: 0,
    };
    sharedFetchGuard = guard;
    globalThis.fetch = guard.offlineFetch;
  }
  const guard = sharedFetchGuard;
  guard.users++;
  return {
    assertUnused: () => assert.equal(guard.attempts, 0),
    release() {
      if (--guard.users > 0) return;
      sharedFetchGuard = undefined;
      if (globalThis.fetch === guard.offlineFetch)
        globalThis.fetch = guard.originalFetch;
    },
  };
}

export async function startCoding06Activated(privateProfile = true) {
  const guard = holdOfflineFetch();
  let app: EditorApp | undefined;
  try {
    app = await startEditorTestApp();
    const session = await editorSession(app);
    const catalog = await prepareCoding06Catalog(
      app,
      session,
      'business',
      privateProfile,
    );
    if (!privateProfile)
      await app.application.container
        .resolve(userPreferencesServiceToken)
        .set(session.user.id, 'office.r14.' + catalog.profileId + '.2.0', {
          'Verbundene Dienste': 'Mail, Kalender',
        });
    const business = await activateCoding06Business(catalog);
    guard.assertUnused();
    let closeResult: Promise<void> | undefined;
    const close = () =>
      (closeResult ??= (async () => {
        try {
          await catalog.app.close();
          guard.assertUnused();
        } finally {
          guard.release();
        }
      })());
    return {
      app,
      session,
      profileId: catalog.profileId,
      profileName: catalog.profileName,
      business,
      setRights: catalog.setRights,
      close,
    };
  } catch (error) {
    try {
      await app?.close();
    } finally {
      guard.release();
    }
    throw error;
  }
}
