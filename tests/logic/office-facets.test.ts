import { expect, it } from 'vitest';
import {
  pack,
  unpack,
  matchesSet,
  updateSet,
  parseSets,
} from '../../server/providers/crm/column-sets.js';
import { mailAges } from '../../server/providers/crm/reach.js';
import type { TimelineEvent } from '../../server/providers/crm/acquisition-timeline.js';

it('intersects columns, supports negation of the group, and retains other selections', () => {
  const p = new URLSearchParams();
  updateSet(p, 'industry', ['a', 'b']);
  updateSet(p, 'reach', pack(['mailBlocked', 'mailFailed'], true, true));
  const sets = parseSets(p.get('columnSets'))!;
  expect(matchesSet(['a'], sets.industry)).toBe(true);
  expect(matchesSet(['mailBlocked'], sets.reach)).toBe(true);
  expect(matchesSet(['mailFailed', 'mailBlocked'], sets.reach)).toBe(false);
  expect(
    matchesSet(
      ['mailFailed'],
      pack(['mailFailed', 'mailBlocked'], true, false),
    ),
  ).toBe(false);
  expect(
    matchesSet(
      ['mailFailed'],
      pack(['mailFailed', 'mailBlocked'], false, true),
    ),
  ).toBe(false);
  expect(unpack(sets.reach).values).toHaveLength(2);
  updateSet(p, 'reach', []);
  expect(parseSets(p.get('columnSets'))).toEqual({ industry: ['a', 'b'] });
  expect(parseSets('{"reach":[null]}')).toBeNull();
});
it('counts Berlin calendar days and only clears a personal reply in its own thread', () => {
  const event = (kind: string, threadId: string, at: string) =>
    ({
      kind,
      threadId,
      at,
      companyId: 'c',
      people: [{ contactId: 'p', role: kind === 'EIN' ? 'VON' : 'AN' }],
    }) as TimelineEvent;
  const now = new Date('2026-03-29T22:15:00Z');
  const e = [
    event('EIN', '1', '2026-03-28T15:40'),
    event('AUTO', '1', '2026-03-28T16:00'),
    event('AUS', '2', '2026-03-29T23:59'),
  ];
  expect(mailAges(e, now).get('companies/c')).toEqual({ sent: 1, pending: 2 });
  expect(mailAges(e.slice(0, 2), now).get('contacts/p')).toEqual({
    pending: 2,
  });
  expect(
    mailAges([...e, event('AUS', '1', '2026-03-30T00:01')], now).get(
      'contacts/p',
    ),
  ).toEqual({ sent: 0 });
});

import {
  firmCountry,
  locationInfo,
  roleLevel,
} from '../../server/providers/crm/profile.js';
it('normalizes company locations and leaves ambiguous countries open', () => {
  expect(firmCountry('DE', '')).toBe('Deutschland');
  expect(firmCountry('', 'Lyon, France')).toBe('Frankreich');
  expect(firmCountry('', 'Schweiz · Deutschland')).toBe('');
  expect(firmCountry('', '')).toBe('');
  expect(locationInfo('Italien')).toMatchObject({
    flag: '🇮🇹',
    continent: 'Europa',
  });
});
it('keeps individual contributors separate from heads and directors', () => {
  expect(roleLevel('Managing Director', '')).toBe('Geschäftsführung');
  expect(roleLevel('Head of Purchasing', '')).toBe('Leitung');
  expect(roleLevel('Senior Buyer', '')).toBe('Senior');
  expect(roleLevel('Commodity Manager', '')).toBe('Fachkraft');
  expect(roleLevel('Assistenz der Geschäftsführung', '')).toBe('Assistenz');
  expect(roleLevel('', '')).toBe('');
});

it('fills only gaps from European company hostnames', () => {
  for (const [site, expected] of [
    ['https://www.example.DE/contact', 'Deutschland'],
    ['example.at', 'Österreich'],
    ['example.ch', 'Schweiz'],
    ['https://sample.co.uk', 'Vereinigtes Königreich'],
    ['example.fr', 'Frankreich'],
    ['example.jp', ''],
    ['example.com/de', ''],
    ['example.eu', ''],
    ['example.de.com', ''],
    ['example.com?next=abc.de', ''],
    ['demo-5cc3f82838@demo-a1b7f4eb30.example', ''],
    ['example.com.au', ''],
  ])
    expect(firmCountry('', '', site)).toBe(expected);
  expect(firmCountry('', '', 'example.com', 'Example Deutschland GmbH')).toBe(
    'Deutschland',
  );
  expect(
    firmCountry('', '', 'example.com', 'Example', 'Kontakt in Deutschland'),
  ).toBe('');
  expect(
    firmCountry(
      '',
      '',
      'example.com',
      'Example',
      'Example | Sitz / Fertigung: Hamburg; Paris',
    ),
  ).toBe('Deutschland');
  expect(firmCountry('US', '', 'example.de')).toBe('Vereinigte Staaten');
  expect(firmCountry('', 'Paris, France', 'example.de')).toBe('Frankreich');
  expect(firmCountry('', 'Schweiz · Deutschland', 'example.de')).toBe('');
});
