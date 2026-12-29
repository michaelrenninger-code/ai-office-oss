// @vitest-environment node
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import {
  inspectCaseEvidence,
  pdfReviewByteLimit,
} from '../../server/providers/crm/office-beleg-extract.js';
import { samplePdf } from './office-beleg-fixtures.js';

const verified = (page: number) => ({ issue: undefined, pages: [page] });
const hit = (page: number) => ({ ...verified(page), matched: true });

function document() {
  const office =
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const paragraph = (text: string) =>
    '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>';
  const green = '🟢'.repeat(71);
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          '</Types>',
      ),
      '_rels/.rels': strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="main" Type="' +
          office +
          '" Target="word/document.xml"/>' +
          '</Relationships>',
      ),
      'word/document.xml': strToU8(
        '<w:document xmlns:w="' +
          ns +
          '"><w:body>' +
          paragraph('Büroﬁliale Café') +
          paragraph('Zustellung [A+B]') +
          '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' +
          paragraph('Fristbeleg ' + green) +
          '</w:body></w:document>',
      ),
    }),
  );
}

it('V05 searches only the verified PDF page for each literal query and returns no document text', async () => {
  const first = 'Antrag A+B Ende';
  const second = 'Beginn Geheime Anlage';
  const results = await inspectCaseEvidence(
    'Akte.pdf',
    samplePdf(first, [second]),
    [
      { section: 'Seite 1', search: '  ANTRAG\tＡ＋Ｂ  ' },
      { section: 'Page 2', search: 'geheime anlage' },
      { section: 'Seite 1', search: 'geheime anlage' },
      { section: 'Seite 2', search: 'Antrag' },
      { section: 'Seite 1', search: 'Ende Beginn' },
      { section: 'Seite 1', search: 'A.*B' },
      { section: 'Abschnitt 2', search: 'Geheime Anlage' },
      { section: 'Seite 3', search: 'Beginn' },
      { section: 'Seite 2' },
      { section: 'Seite 1', search: '' },
      { section: 'Seite 1', search: '\t\n\u00a0' },
    ],
  );
  expect(results).toStrictEqual([
    hit(1),
    hit(2),
    verified(1),
    verified(2),
    verified(1),
    verified(1),
    { issue: 'location', pages: [1, 2] },
    { issue: 'location', pages: [1, 2] },
    verified(2),
    verified(1),
    verified(1),
  ]);
  expect(JSON.stringify(results)).not.toContain(first);
  expect(JSON.stringify(results)).not.toContain(second);
});

it('V05 preserves DOCX section boundaries, folds Unicode and enforces the raw UTF-16 limit', async () => {
  const green = '🟢'.repeat(70);
  expect(green.length).toBe(140);
  expect(
    await inspectCaseEvidence('Akte.DOCX', document(), [
      {
        section: 'Abschnitt 1',
        search: 'BÜROFILIALE CAFE\u0301\n\t zustellung [a+b]',
      },
      { section: 'Section 2', search: green },
      { section: 'Abschnitt 2', search: green + ' ' },
      { section: 'Abschnitt 2', search: green + '🟢' },
      { section: 'Abschnitt 1', search: green },
      { section: 'Abschnitt 1', search: '[A+B] Fristbeleg' },
      { section: 'Abschnitt 2', search: 'café' },
      { section: 'Seite 2', search: 'Fristbeleg' },
    ]),
  ).toStrictEqual([
    hit(1),
    hit(2),
    verified(2),
    verified(2),
    verified(1),
    verified(1),
    verified(2),
    { issue: 'location', pages: [1, 2] },
  ]);
});

it('V05 withholds matches on wrong or ambiguous date evidence and when extraction needs review', async () => {
  const deadline = 'Frist: 2027-02-01';
  expect(
    await inspectCaseEvidence('Frist.pdf', samplePdf(deadline), [
      { expected: '2027-02-01', section: 'Seite 1', search: 'frist' },
      { expected: '2027-02-02', section: 'Seite 1', search: 'frist' },
      { expected: '2027-02-01', section: 'Seite 2', search: 'frist' },
    ]),
  ).toStrictEqual([
    hit(1),
    { issue: 'mismatch', pages: [1] },
    { issue: 'location', pages: [1] },
  ]);
  expect(
    await inspectCaseEvidence(
      'Frist.pdf',
      samplePdf(deadline, ['Frist: 2027-02-02']),
      [
        { expected: '2027-02-01', section: 'Seite 1', search: 'frist' },
        { section: 'Seite 2', search: '2027-02-02' },
      ],
    ),
  ).toStrictEqual([{ issue: 'ambiguous', pages: [1, 2] }, hit(2)]);

  const protectedPdf = readFileSync(
    new URL(
      '../fixtures/office-beleg-extract-user-protected.pdf',
      import.meta.url,
    ),
  );
  for (const [name, bytes, issue, pages] of [
    ['Scan.pdf', samplePdf(deadline, [], 0, true), 'ocr', [1]],
    ['Gedreht.pdf', samplePdf(deadline, [], 90), 'unreadable', [1]],
    ['Leer.pdf', samplePdf(deadline, ['']), 'unreadable', [2]],
    ['Geschützt.pdf', protectedPdf, 'encrypted', [1]],
    ['Zu groß.pdf', Buffer.alloc(pdfReviewByteLimit + 1), 'readerLimit', [1]],
    [
      'Zu viele Seiten.pdf',
      samplePdf(deadline, Array<string>(20).fill(deadline)),
      'readerLimit',
      [1],
    ],
    ['Unbekannt.txt', Buffer.from(deadline), 'unreadable', [1]],
    ['Anlage.png', Buffer.from('not PNG'), 'unreadable', [1]],
  ] as const) {
    expect(
      await inspectCaseEvidence(name, bytes, [
        { section: 'Seite 1', search: 'frist' },
        { section: 'Seite 2', search: '2027-02-01' },
      ]),
    ).toStrictEqual([
      { issue, pages },
      { issue, pages },
    ]);
  }
});

it('V05 withholds a search result when the two local reader slots are occupied', async () => {
  const bytes = samplePdf('Korrespondenz');
  const search = () =>
    inspectCaseEvidence('Kopie.pdf', bytes, [
      { section: 'Seite 1', search: 'Korrespondenz' },
    ]);
  const [first, second, excess] = await Promise.all([
    search(),
    search(),
    search(),
  ]);
  expect(first).toStrictEqual([hit(1)]);
  expect(second).toStrictEqual([hit(1)]);
  expect(excess).toStrictEqual([{ issue: 'readerBusy', pages: [1] }]);
});
