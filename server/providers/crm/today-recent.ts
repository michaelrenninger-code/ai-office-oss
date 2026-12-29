import { z } from 'zod';
import {
  compileFilter,
  conditions,
  outputFields,
  type Actor,
} from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import { CrmError, definitions, toText } from './schema.js';
import type { CrmService } from './service.js';

const entities = [
  'tasks',
  'companies',
  'contacts',
  'leads',
  'opportunities',
] as const;
export const recentEdits = z
  .array(
    z.strictObject({
      entity: z.enum(entities),
      id: z.string().min(1),
      name: z.string().min(1),
      returned: z.literal(true).optional(),
    }),
  )
  .max(5);
export const recentEditsQuery = z
  .strictObject({
    returnEntity: z.enum(entities).optional(),
    returnId: z
      .string()
      .regex(/^[a-z0-9._~-]+$/iu)
      .max(140)
      .optional(),
  })
  .refine(
    ({ returnEntity, returnId }) => Boolean(returnEntity) === Boolean(returnId),
  );
export async function readRecentEdits(
  service: CrmService,
  actor: Actor,
  prior: z.infer<typeof recentEditsQuery> = {},
) {
  const q = service.database.query();
  const recheck = await bindGrants(q, actor.id);
  const page = (id: string) =>
    actor.scope.can({ resource: { type: 'page', id }, action: 'access' });
  if (actor.via || actor.origin || !(await page('home')))
    throw new CrmError('forbidden', 403);
  const result: (z.infer<typeof recentEdits>[number] & { at: number })[] = [];
  for (const entity of entities) {
    if (!(await page('crm-' + entity))) continue;
    let access;
    try {
      access = await conditions(actor, entity, 'read');
    } catch (err) {
      if (err instanceof CrmError && err.status === 403) continue;
      throw err;
    }
    const fields = outputFields(entity, access);
    if (!fields.includes('id') || !fields.includes('name')) continue;
    // Filter in SQL before limiting. Never expose a historical name, mail body,
    // author, assistant operation, deleted record, or inaccessible record count.
    const readable = () =>
      q
        .selectFrom(definitions[entity].table)
        .where((eb) => compileFilter(eb, access.scope));
    const history = q
      .selectFrom('crmHistory')
      .where('entity', '=', entity)
      .where('actorId', '=', actor.id)
      .where('source', 'is', null)
      .where('origin', 'is', null)
      .where('action', 'in', [
        'created',
        'updated',
        'status',
        'stage',
        'comment',
      ])
      .where((eb) =>
        eb(
          'recordId',
          'in',
          eb
            .selectFrom(definitions[entity].table)
            .select('id')
            .where((inner) => compileFilter(inner, access.scope)),
        ),
      )
      .select((eb) => ['recordId', eb.fn.max('createdAt').as('lastEdit')])
      .groupBy('recordId');
    const edits = await history
      .orderBy('lastEdit', 'desc')
      .orderBy('recordId')
      .limit(5)
      .execute();
    if (
      entity === prior.returnEntity &&
      prior.returnId &&
      !edits.some(({ recordId }) => recordId === prior.returnId)
    ) {
      const earlier = await history
        .where('recordId', '=', prior.returnId)
        .executeTakeFirst();
      if (earlier) edits.push(earlier);
    }
    if (!edits.length) continue;
    const rows = await readable()
      .select(['id', 'name'])
      .where(
        'id',
        'in',
        edits.map((e) => toText(e.recordId)),
      )
      .execute();
    const names = new Map(
      rows.map((row) => [toText(row.id), toText(row.name)]),
    );
    for (const entry of edits) {
      const id = toText(entry.recordId),
        name = names.get(id);
      const at =
        entry.lastEdit instanceof Date
          ? entry.lastEdit.getTime()
          : Date.parse(toText(entry.lastEdit));
      if (id && name?.trim() && Number.isFinite(at))
        result.push({ at, entity, id, name });
    }
  }
  await recheck(q);
  result.sort(
    (a, b) =>
      b.at - a.at ||
      a.entity.localeCompare(b.entity) ||
      a.id.localeCompare(b.id),
  );
  const priorIndex = result.findIndex(
    ({ entity, id }) => entity === prior.returnEntity && id === prior.returnId,
  );
  if (priorIndex >= 5) {
    const earlier = result[priorIndex];
    result.splice(4, 1, { ...earlier, returned: true });
  }
  return result.slice(0, 5).map(({ entity, id, name, returned }) => ({
    entity,
    id,
    name,
    ...(returned && { returned }),
  }));
}
