import { randomBytes, randomUUID } from 'node:crypto';
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import { appendJournal, createLogOutput } from '@nocobase/logging';
import { createSessionManager } from '@nocobase/session';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { auditFileProof } from './office-security-audit-proof.js';
import { requireSecurityManager } from './office-security.js';

// Increment when the isolated procedure changes what its outcomes establish.
const probeVersion = 1;
const outcome = z.enum(['passed', 'failed', 'unavailable']);
const lifetimeMs = 120_000;
const retentionDays = 2;
const day = 86_400_000;

function journalOutcome() {
  return z.strictObject({
    retentionDays: z.literal(retentionDays),
    retention: outcome,
    writeFailureAndRecovery: outcome,
    redaction: outcome,
  });
}

export const securityProof = z.strictObject({
  scope: z.literal('isolated'),
  probeVersion: z.literal(probeVersion),
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime(),
  validUntil: z.iso.datetime(),
  memorySession: z.strictObject({
    absoluteMs: z.literal(lifetimeMs),
    expiry: outcome,
  }),
  technicalJournal: journalOutcome(),
  auditFile: journalOutcome(),
});

async function sessionExpiry() {
  const manager = createSessionManager({
    default: 'memory',
    stores: { memory: { driver: 'memory' } },
    cookie: { name: 'probe' },
    lifetime: { absolute: lifetimeMs, rolling: true },
    secret: randomBytes(32).toString('hex'),
    gcLottery: [0, 100],
  });
  try {
    const session = manager.createRequestSession({});
    const marker = randomUUID();
    await session.set('marker', marker);
    const { cookieValue } = await session.persist();
    if (!cookieValue || !session.id) return false;
    const stored = await manager.store.get(session.id);
    if (!stored || stored.expiresAt !== stored.createdAt + lifetimeMs)
      return false;
    const request = (offset: number) =>
      manager.createRequestSession({
        cookieValue,
        now: stored.expiresAt + offset,
      });
    if ((await request(-1).get())?.marker !== marker) return false;
    const expired = request(0);
    return (
      (await expired.get()) === null &&
      (await expired.persist()).action === 'delete-cookie' &&
      (await manager.store.get(session.id)) === null &&
      (await request(1).get()) === null
    );
  } finally {
    await manager.dispose();
  }
}

async function journalChecks() {
  const directory = await mkdtemp(join(tmpdir(), 'office-proof-'));
  const file = (name: string) => join(directory, name);
  try {
    const entry = {
      time: new Date().toISOString(),
      level: 'info',
      msg: 'probe',
    };
    const blocked = file('blocked');
    await writeFile(blocked, 'guard');
    const destination = join(blocked, 'probe.log');
    let rejected = false;
    try {
      appendJournal(destination, entry);
    } catch (error) {
      rejected = ['EEXIST', 'ENOTDIR'].includes(
        (error as NodeJS.ErrnoException).code ?? '',
      );
    }
    const intact = (await readFile(blocked, 'utf8')) === 'guard';
    await rm(blocked);
    appendJournal(destination, entry);
    const recovered = z
      .object({ msg: z.literal(entry.msg) })
      .safeParse(JSON.parse(await readFile(destination, 'utf8'))).success;

    // Age ordinary files on either side of the policy. Only output startup
    // triggers pruning, so a no-op cleanup cannot pass.
    for (const [name, age] of [
      ['old.log', 3],
      ['recent.log', 1],
      ['other.txt', 3],
    ] as const) {
      const modified = new Date(Date.now() - age * day);
      await writeFile(file(name), name);
      await utimes(file(name), modified, modified);
    }
    const canary = randomUUID();
    const output = createLogOutput({
      file: { directory, name: 'proof', retentionDays },
      console: { enabled: false },
    });
    try {
      output.writeEntry({
        ...entry,
        msg: 'probe Bearer ' + canary,
        nested: { password: canary },
      });
    } finally {
      output.end();
      await finished(output);
    }
    const names = await readdir(directory);
    const active = names.find(
      (name) => name.startsWith('proof.') && name.endsWith('.log'),
    );
    const raw = active ? await readFile(file(active), 'utf8') : '';
    const record = raw
      ? z
          .object({
            msg: z.string(),
            nested: z.object({ password: z.string() }).optional(),
          })
          .safeParse(JSON.parse(raw)).data
      : undefined;
    return {
      retentionDays,
      retention:
        !names.includes('old.log') &&
        names.includes('recent.log') &&
        names.includes('other.txt') &&
        !!record
          ? 'passed'
          : 'failed',
      writeFailureAndRecovery:
        rejected && intact && recovered ? 'passed' : 'failed',
      redaction:
        record?.msg === 'probe Bearer [REDACTED]' &&
        record.nested?.password === '[REDACTED]' &&
        !raw.includes(canary)
          ? 'passed'
          : 'failed',
    } as const;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

type Proof = z.infer<typeof securityProof>;

export function proofIsCurrent(proof: Proof, now = Date.now()) {
  return (
    now >= Date.parse(proof.completedAt) && now < Date.parse(proof.validUntil)
  );
}

const unavailableJournal = {
  retentionDays,
  retention: 'unavailable',
  writeFailureAndRecovery: 'unavailable',
  redaction: 'unavailable',
} as const;

// Instantiate once per application. No request supplies evidence, paths,
// secrets or policy. A failed rerun supersedes the last successful run.
export function createSecurityProofs(validForMs: number) {
  if (!Number.isSafeInteger(validForMs) || validForMs <= 0 || validForMs > day)
    throw new RangeError('Invalid proof lifetime');
  let latest: Proof | undefined;
  let running: Promise<Proof> | undefined;
  async function probe() {
    latest = undefined;
    const started = Date.now();
    const expiry = await sessionExpiry().then(
      (ok) => (ok ? 'passed' : 'failed'),
      () => 'unavailable',
    );
    // Never return native errors, which may contain absolute paths or payloads.
    const [technicalJournal, auditFile] = await Promise.all([
      journalChecks().catch(() => unavailableJournal),
      auditFileProof().catch(() => unavailableJournal),
    ]);
    const completed = Date.now();
    if (completed < started) throw new Error('Invalid proof clock');
    latest = securityProof.parse({
      scope: 'isolated',
      probeVersion,
      startedAt: new Date(started).toISOString(),
      completedAt: new Date(completed).toISOString(),
      validUntil: new Date(completed + validForMs).toISOString(),
      memorySession: {
        absoluteMs: lifetimeMs,
        expiry,
      },
      technicalJournal,
      auditFile,
    });
    return latest;
  }
  return {
    async run(actor: Actor) {
      await requireSecurityManager(actor);
      running ??= probe().finally(() => {
        running = undefined;
      });
      return structuredClone(await running);
    },
    async read(actor: Actor) {
      await requireSecurityManager(actor);
      if (latest && !proofIsCurrent(latest)) latest = undefined;
      return latest ? structuredClone(latest) : null;
    },
  };
}
