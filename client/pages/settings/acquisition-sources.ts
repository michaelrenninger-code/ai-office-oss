import type { useCrmText } from '#components/crm/api';
import { bundleInput } from '../../../server/providers/crm/acquisition-input.js';
import type { Bundle } from '../../../server/providers/crm/acquisition-model.js';
export const limit = 20 * 1024 * 1024;
type Context = Pick<Bundle, 'mandate' | 'programIndustries'>;
export class InvalidRows extends Error {}
function bound(value: string) {
  if (value.length > limit || new TextEncoder().encode(value).length > limit)
    throw Error();
}
export function checked(input: unknown, context: Context): Bundle {
  bound(
    JSON.stringify({
      action: 'commit',
      bundle: input,
      confirmation: '0'.repeat(64),
    }),
  );
  const parsed = bundleInput.safeParse(input);
  if (!parsed.success) {
    const rows = new Set(
      parsed.error.issues.map((i) =>
        typeof i.path[1] === 'number'
          ? String(i.path[0]) + ' ' + String(i.path[1] + 1)
          : String(i.path[0] ?? 'JSON'),
      ),
    );
    throw new InvalidRows([...rows].slice(0, 20).join(', '));
  }
  if (parsed.data.mandate !== context.mandate || !parsed.data.companies.length)
    throw Error();
  return parsed.data;
}
function host(value: string) {
  const url = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value);
  if (
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    !/^([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/i.test(url.hostname)
  )
    throw Error();
  return url.hostname.replace(/^www\./, '');
}
export function readTable(
  rows: string[][],
  context: Context,
  sourceRows?: number[],
): Bundle {
  const columns = rows[0]?.map((c) => c.trim());
  if (
    !columns ||
    !columns.includes('name') ||
    !columns.includes('externalId') ||
    new Set(columns).size !== columns.length ||
    columns.some(
      (c) =>
        ![
          'externalId',
          'name',
          'industry',
          'country',
          'website',
          'description',
          'companyId',
        ].includes(c),
    )
  )
    throw new InvalidRows(String(sourceRows?.[0] ?? 1));
  const invalid: number[] = [];
  const companies: Bundle['companies'] = [];
  for (const [index, row] of rows.entries()) {
    if (!index || row.every((c) => !c.trim())) continue;
    try {
      if (
        row.length !== columns.length ||
        row.some((c) => /^[=+@-]/.test(c.trim()))
      )
        throw Error();
      const entry = Object.fromEntries(
        columns.map((key, i) => [key, row[i].trim()]),
      );
      companies.push(
        bundleInput.shape.companies.element.parse({
          externalId: entry.externalId,
          name: entry.name,
          industry: entry.industry || '',
          ...(entry.country ? { country: entry.country.toUpperCase() } : {}),
          ...(entry.website
            ? { website: 'https://' + host(entry.website) }
            : {}),
          ...(entry.description ? { description: entry.description } : {}),
          ...(entry.companyId ? { companyId: entry.companyId } : {}),
          contacts: [],
          facts: [],
        }),
      );
    } catch {
      invalid.push(sourceRows?.[index] ?? index + 1);
    }
  }
  if (invalid.length) throw new InvalidRows(invalid.slice(0, 20).join(', '));
  return checked(
    {
      version: 1,
      mandate: context.mandate,
      programIndustries: context.programIndustries,
      label: 'CSV/TSV/XLSX',
      companies,
    },
    context,
  );
}
export function parseText(raw: string, context: Context): Bundle {
  bound(raw);
  const value = raw.replace(/^\uFEFF/, '').replace(/[\r\n]+$/, '');
  if (value.trimStart().startsWith('{'))
    return checked(JSON.parse(value), context);
  if (!/[\n\r,;\t]/.test(value)) {
    const name = host(value.trim());
    return checked(
      {
        version: 1,
        mandate: context.mandate,
        programIndustries: context.programIndustries,
        label: name,
        companies: [
          {
            externalId: 'domain:' + name,
            name,
            industry: '',
            website: 'https://' + name,
            contacts: [],
            facts: [],
          },
        ],
      },
      context,
    );
  }
  const { rows, sourceRows } = readDelimitedGrid(raw);
  return readTable(rows, context, sourceRows);
}

export function readDelimitedGrid(
  raw: string,
  delimiter?: string,
  maxColumns = 7,
) {
  bound(raw);
  const value = raw.replace(/^\uFEFF/, '').replace(/[\r\n]+$/, '');
  const separator = delimiter ?? value.match(/[,;\t]/)?.[0] ?? ',';
  const rows: string[][] = [];
  const sourceRows: number[] = [];
  let row: string[] = [],
    field = '',
    quoted = false,
    closed = false,
    line = 1,
    rowStart = 1;
  for (let i = 0; i <= value.length; i++) {
    const c = value[i] ?? '\n';
    if (quoted) {
      if (c !== '"') {
        field += c;
        if (c === '\n' || (c === '\r' && value[i + 1] !== '\n')) line++;
      } else if (value[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === separator || c === '\n' || c === '\r') {
      row.push(field);
      field = '';
      closed = false;
      if (row.length > maxColumns || rows.length > 1500)
        throw new InvalidRows(String(rowStart));
      if (c !== separator) {
        rows.push(row);
        sourceRows.push(rowStart);
        row = [];
        if (c === '\r' && value[i + 1] === '\n') i++;
        rowStart = ++line;
      }
    } else if (!closed && c === '"' && !field) quoted = true;
    else if (closed || c === '"') throw new InvalidRows(String(rowStart));
    else field += c;
    if (field.length > 12000) throw new InvalidRows(String(rowStart));
  }
  if (quoted) throw new InvalidRows(String(rowStart));
  return { rows, sourceRows, separator };
}
// A shared formula follower may have only <f t="shared" si="…"/>.
// The display reader then exposes its cached value without cell.formula.
// Inspect the original XML before asking the viewer for any display text.
async function rejectFormulaCells(bytes: ArrayBuffer, rejectMacros: boolean) {
  const { unzipSync } = await import('fflate');
  const sizes = new Map<string, number>();
  let total = 0;
  const parts = unzipSync(new Uint8Array(bytes), {
    filter({ name, size, originalSize, compression }) {
      if (
        sizes.size >= 512 ||
        sizes.has(name) ||
        name === '__proto__' ||
        (rejectMacros &&
          /vbaProject|macrosheets|activeX|externalLinks/i.test(name)) ||
        size > bytes.byteLength ||
        originalSize > limit ||
        (!compression && size !== originalSize) ||
        (total += originalSize) > limit * 2
      )
        throw Error();
      sizes.set(name, originalSize);
      return /[.]xml$/i.test(name);
    },
  });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let worksheets = 0;
  for (const [name, part] of Object.entries(parts)) {
    if (part.length !== sizes.get(name)) throw Error();
    const xml = decoder.decode(part);
    if (xml.includes('\0') || xml.includes('<!DOCTYPE')) throw Error();
    if (!xml.includes('sheetData')) continue;
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagNameNS('*', 'parsererror').length) throw Error();
    if (doc.documentElement.localName !== 'worksheet') continue;
    worksheets++;
    const rows = new Set<string>();
    for (const formula of doc.getElementsByTagNameNS('*', 'f')) {
      const cell = formula.parentElement;
      if (cell?.localName !== 'c') continue;
      const row =
        cell.parentElement?.getAttribute('r') ??
        cell.getAttribute('r')?.match(/[0-9]+$/)?.[0];
      if (!row || !/^\d{1,7}$/.test(row)) throw Error();
      rows.add(row);
      if (rows.size === 20) break;
    }
    if (rows.size) throw new InvalidRows([...rows].join(', '));
  }
  if (worksheets !== 1) throw Error();
}

export async function readWorkbook(file: File, context: Context) {
  const { rows, sourceRows } = await readWorkbookGrid(file);
  return readTable(rows, context, sourceRows);
}

export async function readWorkbookGrid(
  file: File,
  options?: { referenceText: true },
) {
  if (file.size > limit) throw Error();
  const bytes = await file.arrayBuffer();
  await rejectFormulaCells(bytes, !!options);
  const { XlsxWorkbook } = await import('@silurus/ooxml/xlsx');
  const workbook = await XlsxWorkbook.load(bytes, {
    useGoogleFonts: false,
    mode: 'main',
    resourceLimits: {
      maxArchiveEntryBytes: limit,
      maxTotalInflatedBytes: limit * 2,
      maxArchiveEntries: 512,
    },
  });
  try {
    if (workbook.sheetCount !== 1 || workbook.isHidden(0)) throw Error();
    const sheet = await workbook.getWorksheet(0);
    if (sheet.rows.length > 1501) throw Error();
    const start = sheet.rows[0]?.cells[0]?.col;
    const width = sheet.rows[0]?.cells.length;
    if (!width || width > (options ? 32 : 7)) throw Error();
    const invalidRows = new Set<number>();
    const rows = sheet.rows.map((row) => {
      const values = Array<string>(width).fill('');
      if (row.hidden) throw new InvalidRows(String(row.index));
      for (const cell of row.cells) {
        const index = cell.col - start;
        if (
          cell.formula !== undefined ||
          index < 0 ||
          index >= width ||
          (!options && ['error', 'bool'].includes(cell.value.type)) ||
          (options && sheet.colHidden?.[cell.col])
        )
          throw new InvalidRows(String(row.index));
        if (options && !['text', 'shared', 'empty'].includes(cell.value.type))
          invalidRows.add(row.index);
        else values[index] = workbook.cellText(sheet, cell);
      }
      return values;
    });
    return {
      rows,
      sourceRows: sheet.rows.map((row) => row.index),
      sheet: sheet.name,
      invalidRows,
    };
  } finally {
    workbook.destroy();
  }
}
export function subset(bundle: Bundle, excluded: ReadonlySet<number>): Bundle {
  const companies = bundle.companies.filter((_, index) => !excluded.has(index));
  const firms = new Set(companies.map((c) => c.externalId)),
    people = new Set(
      companies.flatMap((c) => c.contacts.map((p) => p.externalId)),
    );
  // An ID present in both the kept and excluded rows cannot establish
  // which row an event referenced. Never infer ownership from deselection.
  for (const index of excluded) {
    const removed = bundle.companies[index];
    if (!removed) continue;
    firms.delete(removed.externalId);
    for (const person of removed.contacts) people.delete(person.externalId);
  }
  const events = bundle.events?.filter(
    (e) =>
      (!e.companyExternalId || firms.has(e.companyExternalId)) &&
      e.people.every(
        (p) =>
          (!p.companyExternalId || firms.has(p.companyExternalId)) &&
          (!p.contactExternalId || people.has(p.contactExternalId)),
      ),
  );
  return { ...bundle, companies, ...(events ? { events } : {}) };
}

export function importIssue(
  issue: string,
  text: ReturnType<typeof useCrmText>['text'],
) {
  if (issue === 'PROGRAM_INDUSTRIES_MISMATCH')
    return text('importProgramMismatch');
  const prefix = 'SOURCE_INDUSTRY_MISMATCH:';
  return issue.startsWith(prefix)
    ? issue.slice(prefix.length) + ' · ' + text('importSourceIndustryMismatch')
    : issue;
}
