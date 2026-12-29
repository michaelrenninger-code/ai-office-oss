import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { evidenceTarget } from '../../server/providers/crm/office-beleg-target.js';
import {
  proposeReviewed,
  transactReviewed,
  type Proposal,
} from '../../server/providers/crm/office-editor-ledger.js';
import { jsonValue } from '../../server/providers/crm/values.js';
import { openCrashScenario } from '../fixtures/office-fall-crash.js';

const exec = promisify(execFile);
const worker = fileURLToPath(
  new URL('../fixtures/office-fall-crash.ts', import.meta.url),
);

async function reviewReplacement(directory: string) {
  const db = createDatabaseManager({
    default: 'main',
    connections: {
      main: sqlite({ filename: join(directory, 'office.sqlite') }),
    },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  await db.connect();
  try {
    const row = await db
      .query()
      .selectFrom('officeEditorLedger')
      .select('entry')
      .where('kind', '=', 'confirmed')
      .executeTakeFirstOrThrow();
    const { proposal } = jsonValue(row.entry) as { proposal: Proposal };
    const { start } = proposal;
    const actor = {
      id: start.actorId,
      capabilities: { 'settings.manage': true },
      locale: 'en-US',
    } as Parameters<typeof proposeReviewed>[1];

    // Choosing and confirming a replacement must never apply an effect.
    const apply = vi.fn(async () => {
      throw new Error('Effect applied before explicit execution');
    });
    const target = { reload: evidenceTarget.reload, apply };
    const proposed = await proposeReviewed(
      db,
      actor,
      start.tenantId,
      {
        ...proposal,
        start: { ...start, revision: 2, sequence: 2, eventId: randomUUID() },
      },
      target,
    );
    const run = (action: 'execute' | 'confirm') =>
      transactReviewed(
        db,
        actor,
        start.tenantId,
        { id: proposed.id, revision: proposed.revision, action },
        target,
      );
    await expect(run('execute')).rejects.toMatchObject({ status: 409 });
    const confirmed = await run('confirm');
    expect(apply).not.toHaveBeenCalled();
    return confirmed;
  } finally {
    await db.destroy();
  }
}

it('F1 · reopens an accepted archive after withdrawal and a definition replacement', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'office-f1-reopen-'));
  async function open() {
    const fixture = await openCrashScenario(directory);
    return { ...fixture, [Symbol.asyncDispose]: () => fixture.close() };
  }

  try {
    let original;
    {
      await using fixture = await open();
      original = await fixture.initialize();
    }

    await expect(
      exec(
        process.execPath,
        [
          '--import',
          'tsx',
          worker,
          'office-fall-crash-worker',
          directory,
          'after',
          original.id,
          String(original.revision),
        ],
        { timeout: 15_000 },
      ),
    ).rejects.toMatchObject({ signal: 'SIGKILL', killed: false });

    const originalReview = {
      id: original.id,
      revision: original.revision,
      definitionRevision: 1,
      sequence: 1,
      sourceVersions: ['1'],
      ruleVersions: ['1'],
      lastReceipt: undefined,
    };
    let accepted;
    let calls;
    {
      await using fixture = await open();
      calls = fixture.calls();
      expect(calls.map(({ operation }) => operation)).toEqual([
        'lookup',
        'create',
      ]);
      expect(calls[0].key).toBe(calls[1].key);
      accepted = fixture.files();
      expect(accepted).toEqual([
        expect.objectContaining({ id: calls[0].key, name: 'fixture.txt' }),
      ]);
      expect(await fixture.receipts()).toEqual([]);
      await fixture.setGrant(false);
      await fixture.saveDefinition(2);
    }

    {
      await using reopened = await open();
      expect(await reopened.reviews()).toMatchObject([
        { ...originalReview, status: 'forbidden' },
      ]);
      await expect(reopened.execute(original)).rejects.toMatchObject({
        status: 409,
      });
      expect(reopened.calls()).toEqual(calls);
      expect(await reopened.receipts()).toEqual([]);
      await reopened.setGrant(true);
    }

    {
      await using reopened = await open();
      expect(await reopened.reviews()).toMatchObject([
        { ...originalReview, status: 'versionChanged' },
      ]);
      await expect(reopened.execute(original)).rejects.toMatchObject({
        status: 409,
      });
      expect(reopened.calls()).toEqual(calls);
      expect(reopened.files()).toEqual(accepted);
      expect(await reopened.receipts()).toEqual([]);
    }

    const replacement = await reviewReplacement(directory);
    const replacementReview = {
      id: replacement.id,
      definitionRevision: 2,
      sequence: 2,
      sourceVersions: ['1'],
      ruleVersions: ['1'],
    };
    expect(replacement.id).not.toBe(original.id);
    let completed;
    {
      await using reopened = await open();
      expect(await reopened.reviews()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            ...originalReview,
            status: 'versionChanged',
          }),
          expect.objectContaining({
            ...replacementReview,
            status: 'confirmed',
            lastReceipt: undefined,
          }),
        ]),
      );
      expect(reopened.calls()).toEqual(calls);
      expect(await reopened.receipts()).toEqual([]);

      completed = await reopened.execute(replacement);
      expect(completed).toMatchObject({
        id: replacement.id,
        revision: replacement.revision + 1,
        status: 'completed',
      });
      expect(completed.receipts).toHaveLength(1);
    }

    {
      await using reopened = await open();
      expect(await reopened.reviews()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            ...originalReview,
            status: 'versionChanged',
          }),
          expect.objectContaining({
            ...replacementReview,
            status: 'completed',
            lastReceipt: completed.receipts[0],
          }),
        ]),
      );
      expect(reopened.files()).toEqual(accepted);
      expect(
        (await reopened.receipts()).map(({ entry }) => jsonValue(entry)),
      ).toMatchObject([
        { id: replacement.id, revision: 2, receipt: completed.receipts[0] },
      ]);
      await expect(reopened.execute(original)).rejects.toMatchObject({
        status: 409,
      });
      expect(reopened.calls()).toEqual([
        ...calls,
        { operation: 'lookup', key: calls[0].key },
      ]);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);
