import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { validDay } from './office-fall-time.js';

const maxBytes = 512000;
export const pdfReviewByteLimit = maxBytes;
const maxPages = 20;
const formats = new Map([
  ['application/pdf', 'pdf'],
  [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'docx',
  ],
  ['image/png', 'png'],
]);
const review = z.object({
  status: z.literal('review'),
  reason: z.enum([
    'invalid',
    'limit',
    'empty',
    'protected',
    'rotated',
    'scan',
    'type',
    'unsupported',
    'unavailable',
    'timeout',
    'structure',
    'number',
    'duplicate',
    'pricing',
  ]),
  pages: z.array(z.number().int().min(1).max(maxPages)).min(1).max(maxPages),
  preview: z.string().max(64000).optional(),
});
const reply = z.union([
  review,
  z.object({
    status: z.literal('text'),
    pages: z.array(z.string().max(64000)).min(1).max(maxPages),
  }),
]);
type Review = z.infer<typeof review>;
function stop(reason: Review['reason'], page = 1): Review {
  return { status: 'review', reason, pages: [page] };
}

function ambiguousText(page: string) {
  // Keep the worker's line and tab separators. Other controls can change
  // displayed order or introduce line boundaries a downstream reader folds.
  return /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(
    page.replace(/[\t\r\n]/gu, ''),
  );
}

// Keep case-specific diagnostics out of order proposals and preview contracts.
type CaseReaderState = { issue?: 'readerBusy' | 'readerMonitor' };
let running = 0;
async function extract(
  mime: string,
  bytes: Buffer,
  previewPdf = false,
  caseReader?: CaseReaderState,
): Promise<z.infer<typeof reply>> {
  if (!bytes.length) return stop('empty');
  if (bytes.length > maxBytes) return stop('limit');
  if (running >= 2) {
    if (caseReader) caseReader.issue = 'readerBusy';
    return stop('limit');
  }
  const format = formats.get(mime);
  if (!format) return stop('unsupported');
  if (!['linux', 'darwin'].includes(process.platform))
    return stop('unavailable');
  running++;
  try {
    return await new Promise<z.infer<typeof reply>>((resolve) => {
      const child = spawn(
        '/usr/bin/python3',
        [
          '-I',
          '-B',
          fileURLToPath(
            new URL('../../../scripts/office-beleg.py', import.meta.url),
          ),
          previewPdf ? 'pdf-preview' : format,
        ],
        {
          detached: true,
          stdio: ['pipe', 'pipe', 'ignore'],
          env: {
            PATH:
              process.platform === 'linux'
                ? '/usr/bin'
                : '/usr/bin:/opt/homebrew/bin:/usr/local/bin',
            LANG: 'C',
            PYTHONUTF8: '1',
            OMP_THREAD_LIMIT: '1',
          },
        },
      );
      let failed: Review | undefined;
      const abort = (reason: Review['reason']) => {
        failed ??= stop(reason);
        if (child.pid) {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill('SIGKILL');
          }
        }
      };
      const deadline = setTimeout(
        () => abort('timeout'),
        previewPdf ? 15000 : 5000,
      );
      // Darwin rejects RLIMIT_AS. Sample the dedicated process group's
      // resident memory there. Linux enforces RLIMIT_AS in the worker.
      let checking = false;
      const monitor =
        process.platform === 'darwin'
          ? setInterval(() => {
              if (checking || !child.pid || child.exitCode !== null) return;
              checking = true;
              execFile(
                '/bin/ps',
                ['-o', 'rss=', '-g', String(child.pid)],
                { timeout: 500, maxBuffer: 1024 },
                (error, out) => {
                  checking = false;
                  if (child.exitCode !== null || child.signalCode !== null)
                    return;
                  if (error) {
                    if (!failed && caseReader)
                      caseReader.issue = 'readerMonitor';
                    return abort('unavailable');
                  }
                  const rss = out
                    .trim()
                    .split(/\s+/u)
                    .reduce((sum, n) => sum + Number(n), 0);
                  if (!Number.isFinite(rss) || rss > 384 * 1024) abort('limit');
                },
              );
            }, 50)
          : undefined;
      child.on('error', () => {
        failed ??= stop('unavailable');
      });
      child.stdin.on('error', () => {
        failed ??= stop('unavailable');
      });
      const chunks: Buffer[] = [];
      let length = 0;
      child.stdout.on('data', (chunk: Buffer) => {
        length += chunk.length;
        if (length > 128000) abort('limit');
        else chunks.push(chunk);
      });
      child.on('close', (code) => {
        clearTimeout(deadline);
        clearInterval(monitor);
        if (failed || code !== 0) return resolve(failed ?? stop('unavailable'));
        try {
          const json = new TextDecoder('utf-8', { fatal: true }).decode(
            Buffer.concat(chunks),
          );
          const result = reply.parse(JSON.parse(json));
          if (result.status === 'text') {
            const pages = result.pages.flatMap((page, index) =>
              ambiguousText(page) ? [index + 1] : [],
            );
            if (pages.length)
              return resolve({ status: 'review', reason: 'structure', pages });
          }
          resolve(result);
        } catch {
          resolve(stop('invalid'));
        }
      });
      child.stdin.end(bytes);
    });
  } catch {
    return stop('unavailable');
  } finally {
    running--;
  }
}

// Manual private review only. Never return an order, a verified date or an
// unlabelled OCR string. Empty pages retain their physical page number.
export async function previewCasePdf(bytes: Buffer) {
  if (bytes.length > maxBytes) return stop('limit');
  const result = await extract('application/pdf', Buffer.from(bytes), true);
  if (
    result.status === 'review' &&
    (result.reason !== 'scan' || result.preview === undefined)
  )
    return result;
  const pages =
    result.status === 'text' ? result.pages : result.preview!.split('\f');
  if (
    pages.length > maxPages ||
    pages.some(ambiguousText) ||
    (result.status === 'review' &&
      result.pages.some((page) => page > pages.length))
  )
    return stop('structure');
  return {
    status: 'review' as const,
    reason: result.status === 'text' ? ('text' as const) : ('scan' as const),
    sheets: pages.map((text, index) => ({
      page: index + 1,
      text,
      method: !text.trim()
        ? ('empty' as const)
        : result.status === 'text'
          ? ('text' as const)
          : ('ocr' as const),
    })),
  };
}

// Compatibility for the original seven-column format. Never return OCR guesses.
export async function orderText(mime: string, bytes: Buffer) {
  const result = await extract(mime, bytes);
  return result.status === 'text' ? result.pages.join('\f') : '';
}

const columns = [
  'orderNumber',
  'lineNumber',
  'plantId',
  'sku',
  'quantity',
  'unit',
  'requestedDate',
  'price',
  'basis',
  'currency',
  'drawing',
] as const;
const identifier = /^[\w-]{1,60}$/u;
type Spot = { page: number; line: number; column: number; raw: string };
function parseTable(pages: string[]) {
  const seen = new Set<string>();
  const rows = [];
  let width = 0;
  for (const [index, text] of pages.entries()) {
    const page = index + 1;
    if (!text.trim()) return stop('empty', page);
    for (const [offset, line] of text
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .entries()) {
      const content = line.replace(/^[ \t]+|[ \t]+$/gu, '');
      if (!content) continue;
      if (rows.length >= 100) return stop('limit', page);
      const values = content.split(/[ \t]+/u);
      width ||= values.length;
      if (![7, 11].includes(width) || values.length !== width)
        return stop('structure', page);
      const [
        orderNumber,
        lineNumber,
        plantId,
        sku,
        count,
        unit,
        requestedDate,
        price,
        basis,
        currency,
        drawing,
      ] = values;
      if (
        ![orderNumber, plantId, sku, unit].every((v) => identifier.test(v)) ||
        !/^\d{2,6}$/u.test(lineNumber) ||
        !/^\d{4}-\d\d-\d\d$/u.test(requestedDate) ||
        !Number.isFinite(Date.parse(requestedDate)) ||
        new Date(requestedDate).toISOString().slice(0, 10) !== requestedDate
      )
        return stop('structure', page);
      if (!/^[1-9]\d{0,7}$/u.test(count)) return stop('number', page);
      const key = JSON.stringify([orderNumber, lineNumber, plantId]);
      if (seen.has(key)) return stop('duplicate', page);
      seen.add(key);
      const wish = {
        orderNumber,
        lineNumber,
        plantId,
        sku,
        quantity: Number(count),
        unit,
        requestedDate,
      };
      const fields: Partial<Record<(typeof columns)[number], Spot>> = {};
      values.forEach((raw, i) => {
        fields[columns[i]] = { page, line: offset + 1, column: i + 1, raw };
      });
      if (width === 11) {
        if (
          !/^(?:0|[1-9]\d{0,13})(?:[.,]\d{1,6})?$/u.test(price) ||
          /[.,]\d{3}$/u.test(price) ||
          !/^[1-9]\d{0,7}$/u.test(basis)
        )
          return stop('number', page);
        if (!identifier.test(drawing) || !supportedCurrency(currency))
          return stop('pricing', page);
        rows.push({
          wish,
          fields,
          terms: {
            price: price.replace(',', '.'),
            basis: Number(basis),
            currency,
            drawing,
          },
        });
      } else rows.push({ wish, fields, terms: null });
    }
  }
  return { status: 'proposal' as const, rows };
}
export function supportedCurrency(value: string) {
  return (
    value === 'EUR' ||
    value === 'USD' ||
    value === 'CHF' ||
    value === 'GBP' ||
    value === 'JPY'
  );
}
export function readWishes(text: string) {
  if (Buffer.byteLength(text) > 64000) return;
  const pages = text.replace(/\f$/u, '').split('\f');
  if (pages.length > maxPages) return;
  const result = parseTable(pages);
  if (result.status === 'proposal' && result.rows.every((row) => !row.terms))
    return result.rows.map((row) => row.wish);
}

export async function inspectOrder(mime: string, bytes: Buffer) {
  if (bytes.length > maxBytes) return stop('limit');
  const snapshot = Buffer.from(bytes);
  const result = await extract(mime, snapshot);
  if (result.status === 'review') return result;
  const parsed = parseTable(result.pages);
  if (parsed.status === 'review') return parsed;
  const digest = createHash('sha256').update(snapshot).digest('hex');
  return {
    status: 'proposal' as const,
    pagination:
      mime === 'application/pdf' ? ('pages' as const) : ('sections' as const),
    rows: parsed.rows.map((row) => ({ ...row, digest })),
  };
}

export type OrderProposal = Extract<
  Awaited<ReturnType<typeof inspectOrder>>,
  { status: 'proposal' }
>['rows'][number];

async function singleDocumentRow(mime: string, bytes: Buffer) {
  const result = await extract(mime, bytes);
  if (result.status === 'text' && result.pages.length === 1)
    return result.pages[0].trim();
}

export async function inspectDelivery(mime: string, bytes: Buffer) {
  const row = await singleDocumentRow(mime, bytes);
  const match = row?.match(
    /^Lieferung[ \t]+([\w-]{1,60})[ \t]+(\d{2,6})[ \t]+([\w-]{1,60})[ \t]+([1-9]\d{0,7})[ \t]+([\w-]{1,60})$/u,
  );
  if (!match) return;
  const [, orderNumber, lineNumber, plantId, count, unit] = match;
  return { orderNumber, lineNumber, plantId, quantity: Number(count), unit };
}

// Minimal credit form. A credit changes settlement, not delivered quantity.
export async function inspectCredit(mime: string, bytes: Buffer) {
  const row = await singleDocumentRow(mime, bytes);
  const match = row?.match(
    /^Gutschrift[ \t]+([\w-]{1,60})[ \t]+(\d{2,6})[ \t]+([\w-]{1,60})[ \t]+(0|[1-9]\d{0,13})(?:[.,](\d{2}))?[ \t]+([A-Z]{3})$/u,
  );
  if (!match) return;
  const [, orderNumber, lineNumber, plantId, whole, cents, currency] = match;
  if (!supportedCurrency(currency) || (currency === 'JPY') === Boolean(cents))
    return;
  const minor = BigInt(whole + (cents ?? ''));
  if (!minor) return;
  return { orderNumber, lineNumber, plantId, currency, minor: String(minor) };
}

function deadlineIssue(reason: Review['reason']) {
  switch (reason) {
    case 'protected':
      return 'encrypted' as const;
    case 'scan':
      return 'ocr' as const;
    case 'timeout':
      return 'readerTimeout' as const;
    case 'limit':
      return 'readerLimit' as const;
    case 'unavailable':
      return 'readerUnavailable' as const;
    default:
      return 'unreadable' as const;
  }
}

type CaseEvidenceProof = {
  pages: number[];
  issue?:
    | ReturnType<typeof deadlineIssue>
    | CaseReaderState['issue']
    | 'ambiguous'
    | 'mismatch'
    | 'location';
  matched?: true;
};

function normalizeCaseSearch(text: string) {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();
}

// Confirm a readable location and compare an already entered date when provided.
// Report a literal match only within that verified location. Never send text,
// OCR candidates or inferred dates back to the case.
export async function inspectCaseEvidence(
  name: string,
  bytes: Buffer,
  references: { expected?: string; section: string; search?: string }[],
): Promise<CaseEvidenceProof[]> {
  const extension = name.split('.').at(-1)?.toLowerCase();
  const mime = [...formats].find(([, format]) => format === extension)?.[0];
  // A raster image always needs review. No OCR work on a passive case read.
  const state: CaseReaderState = {};
  const result =
    extension === 'png' && bytes.length <= maxBytes
      ? stop(
          bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
            ? 'scan'
            : 'type',
        )
      : await extract(mime ?? '', bytes, false, state);
  if (result.status === 'review') {
    const issue = state.issue ?? deadlineIssue(result.reason);
    return references.map(() => ({ issue, pages: result.pages }) as const);
  }
  const readable = result.pages.flatMap((page, i) =>
    page.trim() ? [i + 1] : [],
  );
  const datePages = result.pages.flatMap((page, i) =>
    /\d/u.test(page) ? [i + 1] : [],
  );
  const locator =
    extension === 'pdf'
      ? /^(?:(?:Seite|Page)[ \t]+)?([1-9]|1\d|20)$/iu
      : /^(?:(?:Abschnitt|Section)[ \t]+)?([1-9]|1\d|20)$/iu;
  // Surrounding prose can qualify, cancel or otherwise change the meaning of
  // a date. Only a single standalone declaration can verify a due date.
  const match =
    /^(?:Frist|Deadline|Fällig am|期限)[ \t]*[:：][ \t]*(\d{4}-\d{2}-\d{2}|\d{2}\.\d{2}\.\d{4})$/iu.exec(
      result.pages.join('\n').trim(),
    );
  const day = match?.[1].split('.').reverse().join('-');
  return references.map(({ expected, section, search }) => {
    const pages = expected === undefined ? readable : datePages;
    if (expected !== undefined) {
      if (!day || !validDay(day) || pages.length !== 1)
        return { issue: 'ambiguous', pages } as const;
      if (day !== expected) return { issue: 'mismatch', pages } as const;
    }
    const location = Number(locator.exec(section)?.[1]);
    if (!pages.includes(location)) return { issue: 'location', pages } as const;
    const needle =
      typeof search === 'string' && search.length <= 140
        ? normalizeCaseSearch(search)
        : '';
    const matched =
      needle &&
      normalizeCaseSearch(result.pages[location - 1]).includes(needle);
    return {
      pages: [location],
      issue: undefined,
      ...(matched && { matched: true }),
    };
  });
}
