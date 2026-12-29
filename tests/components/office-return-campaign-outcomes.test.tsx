import '../setup/office-server-bytes.js';
import { randomUUID } from 'node:crypto';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { renderWithApp } from '@nocobase/app-testing/client';
import { createTestApp } from '@nocobase/app-testing/server';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { act, screen, within } from '@testing-library/react';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { CampaignResults } from '../../client/pages/settings/office-return-campaign-report.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import {
  campaignReturn,
  readCampaignOutcomes,
  type CampaignReturnCommand,
  type CampaignReturnTarget,
} from '../../server/providers/crm/office-return-campaign.js';
import { CrmError } from '../../server/providers/crm/schema.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

const origin = 'http://localhost';
const path = 'workspace/campaignResultsFixture';
const role = 'crm-sales-representative';
const day = (date: number) =>
  new Date(Date.UTC(2027, 0, date, 12)).toISOString();
const now = () => Date.parse(day(6));
const scope = { office: 'fixture', campaign: 'Customer follow-up' };

async function write(
  admin: TestSession,
  method: 'POST' | 'PATCH',
  path: string,
  body: object,
) {
  const response = await admin.fetch(path, {
    method,
    headers: {
      Origin: origin,
      'content-type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(method === 'POST' ? 201 : 200);
}

it('reads authorized campaign proofs into distinct company counts and drops them after a live role change', async ({
  onTestFinished,
}) => {
  register();
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const app = await createTestApp({
    createServer: createStandaloneServer,
    env: { ...process.env, NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    config: {
      app: { publicOrigin: origin },
      auth: {
        secret: 'test-auth-secret-at-least-32-characters',
        trustedOrigins: [origin],
      },
      users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    },
  });
  onTestFinished(() => app.close());
  const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'outcome-owner@example.test',
    password: 'synthetic-outcome-test-password',
  };
  await write(admin, 'POST', '/users', {
    name: 'Outcome owner',
    ...credentials,
    roleScopes: { app: [role] },
  });
  const session = await signIn(app, credentials);
  const crm = app.application.container.resolve(crmToken);
  const actor = () => crmActor(crm.authz, { id: session.user.id });
  const q = app.connection.query;
  const account = randomUUID();
  await q
    .insertInto('mailAccounts')
    .values({
      id: account,
      userId: session.user.id,
      providerType: 'synthetic',
      providerName: 'synthetic',
      credentialReference: 'fixture-no-credential',
      address: credentials.email,
      scopes: '[]',
      status: 'active',
      createdAt: day(1),
      updatedAt: day(1),
    })
    .execute();

  const first = await crm.save(actor(), 'companies', {
    name: 'Same display name',
  });
  const second = await crm.save(actor(), 'companies', {
    name: 'Same display name',
  });
  const proofIds: string[] = [];
  async function selected(name: string, company: string, accepted: boolean) {
    const address = name + '@example.test';
    const contact = await crm.save(actor(), 'contacts', {
      name,
      companyId: company,
      email: address,
      employed: true,
    });
    const original = randomUUID();
    await q
      .insertInto('mailMessages')
      .values({
        id: original,
        accountId: account,
        providerMessageId: 'original-' + name,
        internetMessageId: '<' + original + '@example.test>',
        sender: JSON.stringify({ address: credentials.email }),
        recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
        references: '[]',
        replyTo: '[]',
        attachments: '[]',
        subject: 'Synthetic original',
        sentAt: day(1),
        sortAt: day(1),
        createdAt: day(1),
        updatedAt: day(1),
      })
      .execute();
    if (accepted) {
      const id = randomUUID();
      proofIds.push(id);
      // A test fixture for Mail's persisted acknowledgement; no send call.
      await q
        .insertInto('mailSubmissions')
        .values({
          id,
          accountId: account,
          providerMessageId: 'original-' + name,
          idempotencyKey: randomUUID(),
          requestFingerprint: '0'.repeat(64),
          status: 'accepted',
          createdAt: day(1),
          updatedAt: day(1),
        })
        .execute();
    }
    return {
      source: {
        ...scope,
        account,
        company,
        site: 'office',
        contact: contact.id,
        tracking: name,
        original,
      },
      step: 'manual',
      address,
      dueAt: day(3),
      gapDays: 2,
      zone: 'Europe/Berlin',
      retry: { delayHours: 24, expiresHours: 72 },
    } satisfies CampaignReturnTarget;
  }

  type Feedback = Extract<
    CampaignReturnCommand,
    { type: 'feedback' }
  >['response'];
  async function record(
    target: CampaignReturnTarget,
    kind: Exclude<Feedback['kind'], 'away'>,
    sender = target.address,
    receivedAt = day(4),
  ) {
    const id = randomUUID();
    await q
      .insertInto('mailMessages')
      .values({
        id,
        accountId: account,
        providerMessageId: id,
        sender: JSON.stringify({ address: sender }),
        recipients: JSON.stringify({
          to: [{ address: credentials.email }],
          cc: [],
          bcc: [],
        }),
        inReplyTo: '<' + target.source.original + '@example.test>',
        references: '[]',
        attachments: '[]',
        replyTo: '[]',
        subject: 'Synthetic reply',
        sortAt: day(4),
        receivedAt,
        createdAt: day(4),
        updatedAt: day(4),
      })
      .execute();
    await campaignReturn(
      crm,
      actor(),
      target,
      {
        type: 'feedback',
        messageId: id,
        response: { kind },
      },
      now,
    );
    return id;
  }
  const main = await selected('main', first.id, true);
  const additional = await selected('additional', first.id, true);
  const extra = await selected('extra', first.id, false);
  const other = await selected('other', second.id, false);
  const optedOut = await record(main, 'interest');
  await campaignReturn(
    crm,
    actor(),
    main,
    {
      type: 'feedback',
      messageId: optedOut,
      response: { kind: 'optOut' },
    },
    now,
  );
  const interest = await record(
    additional,
    'interest',
    additional.address,
    day(9),
  );
  const repeatInterest = await record(extra, 'interest');
  await record(other, 'interest');
  await record(main, 'personalReply');
  await record(other, 'inquiry');
  const bounce = await record(
    other,
    'permanentFailure',
    'postmaster@example.test',
  );
  await expect(
    campaignReturn(
      crm,
      actor(),
      other,
      {
        type: 'feedback',
        messageId: bounce,
        response: { kind: 'interest' },
      },
      now,
    ),
  ).rejects.toMatchObject({ status: 409 });
  await record(other, 'delivered', 'postmaster@example.test');

  const targets = [main, additional, extra, other, main];
  await expect(
    readCampaignOutcomes(
      crm,
      actor(),
      {
        ...scope,
        campaign: 'Different campaign',
      },
      targets,
      now,
    ),
  ).rejects.toMatchObject({ status: 403 });

  const previous = await readCampaignOutcomes(
    crm,
    actor(),
    scope,
    targets,
    now,
  );
  const stages = Object.fromEntries(
    previous.stages.map((row) => [row.stage, row]),
  );
  expect(stages.accepted.companies.map(({ id }) => id)).toEqual([first.id]);
  expect(
    stages.accepted.companies[0].proofs.map(({ reference }) => reference),
  ).toEqual(proofIds);
  expect(stages.interest.companies.map(({ id }) => id)).toEqual([
    first.id,
    second.id,
  ]);
  expect(stages.personalReply.companies.map(({ id }) => id)).toEqual([
    first.id,
  ]);
  expect(stages.inquiry.companies.map(({ id }) => id)).toEqual([second.id]);
  for (const stage of ['delivered', 'offer', 'order'])
    expect(stages[stage]).toEqual({ stage, source: null, companies: [] });
  expect(stages.interest.companies[0].proofs).toMatchObject([
    { reference: interest, at: day(4) },
    { reference: repeatInterest },
  ]);

  // The merged Mail reader corrects remote clock skew with the local
  // ingestion timestamp. It must not project later ingestion into history.
  const earlier = await readCampaignOutcomes(crm, actor(), scope, targets, () =>
    Date.parse(day(3)),
  );
  expect(
    earlier.stages
      .filter(({ companies }) => companies.length)
      .map(({ stage }) => stage),
  ).toEqual(['accepted']);

  let client!: QueryClient;
  function Report() {
    client = useQueryClient();
    return <CampaignResults path={path} />;
  }
  const signedIn = { data: { user: session.user } };
  const rendered = await renderWithApp(<Report />, {
    locale: 'en-US',
    strictTranslations: false,
    cookie: session.cookie,
    server: {
      publicBasePath: app.publicBasePath,
      async fetch(request) {
        if (!new URL(request.url).pathname.endsWith('/api/' + path))
          return app.fetch(request);
        expect(request.headers.get('cookie')).toContain(session.cookie);
        try {
          return Response.json({
            data: await readCampaignOutcomes(crm, actor(), scope, targets, now),
          });
        } catch (error) {
          if (!(error instanceof CrmError)) throw error;
          return Response.json(
            { error: { message: error.message } },
            { status: error.status },
          );
        }
      },
    },
    services: (app) => {
      app.container.instance(authenticationClientToken, {
        getSession: async () => signedIn,
        useSession: { get: () => signedIn, subscribe: () => () => {} },
      });
    },
  });
  onTestFinished(() => rendered.unmount());
  await screen.findByText(interest, { exact: false });
  const stage = (name: string) =>
    within(screen.getByRole('heading', { name }).closest('li')!);
  expect(
    stage('Interest').getByText('2 companies with evidence'),
  ).toBeVisible();
  expect(
    stage('Provider acceptance').getByText('1 company with evidence'),
  ).toBeVisible();
  expect(
    stage('Delivery').getByText('Evidence source not connected'),
  ).toBeVisible();
  expect(screen.queryByText(optedOut, { exact: false })).toBeNull();

  const setRole = (app: string[]) =>
    write(admin, 'PATCH', '/users/' + session.user.id, { roleScopes: { app } });
  const refreshAccess = () =>
    client.invalidateQueries({
      queryKey: ['crm', session.user.id, 'accessRevision'],
    });
  await setRole([]);
  await expect(
    readCampaignOutcomes(crm, actor(), scope, targets, now),
  ).rejects.toMatchObject({ status: 403 });
  await act(refreshAccess);
  await screen.findByRole('alert');
  expect(screen.queryByText(interest, { exact: false })).toBeNull();
  expect(screen.queryByText('Same display name')).toBeNull();

  await setRole([role]);
  await act(refreshAccess);
  await screen.findByText(interest, { exact: false });
  expect(
    stage('Interest').getByText('2 companies with evidence'),
  ).toBeVisible();
}, 60_000);
