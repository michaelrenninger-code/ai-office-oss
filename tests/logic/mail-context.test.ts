// @vitest-environment node

import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import type { ServiceResolver } from '@nocobase/service-provider';
import { describe, expect, it, vi } from 'vitest';
import {
  mailboxOwnersOf,
  mailboxPages,
  mailboxScopes,
  mailOf,
  ownText,
} from '../../server/providers/crm/mail-context.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { CrmError } from '../../server/providers/crm/schema.js';
import {
  concerns,
  domainOf,
  searchTerms,
} from '../../server/providers/crm/mail-target.js';

vi.mock('../../server/providers/crm/index.js', () => ({
  crmToken: Symbol('crm/service'),
}));

// The mail an AI follow-up reads: the owner's own messages with the
// customer, through the Mail plugin's service, as the owner.

const NOW = new Date('2026-10-08T08:00:00Z');

interface FakeMessage {
  id: string;
  accountId?: string;
  internetMessageId?: string;
  from: string;
  to: string[];
  subject: string;
  receivedAt: string;
  draft?: boolean;
  text?: string;
  html?: string;
  folderIds?: string[];
  name?: string;
  // Whose mailbox it is in; everyone's when left out.
  owner?: string;
}

interface Account {
  id: string;
  userId: string;
  address: string;
  status: string;
  provider: { type: string; name: string };
  scopes: string[];
}

function account(userId: string, address: string, id = 'acc-1'): Account {
  return {
    id,
    userId,
    address,
    status: 'active',
    provider: { type: 'test', name: 'Synthetic' },
    scopes: [],
  };
}

interface Fixture {
  accounts?: Account[];
  aliases?: Record<string, string>;
  pageSize?: number;
  afterList?: (cursor?: string) => void;
  afterRead?: (id: string) => void;
  errors?: string[];
  crm?: unknown;
}

function container(
  messages: FakeMessage[],
  calls: { actor: string; query: string }[] = [],
  reads: { actor: string; id: string }[] = [],
  fixture: Fixture = {},
): ServiceResolver {
  const summary = (m: FakeMessage) => ({
    id: m.id,
    accountId: m.accountId ?? 'acc-1',
    providerMessageId: m.id,
    internetMessageId: m.internetMessageId,
    folderIds: m.folderIds ?? [],
    labelIds: [],
    from: { address: m.from, name: m.name },
    to: m.to.map((address) => ({ address })),
    cc: [],
    bcc: [],
    subject: m.subject,
    preview: (m.text ?? '').slice(0, 40),
    receivedAt: m.receivedAt,
    read: true,
    starred: false,
    draft: m.draft ?? false,
    hasAttachments: false,
    todo: false,
  });
  const service = {
    listAccounts: async ({ actorId }: { actorId: string }) =>
      fixture.accounts ?? [
        account(
          actorId,
          actorId === 'owner' ? 'owner@team.example' : 'demo-2744ccd10c@demo-4d369d2ee8.example',
        ),
      ],
    listFolders: async (_context: unknown, accountId: string) => [
      { accountId, id: 'local-spam', providerFolderId: 'spam', type: 'junk' },
      {
        accountId,
        id: 'local-trash',
        providerFolderId: 'deleted',
        type: 'trash',
      },
    ],
    listIdentities: async (_context: unknown, accountId: string) =>
      fixture.aliases?.[accountId]
        ? [{ id: 'alias', accountId, address: fixture.aliases[accountId] }]
        : [],
    listMessages: async (
      context: { actorId: string },
      input: {
        query?: string;
        participant?: string;
        accountIds: string[];
        cursor?: string;
      },
    ) => {
      const q = input.participant ?? input.query ?? '';
      calls.push({ actor: context.actorId, query: q });
      const candidates = messages
        .filter(
          (m) =>
            input.accountIds.includes(m.accountId ?? 'acc-1') &&
            (!m.owner || m.owner === context.actorId),
        )
        .filter((m) =>
          (input.participant
            ? [m.from, ...m.to]
            : [m.subject, m.from, ...m.to]
          ).some((value) =>
            input.participant
              ? value.toLowerCase() === q
              : value.toLowerCase().includes(q),
          ),
        )
        .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
      const size = fixture.pageSize ?? 100;
      const offset = Number(input.cursor ?? 0);
      fixture.afterList?.(input.cursor);
      return {
        items: candidates.slice(offset, offset + size).map(summary),
        nextCursor:
          offset + size < candidates.length ? String(offset + size) : undefined,
      };
    },
    getMessage: async (
      context: { actorId: string },
      accountId: string,
      id: string,
    ) => {
      reads.push({ actor: context.actorId, id });
      if (fixture.errors?.includes(id)) throw new Error('Access revoked');
      const m = messages.find(
        (message) =>
          message.id === id &&
          (message.accountId ?? 'acc-1') === accountId &&
          (!message.owner || message.owner === context.actorId),
      );
      fixture.afterRead?.(id);
      return m
        ? { ...summary(m), text: m.text, html: m.html, attachments: [] }
        : undefined;
    },
  };
  return {
    has: (token: unknown) =>
      token === mailServiceToken ||
      (token === crmToken && Boolean(fixture.crm)),
    resolve: (token: unknown) => {
      if (token === crmToken && fixture.crm) return fixture.crm;
      if (token !== mailServiceToken) throw new Error('not registered');
      return service;
    },
  } as unknown as ServiceResolver;
}

describe('mail with a record, for an AI follow-up', () => {
  it('reads the owner’s mail with the customer, newest first, one copy each', async () => {
    const calls: { actor: string; query: string }[] = [];
    const rows = await mailOf(
      container(
        [
          {
            id: 'm1',
            internetMessageId: '<a@x>',
            from: 'zhang@wg.example',
            to: ['demo-2744ccd10c@demo-4d369d2ee8.example'],
            subject: 'Budget',
            receivedAt: '2026-10-01T02:00:00Z',
            text: 'We can spend 300,000 yuan.\n\nOn Mon, Sep 1 2026, Me wrote:\n> Hello',
          },
          // Gmail's All Mail copy of the same message.
          {
            id: 'm1b',
            internetMessageId: '<a@x>',
            from: 'zhang@wg.example',
            to: ['demo-2744ccd10c@demo-4d369d2ee8.example'],
            subject: 'Budget',
            receivedAt: '2026-10-01T02:00:00Z',
          },
          {
            id: 'm2',
            from: 'demo-2744ccd10c@demo-4d369d2ee8.example',
            to: ['zhang@wg.example'],
            subject: 'Proposal',
            receivedAt: '2026-09-20T02:00:00Z',
            html: '<p>Our proposal &amp; prices</p>',
          },
          // A draft, mail older than six months, and a message that only
          // mentions the address in its subject.
          {
            id: 'm3',
            from: 'demo-2744ccd10c@demo-4d369d2ee8.example',
            to: ['zhang@wg.example'],
            subject: 'Draft',
            receivedAt: '2026-10-02T02:00:00Z',
            draft: true,
          },
          {
            id: 'm4',
            from: 'zhang@wg.example',
            to: ['demo-2744ccd10c@demo-4d369d2ee8.example'],
            subject: 'Old',
            receivedAt: '2026-01-01T02:00:00Z',
          },
          {
            id: 'm5',
            from: 'other@else.example',
            to: ['demo-2744ccd10c@demo-4d369d2ee8.example'],
            subject: 'About zhang@wg.example',
            receivedAt: '2026-10-03T02:00:00Z',
          },
        ],
        calls,
      ),
      'user-1',
      { addresses: ['Zhang@WG.example'] },
      'Asia/Shanghai',
      { now: NOW },
    );
    expect(calls).toEqual([{ actor: 'user-1', query: 'zhang@wg.example' }]);
    expect(rows.map((r) => r.subject)).toEqual(['Budget', 'Proposal']);
    expect(rows[0]).toMatchObject({
      at: '2026-10-01 10:00',
      direction: 'fromCustomer',
      text: 'We can spend 300,000 yuan.',
    });
    expect(rows[1]).toMatchObject({
      direction: 'toCustomer',
      text: 'Our proposal & prices',
    });
  });

  it('finds anyone at the company’s domain, but not a shared mail service', async () => {
    expect(domainOf('https://www.wg.example/about')).toBe('wg.example');
    expect(domainOf('qq.com')).toBeUndefined();
    const target = { addresses: [], domain: 'wg.example' };
    expect(searchTerms(target)).toEqual(['@wg.example']);
    expect(concerns(target, 'li@sales.wg.example')).toBe(true);
    expect(concerns(target, 'li@notwg.example')).toBe(false);
  });

  it('is empty without the Mail plugin, an address or a reachable mailbox', async () => {
    const none = {
      has: () => false,
      resolve: () => {
        throw new Error('not registered');
      },
    } as unknown as ServiceResolver;
    expect(
      await mailOf(none, 'user-1', { addresses: ['a@b.example'] }, 'UTC'),
    ).toEqual([]);
    expect(
      await mailOf(container([]), 'user-1', { addresses: [] }, 'UTC'),
    ).toEqual([]);
    const failing = {
      has: () => true,
      resolve: () => ({
        listMessages: async () => {
          throw new Error('mailbox unavailable');
        },
      }),
    } as unknown as ServiceResolver;
    expect(
      await mailOf(failing, 'user-1', { addresses: ['a@b.example'] }, 'UTC'),
    ).toEqual([]);
  });

  it('keeps a message’s own words, not the messages it quotes', () => {
    expect(
      ownText('好的，下周二可以。\n\n在 2026年9月1日，张伟 写道：\n> 时间？'),
    ).toBe('好的，下周二可以。');
    expect(
      ownText('Thanks.\n-----Original Message-----\nFrom: me\nOld text'),
    ).toBe('Thanks.');
    expect(ownText('x'.repeat(3000))).toHaveLength(1500);
  });
});

const inbound: FakeMessage = {
  id: 'reply',
  from: 'buyer@company.example',
  to: ['owner@team.example'],
  subject: 'Business reply',
  receivedAt: '2026-10-08T07:00:00Z',
  text: 'Customer details',
};

const target = { addresses: [inbound.from] };

describe('current mailbox access', () => {
  it('uses the owner’s and connected shared identities, excluding another owner and the preview provider', async () => {
    const reads: { actor: string; id: string }[] = [];
    const fixture: Fixture = {
      accounts: [
        account('owner', 'owner@team.example'),
        account('owner', 'desk@team.example', 'shared'),
        account('admin', 'desk@team.example', 'admin'),
        {
          ...account('owner', 'owner@team.example', 'preview'),
          provider: { type: 'office-gmail', name: 'preview' },
        },
      ],
      aliases: { shared: 'desk-alias@team.example' },
    };
    const rows = await mailOf(
      container(
        [
          inbound,
          {
            ...inbound,
            id: 'shared',
            accountId: 'shared',
            from: 'desk-alias@team.example',
            to: [inbound.from],
            subject: 'From the shared alias',
          },
          {
            ...inbound,
            id: 'private',
            accountId: 'admin',
            to: ['desk@team.example'],
            subject: 'Another mailbox',
          },
          {
            ...inbound,
            id: 'preview',
            accountId: 'preview',
            subject: 'Preview account',
          },
          {
            ...inbound,
            id: 'same-name',
            from: 'other@company.example',
            name: inbound.from,
          },
          { ...inbound, id: 'wrong-recipient', to: ['admin@team.example'] },
          { ...inbound, id: 'spam', folderIds: ['spam'] },
          { ...inbound, id: 'discarded', folderIds: ['deleted'] },
        ],
        [],
        reads,
        fixture,
      ),
      'owner',
      target,
      'UTC',
      { now: NOW },
    );
    expect(reads).toEqual([
      { actor: 'owner', id: 'reply' },
      { actor: 'owner', id: 'shared' },
    ]);
    expect(rows).toMatchObject([
      { direction: 'fromCustomer', subject: 'Business reply' },
      { direction: 'toCustomer', subject: 'From the shared alias' },
    ]);
  });

  it('paginates past drafts and discards a denied detail and its cached preview', async () => {
    const calls: { actor: string; query: string }[] = [];
    const rows = await mailOf(
      container(
        [
          {
            ...inbound,
            id: 'draft',
            draft: true,
            receivedAt: '2026-10-08T07:50:00Z',
          },
          { ...inbound, id: 'denied', receivedAt: '2026-10-08T07:40:00Z' },
          inbound,
        ],
        calls,
        [],
        { pageSize: 1, errors: ['denied'] },
      ),
      'owner',
      target,
      'UTC',
      { now: NOW },
    );
    expect(calls).toHaveLength(3);
    expect(rows).toHaveLength(1);
  });

  it.each(['removed', 'suspended', 'alias changed'])(
    'discards mail when the account scope is %s after reading the message',
    async (change) => {
      const owned = account('owner', 'owner@team.example');
      const fixture: Fixture = {
        accounts: [owned],
        aliases: { 'acc-1': 'alias@team.example' },
        afterRead: () => {
          if (change === 'removed') fixture.accounts = [];
          if (change === 'suspended') owned.status = 'suspended';
          if (change === 'alias changed')
            fixture.aliases = { 'acc-1': 'new@team.example' };
        },
      };
      expect(
        await mailOf(
          container([inbound], [], [], fixture),
          'owner',
          target,
          'UTC',
          { now: NOW },
        ),
      ).toEqual([]);
    },
  );

  it('stops paginating a revoked account and keeps the separate account’s results', async () => {
    const owned = account('owner', 'owner@team.example');
    const fixture: Fixture = {
      accounts: [owned, account('owner', 'second@team.example', 'second')],
      pageSize: 1,
      afterList: () => {
        owned.status = 'revoked';
      },
    };
    const reads: { actor: string; id: string }[] = [];
    expect(
      await mailOf(
        container(
          [
            inbound,
            { ...inbound, id: 'next' },
            {
              ...inbound,
              id: 'second',
              accountId: 'second',
              to: ['second@team.example'],
            },
          ],
          [],
          reads,
          fixture,
        ),
        'owner',
        target,
        'UTC',
        { now: NOW },
      ),
    ).toHaveLength(1);
    expect(reads).toEqual([{ actor: 'owner', id: 'second' }]);
  });

  it.each(['record access', 'email field', 'grant revision', 'mail page'])(
    'discards already read mail when the CRM loses %s before the result',
    async (withdrawal) => {
      let revoked = false;
      const query = {
        selectFrom(table: string) {
          const statement = {
            select: () => statement,
            where: () => statement,
            orderBy: () => statement,
            executeTakeFirst: async () => ({ id: 'owner' }),
            execute: async () =>
              table === 'authorizationPermissionSets'
                ? [
                    {
                      key: 'sales',
                      revision:
                        revoked && withdrawal === 'grant revision' ? '2' : '1',
                    },
                  ]
                : [],
          };
          return statement;
        },
      };
      const reads: { actor: string; id: string }[] = [];
      const readers = await mailboxOwnersOf(
        { query: () => query as never },
        'leads',
        'lead-1',
      );
      expect(
        await mailOf(
          container([inbound], [], reads, {
            afterRead: () => {
              revoked = true;
            },
            crm: {
              authz: {
                for: () => ({
                  can: async () => !(revoked && withdrawal === 'mail page'),
                }),
              },
              database: { query: () => query },
              get: async () => {
                if (revoked && withdrawal === 'record access')
                  throw new CrmError('notFound', 404);
                return {
                  id: 'lead-1',
                  email:
                    revoked && withdrawal === 'email field'
                      ? undefined
                      : inbound.from,
                };
              },
            },
          }),
          'owner',
          target,
          'UTC',
          { now: NOW, readers },
        ),
      ).toEqual([]);
      expect(reads).toEqual([{ actor: 'owner', id: 'reply' }]);
    },
  );
});

it('withholds the pending synchronized page before yielding it after alias replacement', async () => {
  const box = account('owner', 'owner@team.example');
  const fixture: Fixture = {
    accounts: [box],
    aliases: { [box.id]: 'alias@team.example' },
  };
  fixture.afterList = () => {
    fixture.aliases = { [box.id]: 'replacement@team.example' };
  };
  const mail = container([inbound], [], [], fixture).resolve(mailServiceToken);
  const scope = (await mailboxScopes(mail, { actorId: box.userId })).get(
    box.id,
  )!;
  const pages = mailboxPages(mail, { actorId: box.userId }, scope);
  await expect(pages.next()).rejects.toMatchObject({ status: 403 });
});

it('refuses ambiguous provider account and alias bindings without losing a distinct mailbox', async () => {
  const native = account('owner', 'main@team.example');
  const second = account('owner', 'other@team.example', 'second');
  const duplicate = account('someone-else', 'shadow@team.example');
  const context = { actorId: 'owner' };
  const collision = container([], [], [], {
    accounts: [native, duplicate, second],
  }).resolve(mailServiceToken);
  expect(
    [...(await mailboxScopes(collision, context))].map(([id]) => id),
  ).toEqual(['second']);
  const aliased = container([], [], [], { accounts: [native, second] }).resolve(
    mailServiceToken,
  );
  vi.spyOn(aliased, 'listIdentities').mockImplementation(async (_, id) =>
    id === native.id
      ? [
          {
            id: 'alias',
            accountId: id,
            address: 'original@example.test',
            isPrimary: false,
            canSend: true,
          },
          {
            id: 'alias',
            accountId: id,
            address: 'replacement@example.test',
            isPrimary: false,
            canSend: true,
          },
        ]
      : [],
  );
  expect(
    [...(await mailboxScopes(aliased, context))].map(([id]) => id),
  ).toEqual(['second']);
});
