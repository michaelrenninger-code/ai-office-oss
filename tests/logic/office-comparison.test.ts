// @vitest-environment node
import { it, expect } from 'vitest';
import {
  affected,
  changes,
  snapshots,
} from '../../client/pages/settings/office-comparison.js';
import type { Version } from '../../client/pages/settings/office-draft.js';
const flow: Version = {
  flowId: 'a',
  revision: 1,
  definition: {
    name: 'Muster',
    profileId: 'north',
    profileName: 'Nord',
    start: 'event',
    kind: 'automation',
    goals: ['O1'],
    instructions: 'Prüfen',
    event: 'E-Mail eingegangen',
    mapping: [],
  },
};
it('isolates the profile and hashes field values independently of key order', async () => {
  const initial = await snapshots(
    'north',
    {
      'office.r14.north.2.0': { key: 'privat', a: '1' },
      'office.r14.south.1.0': { key: 'fremd' },
    },
    [flow],
  );
  expect(Object.keys(initial).sort()).toEqual(['2.0', 'flow.a']);
  expect(JSON.stringify(initial)).not.toContain('privat');
  const reordered = await snapshots(
    'north',
    { 'office.r14.north.2.0': { a: '1', key: 'privat' } },
    [flow],
  );
  expect(changes(initial, reordered)).toEqual([]);
  expect(await snapshots('south', {}, [flow])).toEqual({});
});
it('includes removed entries, new revisions and indirect dependencies', async () => {
  const base = await snapshots(
    'north',
    { 'office.r14.north.2.0': {} },
    [flow],
    1,
  );
  const now = await snapshots('north', {}, [{ ...flow, revision: 2 }], 2);
  expect(changes(now, base)).toEqual(['2.0', 'flow.a', 'schema']);
  expect(affected(flow, ['2.0'])).toBe(true);
  expect(affected(flow, ['flow.b', 'schema', '1.0'])).toBe(false);
  expect(
    affected({ ...flow, definition: { ...flow.definition, agent: 'Muster' } }, [
      '1.0',
    ]),
  ).toBe(true);
  expect(
    affected(
      {
        ...flow,
        definition: {
          ...flow.definition,
          mapping: [{ source: 'text', table: 'orders', field: 'subject' }],
        },
      },
      ['schema'],
    ),
  ).toBe(true);
});
it('T62 relates removed CRM configuration to dependent flows only', async () => {
  const initial = await snapshots(
    'north',
    { 'office.r14.north.6.1.a123456789ab': { Name: 'Kunden' } },
    [flow],
  );
  const keys = changes(await snapshots('north', {}, [flow]), initial);
  expect(keys).toEqual(['6.1.a123456789ab']);
  expect(affected(flow, keys)).toBe(false);
  expect(
    affected(
      {
        ...flow,
        definition: {
          ...flow.definition,
          mapping: [{ source: 'input.name', table: 'Kunden', field: 'Name' }],
        },
      },
      keys,
    ),
  ).toBe(true);
});
it('erkennt aktive Änderungen, Entzug und gelöschte Schreiber über mehrere Tabellen bis zum letzten Leser', async () => {
  const step = (id: string, source: string, table: string): Version => ({
    ...flow,
    flowId: id,
    definition: {
      ...flow.definition,
      goals: ['O2'],
      mapping: [{ source, table, field: 'name' }],
    },
  });
  const a = step('a', 'C.name', 'A'),
    b = step('b', 'A.name', 'B'),
    c = step('c', 'B.name', 'C');
  const current = [a, b, c, { ...a, revision: 2 }, step('d', 'X.name', 'Y')];
  const base = await snapshots('north', {}, current);
  expect(
    changes(base, await snapshots('north', {}, [...current].reverse())),
  ).toEqual([]);
  for (const items of [
    current.filter((v) => v.flowId !== 'a'),
    current.map((v) => (v === a ? { ...v, launchBlocked: true } : v)),
  ]) {
    expect(changes(await snapshots('north', {}, items), base)).toEqual([
      'flow.a',
      'flow.b',
      'flow.c',
    ]);
  }
});
it('erkennt archivierte Einträge und gesperrtes Profilwissen ohne Klartext', async () => {
  const previous = {
    'office.r14.north.1.0.aaaaaaaaaaaa': { Name: 'privat' },
    'office.r14.north.knowledge': { edition: '1' },
  };
  const next = {
    ...previous,
    'office.r14.north.archive.1.0': { aaaaaaaaaaaa: '1' },
    'office.r14.north.knowledge': { edition: '1', blocked: 'yes' },
  };
  const after = await snapshots('north', next, []);
  expect(changes(after, await snapshots('north', previous, []))).toEqual([
    '1.0.aaaaaaaaaaaa',
    'knowledge',
  ]);
  expect(JSON.stringify(after)).not.toContain('privat');
});
