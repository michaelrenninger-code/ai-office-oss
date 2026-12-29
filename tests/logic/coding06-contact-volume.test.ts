import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { DEFAULT_ADMIN_CREDENTIALS } from '@nocobase/app-plugin-authentication/testing';
import { createTestApp } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import {
  editorSession,
  mutate,
  origin,
} from '../playwright/office-editor-lifecycle-api.js';

register();

const referenceLimit = 5_000;
const visibleCount = referenceLimit + 1;
const desk = '/workspace/profileDesk';
const ids = Array.from(
  { length: visibleCount },
  (_, index) =>
    `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
);
const contactName = (number: number) =>
  `Sichtkontakt ${String(number).padStart(5, '0')}`;
const hiddenName = 'Unzugeordneter Privatkontakt';
const contact = z.object({
  id: z.string(),
  name: z.string(),
  companyId: z.string().nullable(),
});
const list = z.object({
  data: z.array(z.object({ id: z.string(), name: z.string() })),
  meta: z.object({ page: z.number(), pageSize: z.number(), total: z.number() }),
});
const envelope = z.object({ data: z.unknown() });
const idEnvelope = z.object({ id: z.string() });
const profileReference = z.object({
  id: z.uuid(),
  revision: z.number(),
  contacts: z.array(z.string()),
});

async function json(
  response: Promise<Response>,
  status = 200,
): Promise<unknown> {
  const result = await response;
  const payload = await result.text();
  assert.equal(result.status, status, payload.slice(0, 1000));
  return JSON.parse(payload) as unknown;
}

async function data(
  response: Promise<Response>,
  status = 200,
): Promise<unknown> {
  return envelope.parse(await json(response, status)).data;
}

it('keeps 5,001 visible contacts reachable through native relationship, filter and page paths while bounding explicit profile references', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const external = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('The contact volume fixture is offline'));
  let app: Awaited<ReturnType<typeof createTestApp>> | undefined;
  try {
    app = await createTestApp({
      createServer: createStandaloneServer,
      connections: ['main'],
      env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
      server: {
        env: {
          APP_SAMPLE_DATA: 'false',
          OFFICE_ACQUISITION_IMPORT: '0',
          OFFICE_SAMPLE_ROUND: '0',
          AI_OFFICE_PREVIEW_AUTOLOGIN: 'false',
        },
      },
      config: {
        app: { publicOrigin: origin },
        auth: {
          secret: 'isolated-contact-volume-secret-at-least-32-characters',
          trustedOrigins: [origin],
        },
        users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
        notification: {
          channels: {
            'system-email': {
              type: 'smtp',
              host: 'localhost',
              port: 465,
              secure: true,
              auth: { user: 'test@example.test', pass: 'test-password' },
              from: 'test@example.test',
            },
          },
        },
      },
    });
    const admin = await editorSession(app);
    const mandateId = 'c'.repeat(64);
    await app.connection.query
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        slug: 'coding06-contact-volume',
        ownerId: admin.user.id,
        label: 'Synthetisches Kontaktmandat',
        programIndustries: '[]',
      })
      .execute();
    const credentials = {
      email: 'coding06-volume@example.test',
      password: 'synthetic-contact-volume-password',
    };
    await data(
      mutate(admin, '/users', {
        ...credentials,
        name: 'Synthetischer Vertrieb',
        roleScopes: {
          app: ['crm-sales-representative', `office-acq-read-${mandateId}`],
        },
      }),
      201,
    );
    const session = await editorSession(app, credentials);
    const { id: companyId } = idEnvelope.parse(
      await data(
        mutate(session, '/companies', { name: 'Sichtbare Mengenfirma' }),
        201,
      ),
    );
    const hiddenId = randomUUID();
    const audit = {
      createdAt: '2026-04-04T12:00:00.000Z',
      updatedAt: '2026-04-04T12:00:00.000Z',
    };
    await app.database.transaction(async ({ query }) => {
      await query
        .insertInto('officeAcqMembers')
        .values({
          id: randomUUID(),
          mandateId,
          companyId,
          externalId: 'company-volume',
          industry: 'metal',
        })
        .execute();
      for (let offset = 0; offset < ids.length; offset += 90) {
        const batch = ids.slice(offset, offset + 90);
        await query
          .insertInto('crmContacts')
          .values(
            batch.map((id, index) => ({
              ...audit,
              id,
              companyId,
              name: contactName(offset + index + 1),
              email: `contact-${offset + index + 1}@example.test`,
              ownerId: session.user.id,
              createdById: session.user.id,
              gender: 'unknown',
              employed: true,
            })),
          )
          .execute();
        await query
          .insertInto('officeAcqPeople')
          .values(
            batch.map((contactId) => ({
              id: contactId,
              contactId,
              companyId,
              mandateId,
              externalId: contactId,
            })),
          )
          .execute();
      }
      await query
        .insertInto('crmContacts')
        .values({
          ...audit,
          id: hiddenId,
          name: hiddenName,
          companyId: null,
          email: 'hidden@example.test',
          ownerId: admin.user.id,
          createdById: admin.user.id,
          gender: 'unknown',
          employed: true,
        })
        .execute();
    });

    const tailId = ids[referenceLimit];
    const tail = { id: tailId, name: contactName(visibleCount), companyId };
    const lastPage = `page=${referenceLimit / 100 + 1}&pageSize=100&orderBy=name`;
    const related = `companyId=${companyId}&employed=true`;
    const detail = z
      .object({
        relatedTotals: z.object({ contacts: z.number() }),
        related: z.object({ contacts: z.array(contact) }),
      })
      .parse(await data(session.fetch(`/companies/${companyId}`)));
    expect(detail.relatedTotals.contacts).toBe(visibleCount);
    expect(detail.related.contacts.length).toBeGreaterThan(0);
    expect(detail.related.contacts.map(({ id }) => id)).not.toContain(tailId);
    for (const [parameters, page, expected] of [
      [lastPage, 51, [tail]],
      [`${related}&${lastPage}`, 51, [tail]],
      [
        `${related}&page=50&pageSize=100&orderBy=name`,
        50,
        ids
          .slice(4900, referenceLimit)
          .map((id, index) => ({ id, name: contactName(4901 + index) })),
      ],
      [`${related}&page=52&pageSize=100&orderBy=name`, 52, []],
    ] as const) {
      const pageResponse = list.parse(
        await json(session.fetch(`/contacts?${parameters}`)),
      );
      expect(pageResponse.meta).toEqual({
        page,
        pageSize: 100,
        total: visibleCount,
      });
      expect(pageResponse.data).toEqual(
        expected.map(({ id, name }) => ({ id, name })),
      );
    }
    const selection = list.parse(
      await json(
        session.fetch(
          `/contacts?${related}&selection=name&page=6&orderBy=name`,
        ),
      ),
    );
    expect(selection.meta).toEqual({
      page: 6,
      pageSize: 1000,
      total: visibleCount,
    });
    expect(selection.data).toEqual([{ id: tail.id, name: tail.name }]);
    for (const [name, expected] of [
      [tail.name, [{ id: tail.id, name: tail.name }]],
      [hiddenName, []],
    ] as const) {
      const filtered = list.parse(
        await json(session.fetch(`/contacts?q=${encodeURIComponent(name)}`)),
      );
      expect(filtered.data).toEqual(expected);
      expect(filtered.meta.total).toBe(expected.length);
    }
    expect(
      z
        .object({ record: contact })
        .parse(await data(session.fetch(`/contacts/${tailId}`))).record,
    ).toEqual(tail);
    expect((await session.fetch(`/contacts/${hiddenId}`)).status).toBe(404);

    const catalog = z
      .object({
        scopes: z.array(z.object({ id: z.string() })),
        contacts: z.array(contact.extend({ scope: z.string() })),
      })
      .parse(await data(mutate(session, desk, { action: 'catalog' })));
    expect(catalog.scopes).toEqual([{ id: mandateId }]);
    expect(catalog.contacts).toHaveLength(visibleCount);
    expect(catalog.contacts).toContainEqual({ ...tail, scope: mandateId });
    expect(catalog.contacts.some(({ id }) => id === hiddenId)).toBe(false);
    const profile = {
      id: '',
      revision: 0,
      name: 'Kontaktgrenze',
      scope: mandateId,
      icon: 'user',
      color: 'sand',
      labels: [],
      accounts: [],
      companies: [companyId],
      contacts: [],
      domains: [],
      excluded: [],
      draft: false,
    };
    const save = (contacts: readonly string[]) =>
      mutate(session, desk, {
        action: 'save',
        profile: { ...profile, contacts },
      });
    expect((await save(ids)).status).toBe(400);
    expect((await save([tailId, tailId])).status).toBe(400);
    expect((await save([hiddenId])).status).toBe(403);
    const selected = [...ids.slice(0, referenceLimit - 1), tailId];
    const stored = profileReference.parse(await data(save(selected)));
    expect(stored).toMatchObject({ revision: 1, contacts: selected });
    const filterRecords = (search: string) =>
      mutate(session, desk, {
        action: 'records',
        profileId: stored.id,
        search,
      });
    expect(
      z
        .array(z.object({ id: z.string(), kind: z.string() }))
        .parse(await data(filterRecords(tail.name))),
    ).toEqual([{ id: tail.id, kind: 'contacts' }]);
    expect(await data(filterRecords(hiddenName))).toEqual([]);
    expect(external).not.toHaveBeenCalled();
  } finally {
    try {
      await app?.close();
    } finally {
      external.mockRestore();
      vi.unstubAllEnvs();
    }
  }
}, 120_000);
