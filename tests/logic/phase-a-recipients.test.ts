import { createHash } from 'node:crypto';
import type { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppAuthorization } from '@nocobase/app-plugin-authorization/server';
import {
  createDatabaseManager,
  createMigrator,
  InMemoryCollectionMetadataStore,
  type QueryAdapter,
  type Row,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { expect, test, vi } from 'vitest';
import {
  conditions,
  crmActor,
  registerCrmResources,
} from '../../server/providers/crm/authorization.js';
import { grantSnapshot } from '../../server/providers/crm/grant-snapshot.js';
import {
  persistCampaignSuppression,
  returnDigest,
} from '../../server/providers/crm/office-return-store.js';
import { recipientStamp } from '../../server/providers/crm/plans/mail-recipients.js';
import { entityGrant } from '../../server/providers/crm/resources.js';
import { CrmService } from '../../server/providers/crm/service.js';

const actorId = 'synthetic-recipient-operator';
const mandate = 'a'.repeat(64);
const at = '2026-12-24T11:00:00.000Z';
const contactAddress = 'kit_%@example.invalid';
const leadAddress = 'lead@example.invalid';
const mail = { to: ['KIT_%@EXAMPLE.INVALID'], cc: [leadAddress] };
const owned = {
  ownerId: actorId,
  createdById: actorId,
  createdAt: at,
  updatedAt: at,
};
const resolve = createRequire(import.meta.url).resolve;

async function insert(q: QueryAdapter, table: string, rows: Row[]) {
  for (let offset = 0; offset < rows.length; offset += 50)
    await q
      .insertInto(table)
      .values(rows.slice(offset, offset + 50))
      .execute();
}

async function fixture(companies: number, contacts: number, leads: number) {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  const clean = async () => {
    await db.destroy();
    vi.unstubAllEnvs();
  };
  try {
    const connection = await db.connect();
    const sources = ['authentication', 'authorization'].map((name) => {
      const packageName = '@nocobase/app-plugin-' + name;
      return {
        packageName,
        directory: join(
          dirname(resolve(packageName + '/package.json')),
          'dist/database/migrations',
        ),
      };
    });
    await createMigrator({ database: db, sources }).latest();
    await db
      .createMigrator({
        directory: fileURLToPath(
          new URL('../../database/main/migrations/', import.meta.url),
        ),
        packageName: 'crm',
      })
      .latest();

    const auth = createAppAuthorization({ connection });
    registerCrmResources(auth);
    const seller = 'crm-sales-representative';
    const reader = 'office-acq-read-' + mandate;
    for (const key of [seller, reader]) {
      await auth.permissionSets.create({
        key,
        title: key,
        grants:
          key === seller
            ? (['companies', 'contacts', 'leads'] as const).map((entity) =>
                entityGrant(entity, { view: { records: 'recordsIOwn' } }),
              )
            : [],
      });
    }
    await connection.transaction(async ({ query: q }) => {
      await insert(q, 'user', [
        {
          id: actorId,
          username: actorId,
          name: actorId,
          email: actorId + '@example.invalid',
          createdAt: at,
          updatedAt: at,
        },
      ]);
      await insert(q, 'officeAcqMandates', [
        {
          id: mandate,
          slug: 'synthetic',
          ownerId: actorId,
          label: 'Synthetic',
          programIndustries: '[]',
        },
      ]);
      await insert(
        q,
        'crmCompanies',
        Array.from({ length: companies }, (_, i) => ({
          ...owned,
          id: 'firm-' + i,
          name: 'Synthetic firm ' + i,
          status: 'prospect',
          source: 'manual',
        })),
      );
      await insert(
        q,
        'crmContacts',
        Array.from({ length: contacts }, (_, i) => ({
          ...owned,
          id: 'contact-' + i,
          name: 'Synthetic contact ' + i,
          companyId: 'firm-' + (i % 2),
          employed: true,
          email:
            i === 0
              ? '\uFEFF\u00A0KIT_%@EXAMPLE.INVALID\t'
              : i === 1
                ? contactAddress
                : i === 2
                  ? 'kitxy@example.invalid'
                  : i === 3
                    ? 'prefix-' + contactAddress
                    : 'person-' + i + '@example.invalid',
        })),
      );
      await insert(
        q,
        'crmLeads',
        Array.from({ length: leads }, (_, i) => ({
          ...owned,
          id: 'lead-' + i,
          name: 'Synthetic lead ' + i,
          status: 'new',
          source: 'manual',
          email:
            i === 0
              ? '\nLEAD@EXAMPLE.INVALID\u2028'
              : i === 1
                ? contactAddress
                : 'other-' + i + '@example.invalid',
        })),
      );
      await insert(
        q,
        'officeAcqMembers',
        Array.from({ length: companies }, (_, i) => ({
          id: 'member-' + i,
          mandateId: mandate,
          companyId: 'firm-' + i,
          externalId: String(i),
          industry: 'Synthetic',
        })),
      );
      await insert(
        q,
        'officeAcqPeople',
        Array.from({ length: contacts }, (_, i) => ({
          id: 'person-' + i,
          mandateId: mandate,
          companyId: 'firm-' + (i % 2),
          contactId: 'contact-' + i,
          externalId: String(i),
        })),
      );
    });
    const assignments = [];
    for (const key of [seller, reader])
      assignments.push(
        await auth.permissionSets.assign({
          permissionSet: key,
          subject: { type: 'user', id: actorId },
        }),
      );
    const service = new CrmService(db, auth);
    const actor = crmActor(auth, { id: actorId });
    const lookup = async (
      recipients = mail,
      linked?: Parameters<typeof recipientStamp>[4],
    ) => {
      const decisions = {
        'companies.read': await conditions(actor, 'companies', 'read'),
        'contacts.read': await conditions(actor, 'contacts', 'read'),
        'leads.read': await conditions(actor, 'leads', 'read'),
      };
      return connection.transaction((transaction) =>
        recipientStamp(
          service,
          { ...actor, decisions, transaction },
          transaction.query,
          recipients,
          linked,
        ),
      );
    };
    const metrics = { addressQueries: 0, addressRows: 0, membershipQueries: 0 };
    const client = await connection.client<Pick<EventEmitter, 'on'>>();
    client.on(
      'query-response',
      (result: unknown, statement: { sql: string }) => {
        const sql = statement.sql.toLowerCase().replaceAll('_', '');
        if (/\bfrom ["`]officeacq(?:members|people)["`]/u.test(sql))
          metrics.membershipQueries++;
        const projection = sql.replace(/ as ["`]\w+["`]/gu, '');
        if (
          Array.isArray(result) &&
          /^select ["`]id["`], ["`]email["`](?:, ["`]companyid["`])? from ["`]crm(?:contacts|leads)["`]/u.test(
            projection,
          )
        ) {
          metrics.addressQueries++;
          metrics.addressRows += result.length;
        }
      },
    );
    return { q: db.query(), clean, lookup, metrics, auth, assignments };
  } catch (error) {
    await clean();
    throw error;
  }
}

test('A5-RECIP-EDGE checks legacy matches, membership, suppression and stamp order', async () => {
  const { q, clean, lookup, metrics, auth, assignments } = await fixture(
    5,
    6,
    5,
  );
  try {
    const linked = { entity: 'contacts', id: 'contact-0' } as const;
    const stamp = await lookup(mail, linked);
    const versions = [
      [actorId, linked, [contactAddress], [leadAddress]],
      ['mandate', mandate, 'member-0', 'person-0'],
      ['contact-0', at, 'firm-0', at],
      ['mandate', mandate, 'member-1', 'person-1'],
      ['contact-1', at, 'firm-1', at],
      ['lead', 'lead-0', at],
      await grantSnapshot(q, actorId),
    ];
    expect(stamp).toBe(
      createHash('sha256').update(JSON.stringify(versions)).digest('hex'),
    );
    const firstLookup = { ...metrics };
    expect(firstLookup).toEqual({
      addressQueries: 2,
      addressRows: 5,
      membershipQueries: 2,
    });

    // Every row in the first SQL page is only a candidate, even when it
    // contains the full address. The last page still contributes both contacts.
    await insert(
      q,
      'crmContacts',
      Array.from({ length: 256 }, (_, i) => ({
        ...owned,
        id: 'candidate-' + i,
        name: 'Synthetic candidate ' + i,
        companyId: 'firm-0',
        employed: true,
        email: 'prefix-' + contactAddress,
      })),
    );
    expect(await lookup(mail, linked)).toBe(stamp);
    expect(metrics.addressQueries - firstLookup.addressQueries).toBe(3);
    await expect(
      lookup({
        to: [contactAddress],
        cc: Array.from(
          { length: 256 },
          (_, i) => 'missing-' + i + '@example.invalid',
        ),
      }),
    ).rejects.toMatchObject({ code: 'invalidInput', field: 'cc' });

    const sameAddressLead = { entity: 'leads', id: 'lead-1' } as const;
    await expect(lookup(mail, sameAddressLead)).resolves.toMatch(
      /^[a-f0-9]{64}$/u,
    );
    await expect(
      lookup({ to: mail.cc, cc: mail.to }, sameAddressLead),
    ).rejects.toMatchObject({ code: 'conflict' });

    await q
      .updateTable('officeAcqMembers')
      .set({ id: 'member-0-revised' })
      .where('id', '=', 'member-0')
      .execute();
    expect(await lookup(mail, linked)).not.toBe(stamp);
    await q
      .updateTable('officeAcqPeople')
      .set({ companyId: 'firm-2' })
      .where('id', '=', 'person-1')
      .execute();
    await expect(lookup(mail, linked)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await q
      .updateTable('officeAcqPeople')
      .set({ companyId: 'firm-1' })
      .where('id', '=', 'person-1')
      .execute();
    await q
      .updateTable('crmContacts')
      .set({ ownerId: 'synthetic-colleague' })
      .where('id', '=', 'contact-1')
      .execute();
    await expect(lookup(mail, linked)).rejects.toMatchObject({
      code: 'notFound',
    });
    await q
      .updateTable('crmContacts')
      .set({ ownerId: actorId })
      .where('id', '=', 'contact-1')
      .execute();
    await q
      .updateTable('crmContacts')
      .set({ employed: false })
      .where('id', '=', 'contact-1')
      .execute();
    await expect(lookup(mail, linked)).rejects.toMatchObject({
      code: 'mailFormer',
    });
    await q
      .updateTable('crmContacts')
      .set({ employed: true })
      .where('id', '=', 'contact-1')
      .execute();
    await persistCampaignSuppression(
      q,
      'permanentFailure',
      'contact-1',
      contactAddress,
      at,
    );
    await expect(lookup(mail, linked)).rejects.toMatchObject({
      code: 'forbidden',
    });

    await q
      .deleteFrom('crmSettings')
      .where(
        'id',
        '=',
        returnDigest(
          'office-campaign-suppression',
          'permanentFailure',
          contactAddress,
        ),
      )
      .execute();
    await auth.permissionSets.revoke(assignments[1].id);
    await expect(lookup(mail, linked)).rejects.toMatchObject({
      code: 'forbidden',
    });
  } finally {
    await clean();
  }
});

test.each([
  { name: 'V15', companies: 815, contacts: 698, leads: 698 },
  { name: '10×', companies: 8150, contacts: 6980, leads: 6980 },
])(
  'A5-RECIP-SCALE $name filters CRM rows and batches membership',
  async ({ name, companies, contacts, leads }) => {
    const { clean, lookup, metrics } = await fixture(
      companies,
      contacts,
      leads,
    );
    try {
      const before = process.memoryUsage();
      const start = performance.now();
      const stamp = await lookup();
      const elapsedMs = performance.now() - start;
      const after = process.memoryUsage();
      const kib = (bytes: number) => Math.round(bytes / 1024);
      console.info(
        'A5-RECIP-SCALE',
        name,
        JSON.stringify({
          elapsedMs: Math.round(elapsedMs * 100) / 100,
          heapDeltaKiB: kib(after.heapUsed - before.heapUsed),
          rssDeltaKiB: kib(after.rss - before.rss),
          ...metrics,
        }),
      );
      expect(stamp).toMatch(/^[a-f0-9]{64}$/u);
      expect(metrics).toEqual({
        addressQueries: 2,
        addressRows: 5,
        membershipQueries: 2,
      });
    } finally {
      await clean();
    }
  },
  30_000,
);
