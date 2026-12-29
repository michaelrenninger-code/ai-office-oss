import { fixture } from './acquisition-fixture.js';
// @vitest-environment node
import { it, expect } from 'vitest';
import {
  parseText,
  subset,
  readTable,
  checked,
} from '../../client/pages/settings/acquisition-sources.js';
const context = { mandate: 'synthetic', programIndustries: ['Example'] };
it('normalizes domains without fetching and parses escaped, quoted, multiline records', () => {
  const single = parseText('EXAMPLE.invalid', context);
  expect(single.companies[0].website).toBe('https://example.invalid');
  const csv = parseText(
    'externalId;name;industry;website\r\n1;"One; ""A""\nB";Industry;example.invalid\r\n2;Two;;',
    context,
  );
  expect(csv.companies[0].name).toBe('One; "A"\nB');
  expect(csv.companies[1].website).toBeUndefined();
  expect(
    parseText('externalId\tname\n1\tTest', context).companies[0].externalId,
  ).toBe('1');
  expect(checked(JSON.parse(JSON.stringify(csv)), context)).toEqual(csv);
});
it('rejects unsafe cells, malformed rows, wrong mandate and oversized requests', () => {
  expect(() => parseText('externalId,name\n1,=SUM(A1)', context)).toThrow('2');
  expect(() => parseText('externalId,name\n1,"broken', context)).toThrow('2');
  expect(() =>
    readTable(
      [
        ['externalId', 'name'],
        ['1', ''],
        ['2', '+SUM()'],
      ],
      context,
    ),
  ).toThrow('2, 3');
  expect(() =>
    checked(parseText('example.invalid', context), {
      ...context,
      mandate: 'other',
    }),
  ).toThrow();
  expect(() => parseText('x'.repeat(20 * 1024 * 1024 + 1), context)).toThrow();
});
it('rejects blank names and ambiguous JSON keys without silently relinking identifiers', () => {
  const bundle = fixture('ID 01');
  expect(checked(bundle, context)).toEqual(bundle);
  const company = bundle.companies[0];
  const contact = company.contacts[0];
  for (const id of [' ', ' ID 01', 'ID 01 ', 'ID\t01', 'ID\u000001']) {
    expect(() =>
      checked(
        { ...bundle, companies: [{ ...company, externalId: id }] },
        context,
      ),
    ).toThrow('companies 1');
    expect(() =>
      checked(
        {
          ...bundle,
          companies: [
            { ...company, contacts: [{ ...contact, externalId: id }] },
          ],
        },
        context,
      ),
    ).toThrow('companies 1');
  }
  expect(() =>
    checked({ ...bundle, companies: [{ ...company, name: '  ' }] }, context),
  ).toThrow('companies 1');
  expect(() =>
    checked(
      {
        ...bundle,
        companies: [{ ...company, contacts: [{ ...contact, name: '\t' }] }],
      },
      context,
    ),
  ).toThrow('companies 1');
  expect(() => checked({ ...bundle, label: '  ' }, context)).toThrow('label');
});
it('drops incomplete events without stripping participants or modifying the input', () => {
  const data = parseText('externalId,name\n1,One\n2,Two', context);
  data.companies[1].contacts.push({ externalId: 'p', name: 'P' });
  const event = {
    externalId: 'event',
    companyExternalId: '1',
    people: [{ contactExternalId: 'p', companyExternalId: '2' }],
  };
  data.events = [
    event,
    { ...event, externalId: 'local', people: [] },
  ] as typeof data.events;
  expect(subset(data, new Set([1])).events?.map((e) => e.externalId)).toEqual([
    'local',
  ]);
  expect(subset(data, new Set([0])).events).toEqual([]);
  expect(data.events).toHaveLength(2);
});

it.each(['company', 'contact'])(
  'never transfers event history through a duplicate %s ID after exclusion',
  (kind) => {
    const original = fixture('duplicate');
    const [first, second] = original.companies;
    if (kind === 'company') second.externalId = first.externalId;
    else second.contacts.push({ ...first.contacts[0], name: 'Other person' });
    const safe = fixture('other');
    original.companies.push(...safe.companies);
    original.events!.push(...safe.events!);
    const selected = subset(original, new Set([1]));
    expect(selected.events).toEqual(safe.events);
    expect(selected.companies.map((c) => c.externalId)).toEqual([
      'duplicate',
      'other',
      'Zother',
    ]);
    expect(original.events).toHaveLength(2);
    expect(original.companies).toHaveLength(4);
  },
);

it('reports original table rows when country codes are malformed after empty rows', () => {
  expect(() =>
    parseText(
      'externalId;name;country\n1;First;de\n\n2;Second;DEU\n3;Third;1X',
      context,
    ),
  ).toThrow(/^4, 5$/);
});

it('restores only the reviewed links and row subset for the same source and panel', async () => {
  const { sealChoices, restoreChoices } =
    await import('../../client/pages/settings/acquisition-recovery.js');
  const source = fixture('original');
  const company = source.companies[0];
  company.companyId = 'old-target';
  company.contacts[0].contactId = 'wrong-person';
  const reviewed = structuredClone(subset(source, new Set([1])));
  reviewed.companies[0].companyId = 'new-target';
  delete reviewed.companies[0].contacts[0].contactId;
  const seal = await sealChoices(source, [0], reviewed, 'user-a');
  expect(seal).not.toContain('new-target');
  expect(await restoreChoices(source, 'user-a', seal)).toEqual(reviewed);
  expect(company.companyId).toBe('old-target');
  expect(company.contacts[0].contactId).toBe('wrong-person');
  expect(await restoreChoices(source, 'user-b', seal)).toBe(source);
  expect(await restoreChoices(source, 'user-a', seal.slice(3))).toBe(source);
  expect(await restoreChoices(reviewed, 'user-a', seal)).toBe(reviewed);
});
