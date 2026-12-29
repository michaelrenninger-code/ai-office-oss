import { z } from 'zod';
import { type Actor, conditions, outputFields } from './authorization.js';
import { CrmError, entities, fieldsFor, toText } from './schema.js';
import type { CrmService } from './service.js';
import { grantSnapshot } from './grant-snapshot.js';

export const labelInput = z
  .strictObject({
    entity: z.enum(entities),
    field: z.string().min(1).max(80),
    label: z
      .string()
      .trim()
      .max(64)
      .regex(/^[^\p{Cc}\p{Cf}]*$/u),
    revision: z.number().int().min(0).max(2147483645),
  })
  .refine((v) => fieldsFor(v.entity).includes(v.field));
export const labelResult = z.object({
  revision: z.number().int(),
  label: z.string(),
  changedAt: z.string(),
});
type Input = z.infer<typeof labelInput>;

export async function readFieldLabels(service: CrmService, actor: Actor) {
  if (actor.via || actor.origin) throw new CrmError('forbidden', 403);
  const rows = await service.database
    .query()
    .selectFrom('officeFieldLabels')
    .selectAll()
    .where('ownerId', '=', actor.id)
    .orderBy('revision', 'desc')
    .execute();
  const visible = new Set<string>();
  for (const entity of entities) {
    if (!rows.some((r) => toText(r.fieldId).startsWith(entity + '.'))) continue;
    try {
      for (const k of outputFields(
        entity,
        await conditions(actor, entity, 'read'),
      ))
        visible.add(entity + '.' + k);
    } catch (e) {
      if (!(e instanceof CrmError && e.status === 403)) throw e;
    }
  }
  const labels: Record<string, z.infer<typeof labelResult>> = {};
  for (const row of rows) {
    const id = toText(row.fieldId);
    if (visible.has(id) && !labels[id]) labels[id] = labelResult.parse(row);
  }
  return labels;
}
export async function writeFieldLabel(
  service: CrmService,
  actor: Actor,
  input: Input,
  key: string,
) {
  const { entity, field, label, revision } = input,
    fieldId = entity + '.' + field;
  const check = async (a: Actor) => {
    if (
      a.origin ||
      a.via ||
      !outputFields(entity, await conditions(a, entity, 'read')).includes(field)
    )
      throw new CrmError('forbidden', 403);
  };
  const authorize = () => check(actor);
  const original = await grantSnapshot(service.database.query(), actor.id);
  await authorize();
  return service.mutate(
    actor,
    async (a, q) => {
      await check(a);
      if (original !== (await grantSnapshot(q, a.id)))
        throw new CrmError('conflict', 409);
      const current = await q
        .selectFrom('officeFieldLabels')
        .select('revision')
        .where('ownerId', '=', a.id)
        .where('fieldId', '=', fieldId)
        .orderBy('revision', 'desc')
        .executeTakeFirst();
      if (Number(current?.revision ?? 0) !== revision)
        throw new CrmError('conflict', 409);
      const next = {
        revision: revision + 1,
        label,
        changedAt: new Date().toISOString(),
      };
      await q
        .insertInto('officeFieldLabels')
        .values({ ownerId: a.id, fieldId, ...next })
        .execute();
      return next;
    },
    {
      key,
      operation: 'crm.personalFieldLabel',
      input,
      authorize,
      authorizeReplay: authorize,
    },
  );
}
