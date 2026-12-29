import type { Directory } from '../../../server/providers/crm/next-directory.js';
import { domainOf } from '../../../server/providers/crm/mail-target.js';
import { websiteHost } from './website-host.js';

// Use this only to find correspondence. The native email alone may prefill a composer.
export function contactHistoryAddress(
  directory: Directory | undefined,
  id: string,
) {
  const person = directory?.contacts[id];
  if (!person?.directEvidence || person.email || !person.original) return '';
  return mailIdentities(directory)([person.original]).some(
    (hit) => hit.contactId === id,
  )
    ? person.original
    : '';
}

export type MailIdentity = { companyId?: string; contactId?: string };
const shared = new Set([
  'gmx.de',
  'gmx.net',
  'gmx.com',
  'web.de',
  't-online.de',
  'yahoo.de',
  'outlook.de',
  'hotmail.de',
  'mail.de',
  'aol.com',
  'protonmail.com',
  'google.com',
  'github.com',
]);
function addressKey(value: string) {
  const key = value.trim().toLowerCase();
  return /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(key) ? key : '';
}
// These are request-scoped lookups, never a second contact or company store.
export function mailIdentities(directory?: Directory) {
  const domains = new Map<string, Set<string>>();
  const addresses = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, key: string, id: string) => {
    if (!key) return;
    const ids = map.get(key) ?? new Set<string>();
    ids.add(id);
    map.set(key, ids);
  };
  for (const [id, firm] of Object.entries(directory?.companies ?? {})) {
    const host = websiteHost(firm.website);
    if (domainOf(host) && !shared.has(host)) add(domains, host, id);
  }
  for (const [id, person] of Object.entries(directory?.contacts ?? {})) {
    if (person.historical || person.duplicate) continue;
    const address =
      person.email.trim() || (person.directEvidence ? person.original : '');
    if (
      !person.email.trim() &&
      /abgeleitet|bounce|ungültig|rückläufer|smtp|unzustell|zurückgelaufen|nicht verifiziert|unklar|ungeklärt/i.test(
        person.status,
      )
    )
      continue;
    add(addresses, addressKey(address), id);
  }
  return (values: readonly string[]) => {
    const hits: MailIdentity[] = [];
    for (const value of new Set(values.map(addressKey).filter(Boolean))) {
      const host = value.split('@')[1];
      const candidates = addresses.get(value);
      const firmIds = new Set<string>();
      for (
        let domain = host;
        domain.includes('.');
        domain = domain.slice(domain.indexOf('.') + 1)
      ) {
        for (const id of domains.get(domain) ?? []) firmIds.add(id);
      }
      for (const id of candidates ?? []) {
        const owner = directory?.contacts[id]?.companyId;
        if (owner && directory?.companies[owner]) firmIds.add(owner);
      }
      if (firmIds.size > 1) continue;
      const companyId = [...firmIds][0];
      const contactId = candidates?.size === 1 ? [...candidates][0] : undefined;
      if (companyId || contactId) hits.push({ companyId, contactId });
    }
    return hits;
  };
}
