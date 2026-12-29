import type { QueryAdapter } from '@nocobase/db';
import type { Actor } from './authorization.js';
import { CrmError, toText } from './schema.js';
import type { CrmService } from './service.js';
type Project = { id: string; profileId: string; mandateId: string };
type Related = {
  tasks: {
    id: string;
    name: string;
    companyId: string;
    calendarDay?: string;
  }[];
  opportunities: {
    id: string;
    name: string;
    companyId: string;
    stage: string;
  }[];
};

export function dayInZone(zone: string, instant: Date) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

// Results are derived links, never copied into editable template definitions.
// Re-read both field and row grants and ensure the original company still owns the link.
export async function followLinks(
  s: CrmService,
  a: Actor,
  q: QueryAdapter,
  p: Project,
  companyId: string | string[],
  base?: Related,
): Promise<Related> {
  const tasks = [...(base?.tasks ?? [])],
    opportunities = [...(base?.opportunities ?? [])];
  const scope = new Set(
    typeof companyId === 'string' ? [companyId] : companyId,
  );
  if (!scope.size) return { tasks, opportunities };
  let query = q
    .selectFrom('officeAcqFollow')
    .select(['entityId', 'companyId', 'target'])
    .where('ownerId', '=', a.id)
    .where('mandateId', '=', p.mandateId)
    .where('profileId', '=', p.profileId)
    .where('projectId', '=', p.id);
  if (typeof companyId === 'string')
    query = query.where('companyId', '=', companyId);
  const links = (await query.execute()).filter((x) =>
    scope.has(toText(x.companyId)),
  );
  if (!links.length) return { tasks, opportunities };
  const { timeZone } = await s.settings(q);
  for (const entity of ['tasks', 'opportunities'] as const) {
    const ids = new Map(
      links
        .filter(
          (x) =>
            x.target ===
            (entity === 'tasks' ? 'taskProposal' : 'opportunityProposal'),
        )
        .map((x) => [toText(x.entityId), toText(x.companyId)]),
    );
    const list = [...ids.keys()];
    for (let i = 0; i < list.length; i += 100) {
      try {
        const rows = await s.list(
          a,
          entity,
          {
            page: 1,
            pageSize: 100,
            sort: '-createdAt',
            ids: list.slice(i, i + 100).join(','),
          },
          q,
        );
        for (const row of rows.data) {
          const firm = ids.get(row.id);
          if (
            !firm ||
            row.companyId !== firm ||
            row.ownerId !== a.id ||
            !row.name
          )
            continue;
          const fields = { id: row.id, name: row.name, companyId: firm };
          if (entity === 'tasks') {
            if (
              !Object.hasOwn(row, 'leadId') ||
              row.leadId ||
              !Object.hasOwn(row, 'opportunityId') ||
              row.opportunityId ||
              tasks.some((t) => t.id === row.id)
            )
              continue;
            const date = new Date(toText(row.dueAt));
            tasks.push({
              ...fields,
              ...(Number.isFinite(date.valueOf())
                ? { calendarDay: dayInZone(timeZone, date) }
                : {}),
            });
          } else if (row.stage && !opportunities.some((t) => t.id === row.id))
            opportunities.push({ ...fields, stage: toText(row.stage) });
        }
      } catch (err) {
        if (!(err instanceof CrmError && err.status === 403)) throw err;
      }
    }
  }
  return { tasks, opportunities };
}
