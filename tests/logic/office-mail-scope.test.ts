import {
  mailServiceToken,
  type MailMessageSummary,
} from '@nocobase/app-plugin-mail/server';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import type { ServiceResolver } from '@nocobase/service-provider';
import { afterEach, expect, it, vi } from 'vitest';
import {
  conditions,
  crmActor,
} from '../../server/providers/crm/authorization.js';
import { readableMailTarget } from '../../server/providers/crm/mail-context.js';
import { MailTimeline } from '../../server/providers/crm/mail-timeline.js';
import { recipientStamp } from '../../server/providers/crm/plans/mail-recipients.js';
import { CrmService } from '../../server/providers/crm/service.js';

const databases: ReturnType<typeof createDatabaseManager>[] = [];
afterEach(async () => {
  for (const database of databases.splice(0)) await database.destroy();
});

const fields = {
  user: ['id', 'email', 'disabledAt', 'deletedAt'],
  authorizationPermissionSetAssignments: [
    'id',
    'subjectId',
    'subjectType',
    'permissionSetKey',
  ],
  authorizationPermissionSets: ['key', 'revision'],
  crmSettings: ['id', 'value', 'updatedAt'],
  crmUserPreferences: ['id', 'locale'],
  crmLeads: ['id', 'name', 'email', 'status', 'updatedAt'],
  crmCompanies: ['id', 'website', 'updatedAt'],
  crmContacts: ['id', 'name', 'email', 'companyId', 'updatedAt', 'createdAt'],
  crmOpportunities: ['id', 'companyId', 'contacts'],
  crmHistory: [
    'id',
    'entity',
    'recordId',
    'actorId',
    'action',
    'changes',
    'source',
    'sourceKey',
    'occurredAt',
    'createdAt',
  ],
  officeAcqPeople: ['id', 'mandateId', 'companyId', 'contactId'],
  officeAcqMembers: ['id', 'mandateId', 'companyId'],
  officeAcqMandates: ['id', 'slug'],
  officeNextEvidence: ['id', 'sheet', 'companyId'],
};

async function setup() {
  const database = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  databases.push(database);
  await database.connect();
  for (const [table, columns] of Object.entries(fields))
    await database.builder().createCollection(table, (collection) => {
      for (const column of columns) collection.string(column);
      if (table === 'crmContacts') collection.integer('employed');
    });
  const query = database.query();
  await query
    .insertInto('user')
    .values({ id: 'rep', email: 'rep@team.example' })
    .execute();
  await query
    .insertInto('authorizationPermissionSets')
    .values({ key: 'sales', revision: '1' })
    .execute();
  const access = {
    denied: new Set<string>(),
    hidden: new Set<string>(),
    only: '',
  };
  const authz = {
    for: () => ({
      can: async () => true,
      authorize: async ({
        resource,
      }: {
        resource: { id: keyof typeof fields };
      }) => {
        if (access.denied.has(resource.id)) return { effect: 'deny' };
        return {
          effect: 'conditional',
          conditions: {
            type: 'database',
            fields: [
              ...fields[resource.id],
              ...(resource.id === 'crmContacts' ? ['employed'] : []),
            ].filter((field) => !access.hidden.has(`${resource.id}.${field}`)),
            scope:
              access.only && resource.id === 'crmContacts'
                ? {
                    root: {
                      kind: 'condition',
                      path: ['id'],
                      operator: '$eq',
                      value: access.only,
                    },
                  }
                : true,
          },
        };
      },
    }),
  } as unknown as CrmService['authz'];
  const service = new CrmService(database, authz);
  return {
    database,
    query,
    service,
    actor: crmActor(authz, { id: 'rep' }),
    access,
  };
}

const now = new Date('2026-10-08T08:00:00Z');
const company = 'firm';
const people = [
  {
    id: 'contact-a',
    name: 'Same Name',
    email: 'a@firm.example',
    companyId: company,
    updatedAt: '1',
    employed: 1,
  },
  {
    id: 'contact-b',
    name: 'Same Name',
    email: 'b@firm.example',
    companyId: company,
    updatedAt: '1',
    employed: 1,
  },
];
const mailbox = (id: string, address: string) => ({
  id,
  address,
  userId: 'rep',
  status: 'active',
  scopes: [],
  provider: { type: 'imap', name: 'Shared display name' },
});
const primary = () => mailbox('personal', 'rep@team.example');
const secondary = () => mailbox('shared', 'shared@team.example');

function summary(
  id: string,
  from: string,
  to: string,
  minutes: number,
  accountId = 'personal',
): MailMessageSummary {
  return {
    id,
    accountId,
    providerMessageId: id,
    conversationId: 'one-thread',
    from: { address: from, name: 'Same Name' },
    to: [{ address: to }],
    cc: [],
    bcc: [],
    folderIds: [],
    labelIds: [],
    subject: id,
    read: true,
    starred: false,
    draft: false,
    hasAttachments: false,
    todo: false,
    receivedAt: new Date(now.getTime() - minutes * 60_000).toISOString(),
  };
}

function mailContainer(mail: unknown): ServiceResolver {
  return {
    has: (token: unknown) => token === mailServiceToken,
    resolve: () => mail,
  } as unknown as ServiceResolver;
}

it('writes only messages about each person into their history and combines them on the company', async () => {
  const { query, service } = await setup();
  await query
    .insertInto('crmCompanies')
    .values({ id: company, website: 'https://firm.example' })
    .execute();
  await query.insertInto('crmContacts').values(people).execute();
  const mail = {
    listAccounts: async () => [primary()],
    listIdentities: async () => [
      { accountId: 'personal', id: 'alias', address: 'alias@team.example' },
    ],
    listFolders: async () => [
      { id: 'junk', accountId: 'personal', type: 'junk' },
    ],
    listSyncRuns: async () => [],
    listMessages: async (_context: unknown, { cursor }: { cursor?: string }) =>
      cursor
        ? {
            items: [
              summary('precise A', people[0].email, 'alias@team.example', 5),
            ],
          }
        : {
            nextCursor: 'page-2',
            items: [
              {
                ...summary('Spam', people[0].email, 'alias@team.example', 1),
                folderIds: ['junk'],
              },
              summary('precise B', people[1].email, 'rep@team.example', 2),
              summary(
                'unrelated',
                'random@else.example',
                'rep@team.example',
                3,
              ),
            ],
          },
  };
  const timeline = new MailTimeline(service, mailContainer(mail));
  expect(await timeline.syncUser('rep', now)).toBe(3);
  const rows = await query
    .selectFrom('crmHistory')
    .selectAll()
    .orderBy('recordId')
    .execute();
  expect(
    rows.map((row) => [row.recordId, JSON.parse(String(row.changes))]),
  ).toMatchObject([
    [
      'contact-a',
      { subject: 'precise A', count: 1, participants: [people[0].email] },
    ],
    [
      'contact-b',
      { subject: 'precise B', count: 1, participants: [people[1].email] },
    ],
    ['firm', { subject: 'precise B', count: 2 }],
  ]);
  expect(await timeline.syncUser('rep', now)).toBe(0);
});

it('does not save a cursor or business summary for a mailbox revoked during paging', async () => {
  const { query, service, access } = await setup();
  await query
    .insertInto('crmCompanies')
    .values({ id: company, website: 'https://firm.example' })
    .execute();
  await query.insertInto('crmContacts').values(people).execute();
  const personal = primary();
  const shared = secondary();
  const listMessages = vi.fn(
    async (
      _context: unknown,
      { accountIds, cursor }: { accountIds: string[]; cursor?: string },
    ) => {
      if (accountIds[0] === personal.id && !cursor) {
        personal.status = 'revoked';
        return {
          nextCursor: 'page-2',
          items: [summary('private', people[0].email, personal.address, 1)],
        };
      }
      access.only = 'contact-b';
      access.denied.add('crmCompanies');
      return {
        items: [
          summary('shared', people[1].email, shared.address, 2, shared.id),
        ],
      };
    },
  );
  const timeline = new MailTimeline(
    service,
    mailContainer({
      listAccounts: async () => [personal, shared],
      listFolders: async () => [],
      listIdentities: async () => [],
      listSyncRuns: async () => [],
      listMessages,
    }),
  );
  expect(await timeline.syncUser('rep', now)).toBe(1);
  expect(listMessages.mock.calls.map(([, input]) => input.accountIds)).toEqual([
    ['personal'],
    ['shared'],
  ]);
  const rows = await query.selectFrom('crmHistory').selectAll().execute();
  expect(rows).toMatchObject([{ recordId: 'contact-b', entity: 'contacts' }]);
  const cursor = await query
    .selectFrom('crmSettings')
    .select('value')
    .executeTakeFirst();
  expect(Object.keys(JSON.parse(String(cursor?.value)).rep.accounts)).toEqual([
    'shared',
  ]);
});

it('resolves every visible company contact page and suppresses a hidden relationship', async () => {
  const { query, service, actor, access } = await setup();
  await query
    .insertInto('crmCompanies')
    .values({ id: company, website: 'https://firm.example' })
    .execute();
  await query
    .insertInto('crmContacts')
    .values(
      Array.from({ length: 101 }, (_, index) => ({
        ...people[0],
        id: `person-${index}`,
        email: `person-${index}@example.test`,
      })),
    )
    .execute();
  const link = { entity: 'companies', id: company } as const;
  const target = await readableMailTarget(service, actor, link);
  expect(target.addresses).toHaveLength(101);
  expect(target.domain).toBe('firm.example');
  access.hidden.add('crmContacts.companyId');
  expect(await readableMailTarget(service, actor, link)).toEqual({
    addresses: [],
    domain: 'firm.example',
  });
});

it('binds exact recipients and their roles, and rechecks recipient access after preview', async () => {
  const { query, service, actor, access } = await setup();
  await query
    .insertInto('crmCompanies')
    .values({ id: company, updatedAt: '1' })
    .execute();
  await query.insertInto('crmContacts').values(people).execute();
  const mail = { to: ['A@FIRM.EXAMPLE'], cc: [people[1].email] };
  const linked = { entity: 'contacts', id: 'contact-a' } as const;
  const preview = await recipientStamp(service, actor, query, mail, linked);
  await expect(
    recipientStamp(service, actor, query, {
      ...mail,
      to: [people[1].email],
      cc: [people[0].email],
    }),
  ).resolves.not.toBe(preview);
  await expect(
    recipientStamp(
      service,
      actor,
      query,
      { ...mail, to: [people[1].email], cc: [] },
      linked,
    ),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    recipientStamp(
      service,
      actor,
      query,
      { ...mail, cc: [people[0].email] },
      linked,
    ),
  ).rejects.toMatchObject({ code: 'invalidInput', field: 'to' });
  await expect(
    recipientStamp(
      service,
      actor,
      query,
      { ...mail, to: ['Same Name'], cc: [] },
      linked,
    ),
  ).rejects.toMatchObject({ code: 'invalidInput', field: 'to' });

  access.only = 'contact-a';
  await expect(
    recipientStamp(service, actor, query, mail, linked),
  ).rejects.toMatchObject({ code: 'notFound' });
  access.only = '';
  access.hidden.add('crmContacts.email');
  await expect(
    recipientStamp(service, actor, query, mail, linked),
  ).rejects.toMatchObject({ code: 'forbidden' });
});

it('detects an authorization revision change while resolving the recipient', async () => {
  const { query, service, actor } = await setup();
  await query
    .insertInto('crmCompanies')
    .values({ id: company, updatedAt: '1' })
    .execute();
  await query.insertInto('crmContacts').values(people).execute();
  const get = service.get.bind(service);
  vi.spyOn(service, 'get').mockImplementation(async (...args) => {
    const row = await get(...args);
    await query
      .updateTable('authorizationPermissionSets')
      .set({ revision: '2' })
      .where('key', '=', 'sales')
      .execute();
    return row;
  });
  await expect(
    recipientStamp(service, actor, query, { to: [people[0].email], cc: [] }),
  ).rejects.toMatchObject({ code: 'conflict' });
});

it('refreshes prepared CRM decisions when the recipient is checked after commit', async () => {
  const { database, query, service, actor, access } = await setup();
  await query
    .insertInto('crmCompanies')
    .values({ id: company, updatedAt: '1' })
    .execute();
  await query.insertInto('crmContacts').values(people).execute();

  const mail = { to: [people[0].email], cc: [] };
  const prepared: Parameters<typeof recipientStamp>[1] = {
    ...actor,
    decisions: {
      'contacts.read': await conditions(actor, 'contacts', 'read'),
      'companies.read': await conditions(actor, 'companies', 'read'),
    },
  };
  access.only = 'contact-b';
  await database.transaction(async (connection) => {
    prepared.transaction = connection;
    await expect(
      recipientStamp(service, prepared, connection.query, mail),
    ).resolves.toMatch(/^[a-f0-9]{64}$/u);
  });

  // A changed scope snapshot can deny a record even when the permission-set
  // revision stays the same, for example when a temporary share expires.
  await expect(
    recipientStamp(service, prepared, query, mail),
  ).rejects.toMatchObject({ code: 'notFound' });
});

it('backfills an older message when the account finishes its first synchronization', async () => {
  const { query, service } = await setup();
  await query
    .insertInto('crmLeads')
    .values({
      id: 'lead',
      email: 'buyer@firm.example',
      status: 'working',
    })
    .execute();
  const personal = primary();
  let ready = false;
  const timeline = new MailTimeline(
    service,
    mailContainer({
      listAccounts: async () => [personal],
      listFolders: async () => [],
      listIdentities: async () => [],
      listSyncRuns: async () =>
        ready ? [{ accountId: personal.id, status: 'completed' }] : [],
      listMessages: async () => ({
        items: ready
          ? [
              summary(
                'from initial sync',
                'buyer@firm.example',
                personal.address,
                14 * 24 * 60,
              ),
            ]
          : [],
      }),
    }),
  );
  expect(await timeline.syncUser('rep', now)).toBe(0);
  ready = true;
  expect(await timeline.syncUser('rep', new Date(now.getTime() + 60_000))).toBe(
    1,
  );
  expect(
    await query.selectFrom('crmHistory').selectAll().execute(),
  ).toMatchObject([{ recordId: 'lead', actorId: 'rep', entity: 'leads' }]);
});
