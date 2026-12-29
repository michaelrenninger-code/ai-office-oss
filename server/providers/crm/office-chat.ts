import { createHash } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { activeProjects } from './acquisition-projects.js';
import { projectChatContext } from './office-chat-context.js';
import { projectDefinitions } from './office-campaign-project.js';
import { profile } from './c-profile.js';
import { editorRevision } from './office-editor-check.js';
import { flowDefinition } from './office-flows.js';
import { profilePermits } from './office-grants.js';
import { activationCurrent } from './office-modul-activation.js';
import { profileModel } from './office-profile.js';
import { profileVisibility } from './office-profile-mandate.js';
import { published } from './office-published-flows.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

export const chatId = z.string().regex(/^[a-f0-9]{64}$/u);
const label = z.string().trim().min(1).max(140);
export const chatChoice = z.strictObject({
  id: chatId,
  kind: z.enum(['general', 'specialist']),
  name: label,
  profile: label,
  textAttachment: z.boolean().optional(),
  projectId: z.uuid().optional(),
  projectName: label.optional(),
  workspaceRevision: z.int().positive().optional(),
});
export const chatList = z.strictObject({ chats: z.array(chatChoice) });
export type ChatTarget = {
  choice: z.infer<typeof chatChoice>;
  profileId: string;
  mandateId: string;
  instruction: string;
  flowId?: string;
  projectId?: string;
  workspaceRevision?: number;
};
function stamp(...values: unknown[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

// Only profile-bound, published, dialog-only definitions. This projection
// never runs the workflow or resolves a caller-selected agent.
function reservedRole(value: string) {
  return /entwickler|developer|auditor|prüfdienst|开发者|审计/iu.test(
    value.normalize('NFKC').replace(/[\s\p{P}\p{Cf}]/gu, ''),
  );
}

export function chatDefinition(raw: unknown) {
  const d = flowDefinition.safeParse(raw).data;
  if (
    !d ||
    d.kind !== 'chat' ||
    d.start !== 'dialog' ||
    d.goals.length !== 1 ||
    d.goals[0] !== 'O1' ||
    d.mapping.length ||
    d.businessCheck ||
    d.recipe ||
    d.documentSkill ||
    d.ruleIds?.length ||
    d.outputSettings?.transfer ||
    d.outputSettings?.transferSlot ||
    d.sourceSettings?.readTables.length ||
    d.sourceSettings?.formulaFields?.length ||
    d.sourceSettings?.parts.length ||
    reservedRole(d.name) ||
    reservedRole(d.instructions)
  )
    return;
  if (!d.steps) return d.agent || d.agentSlot || d.agentStamp ? undefined : d;
  const [specialist, answer] = d.steps;
  if (
    d.steps.length !== 2 ||
    specialist.type !== 'Agent' ||
    answer.type !== 'Zielaktion' ||
    answer.agent ||
    answer.agentSlot ||
    !specialist.agentSlot ||
    !d.agentStamp ||
    specialist.action !== 'Lesen' ||
    reservedRole(specialist.agent) ||
    (d.agent !== undefined && d.agent !== specialist.agent) ||
    (d.agentSlot !== undefined && d.agentSlot !== specialist.agentSlot) ||
    d.steps.some(
      (s) =>
        s.pdf ||
        s.routes ||
        s.resultRules ||
        s.scope.includes('Mailtext') ||
        s.scope.includes('Anhang') ||
        reservedRole(s.instruction),
    )
  )
    return;
  return d;
}

export async function chatTargets(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  catalog?: { profileId: string },
) {
  const identity = actor.scope.identity;
  if (
    actor.origin ||
    actor.via ||
    identity.keyScope ||
    identity.principal?.type !== 'user' ||
    identity.principal.id !== actor.id ||
    !(await actor.scope.can({
      resource: { type: 'page', id: 'home' },
      action: 'access',
    }))
  )
    throw new CrmError('forbidden', 403);
  const q = db.query();
  const visible = await profileVisibility(q, actor);
  const bindings = await q
    .selectFrom('officeProfileBindings as b')
    .innerJoin('officeProfileData as p', 'p.profileId', 'b.id')
    .select([
      'b.id',
      'b.scope',
      'b.revision as bindingRevision',
      'b.config',
      'p.revision',
      'p.model',
    ])
    .where('b.ownerId', '=', actor.id)
    .where('p.ownerId', '=', actor.id)
    .orderBy('b.id')
    .execute();
  const targets: ChatTarget[] = [];
  const flows = bindings.length ? await published(q, actor.id) : [];
  const projects = catalog ? [] : await activeProjects(q, actor);
  const projectFlows = new Set<string>();
  const flowLinks = z.object({ chats: z.array(z.string()) });
  const revisions = z.array(z.object({ definition: flowLinks }));
  if (!catalog) {
    for (const project of await projectDefinitions(q, actor.id)) {
      if (typeof project.profileId !== 'string') continue;
      const current = flowLinks.safeParse(jsonValue(project.definition)).data;
      const history = revisions.safeParse(jsonValue(project.history)).data;
      for (const flowId of [
        ...(current?.chats ?? []),
        ...(history ?? []).flatMap((entry) => entry.definition.chats),
      ])
        projectFlows.add(`${project.profileId}/${flowId}`);
    }
  }
  for (const row of bindings) {
    const p = profile.safeParse(jsonValue(row.config)).data;
    if (
      !p ||
      !p.id ||
      (catalog && p.id !== catalog.profileId) ||
      p.id !== row.id ||
      p.draft ||
      p.scope !== row.scope ||
      !visible(p.id)
    )
      continue;
    const info = profileModel.shape.info.safeParse(
      z.object({ info: z.unknown() }).safeParse(jsonValue(row.model)).data
        ?.info,
    ).data;
    if (!info || info.private !== !!p.personalOnly) continue;
    const base = { profileId: p.id, mandateId: p.scope };
    const scope = stamp(
      actor.id,
      p.id,
      p.scope,
      row.bindingRevision,
      row.revision,
    );
    targets.push({
      ...base,
      choice: {
        id: stamp(scope, 'general'),
        kind: 'general',
        name: 'AI Office',
        profile: info.name,
      },
      instruction: '',
    });
    for (const row of flows) {
      const d = chatDefinition(jsonValue(row.definition));
      if (!d || d.profileId !== p.id) continue;
      const version = {
        profileId: p.id,
        flowId: String(row.flowId),
        revision: Number(row.revision),
        sequence: Number(row.sequence),
      };
      if (
        !(await activationCurrent(q, actor.id, version)) ||
        !(await profilePermits(db, actor, d)) ||
        (await editorRevision(db, actor, d, true)).issue
      )
        continue;
      const profileProjects = projects.filter(
        (project) =>
          project.profileId === p.id && project.mandateId === p.scope,
      );
      const bindings = profileProjects.filter((project) =>
        project.definition.chats.includes(version.flowId),
      );
      // A project conversation is never served through the unscoped room.
      const choices =
        catalog || !projectFlows.has(`${p.id}/${version.flowId}`)
          ? [undefined]
          : bindings;
      for (const project of choices) {
        const configured =
          project &&
          projectChatContext(project.definition)?.flowId === version.flowId;
        const workspaceRevision =
          configured && project ? project.revision : undefined;
        targets.push({
          workspaceRevision,
          ...base,
          flowId: version.flowId,
          projectId: project?.id,
          choice: {
            id: project
              ? workspaceRevision === undefined
                ? stamp(scope, 'specialist', project.id, version)
                : stamp(
                    scope,
                    'project-specialist',
                    project.id,
                    workspaceRevision,
                    version,
                  )
              : stamp(scope, 'specialist', version),
            kind: 'specialist',
            name: d.name,
            profile: info.name,
            ...(project
              ? {
                  projectId: project.id,
                  projectName: project.name,
                  workspaceRevision,
                }
              : {}),
          },
          // Reviewed instructions remain text. This room never launches the
          // saved agent, forwards a request or executes a workflow step.
          instruction: [
            d.instructions,
            ...(d.steps ?? []).map((step) => step.instruction),
          ].join('\n'),
        });
      }
    }
  }
  return targets;
}
