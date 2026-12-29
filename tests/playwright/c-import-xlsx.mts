import { chromium, expect } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { build } from 'vite';

const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const office =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function workbook(formula = false, macro = false) {
  const sheets =
    '<sheets><sheet name="Auswahl" sheetId="1" r:id="rId1"/></sheets>';
  const content = {
    'xl/styles.xml':
      '<styleSheet xmlns="' +
      main +
      '"><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellXfs></styleSheet>',
    'xl/sharedStrings.xml':
      '<sst xmlns="' + main + '" count="0" uniqueCount="0"/>',
    'xl/theme/theme1.xml':
      '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Test"><a:themeElements/></a:theme>',
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
    '_rels/.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
      office +
      '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml':
      '<workbook xmlns="' +
      main +
      '" xmlns:r="' +
      office +
      '">' +
      sheets +
      '</workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
      office +
      '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':
      '<worksheet xmlns="' +
      main +
      '"><sheetData>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>contactId</t></is></c></row>' +
      '<row r="5"><c r="A5" t="inlineStr"><is><t>001</t></is></c></row>' +
      '<row r="6"><c r="A6">' +
      (formula ? '<f t="shared" si="0"/><v>1</v>' : '<v>1</v>') +
      '</c></row></sheetData></worksheet>',
  };
  return Array.from(
    zipSync({
      ...Object.fromEntries(
        Object.entries(content).map(([name, data]) => [name, strToU8(data)]),
      ),
      ...(macro && { 'xl/vbaProject.bin': new Uint8Array([0]) }),
    }),
  );
}

const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  build: {
    write: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: 'client/c-import-source.ts',
      preserveEntrySignatures: 'strict',
    },
  },
});
if (!('output' in output)) throw Error('Missing build output');
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const origin = 'http://localhost';
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html>',
      });
    const file = output.output.find(
      (entry) => entry.fileName === url.pathname.slice(1),
    );
    if (!file) return route.abort();
    return file.type === 'chunk'
      ? route.fulfill({ contentType: 'text/javascript', body: file.code })
      : route.fulfill({
          contentType: 'application/wasm',
          body: Buffer.from(file.source),
        });
  });
  await page.goto(origin);
  const entry = output.output.find(
    (file) => file.type === 'chunk' && file.isEntry,
  );
  if (!entry) throw Error('Missing import entry');

  const read = (bytes: number[]) =>
    page.evaluate(
      async ({ path, bytes }) => {
        const { readProfileFile } = await import(path);
        try {
          const table = await readProfileFile(
            new File([new Uint8Array(bytes)], 'import.xlsx'),
            'utf-8',
            'comma',
          );
          return { table };
        } catch (error) {
          return {
            error: error instanceof Error ? error.message : String(error),
          };
        }
      },
      { path: '/' + entry.fileName, bytes },
    );

  const accepted = await read(workbook());
  expect(accepted).toEqual({
    table: {
      sheet: 'Auswahl',
      header: 2,
      columns: ['contactId'],
      rows: [
        { number: 5, values: ['001'], unsafe: false },
        { number: 6, values: [''], unsafe: true },
      ],
    },
  });
  expect(await read(workbook(true))).toEqual({ error: '6' });
  expect(await read(workbook(false, true))).toHaveProperty('error');
} finally {
  await browser.close();
}

console.log(
  'P04 XLSX: text IDs, shared-formula rejection and macro rejection passed.',
);
