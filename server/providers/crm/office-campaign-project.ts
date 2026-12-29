import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import {
  compileFilter,
  conditions,
  outputFields,
  type Actor,
} from './authorization.js';
import { canonicalDomain, senderDomain } from './mail-domain-policy.js';
import { mailAddress } from './mail-target.js';
import { activeProjects, projectMembers } from './acquisition-projects.js';
import { profile } from './c-profile.js';
import { originals } from './office-native-records.js';
import type { CrmService } from './service.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

export type ConsumerProject = Awaited<
  ReturnType<typeof activeProjects>
>[number];
export type CampaignContext = {
  actor: Actor;
  projectId?: string;
  profileId?: string;
  service?: CrmService;
};

export async function resolveConsumerProject(
  q: QueryAdapter,
  actor: Actor,
  projectId: string,
  profileId?: string,
) {
  const project = (await activeProjects(q, actor, profileId)).find(
    ({ id }) => id === projectId,
  );
  if (!project?.mandateId) throw new CrmError('forbidden', 403);
  return project;
}

export async function projectDefinitions(q: QueryAdapter, owner: string) {
  return q
    .selectFrom('officeAcqProjects')
    .select(['id', 'profileId', 'definition', 'history'])
    .where('ownerId', '=', owner)
    .execute();
}

export async function campaignClaims(
  q: QueryAdapter,
  owner: string,
  id: string,
) {
  const configuration = z.object({ campaigns: z.array(z.string()) });
  return (await projectDefinitions(q, owner)).filter(({ definition }) =>
    configuration.safeParse(jsonValue(definition)).data?.campaigns.includes(id),
  );
}

async function projectProfile(
  q: QueryAdapter,
  owner: string,
  project: Pick<ConsumerProject, 'profileId' | 'mandateId'>,
) {
  const row = await q
    .selectFrom('officeProfileBindings')
    .select('config')
    .where('id', '=', project.profileId)
    .where('ownerId', '=', owner)
    .where('scope', '=', project.mandateId)
    .executeTakeFirst();
  const binding = profile.safeParse(jsonValue(row?.config)).data;
  if (
    !binding ||
    binding.id !== project.profileId ||
    binding.scope !== project.mandateId ||
    binding.draft ||
    binding.personalOnly
  )
    throw new CrmError('forbidden', 403);
  return binding;
}

export async function projectMailScope(
  q: QueryAdapter,
  owner: string,
  project: Pick<ConsumerProject, 'profileId' | 'mandateId'>,
) {
  const binding = await projectProfile(q, owner, project);
  return { accounts: new Set(binding.accounts), excluded: binding.excluded };
}

export function projectRecipientExcluded(excluded: string[], address: string) {
  if (!address) return false;
  const domain = senderDomain(address);
  return excluded.some(
    (entry) =>
      mailAddress(entry) === address ||
      (domain && canonicalDomain(entry) === domain),
  );
}

export async function projectRecords(
  q: QueryAdapter,
  actor: Actor,
  project: ConsumerProject,
  service?: CrmService,
) {
  const definition = project.definition;
  const binding = await projectProfile(q, actor.id, project);
  const membership =
    service && (await projectMembers(service, actor, project.id, q));
  const companyIds = (membership?.companies ?? definition.companies).filter(
    (id) =>
      binding.companies.includes(id) &&
      !definition.excludeCompanies.includes(id),
  );
  const contactIds = (membership?.contacts ?? definition.contacts).filter(
    (id) =>
      binding.contacts.includes(id) && !definition.excludeContacts.includes(id),
  );
  const companies = await readable('companies', companyIds);
  // Without the acquisition service, queued rules cannot be interpreted safely.
  const contacts =
    companies.size && (membership || !definition.rules.length)
      ? await readable('contacts', contactIds)
      : new Map<string, RecordReference>();
  if (contacts.size && binding.excluded.length) {
    const permitted = new Set<string>();
    try {
      const grant = await conditions(actor, 'contacts', 'read');
      if (outputFields('contacts', grant).includes('email')) {
        const ids = [...contacts.keys()];
        for (let offset = 0; offset < ids.length; offset += 400) {
          const rows = await q
            .selectFrom('crmContacts')
            .select(['id', 'email'])
            .where('id', 'in', ids.slice(offset, offset + 400))
            .where((eb) => compileFilter(eb, grant.scope))
            .execute();
          for (const row of rows) {
            if (
              typeof row.id === 'string' &&
              !projectRecipientExcluded(
                binding.excluded,
                mailAddress(row.email),
              )
            )
              permitted.add(row.id);
          }
        }
      }
    } catch (error) {
      if (!(error instanceof CrmError && error.status === 403)) throw error;
    }
    for (const id of contacts.keys())
      if (!permitted.has(id)) contacts.delete(id);
  }
  for (const [id, contact] of contacts) {
    if (!companies.has(contact.companyId)) contacts.delete(id);
  }
  return { companies, contacts, timeline: membership?.timeline ?? [] };

  async function readable(
    kind: 'companies' | 'contacts',
    ids: string[],
  ): Promise<Map<string, RecordReference>> {
    const classification = kind === 'companies' ? 'company' : 'contact';
    const result = new Map<string, RecordReference>();
    if (!definition.classifications.includes(classification)) return result;
    try {
      for (let offset = 0; offset < ids.length; offset += 400) {
        for (const [id, row] of await originals(
          q,
          actor,
          { mandate: project.mandateId, profileId: project.profileId },
          kind,
          ids.slice(offset, offset + 400),
        ))
          result.set(id, row);
      }
    } catch (error) {
      if (error instanceof CrmError && error.status === 403) return new Map();
      throw error;
    }
    return result;
  }
}

type RecordReference =
  Awaited<ReturnType<typeof originals>> extends Map<string, infer Item>
    ? Item
    : never;
