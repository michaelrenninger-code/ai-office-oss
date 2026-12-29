// @vitest-environment node
import { fixture } from './acquisition-fixture.js';
import { provisionSyntheticSeller } from './acquisition-owner.js';
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import type { Bundle } from '../../server/providers/crm/acquisition-model.js';
// The real migrator loads historical TS migrations with .js specifiers.
// Use the project's existing TS loader convention rather than editing history.
register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '1');
vi.stubEnv('OFFICE_ACQUISITION_MANDATE', 'synthetic');
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'test-auth-secret-at-least-32-characters',
      trustedOrigins: ['http://localhost'],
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
for (const scenario of [
  'fact',
  'event',
  'both',
  'missingFact',
  'missingEvent',
  'unrelated',
  'parallel',
  'rollback',
  'recovery',
  'employer',
  'countries',
]) {
  test(
    'protect import histories: ' + scenario,
    async ({ testApp, connection }) => {
      const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
      await provisionSyntheticSeller(admin);
      const send = async (
        bundle: Bundle,
        confirmation?: string,
        key = Date.now() + '.' + randomUUID(),
      ) =>
        admin.fetch('/workspace/acquisition/import', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            Origin: 'http://localhost',
            'Idempotency-Key': key,
          },
          body: JSON.stringify({
            action: confirmation ? 'commit' : 'preview',
            bundle,
            confirmation,
          }),
        });

      const token = async (b: Bundle, expectedConflicts: string[] = []) => {
        const r = await send(b);
        expect(r.status).toBe(200);
        const { data } = await r.json();
        expect(data.conflicts).toEqual(expectedConflicts);
        return data.token as string;
      };
      const commit = async (b: Bundle) =>
        expect((await send(b, await token(b))).status).toBe(200);
      const rows = (table: string) =>
        connection.query.selectFrom(table).selectAll().execute();
      const snapshot = async () =>
        Promise.all(
          [
            'officeAcqFacts',
            'officeAcqEvents',
            'officeAcqEventPeople',
            'officeAcqMembers',
            'officeAcqPeople',
            'officeAcqTerms',
            'officeAcqSources',
            'mutationReceipts',
          ].map(async (table) =>
            (await rows(table)).map((row) => JSON.stringify(row)).sort(),
          ),
        );
      const base = fixture(scenario);
      if (scenario === 'countries') {
        base.companies[0].country = 'DE';
        base.companies[0].contacts[0].country = 'AT';
      }
      await commit(base);
      if (scenario === 'countries') {
        const company = await connection.query
          .selectFrom('crmCompanies')
          .select(['id', 'country'])
          .where('name', '=', base.companies[0].name)
          .executeTakeFirstOrThrow();
        expect(company.country).toBe('DE');
        const read = async () =>
          (
            await (
              await admin.fetch(
                '/workspace/acquisition?companyId=' + String(company.id),
              )
            ).json()
          ).data[0];
        expect((await read()).summary.contacts).toMatchObject([
          { country: 'AT' },
        ]);
        const blank = structuredClone(base);
        blank.companies[0].country = '';
        blank.companies[0].contacts[0].country = '';
        await commit(blank);
        expect((await read()).summary.contacts).toMatchObject([
          { country: 'AT' },
        ]);
        expect(
          (
            await connection.query
              .selectFrom('crmCompanies')
              .select('country')
              .where('id', '=', company.id)
              .executeTakeFirstOrThrow()
          ).country,
        ).toBe('DE');
        return;
      }
      if (scenario === 'employer') {
        const view = async () =>
          (
            await (
              await admin.fetch('/workspace/acquisition?mandate=synthetic')
            ).json()
          ).data
            .rows as import('../../server/providers/crm/acquisition-model.js').CompanySummary[];
        const initial = await view();
        const from = initial.find((r) => r.name === base.companies[0].name)!;
        const to = initial.find((r) => r.name === base.companies[1].name)!;
        const person = from.contacts[0];
        const events = async () =>
          (
            await (
              await admin.fetch(
                '/workspace/acquisition?timeline=1&companyId=' + from.id,
              )
            ).json()
          ).data;
        const original = await events();
        expect(original).toHaveLength(1);
        const prior = await token(base);
        const response = await admin.fetch('/contacts/' + person.id, {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            Origin: 'http://localhost',
            'Idempotency-Key': Date.now() + '.' + randomUUID(),
          },
          body: JSON.stringify({
            companyId: to.id,
            name: 'Renamed synthetic contact',
          }),
        });
        expect(response.status).toBe(200);
        expect((await send(base, prior)).status).toBe(409);
        const after = await view();
        const former = after.find((r) => r.id === from.id)!;
        const current = after.find((r) => r.id === to.id)!;
        expect(former.contacts).toEqual([]);
        expect(current.contacts).toMatchObject([
          { id: person.id, current: true, name: 'Renamed synthetic contact' },
        ]);
        expect(former.employment).toMatchObject([
          {
            contactId: person.id,
            validFrom: expect.any(String),
            validTo: expect.any(String),
          },
        ]);
        expect(current.employment).toMatchObject([
          {
            contactId: person.id,
            validFrom: former.employment![0].validTo,
            validTo: null,
          },
        ]);
        expect(await events()).toEqual(original);
        const profile = await (
          await admin.fetch('/workspace/acquisition?companyId=' + from.id)
        ).json();
        expect(profile.data[0].summary.employment).toEqual(former.employment);
        const history = await (
          await admin.fetch(
            '/workspace/acquisition?timeline=1&contactId=' + person.id,
          )
        ).json();
        expect(history.data).toEqual(original);
        const moved = structuredClone(base);
        moved.companies[1].contacts = moved.companies[0].contacts.splice(0);
        await commit(moved);
        expect(await events()).toEqual(original);
        expect(
          (await view()).find((r) => r.id === to.id)?.contacts,
        ).toHaveLength(1);
        return;
      }
      const a = structuredClone(base);
      if (scenario === 'missingFact') a.companies[0].facts[0].key = 'missing';
      if (scenario === 'missingEvent') a.events![0].externalId = 'missing';
      const b = structuredClone(a);
      a.companies[0].facts[0].detail = 'proposal A';
      a.events![0].summary = 'plan A';
      if (scenario === 'rollback')
        a.companies[1].industry = 'Verbindungstechnik';
      // A changed source industry must be caught at preview and rejected on
      // direct commit as well. Keep the independent rollback assertions below.
      const old = await token(
        a,
        scenario === 'rollback'
          ? ['SOURCE_INDUSTRY_MISMATCH:' + a.companies[1].externalId]
          : [],
      );
      if (scenario === 'recovery') {
        const key = Date.now() + '.' + randomUUID();
        const before = await snapshot();
        expect((await send(a, old, key)).status).toBe(200);
        const saved = await snapshot();
        expect(saved.map((v, i) => v.length - before[i].length)).toEqual([
          1, 1, 1, 0, 0, 0, 0, 1,
        ]);
        expect(
          (await send(a, old, key)).headers.get('Idempotency-Replayed'),
        ).toBe('true');
        expect((await send(b, old, key)).status).toBe(409);
        vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
        try {
          expect((await send(a, old, key)).status).toBe(403);
        } finally {
          vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '1');
        }
        expect(await snapshot()).toEqual(saved);
        return;
      }
      if (scenario === 'parallel') {
        const before = await snapshot();
        const results = await Promise.all([send(a, old), send(a, old)]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        const after = await snapshot();
        expect(after.map((v, i) => v.length - before[i].length)).toEqual([
          1, 1, 1, 0, 0, 0, 0, 1,
        ]);
        return;
      }
      if (scenario !== 'rollback') {
        if (!['event', 'missingEvent'].includes(scenario))
          b.companies[0].facts[0].detail = 'proposal B';
        if (!['fact', 'missingFact'].includes(scenario))
          b.events![0].summary = 'plan B';
        if (scenario === 'unrelated') {
          b.companies[0].facts[0].key = 'other';
          b.events![0].externalId = 'other';
        }
        await commit(b);
      }
      if (scenario === 'unrelated') {
        expect(await token(a)).toBe(old);
        expect((await send(a, old)).status).toBe(200);
        return;
      }
      const before = await snapshot();
      expect((await send(a, old)).status).toBe(409);
      expect(await snapshot()).toEqual(before);
      if (scenario === 'rollback') a.companies[1].industry = 'Hydraulik';
      expect(await token(a)).not.toBe(old);
      await commit(a);
    },
  );
}
