import { readFileSync, existsSync } from 'node:fs';
import { expect, test } from 'vitest';

type Rule = {
  owner: string;
  chapter: string;
  links?: string[];
  parts: Record<string, Record<string, [number, number]>>;
};
const data = JSON.parse(
  readFileSync('docs/ai-office/CODING06.json', 'utf8'),
) as {
  rules: Record<string, Rule>;
  topics: Record<string, string[]>;
  appendix: Record<string, string[]>;
  references: Record<string, string[]>;
  coverage: { parts: number };
  amendment: {
    parts: Record<string, string>;
    appliesTo: string[];
    practiceCases: string[];
  };
  cases: Record<string, unknown>;
  proofs: {
    partSources?: string[];
    source: string[];
    code: string[];
    test: string[];
  }[];
};

test('06 source index · rule ownership, numbered spans, cells and evidence paths', () => {
  const rules = Object.entries(data.rules);
  expect(rules).toHaveLength(109);
  expect(new Set(rules.map(([, r]) => r.chapter)).size).toBe(56);
  const spans = new Set<string>(),
    cells = new Set<string>();
  const counts: Record<string, number[]> = {};
  for (const [id, rule] of rules) {
    const tally = (counts[rule.owner] ??= [0, 0]);
    tally[0]++;
    for (const [part, items] of Object.entries(rule.parts)) {
      expect(part).toBe(
        id +
          '.' +
          String(Object.keys(rule.parts).indexOf(part) + 1).padStart(2, '0'),
      );
      tally[1]++;
      const end = new Map<string, number>();
      for (const [key, [start, stop]] of Object.entries(items)) {
        const pos = key.split('.');
        expect([1, 3]).toContain(pos.length);
        const cell = pos.slice(0, -1).join('.');
        if (cell) cells.add(part + '#' + cell);
        expect(start).toBe(end.get(cell) ?? 0);
        expect(stop).toBeGreaterThan(start);
        end.set(cell, stop);
        spans.add(part + '#' + key);
      }
    }
    for (const other of rule.links ?? [])
      expect(data.rules[other]).toBeDefined();
  }
  expect(counts).toEqual({
    Leitung: [8, 48],
    Kern: [26, 129],
    Oberfläche: [30, 210],
    Editor: [13, 72],
    Post: [11, 53],
    Privat: [8, 43],
    Vertrieb: [13, 62],
  });
  expect(cells.size).toBe(105);
  const parts = new Set(rules.flatMap(([, rule]) => Object.keys(rule.parts)));
  expect(parts.size).toBe(617);
  expect(data.coverage.parts).toBe(parts.size);
  expect(data.amendment.appliesTo).toEqual(Object.keys(data.topics));
  expect(data.amendment.practiceCases).toEqual(Object.keys(data.cases));
  expect(Object.keys(data.amendment.parts)).toEqual([
    'B01.06',
    'B01.07',
    'B01.08',
    'B01.09',
    'B01.10',
  ]);
  for (const [part, text] of Object.entries(data.amendment.parts)) {
    expect(Object.values(data.rules.B01.parts[part]).at(-1)?.[1]).toBe(
      text.length,
    );
  }
  for (const id of Object.values(data.topics).flat())
    expect(data.rules[id]).toBeDefined();
  for (const proof of data.proofs) {
    expect(
      proof.source.length + (proof.partSources?.length ?? 0),
    ).toBeGreaterThan(0);
    for (const parent of proof.partSources ?? [])
      expect(parts.has(parent)).toBe(true);
    for (const item of proof.source) expect(spans.has(item)).toBe(true);
    for (const path of [...proof.code, ...proof.test])
      expect(existsSync(path)).toBe(true);
  }
});

test('06 appendices · one primary Q location and valid rule targets', () => {
  const parts = Object.keys(data.appendix);
  expect(
    [...'ABCDE'].map((k) => parts.filter((p) => p.startsWith(k)).length),
  ).toEqual([55, 28, 35, 274, 57]);
  for (const ids of Object.values(data.appendix)) {
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids)
      if (id !== 'Leitung') expect(data.rules[id]).toBeDefined();
  }
  for (const part of Object.values(data.references).flat())
    expect(data.appendix[part]).toBeDefined();
  const questions = Object.entries(data.references).filter(([id]) =>
    id.startsWith('Q'),
  );
  expect(questions).toHaveLength(252);
  for (const [, locations] of questions)
    expect(locations.filter((p) => p.startsWith('D'))).toHaveLength(1);
});

test('06 links each practice case to a real editor template and source rules', async () => {
  const { officeBlueprints } =
    await import('../../client/pages/settings/office-blueprints.js');
  const { cases, catalog } = JSON.parse(
    readFileSync('docs/ai-office/CODING06.json', 'utf8'),
  ) as {
    cases: Record<string, { rules: string[]; workplace: string }>;
    catalog: { code: string; test: string };
  };
  expect(Object.keys(cases)).toHaveLength(9);
  for (const [id, item] of Object.entries(cases)) {
    expect(officeBlueprints.filter((b) => b.id === id)).toHaveLength(1);
    expect(item.workplace).toBeTruthy();
    for (const key of item.rules) expect(data.rules[key]).toBeDefined();
  }
  for (const path of [catalog.code, catalog.test])
    expect(existsSync(path)).toBe(true);
});

test('06 E-4 carries one scoped reassessment for each historical example', () => {
  const core = JSON.parse(
    readFileSync('docs/ai-office/CODING06-E4-CORE.json', 'utf8'),
  ) as {
    zeilen: {
      id: string;
      anforderung: string;
      grenzen: string;
      fundstellen: string[];
    }[];
  };
  const ui = JSON.parse(
    readFileSync('docs/ai-office/CODING06-E4-UI.json', 'utf8'),
  ) as {
    rows: { id: string; question: string; limits: string; code: string[] }[];
  };
  const rows = [
    ...ui.rows,
    ...core.zeilen.map((r) => ({
      id: r.id,
      question: r.anforderung,
      limits: r.grenzen,
      code: r.fundstellen,
    })),
  ];
  expect(rows.map((r) => r.id).sort()).toEqual(
    Array.from(
      { length: 18 },
      (_, i) => 'E-4.' + String(i + 3).padStart(2, '0'),
    ),
  );
  expect(new Set(rows.map((r) => r.question)).size).toBe(18);
  for (const row of rows) {
    expect(data.references[row.question]).toContain(row.id);
    expect(row.limits.trim()).toBeTruthy();
    expect(row.code.length).toBeGreaterThan(0);
    for (const path of row.code)
      expect(existsSync(path.split('#')[0])).toBe(true);
  }
});
