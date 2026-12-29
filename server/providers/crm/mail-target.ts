// Where a record's mail is looked for, shared by the record's Mail tab and
// the AI follow-ups that read the owner's mail with the customer. It has no
// imports, so the browser bundle can take it.

// Domains shared by everyone who uses them: a company's website on one of
// these says nothing about whose mail is whose, so they are never searched.
const SHARED_DOMAINS = new Set([
  '126.com',
  '163.com',
  'aliyun.com',
  'foxmail.com',
  'gmail.com',
  'googlemail.com',
  'hotmail.com',
  'icloud.com',
  'live.com',
  'me.com',
  'outlook.com',
  'proton.me',
  'protonmail.com',
  'qq.com',
  'sina.com',
  'sohu.com',
  'yahoo.com',
  'yeah.net',
]);

// Where a record's mail is looked for: its own addresses, and a company's
// domain (from its website) for anyone at the company.
export interface MailTarget {
  readonly addresses: readonly string[];
  readonly domain?: string;
}

// The company's own domain from a company's website, unless it is a mail
// service everyone shares.
export function domainOf(website: unknown): string | undefined {
  const raw = typeof website === 'string' ? website.trim() : '';
  if (!raw) return undefined;
  try {
    const host = new URL(raw.includes('://') ? raw : `https://${raw}`).hostname
      .toLowerCase()
      .replace(/^www\./u, '');
    return host.includes('.') && !SHARED_DOMAINS.has(host) ? host : undefined;
  } catch {
    return undefined;
  }
}

// A mailbox address, without display names or alias folding.
export function mailAddress(value: unknown): string {
  const address = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const at = address.indexOf('@');
  if (
    address.length > 320 ||
    at < 1 ||
    at > 64 ||
    at !== address.lastIndexOf('@')
  )
    return '';
  const local = address.slice(0, at);
  const domain = address.slice(at + 1);
  const labels = domain.split('.');
  return /^[a-z0-9!#$%&'*+\-/=?^_`{|}~]+(?:\.[a-z0-9!#$%&'*+\-/=?^_`{|}~]+)*$/u.test(
    local,
  ) &&
    domain.length <= 253 &&
    labels.length > 1 &&
    labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label),
    )
    ? address
    : '';
}

// The searches that find a record's mail: one per address, and the domain.
export function searchTerms(target: MailTarget): string[] {
  const terms = new Set(target.addresses.map(mailAddress));
  const domain = domainOf(target.domain);
  if (domain) terms.add(`@${domain}`);
  terms.delete('');
  return [...terms];
}

// Whether an address is one of the record's: one of its addresses, or at its
// domain or a subdomain of it. The Mail plugin's search also matches subjects
// and previews, so a message is kept only when one of its people is.
export function concerns(target: MailTarget, address: unknown): boolean {
  const value = mailAddress(address);
  if (!value) return false;
  if (target.addresses.some((a) => mailAddress(a) === value)) return true;
  const domain = domainOf(target.domain);
  if (!domain) return false;
  const host = value.slice(value.lastIndexOf('@') + 1);
  return host === domain || host.endsWith(`.${domain}`);
}
