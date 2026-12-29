import { createHash } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { compileFilter, conditions, outputFields } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import { profileFenceRevision } from './office-editor-ledger.js';
import {
  crmOriginalBinding,
  crmOriginalGrant,
} from './office-original-crm-grants.js';
import { prepareAnswerOriginals } from './office-original-crm-answer.js';
import { prepareBatchOriginals } from './office-original-crm-batch.js';
import { returnDigest } from './office-return-store.js';
import { originals } from './office-native-records.js';
import { employerRoles } from './office-original-crm-employment.js';
import { prepareContactFollowUp } from './office-original-crm-follow-up.js';
import { prepareProjectOriginals } from './office-original-crm-project.js';
import { prepareCalloffOriginals } from './office-original-crm-calloff.js';
import { prepareVisitOriginals } from './office-original-crm-visit.js';
import { preparePotentialOriginals } from './office-original-crm-potential.js';
import type { OriginalProfile } from './office-original-crm-tables.js';
import type {
  OriginalCandidate,
  OriginalContext,
} from './office-original-contract.js';
import { readProfile } from './office-profile.js';
import { CrmError } from './schema.js';

const companyReaders = {
  'np-calloff': prepareCalloffOriginals,
  'np-batch': prepareBatchOriginals,
  'np-antwort': prepareAnswerOriginals,
};

type NativeOriginals = Awaited<ReturnType<typeof originals>>;
type VerifyFollowUp = NonNullable<
  Awaited<ReturnType<typeof prepareContactFollowUp>>
>;

const crmRecordPage = {
  resource: { type: 'page', id: 'crm-record' },
  action: 'access',
} as const;

async function freshNativeIds(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  entity: 'companies' | 'contacts',
  expected: NativeOriginals,
) {
  const ids = [...expected.keys()];
  const available = new Set<string>();
  for (let offset = 0; offset < ids.length; offset += 400) {
    const current = await originals(
      q,
      actor,
      scope,
      entity,
      ids.slice(offset, offset + 400),
    );
    for (const [id, row] of current) {
      const previous = expected.get(id);
      if (
        previous?.version === row.version &&
        previous.companyId === row.companyId &&
        previous.name === row.name
      )
        available.add(id);
    }
  }
  return available;
}

async function visibleContactDetails(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  contacts: NativeOriginals,
  followUp: boolean,
) {
  const details = new Map<string, { role?: string; owner?: string }>();
  const access = await conditions(actor, 'contacts', 'read');
  const available = outputFields('contacts', access);
  const identityFields = ['id', 'name', 'companyId', 'updatedAt'];
  if (!identityFields.every((field) => available.includes(field)))
    return details;
  const fields = ['jobTitle', ...(followUp ? ['ownerId'] : [])].filter(
    (field) => available.includes(field),
  );
  const ids = [...contacts.keys()];
  for (let offset = 0; offset < ids.length; offset += 400) {
    const rows = await q
      .selectFrom('crmContacts')
      .select([...identityFields, ...fields])
      .where('id', 'in', ids.slice(offset, offset + 400))
      .where((eb) => compileFilter(eb, access.scope))
      .execute();
    for (const row of rows) {
      if (typeof row.id !== 'string') continue;
      const contact = contacts.get(row.id);
      if (
        contact &&
        row.name === contact.name &&
        row.companyId === contact.companyId &&
        JSON.stringify(row.updatedAt) === contact.version
      )
        details.set(row.id, {
          role: typeof row.jobTitle === 'string' ? row.jobTitle : undefined,
          owner: typeof row.ownerId === 'string' ? row.ownerId : undefined,
        });
    }
  }
  const owners = [
    ...new Set(
      [...details.values()].flatMap(({ owner }) => (owner ? [owner] : [])),
    ),
  ];
  const active = new Set<unknown>();
  for (let offset = 0; offset < owners.length; offset += 400) {
    const rows = await q
      .selectFrom('user')
      .select('id')
      .where('id', 'in', owners.slice(offset, offset + 400))
      .where('disabledAt', 'is', null)
      .where('deletedAt', 'is', null)
      .execute();
    for (const row of rows) active.add(row.id);
  }
  for (const detail of details.values()) {
    if (!active.has(detail.owner)) delete detail.owner;
  }
  return details;
}

export async function readCrmOriginals(
  request: OriginalContext,
  projectDrawingNumber?: string,
  register?: (verify: () => Promise<boolean>) => void,
): Promise<OriginalCandidate[]> {
  const { db, profileId, check } = request;
  const actor = { ...request.actor, recordProfileId: profileId };
  const context = request.context && { ...request.context };
  if (
    check !== 'demometal-employer' &&
    check !== 'demometal-follow-up' &&
    check !== 'demometal-project' &&
    check !== 'demometal-potenzial' &&
    check !== 'np-calloff' &&
    check !== 'np-visit-change' &&
    check !== 'np-batch' &&
    check !== 'np-antwort'
  )
    return [];
  const identity = actor.scope.identity;
  if (
    actor.origin ||
    actor.via ||
    identity.keyScope ||
    identity.principal?.type !== 'user' ||
    identity.principal.id !== actor.id
  )
    return [];
  const q = db.query();
  try {
    const grants = await grantSnapshot(q, actor.id);
    const binding = await crmOriginalBinding(q, actor.id, profileId);
    if (!binding) return [];
    const { scope } = binding;
    const profile = await readProfile(db, actor, profileId);
    if (!profile.canReadTables || !profile.revision) return [];
    if (!(await actor.scope.can(crmRecordPage))) return [];

    const required =
      check === 'np-batch'
        ? ['Anhänge']
        : check === 'np-antwort'
          ? ['Preis', 'Mailtext']
          : [];
    const sourceGrant = await crmOriginalGrant(
      q,
      actor.id,
      profileId,
      ...required,
    );
    if (!sourceGrant) return [];
    const coverageFence =
      check !== 'demometal-follow-up'
        ? await profileFenceRevision(q, actor.id, profileId)
        : undefined;
    let verifyCandidates: (() => Promise<OriginalCandidate[]>) | undefined;
    if (check === 'demometal-employer' || check === 'demometal-follow-up') {
      verifyCandidates = await prepareContactCandidates(
        q,
        actor,
        scope,
        profile,
        check,
        context,
      );
    } else if (check === 'demometal-potenzial') {
      verifyCandidates = await preparePotentialCandidates(
        q,
        actor,
        scope,
        profile,
        context,
      );
    } else if (context?.entity !== 'contacts') {
      const companies = await originals(
        q,
        actor,
        scope,
        'companies',
        context ? [context.id] : undefined,
      );
      if (check === 'demometal-project') {
        const verify = await prepareProjectOriginals(
          q,
          actor,
          scope,
          profile,
          companies,
          projectDrawingNumber,
        );
        if (verify) {
          verifyCandidates = async () => {
            const current = await verify();
            const linkedCompanies = new Map(
              current.flatMap(({ id }) => {
                const company = companies.get(id);
                return company ? [[id, company] as const] : [];
              }),
            );
            const available = await freshNativeIds(
              q,
              actor,
              scope,
              'companies',
              linkedCompanies,
            );
            return current.filter(({ id }) => available.has(id));
          };
        }
      } else if (check === 'np-visit-change') {
        verifyCandidates = await prepareVisitOriginals(
          q,
          actor,
          scope,
          profile,
          companies,
        );
      } else {
        const groups = await companyReaders[check](
          q,
          actor,
          scope,
          profile,
          companies,
        );
        const linkedCompanies = new Map(
          groups.flatMap(({ companyId }) => {
            const company = companies.get(companyId);
            return company ? [[companyId, company] as const] : [];
          }),
        );
        verifyCandidates = async () => {
          const available = await freshNativeIds(
            q,
            actor,
            scope,
            'companies',
            linkedCompanies,
          );
          const verified: OriginalCandidate[] = [];
          for (const group of groups) {
            if (available.has(group.companyId) && (await group.verify()))
              verified.push(...group.candidates);
          }
          return verified;
        };
      }
    }
    const verifiedOutput = async () => {
      const fresh = await readProfile(db, actor, profileId);
      if (
        !fresh.canReadTables ||
        fresh.revision !== profile.revision ||
        fresh.role !== profile.role ||
        !(await actor.scope.can(crmRecordPage))
      )
        return;
      const candidates = (await verifyCandidates?.()) ?? [];
      if (
        grants !== (await grantSnapshot(q, actor.id)) ||
        sourceGrant !==
          (await crmOriginalGrant(q, actor.id, profileId, ...required)) ||
        (coverageFence !== undefined &&
          coverageFence !==
            (await profileFenceRevision(q, actor.id, profileId))) ||
        binding.stamp !==
          (await crmOriginalBinding(q, actor.id, profileId))?.stamp
      )
        return;
      return candidates.map((candidate) => ({
        ...candidate,
        version: returnDigest(
          binding.stamp,
          profile.revision,
          grants,
          sourceGrant,
          candidate.version,
          candidate.label,
        ),
      }));
    };
    const output = await verifiedOutput();
    if (!output) return [];
    if (register) {
      const expected = returnDigest(output);
      const initiallyEmpty = output.length === 0;
      const discoveryScope = { ...request, context };
      register(async () => {
        try {
          // An empty discovery has no selected dependency to recheck. Rediscover
          // it so a newly available candidate invalidates the empty result.
          if (initiallyEmpty) {
            let authorized = false;
            const found = await readCrmOriginals(
              discoveryScope,
              projectDrawingNumber,
              () => {
                authorized = true;
              },
            );
            if (!authorized || found.length) return false;
          }
          const current = await verifiedOutput();
          return current !== undefined && returnDigest(current) === expected;
        } catch (error) {
          if (error instanceof CrmError && error.status === 403) return false;
          throw error;
        }
      });
    }
    return output;
  } catch (error) {
    if (error instanceof CrmError && error.status === 403) return [];
    throw error;
  }
}

async function prepareContactCandidates(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  profile: OriginalProfile,
  check: 'demometal-employer' | 'demometal-follow-up',
  context: OriginalContext['context'],
) {
  const contacts = await originals(
    q,
    actor,
    scope,
    'contacts',
    context?.entity === 'contacts' ? [context.id] : undefined,
  );
  if (!contacts.size) return;
  const companyIds =
    context?.entity === 'contacts'
      ? [...contacts.values()].map(({ companyId }) => companyId)
      : context?.entity === 'companies'
        ? [context.id]
        : undefined;
  const companies = await originals(q, actor, scope, 'companies', companyIds);
  for (const [id, contact] of contacts) {
    if (!companies.has(contact.companyId)) contacts.delete(id);
  }
  const history =
    check === 'demometal-employer'
      ? await employerRoles(q, actor, scope, profile, contacts)
      : undefined;
  const pendingFollowUps = new Map<string, VerifyFollowUp>();
  if (check === 'demometal-follow-up') {
    for (const contact of contacts.values()) {
      const verify = await prepareContactFollowUp(q, actor, scope, contact);
      if (verify) pendingFollowUps.set(contact.id, verify);
    }
  }
  return async () => {
    const currentContacts = new Map(contacts);
    const verifiedContacts = await freshNativeIds(
      q,
      actor,
      scope,
      'contacts',
      currentContacts,
    );
    for (const id of currentContacts.keys()) {
      if (!verifiedContacts.has(id)) currentContacts.delete(id);
    }
    const premises = new Map(companies);
    for (const periods of history?.values() ?? []) {
      for (const [id, company] of periods.companies) {
        if (!premises.has(id)) premises.set(id, company);
      }
    }
    const verifiedCompanies = await freshNativeIds(
      q,
      actor,
      scope,
      'companies',
      premises,
    );
    const followUps = new Map<string, Awaited<ReturnType<VerifyFollowUp>>>();
    for (const contact of currentContacts.values()) {
      if (!verifiedCompanies.has(contact.companyId))
        currentContacts.delete(contact.id);
      else
        followUps.set(contact.id, await pendingFollowUps.get(contact.id)?.());
    }
    const details = await visibleContactDetails(
      q,
      actor,
      currentContacts,
      check === 'demometal-follow-up',
    );
    const candidates: OriginalCandidate[] = [];
    for (const contact of currentContacts.values()) {
      const company = companies.get(contact.companyId)!;
      const detail = details.get(contact.id);
      if (!detail) continue;
      const { role, owner } = detail;
      const identityRef = `crm:contacts:${contact.id}`;
      const historyOfContact = history?.get(contact.id);
      const periods =
        historyOfContact &&
        [...historyOfContact.companies].every(
          ([id, premise]) =>
            verifiedCompanies.has(id) &&
            premises.get(id)?.version === premise.version,
        ) &&
        (await historyOfContact.verify())
          ? historyOfContact
          : undefined;
      const followUp = followUps.get(contact.id);
      const fields = {
        contactId: contact.id,
        companyId: company.id,
        identityRef,
        messages: [],
        ...(check === 'demometal-employer' && { roles: periods?.roles ?? [] }),
        ...(followUp && { tasks: followUp.tasks }),
        ...(owner && {
          responsibility: {
            contactId: contact.id,
            companyId: company.id,
            userId: owner,
            ref: identityRef,
          },
        }),
      };
      const version = createHash('sha256')
        .update(
          JSON.stringify([
            scope,
            contact.id,
            contact.version,
            company.id,
            company.version,
            role,
            fields,
            historyOfContact && !!periods,
            periods?.versions,
            followUp?.versions,
          ]),
        )
        .digest('hex');
      candidates.push({
        id: contact.id,
        kind: 'crm',
        label: [contact.name, company.name, role].filter(Boolean).join(' · '),
        version,
        fields,
        refs: [
          identityRef,
          `crm:companies:${company.id}`,
          ...(periods?.roles.map(({ ref }) => ref) ?? []),
          ...(followUp?.refs ?? []),
        ],
      });
    }
    return candidates;
  };
}

async function preparePotentialCandidates(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  profile: OriginalProfile,
  context: OriginalContext['context'],
) {
  const contacts = await originals(
    q,
    actor,
    scope,
    'contacts',
    context?.entity === 'contacts' ? [context.id] : undefined,
  ).catch((error: unknown) => {
    if (error instanceof CrmError && error.status === 403)
      return new Map() as NativeOriginals;
    throw error;
  });
  if (context?.entity === 'contacts' && !contacts.size) return;
  const ids =
    context?.entity === 'contacts'
      ? [...contacts.values()].map(({ companyId }) => companyId)
      : context
        ? [context.id]
        : undefined;
  const companies = await originals(q, actor, scope, 'companies', ids);
  for (const [id, contact] of contacts) {
    if (!companies.has(contact.companyId)) contacts.delete(id);
  }
  const verify = await preparePotentialOriginals(
    q,
    actor,
    scope,
    profile,
    companies,
    contacts,
    context?.entity === 'contacts',
  );
  if (!verify) return;
  return async () => {
    const candidates = await verify();
    if (!candidates.length) return [];
    const freshCompanies = await freshNativeIds(
      q,
      actor,
      scope,
      'companies',
      companies,
    );
    const freshContacts = candidates.some(({ fields }) => fields.contactId)
      ? await freshNativeIds(q, actor, scope, 'contacts', contacts).catch(
          (error: unknown) => {
            if (error instanceof CrmError && error.status === 403)
              return new Set<string>();
            throw error;
          },
        )
      : new Set<string>();
    return candidates.filter(({ fields }) => {
      const { companyId, contactId } = fields;
      return (
        typeof companyId === 'string' &&
        freshCompanies.has(companyId) &&
        (typeof contactId !== 'string' ||
          (freshContacts.has(contactId) &&
            contacts.get(contactId)?.companyId === companyId))
      );
    });
  };
}
