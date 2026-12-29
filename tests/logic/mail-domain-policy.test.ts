// @vitest-environment node
import { it, expect } from 'vitest';
import {
  mailPolicy,
  senderDomain,
} from '../../server/providers/crm/mail-domain-policy.js';
const check = mailPolicy(
  ['blocked.example', 'deny.company.example'],
  ['company.example', 'blocked.example', 'münchen.example'],
);
it('blocks before classifying and only at domain boundaries', () => {
  expect(check('a@sub.BLOCKED.example.')).toBe('blocked');
  expect(check('a@deny.company.example')).toBe('blocked');
  expect(check('a@notblocked.example')).toBe('other');
  expect(check('demo-ca978112ca@demo-3ae1ebe0c8.example')).toBe('other');
  expect(check('a@team.company.example')).toBe('company');
  expect(check('a@xn--mnchen-3ya.example')).toBe('company');
});
it('fails closed on absent and malformed rules', () => {
  expect(() => mailPolicy([])).toThrow();
  expect(() => mailPolicy(['example.com/path'])).toThrow();
  expect(() => mailPolicy(['*.example.org'])).toThrow();
  expect(check('a@company.example,demo-3e23e81600@demo-1caa3647cf.example')).toBe('invalid');
  expect(check('')).toBe('invalid');
});
it('keeps exact sender matching separate from the import policy', () => {
  expect(senderDomain('a@sub.blocked.example')).not.toBe('blocked.example');
  expect(senderDomain('a@BLOCKED.EXAMPLE')).toBe('blocked.example');
});
import { filterGmail } from '../../server/providers/crm/filtered-gmail.js';
import type {
  MailProviderAdapter,
  NormalizedMailMessage,
} from '@nocobase/app-plugin-mail/server';
it('applies live policy to initial, incremental and individual reads, keeping the cursor', async () => {
  const rules = {
    address: 'me@example.org',
    blocked: ['blocked.example'],
    since: '2026-12-18T12:00:00Z',
  };
  const message = (
    address: string,
    folder = 'INBOX',
    receivedAt = '2026-12-20T10:00:00Z',
  ) =>
    ({
      from: { address },
      providerFolderIds: [folder],
      receivedAt,
    }) as NormalizedMailMessage;
  const messages = [
    message('allowed@example.org'),
    message('me@example.org', 'SENT'),
    message('x@blocked.example'),
    message('x@a.blocked.example'),
    message('x@example.org', 'SPAM'),
    message('x@example.org', 'TRASH'),
    message('x@example.org', 'INBOX', '2026-12-01T10:00:00Z'),
    message(''),
  ];
  const page = async () => ({
    ok: true,
    value: { messages, nextCursor: 'next' },
  });
  const adapter = filterGmail(
    {
      listMessages: page,
      listChanges: page,
      getMessage: async () => ({ ok: true, value: messages[2] }),
    } as unknown as MailProviderAdapter,
    async () => rules,
  );
  expect(await adapter.listMessages?.({})).toMatchObject({
    ok: true,
    value: { messages: messages.slice(0, 2), nextCursor: 'next' },
  });
  expect(await adapter.getMessage?.('blocked')).toMatchObject({ ok: false });
  rules.blocked.push('example.org');
  expect(
    await adapter.listChanges?.({ cursor: { value: 'old' } }),
  ).toMatchObject({ ok: true, value: { messages: [], nextCursor: 'next' } });
  expect(adapter.send).toBeUndefined();
});

it('keeps explicit exceptions even if a future sheet reintroduces them', () => {
  const classify = mailPolicy(
    ['blocked.example', 'safe.blocked.example'],
    [],
    ['safe.blocked.example'],
  );
  expect(classify('a@safe.blocked.example')).toBe('other');
  expect(classify('a@news.safe.blocked.example')).toBe('other');
  expect(classify('a@unsafe.blocked.example')).toBe('blocked');
});

it('projects only configured campaign replies into the local inbox and still checks exclusions', async () => {
  const { officeFolder, importAllowed } =
    await import('../../server/providers/crm/filtered-gmail.js');
  const { vi } = await import('vitest');
  vi.stubEnv('OFFICE_GMAIL_CAMPAIGN_LABEL', 'Label_42');
  try {
    const project = (...ids: string[]) =>
      officeFolder({
        providerFolderIds: ids,
        receivedAt: '2026-12-20T12:00:00Z',
        from: { address: 'a@example.org' },
      } as unknown as NormalizedMailMessage);
    const allowed = importAllowed({
      address: 'user@example.org',
      since: '2026-12-18T00:00:00Z',
      blocked: ['blocked.example'],
    });
    expect(allowed(project('Label_42'))).toBe(true);
    expect(allowed(project('Label_43'))).toBe(false);
    expect(project('SENT', 'Label_42').providerFolderIds).toEqual([
      'SENT',
      'Label_42',
    ]);
    expect(project('INBOX', 'Label_42').providerFolderIds).toEqual([
      'INBOX',
      'Label_42',
    ]);
    for (const id of ['SPAM', 'TRASH', 'DRAFT'])
      expect(allowed(project(id, 'Label_42'))).toBe(false);
    expect(
      allowed({
        ...project('Label_42'),
        from: { address: 'a@blocked.example' },
      }),
    ).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});
