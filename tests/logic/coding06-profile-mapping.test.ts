import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { profile } from '../../server/providers/crm/c-profile.js';
import { buildCoding06ProfileMapping } from './helpers/coding06-profile-mapping.js';

let report: ReturnType<typeof buildCoding06ProfileMapping>;
beforeAll(() => {
  report = buildCoding06ProfileMapping();
}, 20_000);

describe('Coding 06 E-1 profile evidence', () => {
  it('covers the assigned appendix entries with distinct, traced facets', () => {
    expect(report.rows.map(({ id }) => id)).toEqual([
      'E-1.04',
      'E-1.05',
      'E-1.06',
      'E-1.07',
      'E-1.09',
      'E-1.10',
      'E-1.11',
    ]);
    expect(report.rows.find(({ id }) => id === 'E-1.06')?.references).toEqual([
      'K13',
    ]);
    const facets = report.rows.flatMap(({ facets }) => facets);
    expect(new Set(facets.map(({ id }) => id)).size).toBe(facets.length);
    expect(
      facets.filter(({ status }) => status === 'open').map(({ id }) => id),
    ).toEqual(['amendment-structural-fields', 'profile-wide-undo']);
    for (const facet of facets) {
      expect(facet.statement).toBeTruthy();
      expect(facet.evidence.length).toBeGreaterThan(0);
      if (facet.status === 'open') expect(facet.reason).toBeTruthy();
    }
  });

  it('points to readable source at recorded positions and concrete schema paths', () => {
    const byFile = new Map<string, string[]>();
    const evidence = [
      ...report.rows.flatMap(({ facets }) =>
        facets.flatMap((facet) => facet.evidence),
      ),
      ...report.fieldTypes.flatMap((type) => type.evidence),
    ];
    expect(new Set(evidence.map(({ kind }) => kind))).toEqual(
      new Set(['schema', 'source', 'ui', 'contract']),
    );
    for (const witness of evidence) {
      let lines = byFile.get(witness.file);
      if (!lines) {
        lines = readFileSync(
          new URL(`../../${witness.file}`, import.meta.url),
          'utf8',
        ).split('\n');
        byFile.set(witness.file, lines);
      }
      if (witness.kind === 'source') {
        for (const { line, column } of witness.locations) {
          expect(
            lines[line - 1].slice(
              column - 1,
              column - 1 + witness.anchor.length,
            ),
          ).toBe(witness.anchor);
        }
      } else if (witness.kind === 'ui') {
        expect(lines[witness.line - 1].slice(witness.column - 1)).toMatch(
          /^</u,
        );
        expect(witness.path).toBeTruthy();
        expect(witness.expression).toBeTruthy();
      } else if (witness.kind === 'contract') {
        expect(lines[witness.line - 1]).toContain(witness.member);
      } else {
        expect(witness.root).toMatch(/\.ts#\w+$/u);
        expect(witness.path).toMatch(/^\$/u);
        expect(witness.definitions.length).toBeGreaterThan(0);
      }
    }
  });

  it('keeps the existing local design, binding and native model distinct', () => {
    const facets = report.rows.flatMap(({ facets }) => facets);
    function anchors(id: string) {
      return facets
        .find((facet) => facet.id === id)
        ?.evidence.flatMap((witness) =>
          witness.kind === 'source'
            ? [witness.anchor]
            : witness.kind === 'schema'
              ? [witness.path]
              : [],
        );
    }
    expect(anchors('local-state')).toContain('$.localDesign');
    expect(anchors('local-write')).toContain('localDesign: config,');
    expect(anchors('local-write')).not.toContain('.set(binding)');
    expect(anchors('bound-config')).toEqual(
      expect.arrayContaining([
        "'officeProfileBindings.config',",
        "'officeProfileData.model',",
        '$.tables',
        '.set(binding)',
      ]),
    );
    expect(anchors('amendment-local-basis')).toContain(
      'config: JSON.stringify(current),',
    );
    expect(anchors('amendment-omission')).toContain(
      'if (patch.subtitle !== undefined) next.subtitle = patch.subtitle;',
    );
    expect(anchors('amendment-clear-subtitle')).toContain(
      'subtitle: profile.shape.subtitle,',
    );
  });

  it('distinguishes an empty manual subtitle from omission and a required name', () => {
    const display = profile.pick({ name: true, subtitle: true });
    expect(display.parse({ name: 'Synthetisches Profil' })).toEqual({
      name: 'Synthetisches Profil',
    });
    expect(
      display.parse({ name: 'Synthetisches Profil', subtitle: '' }),
    ).toEqual({ name: 'Synthetisches Profil', subtitle: '' });
    expect(display.safeParse({ name: ' ', subtitle: '' }).success).toBe(false);
  });

  it('reports the complete localized planner field-type vocabulary', () => {
    expect(
      report.fieldTypes.map(({ id, labels }) => [
        id,
        labels.de,
        labels.en,
        labels.zh,
      ]),
    ).toEqual([
      ['Text', 'Text', 'Text', '文本'],
      ['Datum', 'Datum', 'Date', '日期'],
      ['Zahl', 'Zahl', 'Number', '数字'],
      ['Dezimalzahl', 'Dezimalzahl', 'Decimal', '小数'],
      ['Ja/Nein', 'Ja/Nein', 'Yes/No', '是/否'],
      ['Datum und Uhrzeit', 'Datum und Uhrzeit', 'Date and time', '日期和时间'],
      ['Ganzzahl', 'Ganzzahl', 'Integer', '整数'],
      ['Betrag', 'Betrag', 'Amount', '金额'],
      ['E-Mail', 'E-Mail', 'Email', '电子邮件'],
      ['Währung', 'Währung', 'Currency', '货币'],
      ['Beziehung', 'Beziehung', 'Relation', '关联'],
      ['Auswahlliste', 'Auswahlliste', 'Single select', '单选'],
      ['Mehrfachauswahl', 'Mehrfachauswahl', 'Multi-select', '多选'],
    ]);
  });
});
