// @vitest-environment node

import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { officeSecurityFixture as fixture } from './office-security-session-fixture.js';

const operationKey = () => Date.now() + '.' + randomUUID();

async function denied(response: Response, status: number, reason: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  const body = await response.json();
  expect(body).toMatchObject({ error: { reason } });
  expect(body).not.toHaveProperty('data');
  expect(JSON.stringify(body)).not.toContain('office-operator@example.test');
}

it('uses current stored sessions for proof reads and retries across devices', async () => {
  const api = await fixture();
  try {
    const first = await api.signInCookie();
    const second = await api.signInCookie();
    expect(first).not.toBe(second);
    const key = operationKey();
    expect((await api.request(first, key)).status).toBe(200);
    expect((await api.request(second)).status).toBe(200);

    await api.users.revokeSessions(api.operator.id);
    // Exercise the configured cookie cache: the native unqualified lookup still sees this session.
    expect(
      await api.auth.getSession(new Headers({ cookie: second })),
    ).not.toBeNull();
    await denied(await api.request(first), 401, 'AUTHENTICATION_REQUIRED');
    await denied(
      await api.request(second, key),
      401,
      'AUTHENTICATION_REQUIRED',
    );

    const active = await api.signInCookie();
    const session = await api.auth.getSession(new Headers({ cookie: active }));
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(session!.session.expiresAt).getTime() + 1);
      await denied(await api.request(active), 401, 'AUTHENTICATION_REQUIRED');
      await denied(
        await api.request(active, key),
        401,
        'AUTHENTICATION_REQUIRED',
      );
    } finally {
      vi.useRealTimers();
    }
  } finally {
    await api.close();
  }
});

it('refuses disabled accounts and applies a settings grant revocation to both sessions', async () => {
  const api = await fixture();
  try {
    const first = await api.signInCookie();
    const second = await api.signInCookie();
    const key = operationKey();
    expect((await api.request(first, key)).status).toBe(200);
    expect((await api.request(second)).status).toBe(200);

    await api.authorization.permissionSets.revoke(api.grant.id);
    await denied(await api.request(first), 403, 'FORBIDDEN');
    await denied(await api.request(second, key), 403, 'FORBIDDEN');
    await denied(await api.request(second, operationKey()), 403, 'FORBIDDEN');

    await api.users.disable(api.operator.id);
    const blocked = await api.signIn();
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ code: 'ACCOUNT_DISABLED' });
    await denied(await api.request(first), 401, 'AUTHENTICATION_REQUIRED');
    await denied(
      await api.request(second, key),
      401,
      'AUTHENTICATION_REQUIRED',
    );
  } finally {
    await api.close();
  }
});

it('checks current grants again before returning the result of a running probe', async () => {
  const api = await fixture();
  try {
    const cookie = await api.signInCookie();
    const getSession = api.auth.getSession.bind(api.auth);
    let freshReads = 0;
    vi.spyOn(api.auth, 'getSession').mockImplementation(
      async (headers, options) => {
        if (options?.disableCookieCache && ++freshReads === 2)
          await api.authorization.permissionSets.revoke(api.grant.id);
        return getSession(headers, options);
      },
    );
    const key = operationKey();
    await denied(await api.request(cookie, key), 403, 'FORBIDDEN');
    expect(freshReads).toBe(2);
    await denied(await api.request(cookie), 403, 'FORBIDDEN');
    await denied(await api.request(cookie, key), 403, 'FORBIDDEN');
  } finally {
    await api.close();
  }
});
