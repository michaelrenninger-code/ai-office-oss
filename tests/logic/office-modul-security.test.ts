import { it, expect } from 'vitest';
import { AppConfig, defaultAppConfigs } from '@nocobase/app-server/config';
import auth from '../../server/config/auth.js';
import session from '../../server/config/session.js';
import logging from '../../server/config/logging.js';

it('loads native sign-in, session and log defaults without creating an account or touching a live store', async () => {
  const defaults = defaultAppConfigs({ auth, session, logging });
  const runtime = {
    env: { NODE_ENV: 'production' },
    paths: { storage: (key: string) => '/isolated/' + key },
    routing: { publicBasePath: '/office' },
  };
  const config = new AppConfig();
  await config.loadAll();
  config.mergeDefaults(defaults(runtime as never));
  config.defineSections(defaults.sections!);
  expect(config.get('auth.emailAndPassword')).toMatchObject({
    enabled: true,
    autoSignIn: false,
    disableSignUp: true,
  });
  expect(config.get('auth.passwordReset.enabled')).toBe(true);
  expect(config.get('auth.session.storeSessionInDatabase')).toBe(true);
  expect(config.get('auth.account.encryptOAuthTokens')).toBe(true);
  expect(config.get('session.cookie')).toMatchObject({
    path: '/office',
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
  });
  expect(config.get('session.lifetime')).toMatchObject({
    absolute: '2h',
    rolling: true,
  });
  expect(config.get('logging.file')).toMatchObject({
    enabled: true,
    retentionDays: 7,
    maxFileSizeMB: 10,
    maxTotalSizeMB: 500,
  });
  const origins = config.get('auth.trustedOrigins') as (r: Request) => string[];
  expect(origins(new Request('https://outside.example.invalid'))).toEqual([]);
});
import { inspectSecurity } from '../../server/providers/crm/office-security.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
it('separates audit destinations from technical log rotation and denies delegated readers', async () => {
  const actor = {
    id: 'u',
    capabilities: { 'settings.manage': true },
    decisions: {},
  } as unknown as Actor;
  const read = (key: string) =>
    key === 'audit'
      ? {
          transports: {
            local: {
              driver: 'file',
              options: { path: 'private.jsonl', retentionDays: 30 },
            },
            remote: { driver: 'other' },
          },
        }
      : undefined;
  const result = await inspectSecurity(actor, read);
  expect(result).toMatchObject({
    technicalDays: null,
    fileDays: [30],
    audit: 'configured',
    otherDestinations: true,
  });
  expect(JSON.stringify(result)).not.toContain('private.jsonl');
  await expect(
    inspectSecurity({ ...actor, via: 'other' } as unknown as Actor, read),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    await inspectSecurity(actor, () => ({ enabled: false })),
  ).toMatchObject({ audit: 'off', fileDays: [] });
});
