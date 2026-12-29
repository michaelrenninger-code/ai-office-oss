// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { Actor } from '../../server/providers/crm/authorization.js';
import { inspectSecurity } from '../../server/providers/crm/office-security.js';
import {
  createSecurityProofs,
  securityProof,
} from '../../server/providers/crm/office-security-proof.js';

const admin = {
  id: 'manager',
  capabilities: { 'settings.manage': true },
} as unknown as Actor;
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it('keeps configuration reads separate from fresh, application-local probe results', async () => {
  const proofs = createSecurityProofs(60000);
  const config = await inspectSecurity(admin, (key) =>
    key === 'audit'
      ? {
          transports: {
            sensitive: { driver: 'file', options: { path: 'hidden.jsonl' } },
          },
        }
      : undefined,
  );
  expect(config.audit).toBe('configured');
  expect(JSON.stringify(config)).not.toMatch(/sensitive|hidden/);
  expect(await proofs.read(admin)).toBeNull();
  const [first, second] = await Promise.all([
    proofs.run(admin),
    proofs.run(admin),
  ]);
  expect(first).toEqual(second);
  expect(first).toEqual({
    scope: 'isolated',
    probeVersion: 1,
    startedAt: expect.any(String),
    completedAt: expect.any(String),
    validUntil: expect.any(String),
    memorySession: { absoluteMs: 120000, expiry: 'passed' },
    auditFile: {
      retentionDays: 2,
      retention: 'passed',
      redaction: 'passed',
      writeFailureAndRecovery: 'passed',
    },
    technicalJournal: {
      retentionDays: 2,
      retention: 'passed',
      redaction: 'passed',
      writeFailureAndRecovery: 'passed',
    },
  });
  expect(securityProof.safeParse({ ...first, path: 'hidden' }).success).toBe(
    false,
  );
  first.memorySession.expiry = 'failed';
  expect(await proofs.read(admin)).toEqual(second);
  expect(await createSecurityProofs(60000).read(admin)).toBeNull();
  vi.useFakeTimers({ toFake: ['Date'] });
  const end = Date.parse(second.completedAt) + 60000;
  expect(Date.parse(second.validUntil)).toBe(end);
  vi.setSystemTime(end - 1);
  expect(await proofs.read(admin)).toEqual(second);
  vi.setSystemTime(end);
  expect(await proofs.read(admin)).toBeNull();
  vi.setSystemTime(end - 1);
  expect(await proofs.read(admin)).toBeNull();
});

it('discards evidence after clock rollback and rejects invalid validity windows', async () => {
  for (const ms of [0, -1, 0.5, NaN, Infinity, 86400001])
    expect(() => createSecurityProofs(ms)).toThrow();
  const proofs = createSecurityProofs(60000);
  const proof = await proofs.run(admin);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse(proof.completedAt) - 1);
  expect(await proofs.read(admin)).toBeNull();
});

it('checks direct settings access on every operation including cached reads', async () => {
  const proofs = createSecurityProofs(60000);
  await proofs.run(admin);
  const read = vi.fn();
  for (const actor of [
    { ...admin, capabilities: {} },
    { ...admin, via: 'assistant' },
    { ...admin, via: 'capture' },
    { ...admin, origin: { kind: 'plan' } },
    { id: 'ordinary', scope: { can: async () => false } },
  ] as Actor[]) {
    for (const operation of [
      proofs.run,
      proofs.read,
      (a: Actor) => inspectSecurity(a, read),
    ])
      await expect(operation(actor)).rejects.toMatchObject({ status: 403 });
  }
  expect(read).not.toHaveBeenCalled();
});

it('supersedes a successful run when temporary storage is unavailable without revealing the path', async () => {
  const proofs = createSecurityProofs(60000);
  expect((await proofs.run(admin)).technicalJournal.retention).toBe('passed');
  const root = await mkdtemp(join(tmpdir(), 'office-unavailable-'));
  try {
    const blocked = join(root, 'private-canary');
    await writeFile(blocked, 'guard');
    for (const key of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(key, blocked);
    const failed = await proofs.run(admin);
    expect(failed.memorySession.expiry).toBe('passed');
    expect(failed.technicalJournal).toMatchObject({
      retention: 'unavailable',
      redaction: 'unavailable',
      writeFailureAndRecovery: 'unavailable',
    });
    expect(JSON.stringify(failed)).not.toContain('private-canary');
    expect(await proofs.read(admin)).toEqual(failed);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
