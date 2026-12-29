import { createHash } from 'node:crypto';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import type { QueryAdapter } from '@nocobase/db';
import { mandateAccess } from '../acquisition-access.js';
import type { Actor } from '../authorization.js';
import { grantSnapshot } from '../grant-snapshot.js';
import { mailAddress as normalize } from '../mail-target.js';
import { workingRows } from '../next-work.js';
import { campaignSuppression } from '../office-return-store.js';
import { companyMailBlocked, contactMailBlocked } from '../reach.js';
import { CrmError, toText } from '../schema.js';
import type { CrmService } from '../service.js';
import {
  recipientCandidates,
  recipientMemberships,
} from './mail-recipient-lookup.js';

export type LinkedRecipient = { entity: 'contacts' | 'leads'; id: string };

// Resolve every To and Cc address, including on an unlinked step.
// Never reveal a matching contact outside the actor's current field/row scope.
export async function recipientStamp(
  service: CrmService,
  actor: Actor,
  query: QueryAdapter,
  mail: { to: string[]; cc: string[] },
  linked?: LinkedRecipient,
  requester: Actor = actor,
) {
  const to = new Set(mail.to.map(normalize));
  const cc = new Set(mail.cc.map(normalize));
  const all = new Set([...to, ...cc]);
  if (!to.size || to.has('') || all.size !== mail.to.length + mail.cc.length)
    throw new CrmError('invalidInput', 400, 'to');
  if (cc.has('')) throw new CrmError('invalidInput', 400, 'cc');
  const grants = await grantSnapshot(query, actor.id);
  // Rehearsal and execution use the decisions bound to their transaction.
  // The handoff runs after commit and must resolve current native rights.
  const inside =
    actor.transaction != null &&
    typeof actor.transaction === 'object' &&
    'query' in actor.transaction &&
    actor.transaction.query === query;
  const reader = inside ? actor : { ...actor, decisions: undefined };
  if (!inside && !(await reader.scope.can(MAIL_ACCESS.workspace)))
    throw new CrmError('forbidden', 403);
  const matches = await recipientCandidates(query, 'crmContacts', [...all]);
  if (
    linked?.entity === 'contacts' &&
    !matches.some((row) => row.id === linked.id && to.has(normalize(row.email)))
  )
    throw new CrmError('conflict', 409);
  const versions: unknown[] = [[actor.id, linked, [...to], [...cc]]];
  // The execution actor carries internal audit markers. Check the original
  // requester's entry context without removing any caller-supplied restrictions.
  if (requester.id !== actor.id) throw new CrmError('forbidden', 403);
  const memberships = await recipientMemberships(query, matches);
  let readable: Set<string> | undefined;
  let bound: string | undefined;
  for (const match of matches) {
    const contact = await service.get(
      reader,
      'contacts',
      toText(match.id),
      query,
    );
    if (
      !contact.companyId ||
      contact.companyId !== match.companyId ||
      !contact.updatedAt ||
      normalize(contact.email) !== normalize(match.email) ||
      contact.employed == null
    )
      throw new CrmError('forbidden', 403);
    if (contact.employed !== true && contact.employed !== 1)
      throw new CrmError('mailFormer', 409);
    const company = await service.get(
      reader,
      'companies',
      toText(contact.companyId),
      query,
    );
    if (!company.updatedAt) throw new CrmError('forbidden', 403);
    const people = memberships.people.get(toText(contact.id)) ?? [];
    const members = memberships.members.get(toText(company.id)) ?? [];
    if (people.length || members.length) {
      const [person] = people;
      const member = members.find((m) => m.mandateId === person?.mandateId);
      if (people.length !== 1 || !member || person.companyId !== company.id)
        throw new CrmError('forbidden', 403);
      readable ??= new Set(
        (await mandateAccess(query, requester)).read.map((m) => toText(m.id)),
      );
      const mandate = toText(person.mandateId);
      if (!readable.has(mandate) || (bound && bound !== mandate))
        throw new CrmError('forbidden', 403);
      bound = mandate;
      versions.push(['mandate', mandate, member.id, person.id]);
    }
    if (
      await campaignSuppression(
        query,
        toText(contact.id),
        normalize(contact.email),
      )
    )
      throw new CrmError('forbidden', 403);
    versions.push([
      contact.id,
      contact.updatedAt,
      company.id,
      company.updatedAt,
    ]);
    const evidence = await query
      .selectFrom('officeNextEvidence')
      .selectAll()
      .where('sheet', 'in', ['FIRMEN', 'KONTAKTE'])
      .where('companyId', '=', toText(company.id))
      .orderBy('id')
      .execute();
    for (const row of evidence) {
      const firm = row.sheet === 'FIRMEN';
      if (!firm && row.contactId !== contact.id) continue;
      const [record] = await workingRows(query, toText(row.mandateId), [row]);
      const value = (column: number) =>
        toText(record.work.changes[column] ?? record.values[column]);
      if (
        firm
          ? companyMailBlocked(value(28))
          : contactMailBlocked(value(10), value(13))
      )
        throw new CrmError('mailDemometal', 409);
      versions.push([row.id, record.work.revision]);
    }
  }
  // A converted lead is no longer an independent address source. An
  // existing contact's block always wins over a lead with the same address.
  const contactAddresses = new Set(matches.map((row) => normalize(row.email)));
  const recorded = new Set(contactAddresses);
  if (linked?.entity === 'leads' || contactAddresses.size !== all.size) {
    const leadAddresses = [...all].filter(
      (address) => linked?.entity === 'leads' || !contactAddresses.has(address),
    );
    const leads = await recipientCandidates(query, 'crmLeads', leadAddresses);
    let linkedFound = false;
    for (const row of leads) {
      const address = normalize(row.email);
      const isLinked = linked?.entity === 'leads' && linked.id === row.id;
      if (!all.has(address) || (!isLinked && contactAddresses.has(address)))
        continue;
      const lead = await service.get(reader, 'leads', toText(row.id), query);
      if (
        !lead.updatedAt ||
        normalize(lead.email) !== address ||
        !['new', 'working', 'nurturing'].includes(toText(lead.status))
      )
        continue;
      if (await campaignSuppression(query, undefined, address))
        throw new CrmError('forbidden', 403);
      if (isLinked && to.has(address)) linkedFound = true;
      recorded.add(address);
      versions.push(['lead', lead.id, lead.updatedAt]);
    }
    if (linked?.entity === 'leads' && !linkedFound)
      throw new CrmError('conflict', 409);
  }
  for (const address of all) {
    if (!recorded.has(address))
      throw new CrmError('invalidInput', 400, to.has(address) ? 'to' : 'cc');
  }
  if (grants !== (await grantSnapshot(query, actor.id)))
    throw new CrmError('conflict', 409);
  versions.push(grants);
  return createHash('sha256').update(JSON.stringify(versions)).digest('hex');
}
