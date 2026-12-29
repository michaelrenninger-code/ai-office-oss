import { createUuid } from '@nocobase/app-client';
import { z } from 'zod';
import { crmMailLocation } from '../../components/crm/mail-record-trail.js';

export const mailboxReturnLocation = z.union([
  z.strictObject({
    pathname: z.literal('/mail'),
    search: z.string().regex(/^(?:\?[^#]*)?$/u),
    hash: z.string().regex(/^(?:#.*)?$/u),
  }),
  crmMailLocation,
]);
export type MailboxReturnLocation = z.infer<typeof mailboxReturnLocation>;

const storageKey = 'office.mail.account-return';
let returnGeneration = 0;
const lifetime = 10 * 60 * 1000;
const mailboxFolders = new Set([
  '#inbox',
  '#sent',
  '#drafts',
  '#archive',
  '#spam',
  '#trash',
  '#unread',
  '#starred',
]);
const pointer = z.strictObject({
  origin: mailboxReturnLocation,
  session: z.hash('sha256'),
  expiresAt: z.int(),
  attempt: z.uuid(),
});

// Ordinary in-tab navigation carries the full location. A provider trip only
// needs the record route or the mailbox folder, never searches or participants.
function persistedOrigin(origin: MailboxReturnLocation): MailboxReturnLocation {
  return origin.pathname === '/mail'
    ? {
        pathname: '/mail',
        search: '',
        hash: mailboxFolders.has(origin.hash) ? origin.hash : '',
      }
    : origin;
}

async function sessionStamp(value: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export async function saveMailboxAccountReturn(
  getSession: () => string | undefined,
  origin?: MailboxReturnLocation,
  expiresAt?: string,
) {
  const started = getSession();
  const generation = ++returnGeneration;
  try {
    sessionStorage.removeItem(storageKey);
    if (!origin || !started) return;
    const session = await sessionStamp(started);
    if (generation !== returnGeneration || getSession() !== started) return;
    const now = Date.now();
    const deadline = Math.min(
      now + lifetime,
      expiresAt ? Date.parse(expiresAt) : Infinity,
    );
    if (!Number.isFinite(deadline) || deadline <= now) return;
    const payload = JSON.stringify({
      origin: persistedOrigin(origin),
      session,
      expiresAt: deadline,
      attempt: createUuid(),
    });
    sessionStorage.setItem(storageKey, payload);
    return () => discardMailboxAccountReturn(payload);
  } catch {
    // The provider connection and the generic mailbox return still work.
  }
}

export function discardMailboxAccountReturn(expected?: string) {
  try {
    if (
      expected === undefined ||
      sessionStorage.getItem(storageKey) === expected
    ) {
      returnGeneration++;
      sessionStorage.removeItem(storageKey);
    }
  } catch {
    // Navigation still works when browser storage is disabled.
  }
}

export function mailboxAuthorizationReturn(search: string) {
  const params = new URLSearchParams(search);
  const statuses = params.getAll('mailAuthorization');
  const accounts = params.getAll('mailAccountId');
  if (statuses.length !== 1) return;
  if (statuses[0] === 'failure' && !accounts.length)
    return { status: 'failure' as const };
  if (
    statuses[0] === 'success' &&
    accounts.length === 1 &&
    /^[a-zA-Z0-9_-]{1,160}$/u.test(accounts[0])
  )
    return { status: 'success' as const, account: accounts[0] };
}

export async function consumeMailboxAccountReturn(session: string) {
  const generation = ++returnGeneration;
  try {
    const raw = sessionStorage.getItem(storageKey);
    sessionStorage.removeItem(storageKey);
    const saved = pointer.safeParse(JSON.parse(raw ?? 'null')).data;
    if (
      !saved ||
      saved.expiresAt <= Date.now() ||
      saved.session !== (await sessionStamp(session)) ||
      saved.expiresAt <= Date.now() ||
      generation !== returnGeneration
    )
      return;
    return persistedOrigin(saved.origin);
  } catch {
    return undefined;
  }
}
