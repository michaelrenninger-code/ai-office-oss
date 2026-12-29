import { isUniqueConstraintViolation, type QueryAdapter } from '@nocobase/db';
import { legacyAcquisitionScope } from './acquisition-boundary.js';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import { z } from 'zod';
import { compileFilter, conditions, type Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import {
  campaignFollowUp,
  campaignNext,
  followUpOrder,
} from './office-campaign-follow-up.js';
import { mailAddress } from './mail-target.js';
import {
  campaignClaims,
  projectMailScope,
  projectRecipientExcluded,
  projectDefinitions,
  projectRecords,
  resolveConsumerProject,
  type CampaignContext,
  type ConsumerProject,
} from './office-campaign-project.js';
import { originals } from './office-native-records.js';
import { profileVisibility } from './office-profile-mandate.js';
import {
  campaignFeedback,
  campaignReturn,
  readCampaignOutcomes,
  type CampaignReturnEvidence,
  type CampaignReturnTarget,
} from './office-return-campaign.js';
import { campaignOriginal, pinCampaignOriginal } from './office-return-mail.js';
import { returnDigest } from './office-return-store.js';
import { CrmError, toText } from './schema.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';

const recordId = z.uuid();
const page = z.number().int().min(1).max(10000);
const targetInput = z.strictObject({
  contactId: recordId,
  originalId: recordId,
});
const action = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('preview'),
    messageId: recordId.optional(),
  }),
  z.strictObject({ type: z.literal('receipt') }),
  z.strictObject({
    type: z.literal('handoff'),
    confirmed: z.literal(true),
    approval: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
  z.strictObject({
    type: z.literal('feedback'),
    confirmed: z.literal(true),
    messageId: recordId,
    revision: z
      .string()
      .regex(/^[0-9a-f]{64}$/u)
      .optional(),
    response: campaignFeedback,
  }),
]);
const projectContext = {
  projectId: recordId.optional(),
  profileId: recordId.optional(),
};
export const campaignRequest = z.discriminatedUnion('type', [
  z.strictObject({ ...projectContext, type: z.literal('list'), page }),
  z.strictObject({
    ...projectContext,
    type: z.literal('contacts'),
    search: z.string().trim().max(120),
    page,
  }),
  z.strictObject({
    ...projectContext,
    type: z.literal('originals'),
    contactId: recordId,
    page,
  }),
  z
    .strictObject({
      ...projectContext,
      type: z.literal('save'),
      id: recordId,
      title: z.string().trim().min(1).max(120),
      targets: z.array(targetInput).min(1).max(50),
    })
    .refine(
      ({ targets }) =>
        new Set(targets.map(({ contactId }) => contactId)).size ===
        targets.length,
    ),
  z.strictObject({ ...projectContext, type: z.literal('read'), id: recordId }),
  z.strictObject({
    ...projectContext,
    type: z.literal('stop'),
    id: recordId,
    confirmed: z.literal(true),
  }),
  z.strictObject({
    ...projectContext,
    type: z.literal('target'),
    id: recordId,
    contactId: recordId,
    action,
  }),
]);
export type CampaignRequest = z.input<typeof campaignRequest>;

const campaignMeta = z.strictObject({
  id: recordId,
  title: z.string(),
  stopped: z.boolean(),
});
const savedTarget = targetInput.extend({
  companyId: recordId,
  accountId: recordId,
  address: z.string(),
  sentAt: z.iso.datetime(),
  zone: z.string(),
});
const storedCampaign = campaignMeta.extend({
  owner: z.string(),
  project: z
    .strictObject({ id: recordId, profileId: recordId, mandateId: z.string() })
    .optional(),
  selection: z.string(),
  targets: z.array(savedTarget),
  policy: z.strictObject({
    gapDays: z.number().int().positive(),
    retry: z.strictObject({
      delayHours: z.number().int().positive(),
      expiresHours: z.number().int().positive(),
    }),
  }),
});
type SavedCampaign = z.infer<typeof storedCampaign>;
type SavedTarget = z.infer<typeof savedTarget>;

const contactOption = z.strictObject({
  id: recordId,
  name: z.string(),
  company: z.string(),
});
const mailOption = z.strictObject({
  id: recordId,
  subject: z.string(),
  sentAt: z.iso.datetime(),
  mailbox: z.string(),
});
const contacted = z.strictObject({
  state: z.enum([
    'ready',
    'prepared',
    'recorded',
    'review',
    'blocked',
    'paused',
    'wait',
  ]),
  reason: z.string().optional(),
  until: z.iso.datetime().optional(),
  approval: z.string().optional(),
  receipt: z.string().optional(),
  receiptAt: z.iso.datetime().optional(),
  kind: z.string().optional(),
  replayed: z.boolean().optional(),
});
export const campaignResponse = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('list'),
    campaigns: z.array(campaignMeta),
    more: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('contacts'),
    contacts: z.array(contactOption),
    more: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('originals'),
    originals: z.array(mailOption),
    more: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('campaign'),
    campaign: campaignMeta,
    targets: z.array(
      contactOption.extend({
        sentAt: z.iso.datetime(),
        subject: z.string().optional(),
        followUp: campaignFollowUp.optional(),
      }),
    ),
  }),
  z.strictObject({
    type: z.literal('target'),
    outcome: contacted,
    original: z
      .strictObject({
        id: recordId,
        revision: z.string(),
        text: z.string().max(8000),
        truncated: z.boolean(),
      })
      .optional(),
    followUp: campaignFollowUp.optional(),
    evidence: z.array(
      z.strictObject({
        id: recordId,
        subject: z.string(),
        at: z.number(),
        exact: z.boolean(),
        fromContact: z.boolean(),
        kind: z.string().optional(),
      }),
    ),
  }),
]);
export type CampaignResponse = z.infer<typeof campaignResponse>;

const pageSize = 20;
const ownerPrefix = (owner: string) =>
  'campaign:' + returnDigest(owner).slice(0, 17) + ':';
const rowId = (owner: string, id: string) => ownerPrefix(owner) + id;
const summary = ({ id, title, stopped }: SavedCampaign) => ({
  id,
  title,
  stopped,
});

async function readCampaign(query: QueryAdapter, owner: string, id: string) {
  const row = await query
    .selectFrom('crmSettings')
    .select('value')
    .where('id', '=', rowId(owner, id))
    .executeTakeFirst();
  if (!row) return;
  const campaign = storedCampaign.parse(jsonValue(row.value));
  if (campaign.owner !== owner || campaign.id !== id)
    throw new CrmError('notFound', 404);
  return campaign;
}

async function campaignsForOwner(query: QueryAdapter, owner: string) {
  const rows = await query
    .selectFrom('crmSettings')
    .select('value')
    .where('id', 'like', ownerPrefix(owner) + '%')
    .orderBy('updatedAt', 'desc')
    .orderBy('id')
    .execute();
  return rows
    .map(({ value }) => storedCampaign.parse(jsonValue(value)))
    .filter((campaign) => campaign.owner === owner);
}

async function campaignBelongs(
  query: QueryAdapter,
  campaign: SavedCampaign,
  project?: ConsumerProject,
) {
  if (campaign.project)
    return (
      campaign.project.id === project?.id &&
      campaign.project.profileId === project.profileId &&
      campaign.project.mandateId === project.mandateId
    );
  if (project && !project.definition.campaigns.includes(campaign.id))
    return false;
  const claims = await campaignClaims(query, campaign.owner, campaign.id);
  return project
    ? claims.length === 1 && claims[0].id === project.id
    : !claims.length;
}

async function projectFence(query: QueryAdapter, context: CampaignContext) {
  if (context.projectId)
    return resolveConsumerProject(
      query,
      context.actor,
      context.projectId,
      context.profileId,
    );
  if (
    (await projectDefinitions(query, context.actor.id)).some(
      ({ profileId }) => !context.profileId || profileId === context.profileId,
    )
  )
    throw new CrmError('forbidden', 403);
  if (
    (await legacyAcquisitionScope(
      query,
      context.actor.id,
      context.profileId,
    )) === 'blocked'
  )
    throw new CrmError('forbidden', 403);
  // Without a project, the historical campaign workspace is profile-neutral.
  if (
    context.profileId &&
    !(await profileVisibility(query, context.actor, context.profileId))(
      context.profileId,
    )
  )
    throw new CrmError('forbidden', 403);
}

async function lockProject(
  query: QueryAdapter,
  owner: string,
  projectId: string,
) {
  await query
    .updateTable('officeAcqProjects')
    .set({ id: projectId })
    .where('id', '=', projectId)
    .where('ownerId', '=', owner)
    .execute();
}

async function campaignProjectAccess(
  query: QueryAdapter,
  actor: Actor,
  project: ConsumerProject,
  service?: CrmService,
) {
  const [{ companies, contacts }, { accounts, excluded }] = await Promise.all([
    projectRecords(query, actor, project, service),
    projectMailScope(query, actor.id, project),
  ]);
  return {
    project,
    contactIds: [...contacts.keys()],
    accounts: [...accounts],
    allows(
      target: Pick<
        SavedTarget,
        'contactId' | 'companyId' | 'accountId' | 'address'
      >,
    ) {
      return (
        companies.has(target.companyId) &&
        contacts.get(target.contactId)?.companyId === target.companyId &&
        accounts.has(target.accountId) &&
        !projectRecipientExcluded(excluded, target.address)
      );
    },
  };
}

type CampaignProjectAccess = Awaited<ReturnType<typeof campaignProjectAccess>>;

export async function campaignOptions(
  query: QueryAdapter,
  actor: Actor,
  profileId: string,
) {
  if (!(await actor.scope.can(MAIL_ACCESS.workspace))) return [];
  const binding = await query
    .selectFrom('officeProfileBindings')
    .select('scope')
    .where('id', '=', profileId)
    .where('ownerId', '=', actor.id)
    .executeTakeFirst();
  if (typeof binding?.scope !== 'string') return [];
  const scope = binding.scope;
  const allowed = await profileVisibility(query, actor, profileId);
  if (!allowed(profileId)) return [];
  const records = await campaignsForOwner(query, actor.id);
  const options = [];
  for (const campaign of records) {
    if (campaign.project || campaign.stopped) continue;
    if (
      (await campaignClaims(query, actor.id, campaign.id)).some(
        (claim) => claim.profileId !== profileId,
      )
    )
      continue;
    if (
      await availableCampaignTargets(
        query,
        actor,
        scope,
        profileId,
        campaign.targets,
      )
    )
      options.push({ id: campaign.id, name: campaign.title });
  }
  return options;
}

async function availableCampaignTargets(
  query: QueryAdapter,
  actor: Actor,
  scope: string,
  profileId: string,
  targets: SavedTarget[],
) {
  const { accounts, excluded } = await projectMailScope(query, actor.id, {
    mandateId: scope,
    profileId,
  });
  try {
    const contacts = await originals(
      query,
      actor,
      { mandate: scope, profileId },
      'contacts',
      targets.map(({ contactId }) => contactId),
    );
    const write = await conditions(actor, 'contacts', 'update');
    for (const target of targets) {
      if (
        !accounts.has(target.accountId) ||
        projectRecipientExcluded(excluded, target.address) ||
        contacts.get(target.contactId)?.companyId !== target.companyId
      )
        return false;
      const permitted = await query
        .selectFrom('crmContacts')
        .select('id')
        .where('id', '=', target.contactId)
        .where((eb) => compileFilter(eb, write.scope))
        .executeTakeFirst();
      if (!permitted) return false;
      if (
        !(await nativeMessages(query, actor.id)
          .select('mailMessages.id')
          .where('mailMessages.id', '=', target.originalId)
          .where('mailMessages.accountId', '=', target.accountId)
          .executeTakeFirst())
      )
        return false;
    }
    return !!targets.length;
  } catch (error) {
    if (error instanceof CrmError && [403, 404].includes(error.status))
      return false;
    throw error;
  }
}

async function projectOriginalAvailable(
  query: QueryAdapter,
  owner: string,
  project: ConsumerProject,
  originalId: string,
) {
  const rows = await campaignsForOwner(query, owner);
  for (const campaign of rows) {
    if (
      campaign.targets.some((target) => target.originalId === originalId) &&
      !(await campaignBelongs(query, campaign, project))
    )
      return false;
  }
  return true;
}

async function reserveProjectOriginal(
  query: QueryAdapter,
  owner: string,
  projectId: string,
  originalId: string,
) {
  const id =
    'campaign-project-original:' + returnDigest(owner, originalId).slice(0, 38);
  const prior = await query
    .selectFrom('crmSettings')
    .select('value')
    .where('id', '=', id)
    .executeTakeFirst();
  if (prior) {
    if (jsonValue(prior.value) !== projectId)
      throw new CrmError('conflict', 409);
    return;
  }
  await query
    .insertInto('crmSettings')
    .values({
      id,
      value: JSON.stringify(projectId),
      updatedAt: new Date().toISOString(),
    })
    .execute();
}

async function earliestCampaignOutreach(
  query: QueryAdapter,
  campaign: SavedCampaign,
  target: SavedTarget,
) {
  const rows = await query
    .selectFrom('crmSettings')
    .select('value')
    .where('id', 'like', ownerPrefix(campaign.owner) + '%')
    .execute();
  let earliest = Date.parse(target.sentAt);
  for (const row of rows) {
    const sibling = storedCampaign.parse(jsonValue(row.value));
    if (sibling.owner !== campaign.owner || sibling.stopped) continue;
    for (const candidate of sibling.targets) {
      if (candidate.address === target.address)
        earliest = Math.min(earliest, Date.parse(candidate.sentAt));
    }
  }
  return earliest;
}

async function contactOf(
  service: CrmService,
  user: Actor,
  query: QueryAdapter,
  id: string,
) {
  await service.get(user, 'contacts', id, query, 'update');
  const contact = await service.get(user, 'contacts', id, query);
  const address = mailAddress(contact.email);
  if (
    !contact.companyId ||
    !contact.name ||
    !address ||
    (contact.employed !== true && contact.employed !== 1)
  )
    throw new CrmError('conflict', 409);
  const company = await service.get(
    user,
    'companies',
    toText(contact.companyId),
    query,
  );
  if (!company.name) throw new CrmError('forbidden', 403);
  return { contact, company, address };
}

async function view(
  service: CrmService,
  user: Actor,
  query: QueryAdapter,
  campaign: SavedCampaign,
  access?: CampaignProjectAccess,
): Promise<CampaignResponse> {
  const targets = [];
  for (const target of campaign.targets) {
    if (access && !access.allows(target)) continue;
    try {
      const current = await service.get(
        user,
        'contacts',
        target.contactId,
        query,
      );
      const company = await service.get(
        user,
        'companies',
        target.companyId,
        query,
      );
      if (
        current.name &&
        company.name &&
        current.companyId === target.companyId
      ) {
        const original =
          access &&
          !access.project.definition.classifications.includes('evidence')
            ? undefined
            : await nativeMessages(query, user.id)
                .select('mailMessages.subject as subject')
                .where('mailMessages.id', '=', target.originalId)
                .where('mailMessages.accountId', '=', target.accountId)
                .executeTakeFirst();
        targets.push({
          id: current.id,
          name: current.name,
          company: company.name,
          sentAt: target.sentAt,
          ...(original ? { subject: toText(original.subject) } : {}),
        });
      }
    } catch (error) {
      if (!(error instanceof CrmError && [403, 404].includes(error.status)))
        throw error;
    }
  }
  return { type: 'campaign', campaign: summary(campaign), targets };
}

function nativeMessages(query: QueryAdapter, owner: string) {
  return query
    .selectFrom('mailMessages')
    .innerJoin('mailAccounts', 'mailAccounts.id', 'mailMessages.accountId')
    .where('mailAccounts.userId', '=', owner)
    .where('mailAccounts.status', '=', 'active')
    .where('mailMessages.draft', '=', false)
    .where('mailMessages.sentAt', 'is not', null);
}

function returnTarget(
  campaign: SavedCampaign,
  target: SavedTarget,
): CampaignReturnTarget {
  return {
    source: {
      office: 'main',
      campaign: campaign.id,
      ...(campaign.project ? { project: campaign.project.id } : {}),
      account: target.accountId,
      company: target.companyId,
      site: target.companyId,
      contact: target.contactId,
      tracking: target.originalId,
      original: target.originalId,
    },
    step: 'manual-continuation',
    address: target.address,
    dueAt: target.sentAt,
    zone: target.zone,
    ...campaign.policy,
  };
}

// Internal callers share the manual campaign's selection fence and cannot
// derive authority from a supplied account, message, or campaign revision.
export async function storedCampaignTarget(
  query: QueryAdapter,
  owner: string,
  id: string,
  contactId: string,
  context?: CampaignContext,
) {
  if (context && context.actor.id !== owner)
    throw new CrmError('forbidden', 403);
  const project = context && (await projectFence(query, context));
  const access =
    project &&
    context &&
    (await campaignProjectAccess(
      query,
      context.actor,
      project,
      context.service,
    ));
  const initial = await readCampaign(query, owner, id);
  const target = initial?.targets.find((item) => item.contactId === contactId);
  if (
    (project && !project.definition.classifications.includes('evidence')) ||
    !initial ||
    !target ||
    !(await campaignBelongs(query, initial, project)) ||
    (access && !access.allows(target))
  )
    throw new CrmError('notFound', 404);
  const selected = returnTarget(initial, target);
  const version = (campaign: SavedCampaign, choice: SavedTarget) =>
    returnDigest(campaign.selection, returnTarget(campaign, choice));
  const revision = version(initial, target);
  return {
    target: selected,
    revision,
    earliestOutreach: (current: QueryAdapter) =>
      earliestCampaignOutreach(current, initial, target),
    async guard(current: QueryAdapter, lock: boolean) {
      if (lock) {
        if (context?.projectId)
          await lockProject(current, owner, context.projectId);
        const key = rowId(owner, id);
        await current
          .updateTable('crmSettings')
          .set({ id: key })
          .where('id', '=', key)
          .execute();
      }
      const campaign = await readCampaign(current, owner, id);
      const choice = campaign?.targets.find(
        (item) => item.contactId === contactId,
      );
      const currentProject = context && (await projectFence(current, context));
      if (
        !campaign ||
        !choice ||
        version(campaign, choice) !== revision ||
        currentProject?.revision !== project?.revision ||
        (currentProject &&
          !currentProject.definition.classifications.includes('evidence')) ||
        !(await campaignBelongs(current, campaign, currentProject)) ||
        (currentProject &&
          context &&
          !(
            await campaignProjectAccess(
              current,
              context.actor,
              currentProject,
              context.service,
            )
          ).allows(choice))
      )
        return 'invalid';
      return campaign.stopped ? 'stopped' : 'active';
    },
  } as const;
}

// Resolve only an operator's own stored selection. An original reused across
// campaigns is not an unambiguous routing signal.
export async function campaignForExactOriginal(
  query: QueryAdapter,
  owner: string,
  source: Pick<
    SavedTarget,
    'accountId' | 'originalId' | 'contactId' | 'companyId'
  >,
  context?: CampaignContext,
) {
  if (context && context.actor.id !== owner)
    throw new CrmError('forbidden', 403);
  const project = context && (await projectFence(query, context));
  const matches = [];
  for (const campaign of await campaignsForOwner(query, owner)) {
    if (!(await campaignBelongs(query, campaign, project))) continue;
    if (
      campaign.targets.some(
        (target) =>
          target.accountId === source.accountId &&
          target.originalId === source.originalId &&
          target.contactId === source.contactId &&
          target.companyId === source.companyId,
      )
    )
      matches.push(campaign.id);
  }
  if (matches.length !== 1) return;
  const selected = await storedCampaignTarget(
    query,
    owner,
    matches[0],
    source.contactId,
    context,
  );
  const current = selected.target.source;
  if (
    current.account === source.accountId &&
    current.original === source.originalId &&
    current.contact === source.contactId &&
    current.company === source.companyId
  )
    return selected;
}

export async function officeCampaign(
  service: CrmService,
  actor: Actor,
  command: z.output<typeof campaignRequest>,
): Promise<CampaignResponse> {
  if (
    actor.via ||
    actor.origin ||
    actor.transaction ||
    process.env.APP_SAMPLE_DATA === 'true'
  )
    throw new CrmError('forbidden', 403);
  const grants = await bindGrants(service.database.query(), actor.id);
  if (!(await actor.scope.can(MAIL_ACCESS.workspace)))
    throw new CrmError('forbidden', 403);

  if (command.profileId && !command.projectId)
    throw new CrmError('forbidden', 403);
  const query = service.database.query();
  const context = {
    actor,
    projectId: command.projectId,
    profileId: command.profileId,
    service,
  };
  const project = await projectFence(query, context);
  const access =
    project && (await campaignProjectAccess(query, actor, project, service));
  if (command.type === 'contacts') {
    const rows = access
      ? undefined
      : await service.list(
          actor,
          'contacts',
          {
            employed: 'true',
            search: command.search,
            page: command.page,
            pageSize,
          },
          query,
        );
    const contacts = [];
    for (const id of access?.contactIds ??
      rows?.data.map(({ id }) => id) ??
      []) {
      try {
        const { contact, company } = await contactOf(service, actor, query, id);
        if (
          access &&
          command.search &&
          !`${contact.name} ${company.name}`
            .toLowerCase()
            .includes(command.search.toLowerCase())
        )
          continue;
        contacts.push({
          id: contact.id,
          name: contact.name,
          company: company.name,
        });
      } catch (error) {
        if (!(
          error instanceof CrmError && [403, 404, 409].includes(error.status)
        ))
          throw error;
      }
    }
    const currentProject = await projectFence(query, context);
    const currentAccess =
      currentProject &&
      (await campaignProjectAccess(query, actor, currentProject, service));
    if (
      currentProject?.revision !== project?.revision ||
      JSON.stringify(currentAccess?.contactIds) !==
        JSON.stringify(access?.contactIds)
    )
      throw new CrmError('conflict', 409);
    await grants(query);
    return {
      type: 'contacts',
      contacts: access
        ? contacts.slice((command.page - 1) * pageSize, command.page * pageSize)
        : contacts,
      more:
        (access ? contacts.length : (rows?.total ?? 0)) >
        command.page * pageSize,
    };
  }

  if (command.type === 'target') {
    if (project && !project.definition.classifications.includes('evidence'))
      throw new CrmError('forbidden', 403);
    const selection = await storedCampaignTarget(
      query,
      actor.id,
      command.id,
      command.contactId,
      context,
    );
    const operation =
      command.action.type === 'preview'
        ? { type: command.action.type }
        : command.action.type === 'receipt'
          ? command.action
          : command.action.type === 'handoff'
            ? { type: command.action.type, approval: command.action.approval }
            : {
                type: command.action.type,
                messageId: command.action.messageId,
                response: command.action.response,
              };
    const evidence: CampaignReturnEvidence[] = [];
    let original: Extract<CampaignResponse, { type: 'target' }>['original'];
    const action = command.action;
    const outcome = await campaignReturn(
      service,
      actor,
      selection.target,
      operation,
      undefined,
      {
        guard: async (query) => {
          await grants(query);
          return selection.guard(query, operation.type !== 'preview');
        },
        earliestOutreach: selection.earliestOutreach,
        onEvidence: (items) => evidence.push(...items),
        feedbackRevision:
          action.type === 'feedback' ? action.revision : undefined,
        readOriginal:
          action.type === 'preview' && action.messageId
            ? {
                id: action.messageId,
                receive(value) {
                  original = value;
                },
              }
            : undefined,
      },
    );
    if ((await selection.guard(query, false)) === 'invalid')
      throw new CrmError('conflict', 409);
    await grants(query);
    const followUp =
      operation.type === 'preview'
        ? campaignNext(
            selection.target,
            project?.revision ?? 1,
            outcome,
            evidence,
          )
        : undefined;
    return {
      type: 'target',
      outcome,
      evidence: evidence.map(({ verified: _, ...item }) => item),
      ...(followUp ? { followUp } : {}),
      ...(original ? { original } : {}),
    };
  }

  try {
    const response = await service.mutate(
      actor,
      async (user, query): Promise<CampaignResponse> => {
        await grants(query);
        if (project && (command.type === 'save' || command.type === 'stop'))
          await lockProject(query, actor.id, project.id);
        const currentProject = await projectFence(query, {
          ...context,
          actor: user,
        });
        if (currentProject?.revision !== project?.revision)
          throw new CrmError('conflict', 409);
        const access =
          currentProject &&
          (await campaignProjectAccess(query, user, currentProject, service));
        switch (command.type) {
          case 'list': {
            const records = await campaignsForOwner(query, actor.id);
            const visible = [];
            for (const campaign of records) {
              if (
                (await campaignBelongs(query, campaign, currentProject)) &&
                (!access ||
                  campaign.targets.some((target) => access.allows(target)))
              )
                visible.push(summary(campaign));
            }
            return {
              type: 'list',
              campaigns: visible.slice(
                (command.page - 1) * pageSize,
                command.page * pageSize,
              ),
              more: visible.length > command.page * pageSize,
            };
          }
          case 'originals': {
            if (
              currentProject &&
              !currentProject.definition.classifications.includes('evidence')
            )
              throw new CrmError('forbidden', 403);
            if (access && !access.contactIds.includes(command.contactId))
              throw new CrmError('notFound', 404);
            const { address } = await contactOf(
              service,
              user,
              query,
              command.contactId,
            );
            if (access && !access.accounts.length)
              return { type: 'originals', originals: [], more: false };
            let messages = nativeMessages(query, actor.id);
            if (access)
              messages = messages.where(
                'mailMessages.accountId',
                'in',
                access.accounts,
              );
            const rows = await messages
              .innerJoin(
                'mailMessageParticipants',
                'mailMessageParticipants.messageId',
                'mailMessages.id',
              )
              .where('mailMessageParticipants.role', '=', 'to')
              .where('mailMessageParticipants.address', '=', address)
              .select([
                'mailMessages.id as id',
                'mailMessages.accountId as accountId',
                'mailAccounts.address as mailbox',
              ])
              .orderBy('mailMessages.sentAt', 'desc')
              .orderBy('mailMessages.id')
              .offset((command.page - 1) * pageSize)
              .limit(pageSize + 1)
              .execute();
            const originals = [];
            const now = Date.now();
            for (const row of rows.slice(0, pageSize)) {
              if (
                currentProject &&
                !(await projectOriginalAvailable(
                  query,
                  actor.id,
                  currentProject,
                  toText(row.id),
                ))
              )
                continue;
              const item = await campaignOriginal(
                query,
                actor.id,
                toText(row.accountId),
                toText(row.id),
                address,
                now,
              );
              if (item)
                originals.push({
                  id: toText(row.id),
                  subject: toText(item.original.subject),
                  sentAt: new Date(item.sentAt).toISOString(),
                  mailbox: toText(row.mailbox),
                });
            }
            return {
              type: 'originals',
              originals,
              more: rows.length > pageSize,
            };
          }
          case 'save': {
            if (
              currentProject &&
              !currentProject.definition.classifications.includes('evidence')
            )
              throw new CrmError('forbidden', 403);
            const prior = await readCampaign(query, actor.id, command.id);
            if (prior && !(await campaignBelongs(query, prior, currentProject)))
              throw new CrmError('notFound', 404);
            const selection = currentProject
              ? returnDigest(command.title, command.targets, currentProject.id)
              : returnDigest(command.title, command.targets);
            if (prior && prior.selection !== selection)
              throw new CrmError('conflict', 409);
            const { timeZone: zone } = await service.settings(query);
            const targets: SavedTarget[] = [];
            const now = Date.now();
            for (const choice of command.targets) {
              if (access && !access.contactIds.includes(choice.contactId))
                throw new CrmError('notFound', 404);
              const { company, address } = await contactOf(
                service,
                user,
                query,
                choice.contactId,
              );
              const pinned = await nativeMessages(query, actor.id)
                .select('mailMessages.accountId as accountId')
                .where('mailMessages.id', '=', choice.originalId)
                .executeTakeFirst();
              if (!pinned) throw new CrmError('notFound', 404);
              const accountId = toText(pinned.accountId);
              if (
                access &&
                !access.allows({
                  ...choice,
                  companyId: company.id,
                  accountId,
                  address,
                })
              )
                throw new CrmError('notFound', 404);
              const item = await campaignOriginal(
                query,
                actor.id,
                accountId,
                choice.originalId,
                address,
                now,
              );
              if (!item) throw new CrmError('conflict', 409);
              if (currentProject) {
                if (
                  !(await projectOriginalAvailable(
                    query,
                    actor.id,
                    currentProject,
                    choice.originalId,
                  ))
                )
                  throw new CrmError('conflict', 409);
                await reserveProjectOriginal(
                  query,
                  actor.id,
                  currentProject.id,
                  choice.originalId,
                );
              }
              await pinCampaignOriginal(
                query,
                actor.id,
                accountId,
                choice.originalId,
                item.identity,
                new Date(now).toISOString(),
              );
              targets.push({
                ...choice,
                companyId: company.id,
                address,
                accountId,
                sentAt: new Date(item.sentAt).toISOString(),
                zone,
              });
            }
            if (
              new Set(targets.map(({ address }) => address)).size !==
              targets.length
            )
              throw new CrmError('conflict', 409);
            const created: SavedCampaign = {
              id: command.id,
              title: command.title,
              stopped: false,
              owner: actor.id,
              ...(currentProject
                ? {
                    project: {
                      id: currentProject.id,
                      profileId: currentProject.profileId,
                      mandateId: currentProject.mandateId,
                    },
                  }
                : {}),
              selection,
              targets,
              policy: {
                gapDays: 2,
                retry: { delayHours: 24, expiresHours: 168 },
              },
            };
            await grants(query);
            if (!prior)
              await query
                .insertInto('crmSettings')
                .values({
                  id: rowId(actor.id, created.id),
                  value: JSON.stringify(created),
                  updatedAt: new Date(now).toISOString(),
                })
                .execute();
            return view(service, user, query, prior ?? created, access);
          }
          case 'read': {
            const campaign = await readCampaign(query, actor.id, command.id);
            if (
              !campaign ||
              !(await campaignBelongs(query, campaign, currentProject)) ||
              (access &&
                !campaign.targets.some((target) => access.allows(target)))
            )
              throw new CrmError('notFound', 404);
            return view(service, user, query, campaign, access);
          }
          case 'stop': {
            const id = rowId(actor.id, command.id);
            await query
              .updateTable('crmSettings')
              .set({ id })
              .where('id', '=', id)
              .execute();
            const campaign = await readCampaign(query, actor.id, command.id);
            if (
              !campaign ||
              !(await campaignBelongs(query, campaign, currentProject)) ||
              (access &&
                !campaign.targets.every((target) => access.allows(target)))
            )
              throw new CrmError('notFound', 404);
            if (!campaign.stopped) {
              campaign.stopped = true;
              await grants(query);
              await query
                .updateTable('crmSettings')
                .set({
                  value: JSON.stringify(campaign),
                  updatedAt: new Date().toISOString(),
                })
                .where('id', '=', id)
                .execute();
            }
            return view(service, user, query, campaign, access);
          }
        }
      },
    );
    // Derive the worklist with the same fences as an individual preview.
    // No continuation approval, mailbox body or stored grant is cached here.
    if (
      command.type === 'read' &&
      response.type === 'campaign' &&
      !response.campaign.stopped &&
      (!project || project.definition.classifications.includes('evidence'))
    ) {
      for (const row of response.targets) {
        if (row.subject === undefined) continue;
        try {
          const selection = await storedCampaignTarget(
            query,
            actor.id,
            command.id,
            row.id,
            context,
          );
          const evidence: CampaignReturnEvidence[] = [];
          const outcome = await campaignReturn(
            service,
            actor,
            selection.target,
            { type: 'preview' },
            undefined,
            {
              guard: (q) => selection.guard(q, false),
              earliestOutreach: selection.earliestOutreach,
              onEvidence: (items) => evidence.push(...items),
            },
          );
          row.followUp = campaignNext(
            selection.target,
            project?.revision ?? 1,
            outcome,
            evidence,
          );
        } catch (error) {
          if (!(error instanceof CrmError && [403, 404].includes(error.status)))
            throw error;
        }
      }
      if (
        (await projectFence(query, context))?.revision !== project?.revision ||
        (await readCampaign(query, actor.id, command.id))?.stopped !== false
      )
        throw new CrmError('conflict', 409);
      await grants(query);
      response.targets.sort((a, b) => followUpOrder(a.followUp, b.followUp));
    }
    return response;
  } catch (error) {
    if (
      isUniqueConstraintViolation(error) ||
      (error instanceof Error &&
        'code' in error &&
        [
          '40001',
          '40P01',
          'SQLITE_BUSY',
          'SQLITE_BUSY_SNAPSHOT',
          'ER_LOCK_DEADLOCK',
        ].includes(String(error.code)))
    )
      throw new CrmError('conflict', 409);
    throw error;
  }
}

export const campaignOutcomesRequest = z.strictObject({
  campaignId: recordId,
  projectId: recordId,
  profileId: recordId.optional(),
});

export async function officeCampaignOutcomes(
  service: CrmService,
  actor: Actor,
  input: z.infer<typeof campaignOutcomesRequest>,
) {
  const query = service.database.query();
  const context = {
    actor,
    projectId: input.projectId,
    profileId: input.profileId,
    service,
  };
  const project = await resolveConsumerProject(
    query,
    actor,
    input.projectId,
    input.profileId,
  );
  const campaign = await readCampaign(query, actor.id, input.campaignId);
  if (!campaign || !(await campaignBelongs(query, campaign, project)))
    throw new CrmError('notFound', 404);
  const access = await campaignProjectAccess(query, actor, project, service);
  const targets = campaign.targets
    .filter((target) => access.allows(target))
    .map((target) => returnTarget(campaign, target));
  if (
    !targets.length ||
    !project.definition.classifications.includes('evidence')
  )
    throw new CrmError('notFound', 404);
  const selections = await Promise.all(
    targets.map(({ source }) =>
      storedCampaignTarget(
        query,
        actor.id,
        campaign.id,
        source.contact,
        context,
      ),
    ),
  );
  const guard = async (q: QueryAdapter) => {
    for (const selection of selections) {
      if ((await selection.guard(q, false)) === 'invalid')
        throw new CrmError('conflict', 409);
    }
  };
  const report = await readCampaignOutcomes(
    service,
    actor,
    {
      office: 'main',
      campaign: campaign.id,
      project: campaign.project?.id,
    },
    targets,
    undefined,
    guard,
  );
  await guard(service.database.query());
  return report;
}
