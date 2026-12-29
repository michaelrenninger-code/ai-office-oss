// @vitest-environment node
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';

const cli = fileURLToPath(
  new URL('../../scripts/demometal/reconcile-contact-ids.mjs', import.meta.url),
);
const selected = 'a'.repeat(64);
const other = 'b'.repeat(64);
const marker = 'fixture-private-name-and-email@example.invalid';
const dirs: string[] = [];
const id = (n: number) => 'K-' + String(n).padStart(4, '0');

afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function fixture(
  people: Array<[string, string, string?]>,
  native: {
    contacts: Array<[string, string, number | null]>;
    links: Array<[string, string, string, string]>;
    sourceCompanies?: string[];
  },
) {
  const dir = mkdtempSync(join(tmpdir(), 'demometal-id-test-'));
  dirs.push(dir);
  const crm = join(dir, 'private-source.json');
  const dbPath = join(dir, 'private-native.sqlite');
  const companyIds = native.sourceCompanies ?? ['F-0001', 'F-0002'];
  writeFileSync(
    crm,
    JSON.stringify([
      {
        name: 'FIRMEN',
        rows: companyIds.map((sourceId, index) => [
          index + 2,
          sourceId,
          [sourceId, marker],
        ]),
      },
      {
        name: 'KONTAKTE',
        rows: people.map(([sourceId, company, status], index) => {
          const values = Array<unknown>(31).fill(null);
          [values[0], values[1], values[2], values[13]] = [
            sourceId,
            company,
            marker,
            status,
          ];
          return [index + 2, sourceId, values];
        }),
      },
    ]),
  );
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE office_acq_mandates(id TEXT PRIMARY KEY, slug TEXT);
      CREATE TABLE office_acq_members(mandate_id TEXT, external_id TEXT, company_id TEXT);
      CREATE TABLE office_acq_people(mandate_id TEXT, external_id TEXT, company_id TEXT, contact_id TEXT);
      CREATE TABLE crm_companies(id TEXT PRIMARY KEY);
      CREATE TABLE crm_contacts(id TEXT PRIMARY KEY, company_id TEXT, employed INTEGER, name TEXT);
    `);
    const mandate = db.prepare('INSERT INTO office_acq_mandates VALUES (?, ?)');
    mandate.run(selected, 'demometal');
    mandate.run(other, 'demometal');
    const company = db.prepare('INSERT INTO crm_companies VALUES (?)');
    for (const cid of ['company-1', 'company-2', 'foreign-company'])
      company.run(cid);
    const member = db.prepare(
      'INSERT INTO office_acq_members VALUES (?, ?, ?)',
    );
    member.run(selected, 'F-0001', 'company-1');
    member.run(selected, 'F-0002', 'company-2');
    member.run(other, 'F-0001', 'foreign-company');
    const link = db.prepare(
      'INSERT INTO office_acq_people VALUES (?, ?, ?, ?)',
    );
    for (const row of native.links) link.run(...row);
    const contact = db.prepare('INSERT INTO crm_contacts VALUES (?, ?, ?, ?)');
    for (const row of native.contacts) contact.run(...row, marker);
  } finally {
    db.close();
  }
  return { dir, crm, dbPath };
}

function check(
  { crm, dbPath }: ReturnType<typeof fixture>,
  { synthetic = true, mandate = selected } = {},
) {
  const output = spawnSync(
    process.execPath,
    [
      cli,
      '--prepared-crm',
      crm,
      '--detached-sqlite',
      dbPath,
      '--mandate-id',
      mandate,
      ...(synthetic ? ['--synthetic'] : []),
    ],
    { encoding: 'utf8' },
  );
  expect(output.error).toBeUndefined();
  expect(output.stdout + output.stderr).not.toContain(marker);
  expect(output.stdout + output.stderr).not.toContain(dbPath);
  expect(output.stdout + output.stderr).not.toContain(crm);
  expect(output.stdout).not.toMatch(/K-\d{4}|native-person|a{64}|b{64}/u);
  return { exit: output.status, report: JSON.parse(output.stdout) };
}

test('rejects a duplicated company source ID as an unverified relationship', () => {
  const files = fixture([[id(1), 'F-0001']], {
    contacts: [['native-person', 'company-1', 1]],
    links: [[selected, id(1), 'company-1', 'native-person']],
    sourceCompanies: ['F-0001', 'F-0001'],
  });
  const result = check(files);
  expect(result.exit).toBe(2);
  expect(result.report.source).toMatchObject({
    duplicateSourceCompanyIds: 1,
    exactlyLinked: 0,
    unverifiedSourceCompany: 1,
  });
});

test('distinguishes missing, duplicate, dangling and foreign mappings without leaking identifiers', () => {
  const files = fixture(
    [
      [id(1), 'F-0001'],
      [id(1), 'F-0001'],
      [id(2), 'F-0001'],
      [id(3), 'F-0001'],
      [id(4), 'F-0001'],
      [id(5), 'F-0001'],
      [id(6), 'F-9999'],
      [id(7), 'F-0001'],
      [id(8), 'F-0001'],
      ['', 'F-0001'],
    ],
    {
      contacts: [
        ['native-3a', 'company-1', 1],
        ['native-3b', 'company-1', 1],
        ['native-5', 'company-2', 1],
        ['native-6', 'company-1', 1],
        ['native-78', 'company-1', 1],
        ['native-other', 'foreign-company', 1],
        ['native-firm-extra', 'company-1', 1],
        ['native-unscoped', 'foreign-company', 1],
        ['native-newly-mapped', 'company-1', 1],
      ],
      links: [
        [other, id(2), 'foreign-company', 'native-other'],
        [selected, id(3), 'company-1', 'native-3a'],
        [selected, id(3), 'company-1', 'native-3b'],
        [selected, id(4), 'company-1', 'missing-native-contact'],
        [selected, id(5), 'company-2', 'native-5'],
        [selected, id(6), 'company-1', 'native-6'],
        [selected, id(7), 'company-1', 'native-78'],
        [selected, id(8), 'company-1', 'native-78'],
        [selected, id(900), 'company-1', 'native-newly-mapped'],
      ],
    },
  );
  const { exit, report } = check(files);
  expect(exit).toBe(2);
  expect(report).toMatchObject({
    status: 'incomplete',
    mandate: { slug: 'demometal', sameSlugOtherMandates: 1 },
    source: {
      rows: 10,
      exactlyLinked: 0,
      duplicateSourceIds: 1,
      invalidPersonIds: 1,
      missingSelectedMandateLink: 1,
      missingButLinkedInOtherMandates: 1,
      ambiguousLink: 3,
      missingNativeContact: 1,
      originalCompanyMismatch: 1,
      unverifiedSourceCompany: 1,
    },
    native: {
      linkedOnlyInOtherMandates: 1,
      unmappedInSelectedMandateCompanies: 1,
      unmappedOutsideSelectedMandateCompanies: 1,
      selectedMandateLinksOutsideV15: 1,
      danglingSelectedMandateLinks: 1,
      duplicateSelectedMandateExternalIds: 1,
      repeatedSelectedMandateNativeIds: 1,
    },
  });
});

test('reports the synthetic 699/698 difference and verifies both inputs are unchanged', () => {
  const rows = Array.from({ length: 698 }, (_, index) => index + 1);
  const files = fixture(
    rows.map((num) => [id(num), 'F-0001', num <= 2 ? 'Historisch' : undefined]),
    {
      contacts: [
        ...rows.map((num): [string, string, number] => [
          'native-person-' + num,
          num === 2 ? 'company-2' : 'company-1',
          num === 1 ? 0 : 1,
        ]),
        ['native-extra', 'company-1', 1],
      ],
      links: rows.map((num) => [
        selected,
        id(num),
        'company-1',
        'native-person-' + num,
      ]),
    },
  );
  const before = [readFileSync(files.dbPath), readFileSync(files.crm)];
  const { exit, report } = check(files);
  expect(exit).toBe(0);
  expect(report).toMatchObject({
    check: 'W2.3-W7.1-demometal-contact-ids',
    basis: 'synthetic',
    status: 'compared',
    source: {
      rows: 698,
      exactlyLinked: 698,
      historicalAndInactive: 1,
      historicalAndCurrentlyEmployed: 1,
      currentCompanyChanged: 1,
    },
    native: {
      totalCrmContacts: 699,
      selectedMandateContactIds: 698,
      unmappedInSelectedMandateCompanies: 1,
    },
  });
  expect([readFileSync(files.dbPath), readFileSync(files.crm)]).toEqual(before);
  expect(readdirSync(files.dir).sort()).toEqual([
    'private-native.sqlite',
    'private-source.json',
  ]);
});

test('refuses an unpinned projection, unknown mandate and database with sidecars', () => {
  const files = fixture([[id(1), 'F-0001']], { contacts: [], links: [] });
  expect(check(files, { synthetic: false })).toMatchObject({
    exit: 1,
    report: { status: 'refused', reason: 'source_revision_unverified' },
  });
  expect(check(files, { mandate: 'c'.repeat(64) })).toMatchObject({
    exit: 1,
    report: { status: 'refused', reason: 'selected_demometal_mandate_unavailable' },
  });
  writeFileSync(files.dbPath + '-wal', 'synthetic sidecar');
  expect(check(files)).toMatchObject({
    exit: 1,
    report: {
      status: 'refused',
      reason: 'sqlite_must_be_detached_and_checkpointed',
    },
  });
});
