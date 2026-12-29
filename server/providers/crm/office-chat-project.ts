import { chatEventEvidence } from './office-chat-events.js';
import { projectChatContext } from './office-chat-context.js';
import type { QueryAdapter } from '@nocobase/db';
import type { Actor } from './authorization.js';
import {
  projectRecords,
  resolveConsumerProject,
} from './office-campaign-project.js';
import { returnDigest } from './office-return-store.js';
import { CrmError, toText } from './schema.js';
import type { CrmService } from './service.js';
import { chatTargets, type ChatTarget } from './office-chat.js';
import { campaignOptions } from './office-campaign.js';

export async function projectOptions(
  q: QueryAdapter,
  actor: Actor,
  profileId: string,
) {
  if (
    !(await actor.scope.can({
      resource: { type: 'page', id: 'home' },
      action: 'access',
    }))
  )
    return { chats: [], campaigns: [] };
  const targets = await chatTargets({ query: () => q }, actor, { profileId });
  const chats = new Map<string, { id: string; name: string }>();
  for (const target of targets) {
    if (target.flowId)
      chats.set(target.flowId, {
        id: target.flowId,
        name: target.choice.name,
      });
  }
  return {
    chats: [...chats.values()],
    campaigns: await campaignOptions(q, actor, profileId),
  };
}

export async function chatProjectSnapshot(
  q: QueryAdapter,
  actor: Actor,
  target: ChatTarget,
  service?: CrmService,
) {
  if (!target.projectId) return;
  const project = await resolveConsumerProject(
    q,
    actor,
    target.projectId,
    target.profileId,
  );
  if (
    project.mandateId !== target.mandateId ||
    !target.flowId ||
    !project.definition.chats.includes(target.flowId)
  )
    throw new CrmError('forbidden', 403);
  const configured =
    target.workspaceRevision === undefined
      ? undefined
      : projectChatContext(project.definition);
  if (
    target.workspaceRevision !== undefined &&
    (target.workspaceRevision !== project.revision ||
      configured?.flowId !== target.flowId)
  )
    throw new CrmError('conflict', 409);
  const { companies, contacts, timeline } = await projectRecords(
    q,
    actor,
    project,
    service,
  );
  const bounded = <T>(records: Map<string, T>) =>
    [...records.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(0, 24);
  const companyData = (configured ? [] : bounded(companies)).map(
    ([id, row]) => ({
      id,
      name: row.name,
    }),
  );
  const contactData = (configured ? [] : bounded(contacts)).map(
    ([id, row]) => ({
      id,
      name: row.name,
      companyId: row.companyId,
    }),
  );
  const sourceData = [];
  if (
    !configured &&
    project.definition.classifications.includes('evidence') &&
    companies.size
  ) {
    const sourceIds = [...project.definition.sources].sort().slice(0, 24);
    for (const id of sourceIds) {
      const confirmed = await q
        .selectFrom('officeAcqFacts as fact')
        .select(['fact.companyId', 'fact.contactId'])
        .where('fact.sourceId', '=', id)
        .where('fact.mandateId', '=', project.mandateId)
        .where('fact.state', '=', 'verified')
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('officeAcqFacts as latest')
                .select('latest.id')
                .whereRef('latest.mandateId', '=', 'fact.mandateId')
                .whereRef('latest.factKey', '=', 'fact.factKey')
                .whereRef('latest.revision', '>', 'fact.revision'),
            ),
          ),
        )
        .limit(25)
        .execute();
      if (
        !confirmed.length ||
        confirmed.length > 24 ||
        confirmed.some(
          (row) =>
            !companies.has(toText(row.companyId)) ||
            (row.contactId &&
              contacts.get(toText(row.contactId))?.companyId !== row.companyId),
        )
      )
        continue;
      const source = await q
        .selectFrom('officeAcqSources')
        .select(['source', 'locator'])
        .where('mandateId', '=', project.mandateId)
        .where('id', '=', id)
        .executeTakeFirst();
      if (
        typeof source?.source === 'string' &&
        typeof source.locator === 'string'
      )
        sourceData.push({
          id,
          name: source.source.slice(0, 200),
          locator: source.locator.slice(0, 200),
        });
    }
  }
  if (
    !configured &&
    !companyData.length &&
    !contactData.length &&
    !sourceData.length
  )
    return;
  const activity = configured
    ? await chatEventEvidence(
        q,
        actor.id,
        project,
        target,
        timeline,
        (id) => companies.has(id),
        (id) => contacts.has(id),
      )
    : undefined;
  const data = {
    companies: companyData,
    contacts: contactData,
    sources: sourceData,
    businessContext: configured?.businessContext,
    reviewedSkill: configured?.reviewedSkill,
    activity: activity && { status: activity.status, events: activity.events },
  };
  return {
    data,
    hasMailEvidence: Boolean(activity?.originalProofs.length),
    proof: configured
      ? returnDigest(
          target.projectId,
          project.revision,
          data,
          activity?.originalProofs,
        )
      : returnDigest(target.projectId, data),
  };
}
