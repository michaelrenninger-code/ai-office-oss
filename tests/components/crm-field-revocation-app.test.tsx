import '../setup/office-server-bytes.js';
import { randomUUID } from 'node:crypto';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { renderWithApp } from '@nocobase/app-testing/client';
import { createTestApp } from '@nocobase/app-testing/server';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { FieldLabelProvider } from '../../client/components/crm/field-label-provider.js';
import { crmEn } from '../../client/locales/crm/index.js';
import EntityDetail from '../../client/pages/crm-entity-detail.js';
import { fieldsFor } from '../../server/providers/crm/schema.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

// The page uses the production CRM query hooks. No mailbox is connected in
// this fixture, and mail is exercised separately in record-mail.test.tsx.
vi.mock('../../client/components/crm/mail.js', async (load) => ({
  ...(await load<object>()),
  useMailSetup: () => ({
    can: false,
    accounts: [],
    providers: [],
    senders: [],
    loading: false,
  }),
  useMailComposer: () => ({ available: false, composer: null }),
}));

const origin = 'http://localhost';
const role = 'crm-sales-representative';
const revisionPath = '/workspace/accessRevision';

async function write(
  session: TestSession,
  method: 'POST' | 'PATCH',
  path: string,
  body: object,
) {
  const response = await session.fetch(path, {
    method,
    headers: {
      Origin: origin,
      'content-type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  const status = method === 'POST' ? 201 : 200;
  if (response.status !== status)
    throw new Error(
      `${method} ${path} returned ${response.status}: ${JSON.stringify(result)}`,
    );
  return result.data;
}

it('keeps an open amount draft on an ordinary refresh and discards it when the real role loses that field', async ({
  onTestFinished,
}) => {
  register();
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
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
  onTestFinished(() => app.close());
  const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'field-test-seller@example.test',
    password: 'synthetic-member-123',
  };
  await write(admin, 'POST', '/users', {
    name: 'Field test seller',
    ...credentials,
    roleScopes: { app: [role] },
  });
  const seller = await signIn(app, credentials);
  const company = await write(seller, 'POST', '/companies', {
    name: 'Synthetic account',
  });
  const deal = await write(seller, 'POST', '/opportunities', {
    name: 'Synthetic deal',
    companyId: company.id,
    amount: 98765,
    currency: 'USD',
  });
  const path = '/opportunities/' + deal.id;
  const sets =
    app.application.container.resolve(authorizationToken).permissionSets;
  const original = await sets.get(role);
  if (!original) throw new Error('Missing representative Permission Set');
  const grants = original.grants.flatMap((grant) => {
    if (grant.resource.id !== 'crm.opportunities') return [grant];
    const actions = grant.actions.filter(({ action }) => action !== 'view');
    return actions.length ? [{ ...grant, actions }] : [];
  });
  const readAmount = (allowed: boolean) =>
    sets.update(role, {
      ...original,
      grants: [
        ...grants,
        {
          resource: { type: 'database.collection', id: 'crmOpportunities' },
          actions: [
            {
              action: 'read',
              policy: {
                type: 'database',
                recordAccess: ['allRecords'],
                fields: fieldsFor('opportunities').filter(
                  (field) => allowed || field !== 'amount',
                ),
              },
            },
          ],
        },
      ],
    });
  await readAmount(true);

  let queryClient!: QueryClient;
  function RecordView() {
    queryClient = useQueryClient();
    return <EntityDetail entity='opportunities' id={deal.id} />;
  }
  const session = { data: { user: seller.user } };
  const renderedRevisions: string[] = [];
  const late = Promise.withResolvers<void>();
  const captured = Promise.withResolvers<unknown>();
  const released = Promise.withResolvers<void>();
  let holdNextDetail = false;
  const view = await renderWithApp(
    <FieldLabelProvider>
      <RecordView />
    </FieldLabelProvider>,
    {
      route: path,
      locale: 'en-US',
      namespaces: { crm: { crm: crmEn } },
      strictTranslations: false,
      cookie: seller.cookie,
      server: {
        publicBasePath: app.publicBasePath,
        async fetch(request) {
          const pathname = new URL(request.url).pathname;
          const hold = holdNextDetail && pathname.endsWith('/api' + path);
          if (hold) holdNextDetail = false;
          const response = await app.fetch(request);
          if (pathname.endsWith('/api' + revisionPath)) {
            renderedRevisions.push((await response.clone().json()).data);
          }
          if (hold) {
            captured.resolve(
              (await response.clone().json()).data.record.amount,
            );
            await late.promise;
            released.resolve();
          }
          return response;
        },
      },
      services: (clientApp) => {
        clientApp.container.instance(authenticationClientToken, {
          getSession: async () => session,
          useSession: { get: () => session, subscribe: () => () => {} },
        });
      },
    },
  );
  onTestFinished(() => {
    late.resolve();
    view.unmount();
  });
  const amount = /98,765/;
  const user = userEvent.setup();
  await user.click(await screen.findByText(amount));
  const draft = await screen.findByDisplayValue('98765');
  fireEvent.change(draft, { target: { value: '88888' } });
  const initialRevision = renderedRevisions.at(-1);
  expect(initialRevision).toMatch(/^[a-f0-9]{64}$/);

  await write(seller, 'PATCH', path, { name: 'Refreshed synthetic deal' });
  await act(() => queryClient.invalidateQueries({ queryKey: ['crm'] }));
  const waitForRecord = () =>
    waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
        'Refreshed synthetic deal',
      );
    });
  await waitForRecord();
  expect(renderedRevisions.at(-1)).toBe(initialRevision);
  expect(screen.getByDisplayValue('88888')).toBe(draft);

  holdNextDetail = true;
  void queryClient.invalidateQueries({
    predicate: ({ queryKey }) => queryKey.at(-1) === path.slice(1),
  });
  expect(await captured.promise).toBe('98765');
  await readAmount(false);
  const restricted = await seller.fetch(path);
  expect(restricted.status).toBe(200);
  const { data: restrictedDetail } = await restricted.json();
  expect(restrictedDetail.record).toMatchObject({
    id: deal.id,
    name: 'Refreshed synthetic deal',
    currency: 'USD',
  });
  expect(restrictedDetail.record).not.toHaveProperty('amount');
  expect(restrictedDetail.permissions.edit).toBe(true);
  const recheck = () =>
    queryClient.invalidateQueries({
      queryKey: ['crm', seller.user.id, 'accessRevision'],
    });
  await act(recheck);
  await waitForRecord();
  expect(renderedRevisions.at(-1)).not.toBe(initialRevision);
  expect(screen.queryByText(amount)).toBeNull();
  expect(screen.queryByDisplayValue('88888')).toBeNull();
  await act(async () => {
    late.resolve();
    await released.promise;
  });
  expect(screen.queryByText(amount)).toBeNull();
  expect(screen.queryByDisplayValue('88888')).toBeNull();

  await readAmount(true);
  await act(recheck);
  await screen.findByText(amount);
  expect(screen.queryByDisplayValue('88888')).toBeNull();
}, 60_000);
