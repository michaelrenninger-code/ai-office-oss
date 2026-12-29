import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { jsonValue } from '../../server/providers/crm/values.js';
import { openCrashScenario } from '../fixtures/office-fall-crash.js';

const exec = promisify(execFile);
const worker = fileURLToPath(
  new URL('../fixtures/office-fall-crash.ts', import.meta.url),
);

it.each([
  { boundary: 'before', recovery: 'resume' },
  { boundary: 'after', recovery: 'resume' },
  { boundary: 'after', recovery: 'replaced' },
] as const)(
  'F1 · $boundary acceptance with $recovery after a process crash',
  async ({ boundary, recovery }) => {
    const directory = await mkdtemp(join(tmpdir(), 'office-fall-crash-'));
    async function open(mode?: Parameters<typeof openCrashScenario>[1]) {
      const scenario = await openCrashScenario(directory, mode);
      return { ...scenario, [Symbol.asyncDispose]: () => scenario.close() };
    }
    try {
      let confirmed;
      {
        await using fixture = await open();
        confirmed = await fixture.initialize();
        expect(confirmed).toMatchObject({ status: 'confirmed', receipts: [] });
        expect(fixture.calls()).toEqual([]);
      }

      try {
        await exec(
          process.execPath,
          [
            '--import',
            'tsx',
            worker,
            'office-fall-crash-worker',
            directory,
            boundary,
            confirmed.id,
            String(confirmed.revision),
          ],
          { timeout: 15_000 },
        );
        throw Error('The child completed without a crash');
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !('signal' in error) ||
          error.signal !== 'SIGKILL'
        )
          throw error;
        expect(error).toMatchObject({ killed: false });
      }

      {
        await using restarted = await open('unknown');
        const calls = restarted.calls();
        expect(calls.map(({ operation }) => operation)).toEqual([
          'lookup',
          'create',
        ]);
        expect(new Set(calls.map(({ key }) => key)).size).toBe(1);
        const key = calls[0].key;
        expect(restarted.files()).toEqual(
          boundary === 'after'
            ? [expect.objectContaining({ id: key, name: 'fixture.txt' })]
            : [],
        );
        expect(await restarted.receipts()).toEqual([]);
        expect(await restarted.reviews()).toMatchObject([
          {
            id: confirmed.id,
            revision: confirmed.revision,
            status: 'confirmed',
            definitionRevision: 1,
            sourceVersions: ['1'],
            lastReceipt: undefined,
          },
        ]);
        expect(restarted.calls()).toEqual(calls);

        if (boundary === 'after') {
          await expect(restarted.execute(confirmed)).rejects.toMatchObject({
            status: 409,
          });
          expect(restarted.calls().slice(calls.length)).toEqual([
            { operation: 'lookup', key },
          ]);
          expect(await restarted.receipts()).toEqual([]);
        }
        if (recovery === 'replaced') await restarted.saveDefinition(2);
        else if (boundary === 'after') await restarted.setGrant(false);
      }

      await using restarted = await open();
      const calls = restarted.calls();
      const key = calls[0].key;
      if (recovery === 'replaced') {
        expect(await restarted.reviews()).toMatchObject([
          {
            id: confirmed.id,
            definitionRevision: 1,
            status: 'versionChanged',
            lastReceipt: undefined,
          },
        ]);
        await expect(restarted.execute(confirmed)).rejects.toMatchObject({
          status: 409,
        });
        expect(restarted.calls()).toEqual(calls);
        expect(restarted.files()).toHaveLength(1);
        expect(await restarted.receipts()).toEqual([]);
        return;
      }
      if (boundary === 'after') {
        expect(await restarted.reviews()).toMatchObject([
          { id: confirmed.id, status: 'forbidden' },
        ]);
        await expect(restarted.execute(confirmed)).rejects.toMatchObject({
          status: 403,
        });
        expect(restarted.calls()).toEqual(calls);
        expect(await restarted.receipts()).toEqual([]);
        await restarted.setGrant(true);
      }

      const completed = await restarted.execute(confirmed);
      expect(completed).toMatchObject({
        id: confirmed.id,
        status: 'completed',
        revision: confirmed.revision + 1,
      });
      expect(completed.receipts).toHaveLength(1);
      expect(restarted.files()).toEqual([
        expect.objectContaining({ id: key, name: 'fixture.txt' }),
      ]);
      expect(restarted.calls().slice(calls.length)).toEqual(
        (boundary === 'before'
          ? ['lookup', 'create', 'lookup']
          : ['lookup']
        ).map((operation) => ({ operation, key })),
      );
      expect(
        (await restarted.receipts()).map(({ entry }) => jsonValue(entry)),
      ).toMatchObject([
        { id: confirmed.id, receipt: completed.receipts[0], revision: 1 },
      ]);
      const after = restarted.calls();
      expect(await restarted.reviews()).toMatchObject([
        {
          id: confirmed.id,
          status: 'completed',
          definitionRevision: 1,
          lastReceipt: completed.receipts[0],
        },
      ]);
      expect(restarted.calls()).toEqual(after);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  30_000,
);
