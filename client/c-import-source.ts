import {
  limit,
  readDelimitedGrid,
  readWorkbookGrid,
} from './pages/settings/acquisition-sources.js';
import type { ImportTable } from './c-import.js';

export const encodings = ['utf-8', 'windows-1252'] as const;
export type ImportEncoding = (typeof encodings)[number];
export const separators = { comma: ',', semicolon: ';', tab: '\t' } as const;
export type ImportSeparator = keyof typeof separators;

export async function readProfileFile(
  file: File,
  encoding: ImportEncoding,
  separator: ImportSeparator,
): Promise<ImportTable> {
  if (!file.size || file.size > limit) throw Error();
  if (/\.xlsx$/iu.test(file.name))
    return importTable(await readWorkbookGrid(file, { referenceText: true }));
  if (!/\.(csv|tsv)$/iu.test(file.name)) throw Error();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const bomEncoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : undefined;
  const raw = new TextDecoder(
    encoding === 'utf-8' ? (bomEncoding ?? encoding) : encoding,
    {
      fatal: true,
    },
  ).decode(bytes);
  if (raw.includes('\0')) throw Error();
  return importTable(readDelimitedGrid(raw, separators[separator], 32));
}

function importTable(grid: {
  rows: string[][];
  sourceRows: number[];
  sheet?: string;
  invalidRows?: ReadonlySet<number>;
}): ImportTable {
  const { rows, sourceRows, sheet, invalidRows } = grid;
  const headerIndex = rows.findIndex((values) =>
    values.some((value) => value.trim()),
  );
  const header = sourceRows[headerIndex];
  const columns = rows[headerIndex]?.map((value) => value.trim()) ?? [];
  if (
    !header ||
    invalidRows?.has(header) ||
    !columns.length ||
    columns.some(
      (value) => !value || value.length > 180 || /^[=+@-]/u.test(value),
    )
  )
    throw Error();
  return {
    columns,
    header,
    ...(sheet && { sheet }),
    rows: rows.slice(headerIndex + 1).map((values, offset) => {
      const number = sourceRows[headerIndex + 1 + offset];
      return { values, number, unsafe: invalidRows?.has(number) };
    }),
  };
}
