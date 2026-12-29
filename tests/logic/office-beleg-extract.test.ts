import { batchMailDocument } from '../../server/providers/crm/office-original-mail-batch.js';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import {
  inspectOrder,
  orderText,
  readWishes,
} from '../../server/providers/crm/office-beleg-extract.js';
import {
  assessPosition,
  compareThreshold,
} from '../../server/providers/crm/office-beleg-position.js';
import { calloffMailDocument } from '../../server/providers/crm/office-original-mail-calloff.js';
import { samplePdf } from './office-beleg-fixtures.js';

const pdf = 'application/pdf';
const docx =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const row = 'po 02 plant sku 12000 pcs 2027-01-03';
const priced = row + ' 19,95 1000 EUR D2';

it('rejects the entire document for empty, rotated, oversized, duplicate or untrusted pages', async () => {
  for (const [bytes, reason, page] of [
    [samplePdf(row, ['']), 'empty', 2],
    [samplePdf(row, [], 0, true), 'scan', 1],
    [samplePdf(row, [], 90), 'rotated', 1],
    [samplePdf(row, [row]), 'duplicate', 2],
    [samplePdf(row, ['Send to someone']), 'structure', 2],
    [samplePdf(row, Array<string>(20).fill(row)), 'limit', 1],
    [samplePdf(row.replace('12000', '12.000')), 'number', 1],
    [samplePdf(') Tj 3 Tr (' + row), 'structure', 1],
    [samplePdf(priced.replace('19,95', '1,000')), 'number', 1],
    [samplePdf(priced.replace('EUR', 'XYZ')), 'pricing', 1],
    [samplePdf(row).subarray(0, 200), 'invalid', 1],
    [Buffer.alloc(512001), 'limit', 1],
    [Buffer.alloc(0), 'empty', 1],
  ] as const) {
    expect(await inspectOrder(pdf, bytes)).toEqual({
      status: 'review',
      reason,
      pages: [page],
    });
  }
  expect(await inspectOrder(docx, samplePdf(row))).toMatchObject({
    reason: 'type',
  });
  expect(await inspectOrder('text/html', Buffer.from(row))).toMatchObject({
    reason: 'unsupported',
  });
  expect(readWishes(priced)).toBeUndefined();
  expect(
    readWishes(row.replace('12000 pcs', '12000\u00a0pcs')),
  ).toBeUndefined();
  expect(await orderText(pdf, samplePdf(row, ['']))).toBe('');
}, 15000);

it('inspects PNG pixels, withholds even plausible OCR, and rejects broken checksums', async () => {
  const png = execFileSync(
    'pdftoppm',
    ['-singlefile', '-r', '240', '-png', '-'],
    { input: samplePdf(row) },
  );
  expect(await inspectOrder('image/png', png)).toMatchObject({
    reason: 'scan',
    preview: expect.stringContaining('12000'),
  });
  expect(await orderText('image/png', png)).toBe('');
  expect(await inspectOrder(pdf, png)).toEqual({
    status: 'review',
    reason: 'type',
    pages: [1],
  });
  const withoutOcr = execFileSync(
    '/usr/bin/python3',
    ['-I', '-B', 'scripts/office-beleg.py', 'png'],
    { input: png, env: { PATH: '/nonexistent' } },
  );
  expect(JSON.parse(withoutOcr.toString('utf8'))).toEqual({
    status: 'review',
    reason: 'scan',
    pages: [1],
  });
  png[50] ^= 1;
  expect(await inspectOrder('image/png', png)).toMatchObject({
    reason: 'invalid',
  });
});

it('withholds both password-required PDFs and PDFs restricted by their owner', async () => {
  // Both fixtures encrypt the synthetic sample row. The owner-protected file
  // opens without a reader password but disallows text extraction.
  for (const kind of ['user', 'owner']) {
    const bytes = readFileSync(
      new URL(
        `../fixtures/office-beleg-extract-${kind}-protected.pdf`,
        import.meta.url,
      ),
    );
    expect(await inspectOrder(pdf, bytes)).toEqual({
      status: 'review',
      reason: 'protected',
      pages: [1],
    });
    expect(await orderText(pdf, bytes)).toBe('');
  }
});

it('checks DOCX package identity, XML declarations and expansion before text extraction', async () => {
  for (const [content, reason] of [
    ['<document/>', 'type'],
    ['<!DOCTYPE x><x/>', 'invalid'],
    ['x'.repeat(100000), 'limit'],
  ] as const) {
    const bytes = execFileSync(
      '/usr/bin/python3',
      [
        '-I',
        '-c',
        `import io,sys,zipfile
out=io.BytesIO()
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
 z.writestr('word/document.xml',sys.stdin.read())
sys.stdout.buffer.write(out.getvalue())`,
      ],
      { input: content },
    );
    expect(await inspectOrder(docx, bytes)).toMatchObject({
      status: 'review',
      reason,
    });
  }
  expect(
    await inspectOrder(docx, Buffer.from('d0cf11e0a1b11ae1', 'hex')),
  ).toMatchObject({ reason: 'protected' });
});

async function position(text = priced) {
  const bytes = samplePdf(text.replace(' 02 ', ' 01 '), [text]);
  const result = await inspectOrder(pdf, bytes);
  if (result.status !== 'proposal') throw Error(JSON.stringify(result));
  const proposal = result.rows[1];
  if (!proposal.terms) throw Error('missing terms');
  const file = {
    id: 'doc',
    orderId: 'order',
    version: '1',
    digest: createHash('sha256').update(bytes).digest('hex'),
  };
  const line = {
    ...proposal.wish,
    ...proposal.terms,
    orderId: 'order',
    lineId: 'line',
    revision: 4,
    cancelled: false,
  };
  const delivery = {
    source: {
      ...file,
      id: 'delivery',
      kind: 'delivery' as const,
      positionId: 'a',
    },
    lineId: 'line',
    orderId: 'order',
    quantity: 5000,
    unit: 'pcs',
    cancelled: false,
  };
  return { file, proposal, line, delivery };
}

it('keeps fields traceable and values exact per 1000, binding versions and partial receipts', async () => {
  const { file, proposal, line, delivery } = await position();
  expect(proposal.fields.price).toEqual({
    page: 2,
    line: 1,
    column: 8,
    raw: '19,95',
  });
  const check = assessPosition(file, proposal, line, [delivery]);
  expect(check).toMatchObject({
    status: 'proposal',
    quantities: { ordered: 12000, delivered: 5000, open: 7000 },
    amounts: {
      currency: 'EUR',
      scale: 2,
      total: '23940',
      delivered: '9975',
      open: '13965',
    },
  });
  if (check.status !== 'proposal') throw Error('review');
  expect(
    assessPosition({ ...file, digest: 'a'.repeat(64) }, proposal, line, []),
  ).toMatchObject({ reason: 'identity' });
  for (const [value, relation] of [
    ['239.39', 'above'],
    ['239.40', 'equal'],
    ['239.41', 'below'],
  ]) {
    expect(compareThreshold(check, { value, currency: 'EUR' })).toEqual({
      status: 'compared',
      relation,
    });
  }
  expect(
    compareThreshold(check, { value: '239.40', currency: 'USD' }),
  ).toMatchObject({ reason: 'currency' });
  expect(
    compareThreshold(check, { value: '239.405', currency: 'EUR' }),
  ).toMatchObject({ reason: 'threshold' });
  for (const other of [
    assessPosition({ ...file, version: '2' }, proposal, line, [delivery]),
    assessPosition(file, proposal, { ...line, revision: 5 }, [delivery]),
    assessPosition(file, proposal, line, []),
  ]) {
    expect(other).toMatchObject({
      status: 'proposal',
      fingerprint: expect.not.stringMatching(check.fingerprint),
    });
  }
  for (const [key, value] of Object.entries({
    unit: 'kg',
    currency: 'USD',
    price: '19.951',
    basis: 1,
    drawing: 'D3',
    quantity: 1,
    requestedDate: '2027-01-04',
    sku: 'diff',
    cancelled: true,
  })) {
    expect(
      assessPosition(file, proposal, { ...line, [key]: value }, []),
    ).toEqual({ status: 'review', reason: key });
  }
  for (const parts of [
    [delivery, delivery],
    [{ ...delivery, quantity: 12001 }],
    [{ ...delivery, unit: 'kg' }],
    [{ ...delivery, cancelled: true }],
    [{ ...delivery, lineId: 'other' }],
  ]) {
    expect(assessPosition(file, proposal, line, parts).status).toBe('review');
  }
});
it('allocates half cents once and retains totals beyond safe JS integers', async () => {
  const small = await position(
    priced.replace('19,95', '0.0050').replace(' 1000 ', ' 1 '),
  );
  expect(
    assessPosition(small.file, small.proposal, small.line, [
      { ...small.delivery, quantity: 1 },
    ]),
  ).toMatchObject({ amounts: { total: '6000', delivered: '1', open: '5999' } });
  const large = await position(
    priced.replace('19,95', '99999999999999.99').replace(' 1000 ', ' 1 '),
  );
  expect(
    assessPosition(large.file, large.proposal, large.line, []),
  ).toMatchObject({ amounts: { total: String(9999999999999999n * 12000n) } });
});

it('checks document links and zero-decimal currencies without implicit conversion', async () => {
  const { file, proposal, line } = await position(priced.replace('EUR', 'JPY'));
  const related = (['offer', 'confirmation', 'invoice', 'credit'] as const).map(
    (kind) => ({
      ...file,
      kind,
      id: kind,
      lineId: line.lineId,
      positionId: '1',
    }),
  );
  expect(assessPosition(file, proposal, line, [], related)).toMatchObject({
    status: 'proposal',
    sources: related,
    amounts: { currency: 'JPY', total: '239', scale: 0 },
  });
  for (const changed of [
    { orderId: 'other' },
    { lineId: 'other' },
    { version: '' },
  ]) {
    expect(
      assessPosition(file, proposal, line, [], [{ ...related[0], ...changed }]),
    ).toMatchObject({ reason: 'reference' });
  }
});

function wordFile(body: string, extra: Record<string, string> = {}) {
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const parts = {
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      ('word/styles.xml' in extra
        ? '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        : '') +
      '</Types>',
    '_rels/.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="main" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
    'word/document.xml':
      '<w:document xmlns:w="' +
      word +
      '"><w:body>' +
      body +
      '</w:body></w:document>',
    ...('word/styles.xml' in extra
      ? {
          'word/_rels/document.xml.rels':
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            '<Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
            '</Relationships>',
        }
      : {}),
    ...extra,
  };
  return execFileSync(
    '/usr/bin/python3',
    [
      '-I',
      '-c',
      `import io,json,sys,zipfile
out=io.BytesIO()
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
 for name,text in json.load(sys.stdin).items(): z.writestr(name,text)
sys.stdout.buffer.write(out.getvalue())`,
    ],
    { input: JSON.stringify(parts) },
  );
}

function wordTable(text: string) {
  const values = text.split(' ');
  return (
    '<w:tbl><w:tblPr/><w:tblGrid>' +
    '<w:gridCol w:w="1000"/>'.repeat(values.length) +
    '</w:tblGrid><w:tr>' +
    values
      .map(
        (value) =>
          '<w:tc><w:p><w:r><w:t>' + value + '</w:t></w:r></w:p></w:tc>',
      )
      .join('') +
    '</w:tr></w:tbl>'
  );
}
const pageBreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

it('withholds extracted text with directional controls before any document consumer can use it', async () => {
  const first = wordTable(row.replace(' 02 ', ' 01 '));
  const second = wordTable(row.replace('12000', '&#x202E;12000&#x202C;'));
  const bytes = wordFile(first + pageBreak + second);
  expect(await orderText(docx, bytes)).toBe('');
  expect(await inspectOrder(docx, bytes)).toEqual({
    status: 'review',
    reason: 'structure',
    pages: [2],
  });
});

it('requires nonempty text in every explicit DOCX section', async () => {
  const bytes = wordFile(wordTable(row) + pageBreak);
  expect(await inspectOrder(docx, bytes)).toEqual({
    status: 'review',
    reason: 'empty',
    pages: [2],
  });
  expect(await orderText(docx, bytes)).toBe('');
});

it('reads literal DOCX cells across explicit sections and retains the token in every field', async () => {
  const bytes = wordFile(
    wordTable(priced.replace(' 02 ', ' 01 ')) + pageBreak + wordTable(priced),
  );
  const result = await inspectOrder(docx, bytes);
  if (result.status !== 'proposal') throw Error(JSON.stringify(result));
  expect(result.pagination).toBe('sections');
  expect(result.rows.map((r) => r.wish.lineNumber)).toEqual(['01', '02']);
  expect(result.rows[1].digest).toBe(
    createHash('sha256').update(bytes).digest('hex'),
  );
  expect(Object.values(result.rows[1].fields)).toEqual(
    priced
      .split(' ')
      .map((raw, i) => ({ page: 2, line: 1, column: i + 1, raw })),
  );
});

it('withholds DOCX hidden styles, merged cells, misplaced breaks, and excess sections', async () => {
  const table = wordTable(row);
  const hiddenStyles =
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:docDefaults><w:rPrDefault><w:rPr><w:webHidden/></w:rPr></w:rPrDefault></w:docDefaults>' +
    '</w:styles>';
  const cases = [
    [wordFile(table, { 'word/styles.xml': hiddenStyles }), 'unsupported'],
    [
      wordFile(
        table.replace(
          '<w:tc>',
          '<w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr>',
        ),
      ),
      'unsupported',
    ],
    [
      wordFile(
        table.replace('<w:t>po</w:t>', '<w:t>po</w:t><w:br w:type="page"/>'),
      ),
      'structure',
    ],
    [
      wordFile(
        Array.from({ length: 21 }, (_, i) =>
          wordTable(
            row.replace(' 02 ', ' ' + String(i + 1).padStart(2, '0') + ' '),
          ),
        ).join(pageBreak),
      ),
      'limit',
    ],
  ] as const;
  for (const [bytes, reason] of cases)
    expect(await inspectOrder(docx, bytes)).toMatchObject({
      status: 'review',
      reason,
    });
});

it('withholds a PDF when geometric and content order disagree and keeps the original page coordinate', async () => {
  const reordered = samplePdf(
    row + ') Tj 1 0 0 1 12 82 Tm (' + row.replace(' 02 ', ' 01 '),
  );
  expect(await inspectOrder(pdf, reordered)).toEqual({
    status: 'review',
    reason: 'structure',
    pages: [1],
  });
  const result = await inspectOrder(
    pdf,
    samplePdf(row.replace(' 02 ', ' 01 '), [row]),
  );
  expect(result).toMatchObject({
    status: 'proposal',
    pagination: 'pages',
    rows: [
      {
        fields: {
          requestedDate: { page: 1, line: 1, column: 7, raw: '2027-01-03' },
        },
      },
      {
        fields: {
          requestedDate: { page: 2, line: 1, column: 7, raw: '2027-01-03' },
        },
      },
    ],
  });
});

it('rejects duplicate or excessive credits without changing the open physical quantity', async () => {
  const { file, proposal, line, delivery } = await position();
  const credit = {
    orderId: line.orderId,
    lineId: line.lineId,
    kind: 'credit' as const,
    id: 'credit-note',
    version: 'v1',
    digest: 'c'.repeat(64),
    positionId: '02',
    credit: { currency: 'EUR', minor: '2500' },
  };
  expect(
    assessPosition(file, proposal, line, [delivery], [credit]),
  ).toMatchObject({
    quantities: { delivered: 5000, open: 7000 },
    amounts: { delivered: '9975', credited: '2500', netDelivered: '7475' },
  });
  for (const bad of [
    [{ ...credit, credit: { currency: 'USD', minor: '2500' } }],
    [{ ...credit, credit: { currency: 'EUR', minor: '9976' } }],
    [credit, { ...credit, id: 'credit-copy', positionId: '03' }],
  ])
    expect(assessPosition(file, proposal, line, [delivery], bad)).toMatchObject(
      {
        status: 'review',
        reason: 'credit',
      },
    );
});

function wordRows(...lines: string[]) {
  return wordTable(lines[0]).replace(
    '</w:tbl>',
    lines
      .slice(1)
      .map((text) => wordTable(text).match(/<w:tr>.*<\/w:tr>/u)![0])
      .join('') + '</w:tbl>',
  );
}
function wordLines(...lines: string[]) {
  return lines
    .map((text) => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>')
    .join('');
}
it('retains three-cell certificate coordinates and four-cell delivery rows without broadening the purchase order schema', async () => {
  const head = wordLines(
    'Pruefzeugnis: Z4',
    'Bestellnummer: purchase-6137',
    'Fassung: v1',
  );
  const cert = wordFile(
    head +
      wordRows('Position Artikel Charge', '002 A9 C3') +
      pageBreak +
      wordRows('Position Artikel Charge', '003 A9 C30'),
  );
  const text = await orderText(docx, cert);
  expect(text.split('\f')).toEqual([
    'Pruefzeugnis: Z4\nBestellnummer: purchase-6137\nFassung: v1\nPosition Artikel Charge\n002 A9 C3',
    'Position Artikel Charge\n003 A9 C30',
  ]);
  expect(
    batchMailDocument(text.split('\f'), 'Nord', 'cert1', 'docx')?.documents[0]
      .rows,
  ).toMatchObject([
    {
      position: 2,
      article: 'A9',
      batch: 'C3',
      location: 'Abschnitt 1, Zeile 5',
      reference: 'cert1#p1l5',
    },
    {
      position: 3,
      article: 'A9',
      batch: 'C30',
      location: 'Abschnitt 2, Zeile 2',
      reference: 'cert1#p2l2',
    },
  ]);
  expect((await inspectOrder(docx, cert)).status).toBe('review');
  const delivery = wordFile(
    wordLines(
      'Bestellnummer: purchase-6137',
      'Belegart: Lieferung',
      'Positionen:',
    ) + wordRows('02 12,5 t 2026-05-01', '03 100 kg 2026-05-02'),
  );
  const delivered = await orderText(docx, delivery);
  expect(
    calloffMailDocument(delivered, 'Nord', {
      id: 'L11',
      version: '1',
      received: '2026-05-03T10:00:00Z',
    }),
  ).toMatchObject({
    status: 'ready',
    fields: {
      documents: [{ original: '02 12.5 t 2026-05-01\n03 100 kg 2026-05-02' }],
    },
  });
  for (const rows of [
    wordRows('Position Artikel Charge', '002 A9 C3', '003 A9'),
    wordRows('Position Menge Charge', '002 A9 C3'),
    wordRows('02 12 t 2026-05-01'),
  ])
    expect(await orderText(docx, wordFile(head + rows))).toBe('');
});
