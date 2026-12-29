#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { samplePdf } from '../tests/logic/office-beleg-fixtures.ts';

const row = 'po 02 plant sku 12000 pcs 2027-01-03';
const pdfMime = 'application/pdf';
const docxMime =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const pngMime = 'image/png';
const parser = '/app/dist/server/providers/crm/office-beleg-extract.js';
const env = {
  PATH: '/usr/bin',
  LANG: 'C',
  PYTHONUTF8: '1',
  OMP_THREAD_LIMIT: '1',
};

function command(tool, args, input) {
  const result = spawnSync('/usr/bin/' + tool, args, {
    env,
    input,
    timeout: 5000,
    maxBuffer: 128_000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0)
    throw Error(`Dependency check failed for ${tool}`);
  return result;
}

export function requireOcrLanguages(output) {
  const available = new Set(output.split(/\r?\n/).map((line) => line.trim()));
  for (const language of ['deu', 'eng']) {
    if (!available.has(language))
      throw Error('Tesseract language missing: ' + language);
  }
  return 'deu+eng';
}

function dependencies() {
  const versions = {};
  for (const [tool, flag] of [
    ['python3', '--version'],
    ['pdfinfo', '-v'],
    ['pdfimages', '-v'],
    ['pdftotext', '-v'],
    ['pdftohtml', '-v'],
    ['pdftoppm', '-v'],
    ['tesseract', '--version'],
  ]) {
    const { stdout, stderr } = command(tool, [flag]);
    // Poppler prints version lines on stderr.
    versions[tool] = (stdout.length ? stdout : stderr)
      .toString()
      .trim()
      .split('\n')[0];
    if (!versions[tool]) throw Error(`Version output missing for ${tool}`);
  }
  const languages = command('tesseract', ['--list-langs']).stdout.toString();
  return { ...versions, tesseractLanguage: requireOcrLanguages(languages) };
}

function proposal(result, pagination) {
  const row = result?.rows?.[0];
  const field = row?.fields?.quantity;
  return (
    result?.status === 'proposal' &&
    result.pagination === pagination &&
    result.rows.length === 1 &&
    row?.wish?.orderNumber === 'po' &&
    row.wish.lineNumber === '02' &&
    row.wish.quantity === 12000 &&
    field?.page === 1 &&
    field.line === 1 &&
    field.column === 5 &&
    field.raw === '12000'
  );
}

function review(result, reason) {
  return (
    result?.status === 'review' &&
    result.reason === reason &&
    result.pages?.length === 1 &&
    result.pages[0] === 1 &&
    result.rows === undefined
  );
}

export async function probeDocuments(inspectOrder, fixtures) {
  const corrupted = Buffer.from(fixtures.png);
  corrupted[29] ^= 1; // First byte of the IHDR checksum.
  const cases = [
    ['pdf-text', pdfMime, fixtures.pdf, (result) => proposal(result, 'pages')],
    [
      'pdf-protected',
      pdfMime,
      fixtures.protectedPdf,
      (result) => review(result, 'protected'),
    ],
    [
      'docx-text',
      docxMime,
      fixtures.docx,
      (result) => proposal(result, 'sections'),
    ],
    [
      'docx-wrong-type',
      docxMime,
      fixtures.pdf,
      (result) => review(result, 'type'),
    ],
    [
      'png-ocr-review',
      pngMime,
      fixtures.png,
      (result) =>
        review(result, 'scan') && /\b12000\b/u.test(result.preview ?? ''),
    ],
    [
      'png-bad-checksum',
      pngMime,
      corrupted,
      (result) => review(result, 'invalid'),
    ],
  ];
  const checks = {};
  for (const [id, mime, bytes, accept] of cases)
    checks[id] = accept(await inspectOrder(mime, bytes)) ? 'passed' : 'failed';
  return checks;
}

async function main() {
  const report = {
    id: 'W7.1-linux-document-parser',
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    dependencies: {},
    checks: {},
    status: 'failed',
  };
  try {
    if (process.argv.length !== 2)
      throw Error('This probe accepts only its bundled synthetic fixtures');
    if (
      process.platform !== 'linux' ||
      Number(process.versions.node.split('.')[0]) < 24
    )
      throw Error('Linux and Node.js 24 or later are required');
    if (process.getuid() === 0) throw Error('Run the probe as a non-root user');
    // Verify that the inherited filter also applies to a new child process.
    command('python3', [
      '-I',
      '-c',
      'import socket, errno\ntry: socket.socket()\nexcept PermissionError as e: raise SystemExit(int(e.errno != errno.EPERM))\nraise SystemExit(1)',
    ]);
    report.dependencies = dependencies();
    const { inspectOrder } = await import(parser);
    const pdf = samplePdf(row);
    const png = command(
      'pdftoppm',
      ['-singlefile', '-r', '240', '-png', '-'],
      pdf,
    ).stdout;
    report.checks = await probeDocuments(inspectOrder, {
      pdf,
      png,
      docx: readFileSync(
        new URL(
          '../tests/fixtures/office-beleg-linux-sample.docx',
          import.meta.url,
        ),
      ),
      protectedPdf: readFileSync(
        new URL(
          '../tests/fixtures/office-beleg-extract-owner-protected.pdf',
          import.meta.url,
        ),
      ),
    });
    if (Object.values(report.checks).every((status) => status === 'passed'))
      report.status = 'passed';
  } catch (error) {
    report.error =
      error instanceof Error ? error.message.split('\n')[0] : 'Probe failed';
  }
  process.stdout.write(JSON.stringify(report) + '\n');
  process.exitCode = Number(report.status !== 'passed');
}

if (import.meta.main) await main();
