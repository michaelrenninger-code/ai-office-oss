// @vitest-environment node
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { finished } from 'node:stream/promises';
import { createLogOutput } from '@nocobase/logging';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeAudit } from '@nocobase/audit';
import { AuditProvider } from '@nocobase/audit/runtime';
import { loggingToken } from '@nocobase/app-server/logging';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';

it('reports a failed native audit file write, preserves the healthy copy, prunes only expired segments and recovers', async () => {
  const storageDir = await mkdtemp(join(tmpdir(), 'office-audit-'));
  const file = (name: string) => join(storageDir, name);
  const error = vi.fn();
  const container = new ServiceContainer();
  container.instance(loggingToken, { getLogger: () => ({ error }) } as never);
  const audit = {
    captureBody: true,
    redact: { fields: ['privateNote'] },
    transports: {
      healthy: {
        driver: 'file',
        options: { path: 'proof.jsonl', retentionDays: 2 },
      },
      blocked: {
        driver: 'file',
        options: { path: 'blocked/second.jsonl', retentionDays: 2 },
      },
    },
  };
  // Supply only the host hooks used by the pinned provider. All routing,
  // redaction, delivery and file cleanup run inside the native middleware.
  const router = new Hono();
  let mount!: () => Promise<void>;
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
  } as never);
  try {
    const old = 'proof.2001-01-01.000000.jsonl';
    const recent = 'proof.2001-01-01.000001.jsonl';
    const unrelated = 'other.2001-01-01.000000.jsonl';
    try {
      await writeFile(file('blocked'), 'guard');
      for (const name of [old, recent, unrelated]) {
        await writeFile(file(name), '{}\n', { mode: 0o600 });
        const age = new Date(Date.now() - (name === recent ? 1 : 3) * 86400000);
        await utimes(file(name), age, age);
      }
      await mount();
      router.post('/probe', describeAudit({ action: 'probe' }), async (c) =>
        c.json(await c.req.json()),
      );
      const send = (sequence: number) =>
        router.request('/probe', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            sequence,
            nested: {
              password: 'private-canary',
              privateNote: 'private-canary',
            },
          }),
        });
      expect((await send(1)).status).toBe(200);
      expect(error.mock.calls).toEqual([
        [{ destination: 'blocked' }, 'Could not write audit event.'],
      ]);
      expect(await readFile(file('blocked'), 'utf8')).toBe('guard');
      await rm(file('blocked'));
      expect((await send(2)).status).toBe(200);
    } finally {
      await provider.shutdown();
    }
    expect(error).toHaveBeenCalledTimes(1);
    const names = await readdir(storageDir);
    expect(names).not.toContain(old);
    expect(names).toEqual(expect.arrayContaining([recent, unrelated]));
    async function records(dir: string, prefix: string) {
      const segments = (await readdir(dir))
        .filter((n) => n.startsWith(prefix) && n !== recent)
        .sort();
      const raw = (
        await Promise.all(segments.map((n) => readFile(join(dir, n), 'utf8')))
      ).join('');
      expect(raw).not.toContain('private-canary');
      return raw
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
    }
    const healthy = await records(storageDir, 'proof.');
    const recovered = await records(file('blocked'), 'second.');
    expect(healthy).toHaveLength(2);
    expect(recovered).toEqual([healthy[1]]);
    for (const [index, event] of healthy.entries()) {
      const masked = {
        sequence: index + 1,
        nested: { password: '******', privateNote: '******' },
      };
      expect(event).toMatchObject({
        action: 'probe',
        request: masked,
        response: masked,
      });
    }
  } finally {
    await rm(storageDir, { recursive: true, force: true });
  }
});

// The higher-level logger catches append failures. Exercise this only in the
// test worker because the native stderr warning is deduplicated process-wide.
it('warns on a blocked technical destination and resumes without replaying the lost record', async () => {
  const root = await mkdtemp(join(tmpdir(), 'office-output-'));
  const directory = join(root, 'blocked');
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    await writeFile(directory, 'guard');
    const output = createLogOutput({
      file: { directory, name: 'proof' },
      console: { enabled: false },
    });
    const entry = { time: new Date().toISOString(), level: 'info' };
    try {
      output.writeEntry({ ...entry, msg: 'lost private-canary' });
      expect(await readFile(directory, 'utf8')).toBe('guard');
      const warning = stderr.mock.calls.map(([line]) => String(line)).join('');
      expect(warning).toContain('Log file output failed');
      expect(warning).not.toContain('private-canary');
      await rm(directory);
      output.writeEntry({ ...entry, msg: 'recovered' });
    } finally {
      output.end();
      await finished(output);
    }
    const names = await readdir(directory);
    expect(names).toHaveLength(1);
    const raw = await readFile(join(directory, names[0]!), 'utf8');
    expect(JSON.parse(raw)).toMatchObject({ msg: 'recovered' });
  } finally {
    stderr.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});
