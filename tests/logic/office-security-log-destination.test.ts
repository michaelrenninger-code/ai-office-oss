// @vitest-environment node
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Application } from '@nocobase/app-server/application';
import {
  LoggingProvider,
  loggingToken,
  type AppLoggingConfig,
} from '@nocobase/app-server/logging';
import { describeAudit, type AuditConfig } from '@nocobase/audit';
import { AuditProvider } from '@nocobase/audit/runtime';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono } from 'hono';
import { expect, it } from 'vitest';

it('records loss of the only audit destination in the technical journal and resumes after repair', async () => {
  const storageDir = await mkdtemp(join(tmpdir(), 'office-log-destination-'));
  const logs = join(storageDir, 'logs');
  const blocked = join(storageDir, 'blocked');
  const expired = 'app.2001-01-01.000000.log';
  const recent = 'app.2001-01-01.000001.log';
  const canary = 'synthetic-private-log-canary';
  const router = new Hono();
  const container = new ServiceContainer();
  const config = {
    logging: {
      level: 'info',
      file: { enabled: true, name: 'app', retentionDays: 2 },
      console: { enabled: false },
    } satisfies AppLoggingConfig,
    audit: {
      captureBody: true,
      redact: { fields: ['privateNote'] },
      transports: {
        local: {
          driver: 'file',
          options: { path: 'blocked/audit.jsonl', retentionDays: 2 },
        },
      },
    } satisfies AuditConfig,
  };
  let mount: (() => Promise<void>) | undefined;
  const app = {
    appName: 'synthetic-office',
    container,
    config: { get: (key: string) => config[key as keyof typeof config] },
    paths: { storageDir, storage: (name: string) => join(storageDir, name) },
    addApiMiddleware: ({
      register,
    }: {
      register: (router: Hono) => Promise<void>;
    }) => {
      mount = () => register(router);
    },
  } as unknown as Application;
  const logging = new LoggingProvider(app);
  const audit = new AuditProvider(app);
  try {
    await mkdir(logs);
    await writeFile(blocked, 'guard');
    for (const [name, days] of [
      [expired, 3],
      [recent, 1],
    ] as const) {
      const file = join(logs, name);
      await writeFile(file, '{}\n');
      const age = new Date(Date.now() - days * 86_400_000);
      await utimes(file, age, age);
    }
    logging.register();
    container.resolve(loggingToken);
    expect(mount).toBeTypeOf('function');
    try {
      await mount!();
      router.post('/probe', describeAudit({ action: 'probe' }), async (c) =>
        c.json(await c.req.json(), 201),
      );
      async function send(sequence: number) {
        const payload = { sequence, privateNote: canary };
        const response = await router.request('/probe', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        expect(response.status).toBe(201);
        expect(await response.json()).toEqual(payload);
      }
      await send(1);
      expect(await readFile(blocked, 'utf8')).toBe('guard');
      await rm(blocked);
      await send(2);
    } finally {
      try {
        await audit.shutdown();
      } finally {
        await logging.shutdown();
      }
    }

    expect((await readdir(logs)).sort()).toEqual([
      recent,
      expect.stringMatching(/^app\.\d{4}-\d{2}-\d{2}\.\d{6}\.log$/),
    ]);
    const active = (await readdir(logs)).find((name) => name !== recent)!;
    const failure = await readFile(join(logs, active), 'utf8');
    expect(failure).not.toContain(canary);
    expect(failure).not.toContain(storageDir);
    expect(JSON.parse(failure)).toMatchObject({
      logger: 'audit',
      destination: 'local',
      msg: 'Could not write audit event.',
    });
    expect(await readFile(join(logs, recent), 'utf8')).toBe('{}\n');

    const segments = await readdir(blocked);
    expect(segments).toHaveLength(1);
    const recovered = await readFile(join(blocked, segments[0]!), 'utf8');
    expect(recovered).not.toContain(canary);
    expect(JSON.parse(recovered)).toMatchObject({
      action: 'probe',
      response: { sequence: 2, privateNote: '******' },
      request: { sequence: 2, privateNote: '******' },
    });
  } finally {
    await rm(storageDir, { recursive: true, force: true });
  }
});
