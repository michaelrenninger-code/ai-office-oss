import { createHash } from 'node:crypto';
import { z } from 'zod';
import { copiedProfileAttachment } from './c-attachments.js';
import { inspectCaseEvidence } from './office-beleg-extract.js';
import type { readProfile } from './office-profile.js';
import type { CaseRow } from './office-fall-profile.js';

type Db = Parameters<typeof readProfile>[0];
type Actor = Parameters<typeof readProfile>[1];

// A share requires live access to the source mailbox. Do not follow it.
function copies(db: Db, actor: Actor, profileId: string) {
  return db
    .query()
    .selectFrom('officeProfileAttachments as file')
    .innerJoin(
      'officeProfileHistory as history',
      'history.id',
      'file.historyId',
    )
    .where('history.ownerId', '=', actor.id)
    .where('history.profileId', '=', profileId)
    .where('history.mode', '=', 'copy');
}

const fileRef = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  version: z.hash('sha256'),
});
export async function caseCopies(db: Db, actor: Actor, profileId: string) {
  const files = await copies(db, actor, profileId)
    .select(['file.id', 'file.name', 'file.version'])
    .orderBy('history.createdAt', 'desc')
    .orderBy('file.id')
    .limit(100)
    .execute();
  return files.flatMap((file) => {
    const parsed = fileRef.safeParse(file);
    return parsed.success ? [parsed.data] : [];
  });
}

export async function checkCaseCopies(
  db: Db,
  actor: Actor,
  rows: CaseRow[],
  search?: { query: string; hits: WeakSet<CaseRow> },
) {
  // Bound both queries and worker starts. Unchecked copies remain explicitly
  // pending, so a large archive can never turn an unchecked date into a due item.
  const groups = new Map<string, CaseRow[]>();
  const profile = rows[0]?.profile;
  const mixed = !profile || rows.some((row) => row.profile !== profile);
  for (const row of rows) {
    if (row.evidenceIssue !== 'pending') continue;
    // A previous read is not proof for a new check, including overflow.
    delete row.copyDigest;
    delete row.proof;
    const id = z.uuid().safeParse(row.source.slice('archive:'.length));
    if (
      mixed ||
      !row.source.startsWith('archive:') ||
      !id.success ||
      !z.hash('sha256').safeParse(row.version).success
    ) {
      row.evidenceIssue = 'missing';
      continue;
    }
    const group = groups.get(id.data);
    if (group) group.push(row);
    else if (groups.size < 4) groups.set(id.data, [row]);
  }
  if (!groups.size) return;
  const find = () =>
    copies(db, actor, profile)
      .where('file.id', 'in', [...groups.keys()])
      .select([
        'file.id',
        'file.name',
        'file.size',
        'file.payload',
        'file.version',
      ])
      .limit(4)
      .execute();
  const files = await find();
  for (const [id, group] of groups) {
    const file = files.find((f) => f.id === id);
    const matches = group.filter((row) => {
      if (!file || file.version !== row.version) {
        row.evidenceIssue = 'missing';
        return false;
      }
      return true;
    });
    if (!file || !matches.length) continue;
    try {
      const { name, base64 } = copiedProfileAttachment(file);
      const bytes = Buffer.from(base64, 'base64');
      const digest = createHash('sha256').update(bytes).digest('hex');
      const proofs = await inspectCaseEvidence(
        name,
        bytes,
        matches.map((row) => ({
          expected: row.deadline?.day,
          section: row.section,
          search: search?.query,
        })),
      );
      matches.forEach((row, index) => {
        const proof = proofs[index];
        row.copyDigest = digest;
        row.proof = { name, pages: [...proof.pages] };
        if (proof.issue) row.evidenceIssue = proof.issue;
        // A readable page identifies the original for review. It does not
        // reconcile monetary fields or certify a financial due date.
        else if (!row.position && !row.finance) {
          delete row.evidenceIssue;
          if ('matched' in proof && proof.matched) search?.hits.add(row);
        }
      });
    } catch {
      for (const row of matches) row.evidenceIssue = 'unreadable';
    }
  }
  const latest = await find();
  for (const file of files) {
    if (
      latest.some(
        (f) =>
          f.id === file.id &&
          f.version === file.version &&
          f.payload === file.payload &&
          f.name === file.name &&
          f.size === file.size,
      )
    )
      continue;
    for (const row of groups.get(String(file.id)) ?? []) {
      delete row.copyDigest;
      delete row.proof;
      row.evidenceIssue = 'missing';
    }
  }
}

// A case reference must resolve to the same owner's saved copy. Never follow
// shares or accept a provider locator supplied by the browser.
export async function caseOriginal(
  db: Db,
  actor: Actor,
  profileId: string,
  fileId: string,
  version: string,
  digest: string,
) {
  const file = await copies(db, actor, profileId)
    .where('file.id', '=', fileId)
    .where('file.version', '=', version)
    .select(['file.name', 'file.payload', 'file.size'])
    .executeTakeFirst();
  if (!file) return;
  const copy = copiedProfileAttachment(file);
  if (
    createHash('sha256')
      .update(Buffer.from(copy.base64, 'base64'))
      .digest('hex') === digest
  )
    return copy;
}
