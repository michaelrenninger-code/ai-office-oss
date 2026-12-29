// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import {
  probeDocuments,
  requireOcrLanguages,
} from '../../scripts/office-beleg-linux-probe.mjs';

const script = 'scripts/office-beleg-linux-probe.mjs';
const pdfMime = 'application/pdf';
const docxMime =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const pngMime = 'image/png';
const fixtures = {
  pdf: Buffer.from('synthetic PDF placeholder'),
  protectedPdf: Buffer.from('synthetic protected PDF placeholder'),
  docx: Buffer.from('synthetic DOCX placeholder'),
  png: Buffer.alloc(40),
};

const review = (reason: string) => ({ status: 'review', pages: [1], reason });
const proposal = (pagination: string) => ({
  status: 'proposal',
  pagination,
  rows: [
    {
      wish: { orderNumber: 'po', lineNumber: '02', quantity: 12000 },
      fields: { quantity: { page: 1, line: 1, column: 5, raw: '12000' } },
    },
  ],
});

it('calls each release parser case in order and requires a separate result for each', async () => {
  const inspect = vi
    .fn()
    .mockResolvedValueOnce(proposal('pages'))
    .mockResolvedValueOnce(review('protected'))
    .mockResolvedValueOnce(proposal('sections'))
    .mockResolvedValueOnce(review('type'))
    .mockResolvedValueOnce({ ...review('scan'), preview: '12000 pcs' })
    .mockResolvedValueOnce(review('invalid'));

  expect(await probeDocuments(inspect, fixtures)).toEqual({
    'pdf-text': 'passed',
    'pdf-protected': 'passed',
    'docx-text': 'passed',
    'docx-wrong-type': 'passed',
    'png-ocr-review': 'passed',
    'png-bad-checksum': 'passed',
  });
  const badPng = Buffer.from(fixtures.png);
  badPng[29] = 1;
  expect(inspect.mock.calls).toEqual([
    [pdfMime, fixtures.pdf],
    [pdfMime, fixtures.protectedPdf],
    [docxMime, fixtures.docx],
    [docxMime, fixtures.pdf],
    [pngMime, fixtures.png],
    [pngMime, badPng],
  ]);
  expect(fixtures.png.equals(Buffer.alloc(40))).toBe(true);
});

it('rejects missing provenance, substituted review reasons and unavailable OCR', async () => {
  const inspect = vi
    .fn()
    .mockResolvedValueOnce({
      ...proposal('pages'),
      rows: [{ wish: { quantity: 12000 } }],
    })
    .mockResolvedValueOnce(review('invalid'))
    .mockResolvedValueOnce(proposal('pages'))
    .mockResolvedValueOnce(review('type'))
    .mockResolvedValueOnce(review('scan'))
    .mockResolvedValueOnce({ ...review('invalid'), pages: [2] });
  expect(await probeDocuments(inspect, fixtures)).toEqual({
    'pdf-text': 'failed',
    'pdf-protected': 'failed',
    'docx-text': 'failed',
    'docx-wrong-type': 'passed',
    'png-ocr-review': 'failed',
    'png-bad-checksum': 'failed',
  });
});

it('refuses document or parser overrides before any subprocess or parser import', () => {
  const result = spawnSync(process.execPath, [script, 'arbitrary.pdf'], {
    encoding: 'utf8',
    timeout: 5_000,
  });
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({
    id: 'W7.1-linux-document-parser',
    status: 'failed',
    error: 'This probe accepts only its bundled synthetic fixtures',
    dependencies: {},
    checks: {},
  });
});

it.skipIf(process.platform === 'linux')(
  'reports Linux evidence unavailable on other platforms',
  () => {
    const result = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      timeout: 5_000,
    });
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      id: 'W7.1-linux-document-parser',
      status: 'failed',
      error: 'Linux and Node.js 24 or later are required',
      dependencies: {},
      checks: {},
    });
  },
);

it('requires both exact OCR language packs for the PDF review worker', () => {
  expect(requireOcrLanguages('List of languages:\r\neng\r\ndeu\r\nosd')).toBe(
    'deu+eng',
  );
  expect(() => requireOcrLanguages('deu_frak\neng')).toThrow('missing: deu');
  expect(() => requireOcrLanguages('deu\neng_old')).toThrow('missing: eng');
});
