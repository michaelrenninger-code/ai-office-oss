import { build } from 'vite';
import { chromium, expect } from '@playwright/test';
import { crc32, deflateRawSync } from 'node:zlib';
// In-memory stored or deflated ZIP for a synthetic workbook.
function workbook(formula: string, compressed: boolean, sourceRow = 2) {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel =
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const cell = (ref: string, value: string) =>
    '<c r="' + ref + '" t="inlineStr"><is><t>' + value + '</t></is></c>';
  const files = {
    'xl/styles.xml':
      '<styleSheet xmlns="' +
      ns +
      '"><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellXfs></styleSheet>',
    'xl/sharedStrings.xml':
      '<sst xmlns="' + ns + '" count="0" uniqueCount="0"/>',
    'xl/theme/theme1.xml':
      '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Test"><a:themeElements/></a:theme>',
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
    '_rels/.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
      rel +
      '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml':
      '<workbook xmlns="' +
      ns +
      '" xmlns:r="' +
      rel +
      '"><sheets><sheet name="Test" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
      rel +
      '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':
      '<worksheet xmlns="' +
      ns +
      '"><sheetData><row r="1">' +
      cell('A1', 'externalId') +
      cell('B1', 'name') +
      `</row><row r="${sourceRow}">` +
      cell('A' + sourceRow, '001') +
      (formula || cell('B' + sourceRow, 'Example')) +
      '</row></sheetData></worksheet>',
  };
  const entries: Buffer[] = [],
    directory: Buffer[] = [];
  let offset = 0;
  for (const [name, xml] of Object.entries(files)) {
    const original = Buffer.from(xml),
      data = compressed ? deflateRawSync(original) : original,
      header = Buffer.alloc(30),
      record = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(compressed ? 8 : 0, 8);
    header.writeUInt32LE(crc32(original), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(original.length, 22);
    header.writeUInt16LE(name.length, 26);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(20, 4);
    header.copy(record, 6, 4);
    record.writeUInt32LE(offset, 42);
    entries.push(header, Buffer.from(name), data);
    directory.push(record, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return new File(
    [new Uint8Array(Buffer.concat([...entries, ...directory, end]))],
    'test.xlsx',
  );
}

const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  build: {
    write: false,
    minify: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: 'client/pages/settings/acquisition-sources.ts',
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
      (f) => f.fileName === url.pathname.slice(1),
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
  const entry = output.output.find((f) => f.type === 'chunk' && f.isEntry)!;
  const formulas = [
    '',
    '<c r="B2"><f>1+1</f><v>2</v></c>',
    '<c r="B2" t="str"><f>"Example"</f><v>Example</v></c>',
    '<c r="B2"><f t="array" ref="B2">1+1</f><v>2</v></c>',
    '<c r="B2" t="str"><f t="shared" si="0"/><v>Cached</v></c>',
    '<c r="B2"><f>1+1</f></c>',
    '<c r="B2"><f t="shared" si="0"/><v>42</v></c>',
    '<c r="B2"><x:f xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" t="shared" si="0"/><v>42</v></c>',
  ];
  const cases = [
    ...formulas.map((cell) => ({ cell, row: 2 })),
    { cell: '<c r="B17" t="inlineStr"><is><t>@invalid</t></is></c>', row: 17 },
    { cell: '<c r="B32" t="b"><v>1</v></c>', row: 32 },
  ];
  for (const compressed of [false, true])
    for (const { cell, row } of cases) {
      const result = await page.evaluate(
        async ({ path, bytes }) => {
          const { readWorkbook } = await import(path);
          try {
            return (
              await readWorkbook(
                new File([new Uint8Array(bytes)], 'test.xlsx'),
                {
                  mandate: 'synthetic',
                  programIndustries: [],
                },
              )
            ).companies;
          } catch (e) {
            return String(e);
          }
        },
        {
          path: '/' + entry.fileName,
          bytes: Array.from(
            new Uint8Array(await workbook(cell, compressed, row).arrayBuffer()),
          ),
        },
      );
      if (cell) expect(result, cell).toBe('Error: ' + row);
      else
        expect(result).toMatchObject([{ externalId: '001', name: 'Example' }]);
    }
  console.log('XLSX', cases.length * 2, 'checks passed');
} finally {
  await browser.close();
}
