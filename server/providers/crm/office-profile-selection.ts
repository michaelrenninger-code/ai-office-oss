import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { jsonValue } from './values.js';
import { CrmError } from './schema.js';
import type { Actor } from './authorization.js';

export type RecordScope = { mandate: string | null; profileId: string };
const selected = z.object({
  id: z.string(),
  scope: z.string(),
  draft: z.literal(false),
  personalOnly: z.literal(false).optional(),
  companies: z.array(z.string().min(1)),
  contacts: z.array(z.string().min(1)),
  tasks: z.array(z.string().min(1)).optional(),
});
// The existing ID lists are the access markers. Names, classifications and
// an operator's other profiles must never enlarge the current selection.
export async function selectionFor(
  q: QueryAdapter,
  actor: Actor,
  scope: RecordScope,
) {
  const row = await q
    .selectFrom('officeProfileBindings')
    .select(['scope', 'config'])
    .where('id', '=', scope.profileId)
    .where('ownerId', '=', actor.id)
    .executeTakeFirst();
  const p = selected.safeParse(jsonValue(row?.config)).data;
  if (
    !scope.mandate ||
    !row ||
    row.scope !== scope.mandate ||
    !p ||
    p.id !== scope.profileId ||
    p.scope !== scope.mandate
  )
    throw new CrmError('forbidden', 403);
  return {
    companies: new Set(p.companies),
    contacts: new Set(p.contacts),
    tasks: new Set(p.tasks),
  };
}

// A shared master ID is not a grant for its commercial history. A deal
// without explicit origin can be attributed only to an unambiguous firm.
// Read the follow-up origin by record ID, never by its mutable title.
export async function commercialScope(
  q: QueryAdapter,
  actor: Actor,
  scope: RecordScope,
  companies: string[],
  ids: string[],
) {
  const others = await q
    .selectFrom('officeProfileBindings')
    .select('config')
    .where('id', '!=', scope.profileId)
    .where('ownerId', '=', actor.id)
    .execute();
  const shared = new Set<string>();
  const otherTasks = new Set<string>();
  for (const other of others) {
    const config = selected.safeParse(jsonValue(other.config)).data;
    if (!config) continue;
    for (const company of config.companies) shared.add(company);
    for (const task of config.tasks ?? []) otherTasks.add(task);
  }
  if (!scope.mandate) throw new CrmError('forbidden', 403);
  for (let i = 0; i < companies.length; i += 400) {
    const memberships = await q
      .selectFrom('officeAcqMembers')
      .select('companyId')
      .where('companyId', 'in', companies.slice(i, i + 400))
      .where('mandateId', '!=', scope.mandate)
      .execute();
    for (const row of memberships) shared.add(String(row.companyId));
  }
  const sources = new Map<string, { company: string; target: string } | null>();
  for (let i = 0; i < ids.length; i += 400) {
    const rows = await q
      .selectFrom('officeAcqFollow')
      .select([
        'entityId',
        'ownerId',
        'profileId',
        'mandateId',
        'companyId',
        'target',
      ])
      .where('entityId', 'in', ids.slice(i, i + 400))
      .execute();
    for (const row of rows) {
      const key = String(row.entityId);
      sources.set(
        key,
        !sources.has(key) &&
          row.ownerId === actor.id &&
          row.profileId === scope.profileId &&
          row.mandateId === scope.mandate
          ? { company: String(row.companyId), target: String(row.target) }
          : null,
      );
    }
  }
  return {
    shared,
    linkedTask(id: string, company: string) {
      const link = sources.get(id);
      return link?.company === company && link.target === 'taskProposal';
    },
    allows(
      kind: 'tasks' | 'opportunities',
      id: string,
      company: string | null,
    ) {
      if (kind === 'tasks' && otherTasks.has(id)) return false;
      const link = sources.get(id);
      if (link === undefined)
        return kind === 'tasks' || (!!company && !shared.has(company));
      return (
        link?.company === company &&
        link.target ===
          (kind === 'tasks' ? 'taskProposal' : 'opportunityProposal')
      );
    },
  };
}
