import { expect, it } from 'vitest';
import type { Catalog, Profile } from '../../client/c-contract.js';
import { readProfileFile } from '../../client/c-import-source.js';
import {
  importChanges,
  importTargets,
  mapImportColumns,
  reviewImport,
} from '../../client/c-import.js';

const directory: Catalog = {
  profiles: [],
  scopes: [{ id: 'm1', name: 'Synthetisch' }],
  accounts: [],
  companies: [
    { id: 'firm-a', scope: 'm1', name: 'Gleicher Name' },
    { id: 'firm-b', scope: 'm1', name: 'Gleicher Name' },
    { id: 'firm-c', scope: 'm2', name: 'Gleicher Name' },
  ],
  contacts: [
    {
      id: 'person-a',
      email: 'shared@example.test',
      companyId: 'firm-a',
      scope: 'm1',
      name: 'Gleicher Kontakt',
    },
    {
      id: 'person-b',
      email: 'shared@example.test',
      companyId: 'firm-b',
      scope: 'm1',
      name: 'Gleicher Kontakt',
    },
    {
      id: 'person-c',
      email: 'alone@example.test',
      companyId: 'firm-a',
      scope: 'm1',
      name: 'Weitere Person',
    },
  ],
};

const profile: Profile = {
  id: 'profile-a',
  scope: 'm1',
  revision: 1,
  name: 'Kunde A',
  icon: '',
  color: '',
  labels: [],
  companies: [],
  contacts: [],
  accounts: ['unaffected'],
  domains: [],
  excluded: ['blocked.example.test'],
  draft: true,
};

it('P04 reviews duplicates, invalid rows, exact IDs, collisions and blocked scope without granting or modifying shared records', async () => {
  const csv = [
    'companyId;contactId;email;domain',
    'firm-a;person-a;shared@example.test;',
    'firm-a;person-a;SHARED@example.test;',
    'firm-b;person-a;;',
    'firm-c;;;',
    ';;shared@example.test;',
    ';;invalid-address;',
    ';;alone@example.test;new.example.test',
    ';;;BLOCKED.EXAMPLE.TEST',
    ';;;=-3',
    'Gleicher Name;;;',
    'firm-a;person-c;;',
  ].join('\r\n');
  const table = await readProfileFile(
    new File([csv], 'p04.csv'),
    'utf-8',
    'semicolon',
  );
  const mapping = mapImportColumns(table.columns);
  const review = reviewImport(table, mapping, profile, directory);
  expect(review.map(({ status, issue }) => [status, issue])).toEqual([
    ['new', 'available'],
    ['existing', 'duplicate'],
    ['conflict', 'incompatible'],
    ['blocked', 'unavailable'],
    ['conflict', 'ambiguous'],
    ['invalid', 'values'],
    ['new', 'available'],
    ['blocked', 'excluded'],
    ['invalid', 'unsafe'],
    ['blocked', 'unavailable'],
    ['existing', 'duplicate'],
  ]);
  const changes = importChanges(review, new Set([2, 3, 4, 8, 9, 12]), profile);
  expect(changes).toEqual({
    companies: ['firm-a'],
    contacts: ['person-a', 'person-c'],
    domains: ['new.example.test'],
  });
  const result = { ...profile, ...changes };
  expect(result.accounts).toEqual(['unaffected']);
  expect(profile.contacts).toEqual([]);
  expect(directory.contacts).toHaveLength(3);
  const replay = reviewImport(table, mapping, result, directory);
  expect(importChanges(replay, new Set([2, 8]), result)).toEqual({});
  const other = { ...profile, id: 'profile-b', contacts: ['person-b'] };
  expect(reviewImport(table, mapping, other, directory)[0].status).toBe('new');
});

it('P04 keeps an explicitly selected firm when the earlier row was not selected', async () => {
  const file = new File(
    ['companyId,contactId\nfirm-a,person-a\nfirm-a,person-c'],
    'subset.csv',
  );
  const table = await readProfileFile(file, 'utf-8', 'comma');
  const review = reviewImport(
    table,
    mapImportColumns(table.columns),
    profile,
    directory,
  );
  expect(importChanges(review, new Set([3]), profile)).toEqual({
    companies: ['firm-a'],
    contacts: ['person-c'],
  });
});

it('P04 verifies a CSV encoding and keeps physical line numbers and custom headers', async () => {
  const file = new File(
    [
      new Uint8Array([
        ...new TextEncoder().encode(
          '\r\n"Kontakt, Kennung";"Text"\r\n"person-a";"Begr',
        ),
        252,
        ...new TextEncoder().encode('ndung\nzweite Zeile"\r\n"person-b";"ok"'),
      ]),
    ],
    'encoding.csv',
  );
  await expect(readProfileFile(file, 'utf-8', 'semicolon')).rejects.toThrow();
  const table = await readProfileFile(file, 'windows-1252', 'semicolon');
  expect(table.header).toBe(2);
  expect(table.columns).toEqual(['Kontakt, Kennung', 'Text']);
  expect(table.rows.map(({ number }) => number)).toEqual([3, 5]);
  expect(table.rows[0].values[1]).toBe('Begründung\nzweite Zeile');
  expect(mapImportColumns(table.columns)).toEqual({});
  expect(
    reviewImport(table, { contactId: 0 }, profile, directory).map(
      ({ status }) => status,
    ),
  ).toEqual(['new', 'new']);
  const revoked = { ...directory, scopes: [], companies: [], contacts: [] };
  expect(
    reviewImport(table, { contactId: 0 }, profile, revoked).map(
      ({ status, matches }) => [status, matches],
    ),
  ).toEqual([
    ['blocked', undefined],
    ['blocked', undefined],
  ]);
});
it('P05 infers only unambiguous reference headers and keeps mixed targets selectable', async () => {
  const source = await readProfileFile(
    new File(
      [
        'Firmen-ID;Kontakt ID;E-Mail-Adresse;Domäne\nfirm-a;person-c;alone@example.test;example.test',
      ],
      'Privat.csv',
    ),
    'utf-8',
    'semicolon',
  );
  const map = mapImportColumns(source.columns);
  expect(map).toEqual({ companyId: 0, contactId: 1, email: 2, domain: 3 });
  expect(importTargets(map, profile, directory)).toEqual([
    'companies',
    'contacts',
    'domains',
    'combined',
  ]);
  expect(
    reviewImport(source, map, profile, directory, new Map(), 'contacts')[0]
      .changes,
  ).toEqual({ contacts: ['person-c'] });
  expect(importTargets(map, profile, { ...directory, scopes: [] })).toEqual([]);
  expect(
    mapImportColumns([
      'Firma',
      'Kundennummer',
      'Kontakt',
      'Adresse',
      'Privat',
      'Telefon',
    ]),
  ).toEqual({});
  expect(
    mapImportColumns([
      'email',
      'E-Mail',
      'Contact ID',
      'Kontakt-ID',
      'companyId',
      'Firma-ID',
      'Domain',
      'Domäne',
    ]),
  ).toEqual({});
});

it.each(['le', 'be'] as const)(
  'reads BOM-marked UTF-16%s lists and rejects truncated cells',
  async (order) => {
    const lines = 'Key\tName\tEmail\r\n1\tMüller\tperson@example.test';
    const little = order === 'le';
    const bytes = Uint8Array.from([
      ...(little ? [0xff, 0xfe] : [0xfe, 0xff]),
      ...Array.from(lines).flatMap((character) => {
        const code = character.charCodeAt(0);
        return little ? [code & 255, code >> 8] : [code >> 8, code & 255];
      }),
    ]);
    const file = (value: Uint8Array<ArrayBuffer>) =>
      new File([value], 'Kontakte.tsv');
    const table = await readProfileFile(file(bytes), 'utf-8', 'tab');
    expect(table.columns).toEqual(['Key', 'Name', 'Email']);
    expect(table.rows).toEqual([
      expect.objectContaining({
        number: 2,
        values: ['1', 'Müller', 'person@example.test'],
      }),
    ]);
    await expect(
      readProfileFile(file(bytes.slice(0, -1)), 'utf-8', 'tab'),
    ).rejects.toThrow();
  },
);
