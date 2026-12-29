// @vitest-environment node
import { raster, image } from './office-case-raster-fixture.js';
import { createHash, randomUUID } from 'node:crypto';

import { it, expect } from 'vitest';
import {
  archiveDesk,
  historyCommands,
} from '../../server/providers/crm/c-history.js';
import { samplePdf } from './office-beleg-fixtures.js';
import {
  previewCasePdf,
  inspectCaseEvidence,
  inspectOrder,
} from '../../server/providers/crm/office-beleg-extract.js';
import { checkCaseCopies } from '../../server/providers/crm/office-case-evidence.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';
import { caseDay } from '../../client/pages/settings/office-case-day.js';

const day = '2027-02-18';
const label = 'Deadline: ' + day;
it('P04 reads real synthetic pixels, holding even an exact date and an empty scan for review', async () => {
  for (const value of [label, 'Deadline: 2027-02-19', '']) {
    const bytes = raster(value, '-png');
    const result = await inspectOrder('image/png', bytes);
    expect(result).toEqual({
      status: 'review',
      reason: 'scan',
      pages: [1],
      ...(value ? { preview: value } : {}),
    });
  }
}, 30000);

it('P04 keeps page references for duplicate and conflicting scans without creating due items', async () => {
  const scan = image(label);
  const bytes = samplePdf(
    'Cover',
    ['', '', ''],
    0,
    new Map([
      [2, scan],
      [3, scan],
      [4, image('Deadline: 2027-02-19')],
    ]),
  );
  expect(bytes.includes(day)).toBe(false);
  const files = [
    bytes,
    raster(label, '-png'),
    raster(label, '-png'),
    samplePdf(label),
  ].map((buffer, i) => {
    const version = createHash('sha256').update(buffer).digest('hex');
    return {
      id: randomUUID(),
      version,
      name: i === 0 || i === 3 ? 'copy.pdf' : 'copy.png',
      size: buffer.length,
      payload: JSON.stringify({
        sha256: version,
        base64: buffer.toString('base64'),
      }),
    };
  });
  expect(files[1].version).toBe(files[2].version);
  const query = {
    selectFrom: () => query,
    innerJoin: () => query,
    where: () => query,
    select: () => query,
    limit: () => query,
    execute: async () => files,
  };
  const rows = files.map<CaseRow>((file, i) => ({
    id: file.id,
    type: 'notice',
    account: 'personal',
    purpose: 'case',
    expires: Date.parse('2028-01-01'),
    hint: undefined,
    position: undefined,
    finance: undefined,
    profile: 'p',
    subject: 'R-51',
    required: [],
    day: '2027-01-01',
    source: 'archive:' + file.id,
    version: file.version,
    section: i === 0 ? 'Seite 2' : 'Seite 1',
    deadline: { id: 'payment', day, state: 'open' },
    evidenceIssue: 'pending',
  }));
  await checkCaseCopies(
    { query: () => query } as unknown as Parameters<typeof checkCaseCopies>[0],
    { id: 'owner' } as Parameters<typeof checkCaseCopies>[1],
    rows,
  );
  expect(rows.map((r) => r.evidenceIssue)).toEqual([
    'ocr',
    'ocr',
    'ocr',
    undefined,
  ]);
  expect(rows.map((r) => r.proof?.pages)).toEqual([[2, 3, 4], [1], [1], [1]]);
  expect(caseDay([rows[3]], day, false).items[0].due).toBe(day);
  for (const group of [rows.slice(1, 3), rows, rows.toReversed()]) {
    const { items } = caseDay(group, day, false);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      status: 'review',
      due: undefined,
      reason: 'check',
    });
  }
  rows[0].deadline!.day = '2027-02-19';
  expect(caseDay(rows, day, false).items[0]).toMatchObject({
    status: 'review',
    due: undefined,
    reason: 'conflict',
  });
}, 30000);

it('P04 manual PDF review reads every visible page in order, never verifying a scanned date', async () => {
  const scan = image(label);
  const bytes = samplePdf(
    'Cover',
    ['', '', '', ''],
    0,
    new Map([
      [2, scan],
      [3, scan],
      [4, image('Deadline: 2027-02-19')],
    ]),
  );
  expect(await previewCasePdf(bytes)).toEqual({
    status: 'review',
    reason: 'scan',
    sheets: [
      { page: 1, method: 'ocr', text: 'Cover' },
      { page: 2, method: 'ocr', text: label },
      { page: 3, method: 'ocr', text: label },
      { page: 4, method: 'ocr', text: 'Deadline: 2027-02-19' },
      { page: 5, method: 'empty', text: '' },
    ],
  });
  expect(
    await inspectCaseEvidence('proof.pdf', bytes, [
      { expected: day, section: 'Seite 2' },
    ]),
  ).toEqual([{ issue: 'ocr', pages: [2, 3, 4] }]);
}, 30000);
it('P04 manual preview separates text pages and rejects invalid, rotated or excessive input', async () => {
  expect(await previewCasePdf(samplePdf(label, ['Next']))).toMatchObject({
    reason: 'text',
    sheets: [
      { page: 1, method: 'text', text: expect.stringContaining(label) },
      { page: 2, method: 'text', text: expect.stringContaining('Next') },
    ],
  });
  for (const [bytes, reason] of [
    [Buffer.alloc(512001), 'limit'],
    [samplePdf('a', Array<string>(20).fill('b')), 'limit'],
    [samplePdf('a', [], 90, true), 'rotated'],
    [Buffer.from('bad'), 'type'],
  ] as const) {
    expect(await previewCasePdf(bytes)).toEqual({
      status: 'review',
      reason,
      pages: [1],
    });
  }
}, 30000);

it('P04 checks the archive copy and grants again before returning local text', async () => {
  const input = historyCommands[4].parse({
    action: 'attachment',
    id: randomUUID(),
    profileId: randomUUID(),
    attachmentId: randomUUID(),
    previewPdf: true,
  });
  const bytes = samplePdf('', [], 0, new Map([[1, image(label)]]));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const file = {
    id: input.attachmentId,
    name: 'local.pdf',
    size: bytes.length,
    version: sha256,
    payload: JSON.stringify({ sha256, base64: bytes.toString('base64') }),
  };
  const scope = {
    result: { profiles: [{ id: input.profileId, draft: false }] },
  } as unknown as Parameters<typeof archiveDesk>[1];
  async function review(scenario: string) {
    let reads = 0;
    const q = {
      selectFrom: (table: string) => {
        const query = {
          selectAll: () => query,
          where: () => query,
          executeTakeFirst: async () => {
            if (table === 'officeProfileHistory')
              return { mode: scenario === 'shared' ? 'share' : 'copy' };
            if (table !== 'officeProfileAttachments')
              throw Error('unexpected access');
            reads++;
            return scenario === 'removed' && reads > 1 ? undefined : file;
          },
        };
        return query;
      },
    };
    const grant = {
      selectFrom: () => grant,
      select: () => grant,
      where: () => grant,
      executeTakeFirst: async () => ({
        value: JSON.stringify({
          'Rolle der Testperson': 'Eigentümer',
          'Aktionen je Profil':
            scenario === 'lostAttachment' && reads > 1
              ? 'Tabelle lesen'
              : 'Tabelle lesen, Anhänge',
        }),
      }),
    };
    const ctx = {
      service: { database: { query: () => grant } },
      q,
      actor: { id: 'owner' },
      verify: async () => {
        if (scenario === 'revoked') throw Error('access revoked');
      },
    } as unknown as Parameters<typeof archiveDesk>[0];
    return archiveDesk(ctx, scope, input);
  }
  await expect(review('shared')).rejects.toMatchObject({ status: 403 });
  await expect(review('removed')).rejects.toMatchObject({ status: 403 });
  await expect(review('lostAttachment')).rejects.toMatchObject({ status: 403 });
  await expect(review('revoked')).rejects.toThrow('access revoked');
  expect(await review('authorized')).toEqual({
    sheets: [{ page: 1, method: 'ocr', text: label }],
  });
}, 60000);
