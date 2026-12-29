import { it, expect } from 'vitest';
import {
  mailIdentities,
  contactHistoryAddress,
} from '../../client/components/crm/mail-identities.js';
import type { Directory } from '../../server/providers/crm/next-directory.js';
function resolve(
  extra: Record<string, unknown> = {},
  firms: Record<string, unknown> = {},
) {
  const row = {
    companyId: 'a',
    email: '',
    original: 'demo-38a81e87e7@demo-da99617704.example',
    directEvidence: true,
    candidate: 'demo-f1abe1b083@demo-da99617704.example',
    status: '',
  };
  return mailIdentities({
    companies: {
      a: { website: 'https://www.firma.de' },
      b: { website: 'gmail.com' },
      ...firms,
    },
    contacts: { p: row, ...extra },
  } as unknown as Directory);
}
it('resolves exact source addresses, alternative CRM addresses and company subdomains without guessing people', () => {
  const lookup = resolve({ q: { email: 'demo-d9298a10d1@demo-df7408d844.example', companyId: 'a' } });
  expect(
    lookup([' demo-38a81e87e7@demo-da99617704.example ', 'demo-38a81e87e7@demo-da99617704.example', 'demo-d9298a10d1@demo-df7408d844.example']),
  ).toEqual([
    { companyId: 'a', contactId: 'p' },
    { companyId: 'a', contactId: 'q' },
  ]);
  expect(lookup(['demo-f1abe1b083@demo-da99617704.example', 'demo-00d8d3f117@demo-c5b1571bc9.example'])).toEqual([
    { companyId: 'a' },
    { companyId: 'a' },
  ]);
  expect(lookup(['demo-148de9c5a7@demo-591bfe88c8.example', 'demo-148de9c5a7@demo-42fc8e6c54.example', 'invalid'])).toEqual([]);
});
it('leaves conflicting employers, shared sites and ambiguous people unresolved', () => {
  expect(
    resolve({}, { c: { website: 'firma.de' } })(['demo-38a81e87e7@demo-da99617704.example']),
  ).toEqual([]);
  expect(
    resolve({ q: { email: 'demo-38a81e87e7@demo-da99617704.example', companyId: 'a' } })([
      'demo-38a81e87e7@demo-da99617704.example',
    ]),
  ).toEqual([{ companyId: 'a' }]);
  expect(
    resolve({ q: { email: 'demo-2d711642b7@demo-da99617704.example', companyId: 'b' } })(['demo-2d711642b7@demo-da99617704.example']),
  ).toEqual([]);
});
it('does not turn a candidate, former employment or failed evidence into an active contact', () => {
  for (const patch of [
    { historical: true },
    { status: 'SMTP Bounce' },
    { status: 'nicht verifiziert' },
    { duplicate: { id: 'q' } },
    { email: 'demo-11507a0e2f@demo-da99617704.example' },
  ]) {
    expect(
      resolve({
        p: {
          email: '',
          companyId: 'a',
          original: 'demo-38a81e87e7@demo-da99617704.example',
          directEvidence: true,
          ...patch,
        },
      })(['demo-38a81e87e7@demo-da99617704.example']),
    ).toEqual([{ companyId: 'a' }]);
  }
});

it('only reuses a corroborated, unambiguous original for reading and never as a recipient', () => {
  const p = {
    companyId: 'a',
    email: '',
    original: 'demo-7692c3ad35@demo-da99617704.example',
    status: '',
    directEvidence: true,
  };
  const d = {
    companies: { a: { website: 'firma.de' } },
    contacts: { p },
  } as unknown as Directory;
  expect(contactHistoryAddress(d, 'p')).toBe('demo-7692c3ad35@demo-da99617704.example');
  expect(p.email).toBe('');
  p.directEvidence = false;
  expect(contactHistoryAddress(d, 'p')).toBe('');
  expect(mailIdentities(d)([p.original])).toEqual([{ companyId: 'a' }]);
});
