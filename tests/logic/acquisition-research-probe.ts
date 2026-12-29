import type { QueryAdapter } from '@nocobase/db';
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';

type Review = {
  records: { id: string }[];
  total: number;
  confirmation: string;
  result: { research: { checks: { term: string; evidenceIds: string[] }[] } }[];
};
type Request = (
  url: string,
  body?: unknown,
  expected?: number,
) => Promise<Review>;

export async function verifyProjectResearch(
  q: QueryAdapter,
  request: Request,
  run: string,
  ref: { projectId: string; profileId: string; revision: number },
  sourceId: string,
) {
  const before = await q
    .selectFrom('officeAcqFacts')
    .selectAll()
    .where('sourceId', '=', sourceId)
    .executeTakeFirstOrThrow();
  const other = await q
    .selectFrom('officeAcqFacts')
    .select('sourceId')
    .where('sourceId', '!=', sourceId)
    .executeTakeFirstOrThrow();
  const verified = {
    ...before,
    id: randomUUID(),
    revision: 2,
    state: 'verified',
    kind: 'part',
    grade: 'A',
    label: 'Pressring',
    detail: 'Werkstoff: C45',
  };
  const replacement = {
    ...verified,
    id: randomUUID(),
    revision: 3,
    sourceId: other.sourceId,
    detail: 'Andere Zuordnung',
  };
  const step = { ...ref, step: 'Nachweise' };
  const list = { ...step, action: 'list', search: 'C45' };
  await q.insertInto('officeAcqFacts').values(verified).execute();
  try {
    const found = await request(run, list);
    expect(found.total).toBe(1);
    const record = found.records[0].id;
    const preview = await request(run, { ...step, record, action: 'preview' });
    expect(preview.result[0].research.checks).toEqual([
      { term: 'Werkstoff', evidenceIds: [verified.id] },
    ]);
    await q.insertInto('officeAcqFacts').values(replacement).execute();
    expect((await request(run, list)).total).toBe(0);
    expect((await request(run, { ...step, action: 'list' })).total).toBe(0);
    await request(
      run,
      { ...step, record, action: 'save', confirmation: preview.confirmation },
      403,
    );
  } finally {
    await q
      .deleteFrom('officeAcqFacts')
      .where('id', 'in', [verified.id, replacement.id])
      .execute();
  }
}
