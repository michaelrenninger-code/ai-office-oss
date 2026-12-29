import type { QueryAdapter, Row } from '@nocobase/db';
import { z } from 'zod';
import { compileFilter, conditions, outputFields } from './authorization.js';
import { commercialScope, selectionFor } from './office-profile-selection.js';
import type { originals } from './office-native-records.js';
import type { OriginalContext } from './office-original-contract.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const dealContacts = z.array(z.object({ contactId: z.uuid() })).min(1);
const dealFields = ['id', 'companyId', 'contacts', 'updatedAt'];
const taskFields = [
  'id',
  'companyId',
  'opportunityId',
  'leadId',
  'status',
  'followUp',
  'updatedAt',
];
const taskLimit = 100;

type NativeContact = NonNullable<
  ReturnType<Awaited<ReturnType<typeof originals>>['get']>
>;
type ScopedActor = OriginalContext['actor'];

function rowVersion(row: Row, fields: string[]) {
  const value = row.updatedAt;
  const timestamp =
    typeof value === 'string'
      ? Date.parse(value)
      : value instanceof Date
        ? value.getTime()
        : NaN;
  if (Number.isFinite(timestamp))
    return JSON.stringify(fields.map((field) => row[field]));
}

async function openFollowUps(
  q: QueryAdapter,
  actor: ScopedActor,
  mandate: string,
  contact: NativeContact,
  selection?: { deals: string[]; tasks: string[] },
) {
  const { id: contactId, companyId } = contact;
  if (!actor.recordProfileId) return;
  const scope = { mandate, profileId: actor.recordProfileId };
  const grants = await selectionFor(q, actor, scope);
  if (
    !grants.companies.has(companyId) ||
    !grants.contacts.has(contactId) ||
    !grants.tasks.size
  )
    return;
  const opportunity = await conditions(actor, 'opportunities', 'read');
  const task = await conditions(actor, 'tasks', 'read');
  if (
    !dealFields.every((name) =>
      outputFields('opportunities', opportunity).includes(name),
    ) ||
    !taskFields.every((name) => outputFields('tasks', task).includes(name))
  )
    return;
  const dealQuery = q
    .selectFrom('crmOpportunities')
    .select(dealFields)
    .where('companyId', '=', companyId)
    .where((eb) => compileFilter(eb, opportunity.scope))
    .orderBy('id');
  const deals = await (
    selection ? dealQuery.where('id', 'in', selection.deals) : dealQuery
  ).execute();
  const access = await commercialScope(
    q,
    actor,
    scope,
    [companyId],
    [...new Set([...grants.tasks, ...deals.map((r) => String(r.id))])],
  );
  const linked = new Map(
    deals.flatMap((row) => {
      const people = dealContacts.safeParse(jsonValue(row.contacts)).data;
      const version = rowVersion(row, dealFields);
      // Repeated relationships for the same person are unambiguous. A task
      // linked to an opportunity with different people cannot name a contact.
      return typeof row.id === 'string' &&
        access.allows('opportunities', row.id, companyId) &&
        version &&
        people?.every((person) => person.contactId === contactId)
        ? [[row.id, version] as const]
        : [];
    }),
  );
  const dealIds = [...linked.keys()];
  const result = [];
  for (let offset = 0; offset < dealIds.length; offset += 400) {
    const taskQuery = q
      .selectFrom('crmTasks')
      .select(taskFields)
      .where('opportunityId', 'in', dealIds.slice(offset, offset + 400))
      .where('leadId', 'is', null)
      .where('status', '=', 'open')
      .where('followUp', '=', 'revisit')
      .where((eb) =>
        eb.or([eb('companyId', '=', companyId), eb('companyId', 'is', null)]),
      )
      .where((eb) => compileFilter(eb, task.scope))
      .orderBy('id')
      .limit(taskLimit - result.length + 1);
    const tasks = await (
      selection ? taskQuery.where('id', 'in', selection.tasks) : taskQuery
    ).execute();
    if (result.length + tasks.length > taskLimit) return;
    for (const row of tasks) {
      if (
        typeof row.id !== 'string' ||
        !grants.tasks.has(row.id) ||
        !access.allows('tasks', row.id, companyId)
      )
        continue;
      const version = rowVersion(row, taskFields);
      const dealId = row.opportunityId;
      const dealVersion =
        typeof dealId === 'string' ? linked.get(dealId) : undefined;
      if (
        typeof row.id !== 'string' ||
        typeof dealId !== 'string' ||
        !version ||
        !dealVersion
      )
        return;
      result.push({
        dealId,
        version: [version, dealVersion],
        item: {
          contactId,
          companyId,
          id: row.id,
          ref: `crm:tasks:${row.id}`,
          open: true,
        },
      });
    }
  }
  return result.sort((left, right) =>
    left.item.id.localeCompare(right.item.id),
  );
}

export async function prepareContactFollowUp(
  q: QueryAdapter,
  actor: ScopedActor,
  mandate: string,
  contact: NativeContact,
) {
  const matches = await openFollowUps(q, actor, mandate, contact).catch(
    withoutReadAccess,
  );
  // The absence of a readable exact match leaves the inventory unconfirmed.
  if (!matches?.length) return;
  return async () => {
    const current = await openFollowUps(q, actor, mandate, contact, {
      deals: [...new Set(matches.map(({ dealId }) => dealId))],
      tasks: matches.map(({ item }) => item.id),
    }).catch(withoutReadAccess);
    if (JSON.stringify(matches) !== JSON.stringify(current)) return;
    const items = matches.map(({ item }) => item);
    return {
      tasks: { ref: items[0].ref, items },
      refs: [
        ...new Set(
          matches.flatMap(({ item, dealId }) => [
            item.ref,
            `crm:opportunities:${dealId}`,
          ]),
        ),
      ],
      versions: matches.map(({ version }) => version),
    };
  };
}

function withoutReadAccess(error: unknown) {
  if (!(error instanceof CrmError) || error.status !== 403) throw error;
}
