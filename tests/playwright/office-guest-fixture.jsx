import '../../client/styles.css';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import {
  AuthenticationProvider,
  authenticationClientToken,
} from '@nocobase/app-plugin-authentication/client';
import { Route, Routes } from 'react-router';
import Invitation from '/node_modules/@nocobase/app-plugin-users/client/pages/accept-invitation-page.tsx';
import users from '/node_modules/@nocobase/app-plugin-users/client/locales/en-US.ts';
import Login from '../../client/pages/auth/login.tsx';
import Forgot from '../../client/pages/auth/forgot-password.tsx';
import Reset from '../../client/pages/auth/reset-password.tsx';
import Device from '../../client/pages/auth/device.tsx';
import en from '../../client/locales/en-US.ts';
import authentication from '/node_modules/@nocobase/app-plugin-authentication/client/locales/en-US.ts';
const enabled = !location.search.includes('unavailable');
let retry = location.search.includes('retry');
window.calls = [];
await renderWithApp(
  <AuthenticationProvider>
    <Routes>
      <Route path='/invite/:token' element={<Invitation />} />
      <Route path='/login' element={<Login />} />
      <Route path='/device' element={<Device />} />
      <Route path='/forgot-password' element={<Forgot />} />
      <Route path='/reset-password' element={<Reset />} />
    </Routes>
  </AuthenticationProvider>,
  {
    namespace: 'crm',
    application: { namespace: 'crm', resources: en },
    namespaces: {
      '@nocobase/app-plugin-users': {
        'en-US': async () => ({ default: users }),
      },
      '@nocobase/app-plugin-authentication': {
        'en-US': async () => ({ default: authentication }),
      },
    },

    fetch: answerApi(({ method, path, json }) => {
      window.calls.push(method + ' ' + path);
      if (
        method === 'POST' &&
        path === 'users/invitations/lookup' &&
        ['expired', 'revoked', 'accepted', 'not_found'].includes(json.token)
      ) {
        return Response.json(
          {
            error: {
              status: 'GONE',
              reason: 'INVITATION_' + json.token.toUpperCase(),
              message: 'Unavailable',
            },
          },
          { status: 410 },
        );
      }
      if (method !== 'GET' || path !== 'authentication/capabilities')
        throw Error('Unexpected request');
      if (retry) {
        retry = false;
        return new Response(null, { status: 503 });
      }
      return { data: { passwordResetAvailable: enabled } };
    }),
    services: (app) =>
      app.container.instance(authenticationClientToken, {
        getSession: async () => ({ data: null }),
      }),
  },
);
