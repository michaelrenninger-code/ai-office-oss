// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { officeSecurityFixture } from './office-security-session-fixture.js';

const path = 'http://localhost/systemSettings/officeSecurity';

it('withholds security configuration from revoked or expired stored sessions', async () => {
  const api = await officeSecurityFixture();
  const read = (cookie?: string) =>
    api.fetch(new Request(path, { headers: cookie ? { cookie } : {} }));
  async function expectDenied(response: Response) {
    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await response.json();
    expect(body).toMatchObject({
      error: { reason: 'AUTHENTICATION_REQUIRED' },
    });
    expect(body).not.toHaveProperty('data');
  }
  try {
    const cookie = await api.signInCookie();
    const active = await read(cookie);
    expect(active.status).toBe(200);
    expect(active.headers.get('Cache-Control')).toBe('private, no-store');
    const payload = await active.json();
    expect(payload).toMatchObject({
      data: { storedSessions: true, technicalDays: 7, fileDays: [11] },
    });
    expect(JSON.stringify(payload)).not.toContain('private-config-canary');

    await api.users.revokeSessions(api.operator.id);
    expect(await api.auth.getSession(new Headers({ cookie }))).not.toBeNull();
    await expectDenied(await read(cookie));
    await expectDenied(await read());

    const freshCookie = await api.signInCookie();
    const session = await api.auth.getSession(
      new Headers({ cookie: freshCookie }),
    );
    expect(session).not.toBeNull();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(session!.session.expiresAt).getTime() + 1);
    await expectDenied(await read(freshCookie));
  } finally {
    vi.useRealTimers();
    await api.close();
  }
});
