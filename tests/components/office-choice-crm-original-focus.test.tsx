import { apiClientToken } from '@nocobase/app-client';
import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { MailClient, mailClientToken } from '@nocobase/app-plugin-mail/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import deDE from '../../client/locales/de-DE.js';
import type { OfficeOriginal } from '../../client/pages/settings/office-original-picker.js';
import { OfficeOriginalRecord } from '../../client/pages/settings/office-original-record.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { practiceCases } from '../logic/helpers/coding06-cases.js';

it('restores a demometal-potenzial CRM drawer only after authorized return and trigger readiness', async () => {
  const companyId = '93c16dda-27bc-4790-8c48-b03efdf2c654';
  const original: OfficeOriginal = {
    id: 'company-original',
    label: 'Synthetische Firma',
    kind: 'crm',
    context: { entity: 'companies', id: companyId },
    version: 'v1',
    token: 'company-original-v1',
    refs: ['test-company'],
    source: JSON.stringify(practiceCases['demometal-potenzial'].source),
  };
  const routes: AppClientRegisteredRoute[] = [
    {
      path: '/companies/:id',
      id: 'companies',
      name: 'Companies',
      packageName: 'test',
      source: 'application',
      auth: 'required',
      authz: 'skip',
      componentLoader: async () => ({ default: () => null }),
    },
  ];
  let resolve: (value: boolean) => void = () => undefined;
  const waiting = new Promise<boolean>((done) => {
    resolve = done;
  });
  const verify = vi
    .fn(async () => true)
    .mockResolvedValueOnce(true)
    .mockReturnValueOnce(waiting);
  const scene = (disabled: boolean) => (
    <RouteTreeProvider routes={routes}>
      <OfficeOriginalRecord
        original={original}
        language='de-DE'
        potential
        disabled={disabled}
        verify={verify}
      />
    </RouteTreeProvider>
  );
  const view = await renderWithApp(scene(false), {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
    fetch: answerApi(({ path }) =>
      path === 'authorization/permissions'
        ? { data: { unrestricted: false, permissions: [] } }
        : new Response(null, { status: 404 }),
    ),
    services(app) {
      const session = () => ({
        data: {
          user: { id: 'synthetic-user' },
          session: { id: 'synthetic-session' },
        },
      });
      app.container.instance(authenticationClientToken, {
        useSession: { get: session, subscribe: () => () => undefined },
        getSession: async () => session(),
      });
      app.container.singleton(
        mailClientToken,
        (resolver) => new MailClient(resolver.resolve(apiClientToken)),
      );
      app.container.singleton(
        authorizationClientToken,
        (resolver) => new AuthorizationClient(resolver.resolve(apiClientToken)),
      );
    },
  });
  const user = userEvent.setup();
  const trigger = screen.getByRole('button', { name: 'CRM-Original öffnen' });
  await user.click(trigger);
  expect(await screen.findByRole('dialog')).toBeVisible();
  view.rerender(scene(true));
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(trigger).toBeDisabled();
  expect(trigger).not.toHaveFocus();
  await act(async () => {
    resolve(true);
  });
  expect(trigger).not.toHaveFocus();
  view.rerender(scene(false));
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(verify.mock.calls).toEqual([[original], [original]]);
});
