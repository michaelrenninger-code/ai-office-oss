// @vitest-environment node
import { createHash, randomUUID } from 'node:crypto';
import {
  caseOriginal,
  checkCaseCopies,
} from '../../server/providers/crm/office-case-evidence.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { inspectCaseEvidence } from '../../server/providers/crm/office-beleg-extract.js';
import { samplePdf } from './office-beleg-fixtures.js';

it('P04 never adopts an OCR preview, protected text, conflicting dates or a qualified date', async () => {
  const deadline = 'Frist: 2027-02-01';
  const check = async (bytes: Buffer) =>
    (
      await inspectCaseEvidence('Frist.pdf', bytes, [
        { expected: '2027-02-01', section: 'Seite 1' },
      ])
    )[0];
  expect(await check(samplePdf(deadline, [], 0, true))).toEqual({
    issue: 'ocr',
    pages: [1],
  });
  expect(
    await check(
      readFileSync(
        new URL(
          '../fixtures/office-beleg-extract-user-protected.pdf',
          import.meta.url,
        ),
      ),
    ),
  ).toEqual({ issue: 'encrypted', pages: [1] });
  expect(await check(samplePdf(deadline, ['Frist: 2027-02-02']))).toEqual({
    issue: 'ambiguous',
    pages: [1, 2],
  });
  expect(await check(samplePdf('Alte ' + deadline))).toEqual({
    issue: 'ambiguous',
    pages: [1],
  });
  expect(await check(samplePdf(deadline))).toEqual({
    issue: undefined,
    pages: [1],
  });
}, 30000);

it('P04 confirms the specified nonempty page and holds an invalid date or false page locator', async () => {
  const document = samplePdf('Korrespondenz', ['Anlage']);
  expect(
    await inspectCaseEvidence('Akte.pdf', document, [
      { section: 'Seite 2' },
      { section: 'Seite 3' },
      { section: 'Abschnitt 2' },
    ]),
  ).toEqual([
    { issue: undefined, pages: [2] },
    { issue: 'location', pages: [1, 2] },
    { issue: 'location', pages: [1, 2] },
  ]);
  expect(
    await inspectCaseEvidence('Leer.pdf', samplePdf('Korrespondenz', ['']), [
      { section: 'Seite 2' },
    ]),
  ).toEqual([{ issue: 'unreadable', pages: [2] }]);
  expect(
    await inspectCaseEvidence('Frist.pdf', samplePdf('Frist: 31.02.2027'), [
      { expected: '2027-02-31', section: 'Seite 1' },
    ]),
  ).toEqual([{ issue: 'ambiguous', pages: [1] }]);
  expect(
    await inspectCaseEvidence('Anlage.png', Buffer.from('not PNG'), [
      { section: 'Seite 1' },
    ]),
  ).toEqual([{ issue: 'unreadable', pages: [1] }]);
}, 30000);

it('P04 reopens an integrity-checked original for documents without deadlines, holds financial evidence and rejects replacement bytes', async () => {
  const profile = randomUUID();
  const name = 'Testanlage.pdf';
  const id = randomUUID();
  const version = 'a'.repeat(64);
  function original(text: string) {
    const bytes = samplePdf(text);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const base64 = bytes.toString('base64');
    return {
      sha256,
      base64,
      record: {
        id,
        version,
        name,
        size: bytes.length,
        payload: JSON.stringify({ sha256, base64 }),
      },
    };
  }
  const first = original('Synthetische Unterlage');
  const next = original('Geaenderte Unterlage');
  const row = () =>
    ({
      id: randomUUID(),
      source: 'archive:' + id,
      profile,
      version,
      section: 'Seite 1',
      evidenceIssue: 'pending',
    }) as CaseRow;
  const position = {
    order: 'R',
    line: '1',
    unit: 'Stück',
    ordered: 1,
    quantity: 1,
    document: id,
  };

  const queries: [string, string, unknown][] = [];
  let latest = first.record;
  let replacementDuringCheck = false;
  const query = {
    selectFrom: () => query,
    innerJoin: () => query,
    where: (field: string, match: string, value: unknown) => {
      queries.push([field, match, value]);
      return query;
    },
    select: () => query,
    limit: () => query,
    execute: async () => {
      const observed = latest;
      if (replacementDuringCheck) latest = next.record;
      return [observed];
    },
    executeTakeFirst: async () => latest,
  };
  const db = { query: () => query } as unknown as Parameters<
    typeof checkCaseCopies
  >[0];
  const actor = { id: 'owner' } as Parameters<typeof checkCaseCopies>[1];
  const rows = [row(), { ...row(), position }];
  await checkCaseCopies(db, actor, rows);
  expect(rows.map((entry) => entry.evidenceIssue)).toEqual([
    undefined,
    'pending',
  ]);
  for (const entry of rows) {
    expect(entry.copyDigest).toBe(first.sha256);
    expect(entry.proof).toEqual({ name, pages: [1] });
  }
  expect(
    await caseOriginal(db, actor, profile, id, version, first.sha256),
  ).toEqual({
    name,
    base64: first.base64,
  });
  expect(queries).toEqual(
    expect.arrayContaining([
      ['history.ownerId', '=', 'owner'],
      ['history.profileId', '=', profile],
      ['history.mode', '=', 'copy'],
      ['file.id', '=', id],
      ['file.version', '=', version],
    ]),
  );

  const changing = row();
  replacementDuringCheck = true;
  await checkCaseCopies(db, actor, [changing]);
  expect(changing.evidenceIssue).toBe('missing');
  expect(changing.copyDigest).toBeUndefined();
  expect(changing.proof).toBeUndefined();
  expect(
    await caseOriginal(db, actor, profile, id, version, first.sha256),
  ).toBeUndefined();
}, 30000);

it('P04 bounds reads, groups references to a single copy and holds overflow for review', async () => {
  const ids = Array.from({ length: 5 }, () => randomUUID());
  const rows = [ids[0], ...ids].map(
    (id) =>
      ({
        source: 'archive:' + id,
        profile: 'p',
        version: 'a'.repeat(64),
        evidenceIssue: 'pending',
        deadline: { day: '2027-01-01' },
      }) as CaseRow,
  );
  const reads: string[][] = [];
  const query = {
    selectFrom: () => query,
    innerJoin: () => query,
    where: (_field: string, op: string, value: string[]) => {
      if (op === 'in') reads.push(value);
      return query;
    },
    select: () => query,
    limit: () => query,
    execute: () => Promise.resolve([]),
  };
  await checkCaseCopies(
    { query: () => query } as unknown as Parameters<typeof checkCaseCopies>[0],
    { id: 'owner' } as Parameters<typeof checkCaseCopies>[1],
    rows,
  );
  expect(reads).toEqual([ids.slice(0, 4), ids.slice(0, 4)]);
  expect(rows.map((r) => r.evidenceIssue)).toEqual([
    ...Array(5).fill('missing'),
    'pending',
  ]);
});
it('P04 rejects mixed profiles and invalid archive locators before reading copies and clears stale proof', async () => {
  const id = randomUUID();
  const row = (profile: string, prefix = 'archive:') =>
    ({
      source: prefix + id,
      profile,
      version: 'a'.repeat(64),
      evidenceIssue: 'pending',
      copyDigest: 'b'.repeat(64),
      proof: { name: 'stale.pdf', pages: [1] },
      deadline: { day: '2027-01-01' },
    }) as CaseRow;
  for (const rows of [
    [row('a'), row('b')],
    [row('a', 'outside:')],
    [row('')],
  ]) {
    await checkCaseCopies(
      {
        query: () => {
          throw Error('unexpected read');
        },
      } as unknown as Parameters<typeof checkCaseCopies>[0],
      { id: 'owner' } as Parameters<typeof checkCaseCopies>[1],
      rows,
    );
    for (const result of rows) {
      expect(result.evidenceIssue).toBe('missing');
      expect(result.copyDigest).toBeUndefined();
      expect(result.proof).toBeUndefined();
    }
  }
});
