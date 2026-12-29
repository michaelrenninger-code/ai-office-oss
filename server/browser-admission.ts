import { createPublicKey, createHash, randomBytes, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';

// Provisioned independently, after the operator verifies the physical desktop.
// The browser has no API to add itself. Removing the pin also revokes open tabs.
export function readBrowserPin(file?: string) {
  if (!file) return '';
  try {
    const value = readFileSync(file, 'utf8').trim();
    return /^[a-f0-9]{64}$/u.test(value) ? value : '';
  } catch {
    return '';
  }
}

const cookie = '__Host-office-device';
const token = () => randomBytes(32).toString('base64url');
export function browserAdmission(
  origin: string | undefined,
  pin: () => string,
  clock = Date.now,
) {
  const challenges = new Map<string, number>();
  const leases = new Map<string, number>();
  let current = '';
  function active() {
    const next = origin && /^https:\/\/[^/]+$/u.test(origin) ? pin() : '';
    if (next !== current) {
      challenges.clear();
      leases.clear();
      current = next;
    }
    return !!current && /^[a-f0-9]{64}$/u.test(current);
  }
  function issue(store: Map<string, number>, duration: number) {
    const now = clock();
    for (const [key, until] of store) if (until <= now) store.delete(key);
    if (store.size >= 512) return;
    const value = token();
    store.set(value, now + duration);
    return value;
  }
  function verified(request: Request) {
    if (!active()) return false;
    const lease = request.headers
      .get('cookie')
      ?.match(/(?:^|;\s*)__Host-office-device=([\w-]{43})(?:;|$)/u)?.[1];
    return !!lease && (leases.get(lease) ?? 0) > clock();
  }
  function challenge(c: Context) {
    if (!active() || c.req.header('x-office-device-id') !== current) return;
    const id = issue(challenges, 30000);
    if (id) c.header('X-Office-Challenge', id);
  }
  function confirm(c: Context) {
    if (
      !active() ||
      c.req.header('origin') !== origin ||
      (c.req.header('sec-fetch-site') ?? 'same-origin') !== 'same-origin'
    )
      return false;
    const id = c.req.header('x-office-challenge') ?? '';
    const expires = challenges.get(id);
    if (!expires || !challenges.delete(id) || expires <= clock()) return false;
    const pub = c.req.header('x-office-device-key') ?? '';
    const proof = c.req.header('x-office-proof') ?? '';
    if (!/^[\w-]{122}$/u.test(pub) || !/^[\w-]{86}$/u.test(proof)) return false;
    const der = Buffer.from(pub, 'base64url');
    if (createHash('sha256').update(der).digest('hex') !== current)
      return false;
    try {
      const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
      if (
        key.asymmetricKeyDetails?.namedCurve !== 'prime256v1' ||
        !verify(
          'sha256',
          Buffer.from(JSON.stringify(['office-browser-v1', origin, id])),
          { key, dsaEncoding: 'ieee-p1363' },
          Buffer.from(proof, 'base64url'),
        )
      )
        return false;
    } catch {
      return false;
    }
    const lease = issue(leases, 120000);
    if (!lease) return false;
    const old = getCookie(c, cookie);
    if (old) leases.delete(old);
    setCookie(c, cookie, lease, {
      secure: true,
      httpOnly: true,
      sameSite: 'Strict',
      path: '/',
      maxAge: 120,
    });
    return true;
  }
  return { verified, challenge, confirm };
}
