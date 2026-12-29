import { randomUUID } from 'node:crypto';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { previewDeveloperProposal } from '../../server/providers/crm/c-help-developer.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import { createProfileFromPreset } from '../../client/pages/profile-preview/profile-presets.js';
import type { Label, Profile } from '../../client/c-contract.js';
vi.mock('@nocobase/app-client', () => ({ createUuid: () => randomUUID() }));

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const origin = 'http://localhost';
const desk = '/workspace/profileDesk';
const test = createAppTest({
  scope: 'test',
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'synthetic-private-draft-contract-test',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
  },
});

function post(
  person: TestSession,
  body: unknown,
  path = desk,
  key = `${Date.now()}.${randomUUID()}`,
) {
  return person.fetch(path, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify(body),
  });
}

// An injected developer response. A graph of labels describes the proposed
// associations. It does not create receivables, deadlines or contact records.
function proposal(draft: Profile) {
  const labels = structuredClone(draft.labels);
  function add(name: string, kind: Label['kind'], ...related: Label[]) {
    const label = {
      id: randomUUID(),
      name,
      kind,
      icon: 'neutral',
      color: draft.color,
      active: true,
      related: related.map((l) => l.id),
    };
    labels.push(label);
    return label;
  }
  const [home, record, deadline, receipt] = labels;
  const family = add('Recht und Familie', 'area', record);
  const person = add('Beteiligte Person', 'contact', record);
  add('Fachrolle', 'role', person, record);
  const organization = add('Organisation', 'company', record);
  const document = add('Dokument', 'field', record, receipt);
  add('Aktenzeichen', 'field', document, record);
  const citation = add('Original-ID, Datum und Fundstelle', 'field', document);
  deadline.related.push(citation.id);
  for (const name of [
    'Behauptung',
    'Bestätigte Tatsache',
    'Bewertung',
    'Offene Frage',
  ])
    add(name, 'field', family, citation);
  const item = add('Posten', 'area', home, record, organization);
  for (const name of [
    'Rechnung',
    'Mahnung',
    'Gutschrift',
    'Zahlungsbeleg',
    'Teilzahlung',
    'Betrag und Währung',
    'Streitstand',
    'Fälligkeit laut Quelle',
  ])
    add(name, 'field', item, citation);
  return { version: 1, changes: { name: 'Privat', labels } };
}

test('P03 P05 private draft via developer preview, explicit save, correction, stale revision, foreign scope and withdrawal', async ({
  testApp,
  connection: { query: q },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const scope = 'a'.repeat(64);
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      slug: 'synthetic',
      label: 'Synthetic',
      ownerId: admin.user.id,
      programIndustries: '[]',
    })
    .execute();
  const credentials = {
    email: 'private-fixture@example.test',
    password: randomUUID(),
  };
  expect(
    (
      await post(
        admin,
        {
          ...credentials,
          name: 'Synthetic',
          roleScopes: {
            app: ['crm-sales-manager', 'office-acq-import-' + scope],
          },
        },
        '/users',
      )
    ).status,
  ).toBe(201);
  const user = await signIn(testApp, credentials);
  const { container } = testApp.application;
  const service = container.resolve(crmToken);
  const ctx = {
    q,
    service,
    actor: crmActor(service.authz, user.user),
    mail: container.resolve(mailServiceToken),
  };
  const draft = { ...createProfileFromPreset('private', 'de-DE'), scope };
  const changes = proposal(draft);
  const allowed = new Set(['labels', 'name'] as const);
  const preview = await previewDeveloperProposal(ctx, draft, allowed, changes);
  expect(preview).toMatchObject({
    name: 'Privat',
    draft: true,
    revision: 0,
    accounts: [],
    labels: changes.changes.labels,
  });
  async function call(body: object) {
    const response = await post(user, body);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  }
  expect((await call({ action: 'catalog' })).profiles).toEqual([]);
  for (const override of [
    { accounts: ['other'] },
    { scope: 'other' },
    { draft: false },
  ]) {
    await expect(
      previewDeveloperProposal(ctx, draft, allowed, {
        version: 1,
        changes: override,
      }),
    ).rejects.toMatchObject({ status: 403 });
  }
  const saved: Profile = await call({ action: 'save', profile: preview });
  const corrected = await previewDeveloperProposal(ctx, saved, allowed, {
    version: 1,
    changes: {
      labels: saved.labels.map((l) =>
        l.name === 'Streitstand'
          ? { ...l, name: 'Bestritten oder ungeklärt' }
          : l,
      ),
    },
  });
  const latest: Profile = await call({ action: 'save', profile: corrected });
  expect(latest).toMatchObject({ draft: true, revision: 2, id: saved.id });
  expect(latest.labels.at(-2)?.name).toBe('Bestritten oder ungeklärt');
  expect((await call({ action: 'catalog' })).profiles).toEqual([latest]);
  expect(
    (await post(user, { action: 'save', profile: corrected })).status,
  ).toBe(409);
  await expect(
    previewDeveloperProposal(
      ctx,
      { ...latest, id: randomUUID() },
      allowed,
      changes,
    ),
  ).rejects.toMatchObject({ status: 403 });
  await q
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('subjectId', '=', user.user.id)
    .where('permissionSetKey', '=', 'office-acq-import-' + scope)
    .execute();
  await expect(
    previewDeveloperProposal(ctx, latest, allowed, changes),
  ).rejects.toMatchObject({ status: 403 });
  expect((await post(user, { action: 'save', profile: latest })).status).toBe(
    403,
  );
});
