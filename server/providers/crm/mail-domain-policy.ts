import { domainToASCII } from 'node:url';
import { isIP } from 'node:net';

export function canonicalDomain(raw: string) {
  const name = raw.trim().toLowerCase().replace(/\.$/, '');
  if (!name || /[\s/@:%\\?#]/u.test(name)) return '';
  const ascii = domainToASCII(name);
  if (
    !ascii.includes('.') ||
    ascii.length > 253 ||
    isIP(ascii) ||
    ascii
      .split('.')
      .some((p) => !/^([a-z0-9]|[a-z0-9][a-z0-9-]{0,61}[a-z0-9])$/.test(p))
  )
    return '';
  return ascii;
}
export function senderDomain(address: string) {
  const match = /^[^\s@<>;,]+@([^\s@<>;,]+)$/u.exec(address.trim());
  return match ? canonicalDomain(match[1]) : '';
}
function matches(domain: string, set: ReadonlySet<string>) {
  for (let d = domain; d.includes('.'); d = d.slice(d.indexOf('.') + 1))
    if (set.has(d)) return true;
  return false;
}
export function mailPolicy(
  blocked: readonly string[],
  companies: readonly string[] = [],
  exceptions: readonly string[] = [],
) {
  const deny = new Set(blocked.map(canonicalDomain));
  if (!deny.size || deny.has(''))
    throw Error('Missing or invalid mailbox domain policy');
  const protectedDomains = new Set(exceptions.map(canonicalDomain));
  if (protectedDomains.has('')) throw Error('Invalid protected domain');
  const firms = new Set(companies.map(canonicalDomain).filter(Boolean));
  return (address: string) => {
    const d = senderDomain(address);
    if (!d) return 'invalid';
    if (!matches(d, protectedDomains) && matches(d, deny)) return 'blocked';
    return matches(d, firms) ? 'company' : 'other';
  };
}
