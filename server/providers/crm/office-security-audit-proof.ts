import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Application } from '@nocobase/app-server/application';
import { loggingToken } from '@nocobase/app-server/logging';
import { describeAudit } from '@nocobase/audit';
import { AuditProvider } from '@nocobase/audit/runtime';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono } from 'hono';
import { z } from 'zod';

const retentionDays = 2;
const probeBody = z.object({ sequence: z.number(), privateNote: z.string() });
const segment = z.object({
  action: z.literal('probe'),
  request: probeBody,
  response: probeBody,
});
const outcome = (passed: boolean) =>
  passed ? ('passed' as const) : ('failed' as const);

export async function auditFileProof() {
  const storageDir = await mkdtemp(join(tmpdir(), 'office-audit-'));
  const file = (name: string) => join(storageDir, name);
  try {
    const router = new Hono();
    const container = new ServiceContainer();
    let reportedFailure = false;
    let reports = 0;
    container.instance(loggingToken, {
      getLogger: () => ({
        error: ({ destination }: { destination?: string }, message: string) => {
          reports++;
          if (
            destination === 'blocked' &&
            message === 'Could not write audit event.'
          )
            reportedFailure = true;
        },
      }),
    } as never);
    const audit = {
      captureBody: true,
      redact: { fields: ['privateNote'] },
      transports: {
        healthy: {
          driver: 'file',
          options: { path: 'proof.jsonl', retentionDays },
        },
        blocked: {
          driver: 'file',
          options: { path: 'blocked/second.jsonl', retentionDays },
        },
      },
    };
    let mount: (() => Promise<void>) | undefined;
    // The pinned provider's host hooks run only on this private in-memory router.
    const provider = new AuditProvider({
      container,
      paths: { storageDir },
      config: { get: (key: string) => (key === 'audit' ? audit : undefined) },
      addApiMiddleware: ({
        register,
      }: {
        register: (router: Hono) => Promise<void>;
      }) => {
        mount = () => register(router);
      },
    } as unknown as Application);
    const old = 'proof.2001-01-01.000000.jsonl';
    const recent = 'proof.2001-01-01.000001.jsonl';
    const unrelated = 'other.2001-01-01.000000.jsonl';
    const canary = 'isolated-audit-marker';
    let guardIntact = false;
    try {
      await writeFile(file('blocked'), 'guard');
      for (const [name, days] of [
        [old, 3],
        [recent, 1],
        [unrelated, 3],
      ] as const) {
        const age = new Date(Date.now() - days * 86_400_000);
        await writeFile(file(name), '{}\n', { mode: 0o600 });
        await utimes(file(name), age, age);
      }
      if (!mount) throw new Error('Audit probe unavailable');
      await mount();
      router.post('/probe', describeAudit({ action: 'probe' }), async (c) =>
        c.json(probeBody.parse(await c.req.json())),
      );
      const send = async (sequence: number) => {
        const response = await router.request('/probe', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sequence, privateNote: canary }),
        });
        if (!response.ok) throw new Error('Audit probe unavailable');
      };
      await send(1);
      guardIntact = (await readFile(file('blocked'), 'utf8')) === 'guard';
      await rm(file('blocked'));
      await send(2);
    } finally {
      await provider.shutdown();
    }

    async function records(directory: string, prefix: string) {
      const names = await readdir(directory);
      const raw = (
        await Promise.all(
          names
            .filter(
              (name) =>
                name.startsWith(prefix) &&
                name.endsWith('.jsonl') &&
                name !== old &&
                name !== recent,
            )
            .sort()
            .map((name) => readFile(join(directory, name), 'utf8')),
        )
      ).join('');
      return {
        events: raw
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => segment.parse(JSON.parse(line))),
        hasCanary: raw.includes(canary),
      };
    }
    const names = await readdir(storageDir);
    const healthy = await records(storageDir, 'proof.');
    const recovered = names.includes('blocked')
      ? await records(file('blocked'), 'second.')
      : { events: [], hasCanary: false };
    const retained =
      !names.includes(old) &&
      names.includes(recent) &&
      names.includes(unrelated) &&
      (await readFile(file(recent), 'utf8')) === '{}\n' &&
      (await readFile(file(unrelated), 'utf8')) === '{}\n';
    const failureAndRecovery =
      guardIntact &&
      reportedFailure &&
      reports === 1 &&
      healthy.events.length === 2 &&
      healthy.events[0]?.request.sequence === 1 &&
      healthy.events[1]?.request.sequence === 2 &&
      recovered.events.length === 1 &&
      recovered.events[0]?.request.sequence === 2;
    const events = [...healthy.events, ...recovered.events];
    const redaction =
      !healthy.hasCanary &&
      !recovered.hasCanary &&
      events.length > 0 &&
      events.every(
        ({ request, response }) =>
          request.privateNote === '******' &&
          response.privateNote === '******' &&
          request.sequence === response.sequence,
      );
    return {
      retentionDays,
      retention: outcome(retained),
      writeFailureAndRecovery: outcome(failureAndRecovery),
      redaction: outcome(redaction),
    };
  } finally {
    await rm(storageDir, { recursive: true, force: true });
  }
}
