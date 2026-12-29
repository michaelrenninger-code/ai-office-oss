import { describe, expect, it } from 'vitest';
import { matchReportSource } from '../../server/providers/crm/office-report-source.js';

const key = 'QA-702';
const report = (serial: string, id = 'R-8') =>
  `Prüfbericht ${id}\nSeriennummer: ${serial}\nSynthetische Messung: 5.20\n`;
const file = (id: string, content: string, name = `${id}.txt`) => ({
  id,
  name,
  content,
});
const source = (serial = key, attachments = [file('report-1', report(key))]) =>
  JSON.stringify({ kind: 'serial-report', serial, attachments });

describe('E09.06 isolated serial report matching', () => {
  it('returns the original matching report verbatim including Unicode, escaped quotes, BOM and CRLF', () => {
    const full =
      '\ufeffPrüfbericht R-8\r\nSeriennummer: QA-702\r\n  Prüfwert: „Größe“ und "id": 5.20 🧪\r\n\r\n';
    expect(
      matchReportSource(
        source(key, [
          file('wrong', report('QA-720')),
          file('right', full, 'Prüfbericht 8.TXT'),
        ]),
      ),
    ).toEqual({ text: full, matches: 1 });
  });

  it('uses the exact case-sensitive serial line and counts all distinct matching attachments', () => {
    const unrelated = [
      file('a', report('QA-7020', 'QA-702'), 'QA-702.txt'),
      file('b', report('P-QA-702') + 'Notiz: Seriennummer: QA-702\n'),
      file('c', report('qa-702')),
    ];
    expect(matchReportSource(source(key, unrelated))).toEqual({
      text: key,
      matches: 0,
    });
    expect(matchReportSource(source(key, []))).toEqual({
      text: key,
      matches: 0,
    });
    const matches = ['one', 'two', 'three'].map((id) =>
      file(id, report(key), 'Beleg.txt'),
    );
    expect(matchReportSource(source(key, [...unrelated, ...matches]))).toEqual({
      text: key,
      matches: 3,
    });
  });

  it('accepts distinct serial and report IDs rather than relying on fixture names', () => {
    const candidate = 'Prüfbericht 8.A-21\nSeriennummer: AB_27.3\n';
    expect(
      matchReportSource(
        source('AB_27.3', [
          file('fixture:other', candidate, 'Anderer Beleg.txt'),
        ]),
      ),
    ).toEqual({ text: candidate, matches: 1 });
  });

  it.each([
    ['missing serial line', 'Prüfbericht R-8\nHinweis: QA-702'],
    ['two identical serial lines', report(key) + `Seriennummer: ${key}`],
    ['alternative serial line', report(key) + ' Seriennummer : QA-703'],
    ['connected reports', report(key) + 'Prüfbericht R-15\nAndere Messung'],
    [
      'partial serial record',
      'Prüfbericht R-8\nSeriennummer: QA-702 und QA-703',
    ],
    ['malformed heading', 'Ergebnis R-8\nSeriennummer: QA-702'],
    ['header later in the document', 'Notiz\n' + report(key)],
    ['non-text control', report(key) + '\0'],
    ['invalid UTF-8 replacement', report(key) + '\ufffd'],
    ['lone UTF-16 surrogate', report(key) + '\ud800'],
    ['foreign line ending', report(key).replaceAll('\n', '\r')],
  ])(
    'rejects the whole source when a second attachment has %s',
    (_name, content) => {
      expect(
        matchReportSource(
          source(key, [file('good', report(key)), file('bad', content)]),
        ),
      ).toBeUndefined();
    },
  );

  it('rejects attachments from unsupported formats, paths or nonunique IDs', () => {
    for (const name of [
      'report.pdf',
      'report.txt.pdf',
      '../report.txt',
      'nested\\report.txt',
      'https://local.test/report.txt',
    ]) {
      expect(
        matchReportSource(source(key, [file('first', report(key), name)])),
      ).toBeUndefined();
    }
    expect(
      matchReportSource(
        source(key, [
          file('same', report(key)),
          file('same', report('QA-703')),
        ]),
      ),
    ).toBeUndefined();
  });

  it('uses a strict JSON shape including the uncollapsed source keys', () => {
    const valid = source();
    for (const invalid of [
      '',
      'not json',
      'null',
      '[]',
      '{}',
      valid.replace('serial-report', 'wrong-kind'),
      valid.replace('"serial"', '"oldSerial"'),
      valid.replace('"content"', '"contentPath"'),
      valid.replace('"serial":', '"extra":true,"serial":'),
      valid.replace('"serial":', '"\\u0073erial":"QA-703","serial":'),
      valid.replace('"id":', '"id":"first","id":'),
      valid.replace('"name":', '"name":"also.txt","name":'),
      source('QA-702 '),
    ]) {
      expect(matchReportSource(invalid)).toBeUndefined();
    }
  });

  it('enforces the complete source length, including metadata and JSON escapes', () => {
    const valid = source();
    const limit = valid.padEnd(4000, ' ');
    expect(matchReportSource(limit)).toEqual({ text: report(key), matches: 1 });
    expect(matchReportSource(limit + ' ')).toBeUndefined();
    expect(
      matchReportSource(
        source(key, [file('long', report(key) + '\n'.repeat(2100))]),
      ),
    ).toBeUndefined();
  });
});
