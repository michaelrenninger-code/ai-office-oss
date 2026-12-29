// @vitest-environment node

import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { inspectOfficeTarget } from '../../server/providers/crm/office-b-targets.js';
import {
  archiveContents,
  prepareRestart,
  replaceArchivedBytes,
  restartDeliveries,
  restartRoot,
  setRestartMailbox,
  startRestartApp,
} from './helpers/coding06-restart.js';

register();

it('R08 keeps two receipts and reconciles the third archived target through application restart', async () => {
  const directory = await mkdtemp(
    join(await realpath(tmpdir()), 'coding06-restart-'),
  );
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_LOCAL_PROBES', '1');
  vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');
  vi.stubEnv('APP_SERVER_PORT', '14914');
  vi.stubEnv('OFFICE_LOCAL_ARCHIVE_DIRECTORY', directory);
  vi.stubEnv('OFFICE_LOCAL_ARCHIVE_ROOT_ID', restartRoot);
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(
      Error('External requests are disabled in this isolated test'),
    );
  try {
    let scenario: Awaited<ReturnType<typeof prepareRestart>>;
    let originalThird: ReturnType<typeof archiveContents>[number];
    let receipts: string[];
    let interruptedArchive: ReturnType<typeof archiveContents>;
    {
      await using fixture = await startRestartApp(directory);
      scenario = await prepareRestart(fixture);
      const batch = await restartDeliveries(fixture, scenario, scenario.at);
      const [first, second, third] = batch.deliverables;
      expect(await batch.run()).toBeUndefined();
      await expect(
        first.control.reserve(first.requestId),
      ).rejects.toMatchObject({ status: 403 });
      await batch.approve();
      expect(await third.control.reserve(third.requestId)).toBeNull();
      expect(await batch.run()).toBeUndefined();
      expect(archiveContents(directory)).toEqual([]);

      const confirmed = await first.control.deliver(
        first.request,
        first.target,
      );
      expect(confirmed).toMatchObject({ status: 'completed', attempt: 1 });
      const changedSequence = [
        batch.sequence[0],
        batch.sequence[2],
        batch.sequence[1],
      ];
      await batch.approve(changedSequence);
      await expect(
        batch.control(third, changedSequence).reserve(third.requestId),
      ).rejects.toMatchObject({ status: 409 });
      expect(archiveContents(directory)).toHaveLength(1);
      await batch.approve();
      expect(await third.control.reserve(third.requestId)).toBeNull();
      expect(
        await second.control.deliver(second.request, second.target),
      ).toMatchObject({ status: 'completed', attempt: 1 });
      const before = await batch.run();
      if (before?.receipts.length !== 2)
        throw Error('Missing first two receipts');
      receipts = before.receipts;
      expect(before).toMatchObject({
        totalSteps: 3,
        stepIds: batch.sequence.map(({ stepId }) => stepId),
      });

      const reserved = await third.control.reserve(third.requestId);
      if (!reserved) throw Error('Missing third lease');
      const pending = await third.control.begin(reserved);
      expect(await third.control.authorized(pending)).toBe(true);
      await third.target.submit(third.plan);
      const stored = archiveContents(directory);
      const file = stored.find(
        ({ folder }) => folder === third.run.effect.targetId,
      );
      if (!file) throw Error('Missing locally accepted third original');
      originalThird = file;
      expect(stored.map(({ id }) => id)).toEqual(
        expect.arrayContaining(receipts),
      );
      expect(new Set(stored.map(({ digest }) => digest)).size).toBe(1);

      replaceArchivedBytes(
        directory,
        originalThird.id,
        Buffer.from('synthetic damaged archive bytes'),
      );
      const observed = await inspectOfficeTarget(third.plan, third.target);
      expect(observed).toMatchObject({
        status: 'uncertain',
        reason: 'acceptanceUnknown',
      });
      await third.control.finish(pending, undefined);
      expect(await third.control.inspect()).toEqual({
        status: 'uncertain',
        attempt: 1,
        receipt: undefined,
      });
      expect(await batch.run()).toMatchObject({
        status: 'reconciling',
        receipts,
      });
      interruptedArchive = archiveContents(directory);
      await setRestartMailbox(fixture, scenario, false);
    }

    using monitor = new DatabaseSync(join(directory, 'archive.sqlite'), {
      readOnly: true,
    });
    const version = () =>
      monitor.prepare('PRAGMA data_version').get()?.data_version;
    const interruptedVersion = version();
    {
      await using restarted = await startRestartApp(directory);
      await setRestartMailbox(restarted, scenario, true);
      const batch = await restartDeliveries(
        restarted,
        scenario,
        scenario.at + 31_000,
      );
      const [first, second, third] = batch.deliverables;
      const opened = await batch.run();
      expect(opened).toMatchObject({
        run: { runId: scenario.targets[0].run.runId },
        totalSteps: 3,
        status: 'reconciling',
        receipts,
      });
      for (const [index, item] of [first, second].entries()) {
        expect(await item.control.deliver(item.request, item.target)).toEqual({
          status: 'completed',
          receipt: receipts[index],
          attempt: 1,
        });
      }
      expect(await third.control.reserve(third.requestId)).toBeNull();
      expect(await third.control.deliver(third.request, third.target)).toEqual({
        status: 'uncertain',
        receipt: undefined,
        attempt: 1,
      });
      expect(await third.control.recover(third.request, third.target)).toBe(
        'uncertain',
      );
      expect(version()).toBe(interruptedVersion);
      expect(archiveContents(directory)).toEqual(interruptedArchive);

      await restarted.setRight(scenario.scope.profileId, false);
      const saved = await batch.run();
      const original = await readFile(join(directory, originalThird.name));
      replaceArchivedBytes(directory, originalThird.id, original);
      const repaired = archiveContents(directory);
      const repairedVersion = version();
      expect(repaired).toContainEqual(originalThird);
      await expect(
        third.control.recover(third.request, third.target),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        third.control.deliver(third.request, third.target),
      ).rejects.toMatchObject({ status: 403 });
      expect(await batch.run()).toEqual(saved);
      expect((await batch.run())?.receipts).toEqual(receipts);
      expect(archiveContents(directory)).toEqual(repaired);
      expect(version()).toBe(repairedVersion);

      await restarted.setRight(scenario.scope.profileId, true);
      await expect(
        third.control.recover(third.request, third.target),
      ).rejects.toMatchObject({ status: 403 });
      expect(await batch.run()).toEqual(saved);
      expect(await third.target.check(third.plan)).toMatchObject({
        status: 'ready',
      });
      await batch.approve();
      expect(await third.control.recover(third.request, third.target)).toBe(
        'completed',
      );
      expect(await third.control.inspect()).toEqual({
        status: 'completed',
        receipt: originalThird.id,
        attempt: 1,
      });
      expect(await batch.run()).toMatchObject({
        status: 'completed',
        receipts: [...receipts, originalThird.id],
      });
      expect(archiveContents(directory)).toEqual(repaired);
      expect(version()).toBe(repairedVersion);
      expect(
        await restarted.app.database
          .query()
          .selectFrom('mailSyncRuns')
          .select('id')
          .execute(),
      ).toEqual([]);
      expect(offline).not.toHaveBeenCalled();
    }
  } finally {
    offline.mockRestore();
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  }
}, 40_000);
