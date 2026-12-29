import { expect, it, vi } from 'vitest';
import { railwayStartEvidence } from '../../server/providers/crm/railway-start-evidence.js';

it('reports only release and free space after startup on the confirmed mount', () => {
  const revision = 'b'.repeat(40);
  const env = {
    RAILWAY_GIT_COMMIT_SHA: revision,
    RAILWAY_VOLUME_MOUNT_PATH: '/data',
    DB_FILENAME: '/data/storage/crm.sqlite',
    OTHER: 'private',
  };
  const disk = vi.fn(() => ({ bavail: 96 * 256, bsize: 4096 }));
  expect(
    railwayStartEvidence({ ...env, DB_FILENAME: 'other' }, disk),
  ).toBeUndefined();
  expect(
    railwayStartEvidence({ ...env, RAILWAY_VOLUME_MOUNT_PATH: '' }, disk),
  ).toBeUndefined();
  expect(disk).not.toHaveBeenCalled();
  expect(railwayStartEvidence(env, disk)).toEqual({
    revision,
    volumeFreeBytes: 96 * 1024 * 1024,
    aboveReserve: false,
  });
  expect(disk).toHaveBeenCalledWith('/data');
  disk.mockReturnValueOnce({ bavail: 96 * 256 + 1, bsize: 4096 });
  expect(railwayStartEvidence(env, disk)?.aboveReserve).toBe(true);
  expect(
    railwayStartEvidence(env, () => {
      throw new Error('private');
    }),
  ).toEqual({ revision, measurement: 'unavailable' });
});

it('reports the usage migration only if recorded and readable without fetching any rows', async () => {
  const { railwayUsageEvidence } =
    await import('../../server/providers/crm/railway-start-evidence.js');
  const migration = '202612260022_office_preference_usage';
  const history = vi
    .fn()
    .mockResolvedValueOnce([])
    .mockResolvedValue([{ name: migration }]);
  const query = {
    selectFrom: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    execute: vi
      .fn()
      .mockRejectedValueOnce(new Error('private'))
      .mockResolvedValue([]),
  };
  const db = {
    createMigrator: () => ({ history }),
    query: () => query,
  } as unknown as Parameters<typeof railwayUsageEvidence>[0];
  expect(await railwayUsageEvidence(db)).toEqual({
    migration,
    verification: 'unrecorded',
  });
  expect(query.execute).not.toHaveBeenCalled();
  expect(await railwayUsageEvidence(db)).toEqual({
    migration,
    verification: 'unavailable',
  });
  expect(await railwayUsageEvidence(db)).toEqual({
    migration,
    verification: 'recorded-and-readable',
  });
  expect(query.selectFrom).toHaveBeenCalledWith('officePreferenceUsage');
  expect(query.limit.mock.calls).toEqual([[0], [0]]);
});
