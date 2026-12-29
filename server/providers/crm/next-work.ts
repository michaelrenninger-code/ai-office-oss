import type { QueryAdapter, Row } from '@nocobase/db';
import { z } from 'zod';
import { CrmError, toText } from './schema.js';
import {
  editableNextField,
  nextFieldType,
  type WorkingCopy,
} from './next-fields.js';
export const editInput = z.strictObject({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.number().int().min(0),
  changes: z.record(z.string().regex(/^(0|[1-9]\d?)$/), z.string().max(80000)),
  note: z.string().max(8000),
});
const payloadSchema=z.object({headers:z.array(z.string()),values:z.array(z.union([z.string(),z.number(),z.boolean(),z.null()]))}).passthrough();
export function workingCopy(r?: Row): WorkingCopy {
  return r
    ? {
        revision: Number(r.revision),
        changes: z.record(z.string(),z.string()).parse(JSON.parse(toText(r.changes))),
        note: toText(r.note),
        changedAt: toText(r.changedAt),
      }
    : { revision: 0, changes: {}, note: '', changedAt: '' };
}
export async function workingRows(q: QueryAdapter, mid: string, rows: Row[]) {
  if (!rows.length) return [];
  const history = await q
    .selectFrom('officeNextRevisions')
    .selectAll()
    .where('mandateId', '=', mid)
    .where(
      'evidenceId',
      'in',
      rows.map((r) => toText(r.id)),
    )
    .orderBy('revision', 'asc')
    .execute();
  const latest = new Map(history.map((r) => [r.evidenceId, r]));
  return rows.map(({ payload, ...r }) => ({
    ...r,
    ...payloadSchema.parse(JSON.parse(toText(payload))),
    companyId:toText(r.companyId),contactId:toText(r.contactId),sheet:toText(r.sheet),sourceKey:toText(r.sourceKey),
    work: workingCopy(latest.get(r.id)),
  }));
}
export async function editNext(
  q: QueryAdapter,
  mid: string,
  actorId: string,
  input: z.infer<typeof editInput>,
) {
  const row = await q
    .selectFrom('officeNextEvidence')
    .selectAll()
    .where('mandateId', '=', mid)
    .where('id', '=', input.id)
    .executeTakeFirst();
  if (!row) throw new CrmError('notFound', 404);
  if (row.domain === 'reference') throw new CrmError('forbidden', 403);
  const { headers, values } = payloadSchema.parse(JSON.parse(toText(row.payload)));
  const last = await q
    .selectFrom('officeNextRevisions')
    .selectAll()
    .where('mandateId', '=', mid)
    .where('evidenceId', '=', input.id)
    .orderBy('revision', 'desc')
    .executeTakeFirst();
  const previous = workingCopy(last);
  if (previous.revision !== input.revision) throw new CrmError('conflict', 409);
  const delta: Record<string, string> = {};
  for (const [column, value] of Object.entries(input.changes)) {
    const i = Number(column);
    if (!editableNextField(toText(row.sheet), headers[i], i))
      throw new CrmError('forbidden', 403);
    const type = nextFieldType(headers[i], values[i]);
    if (
      value !== '' &&
      ((type === 'number' && !/^-?\d+(?:[.,]\d+)?$/.test(value)) ||
        (type === 'boolean' && !['true', 'false'].includes(value)) ||
        (type === 'date' &&
          (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
            !Number.isFinite(Date.parse(value)) ||
            new Date(value).toISOString().slice(0, 10) !== value)))
    )
      throw new CrmError('invalidInput', 400);
    if (String(values[i] ?? '') !== value) delta[column] = value;
  }
  const changes = JSON.stringify(delta);
  if (
    changes === JSON.stringify(previous.changes) &&
    input.note === previous.note
  )
    return previous;
  const revision = input.revision + 1;
  const id = input.id + '-' + revision;
  const changedAt = new Date().toISOString();
  await q
    .insertInto('officeNextRevisions')
    .values({
      id,
      mandateId: mid,
      evidenceId: input.id,
      revision,
      changes,
      note: input.note,
      actorId,
      changedAt,
    })
    .execute();
  const read = await q
    .selectFrom('officeNextRevisions')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirst();
  if (!read || read.changes !== changes || read.note !== input.note)
    throw new CrmError('conflict', 409);
  return workingCopy(read);
}
