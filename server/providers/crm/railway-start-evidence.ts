import { statfsSync } from 'node:fs';

// The capture tool records space before and after the checkpoint. Measure
// again after startup on the same mount, without inspecting any user files.
export function railwayStartEvidence(
  env: NodeJS.ProcessEnv,
  disk: (path: string) => { bavail: number; bsize: number } = statfsSync,
) {
  if (
    env.RAILWAY_VOLUME_MOUNT_PATH !== '/data' ||
    env.DB_FILENAME !== '/data/storage/crm.sqlite' ||
    !/^[a-f0-9]{40}$/u.test(env.RAILWAY_GIT_COMMIT_SHA ?? '')
  )
    return;
  const revision = env.RAILWAY_GIT_COMMIT_SHA;
  try {
    const { bavail, bsize } = disk('/data');
    const volumeFreeBytes = bavail * bsize;
    if (
      !Number.isSafeInteger(volumeFreeBytes) ||
      volumeFreeBytes < 0 ||
      bsize <= 0
    )
      return { revision, measurement: 'unavailable' };
    return {
      revision,
      volumeFreeBytes,
      aboveReserve: volumeFreeBytes > 96 * 1024 * 1024,
    };
  } catch {
    // A diagnostic must not break an already completed application start.
    return { revision, measurement: 'unavailable' };
  }
}

// The release needs both a ledger entry and a usable schema. Never return
// migration history, row contents or driver diagnostics in the startup log.
export async function railwayUsageEvidence(
  database: import('@nocobase/db').DatabaseManager,
) {
  const migration = '202612260022_office_preference_usage';
  try {
    const history = await database
      .createMigrator({ connection: 'main', sources: [] })
      .history();
    if (!history.some((entry) => entry.name === migration))
      return { migration, verification: 'unrecorded' };
    await database
      .query()
      .selectFrom('officePreferenceUsage')
      .select(['id', 'ownerDigest', 'scopeDigest', 'notificationId'])
      .limit(0)
      .execute();
    return { migration, verification: 'recorded-and-readable' };
  } catch {
    return { migration, verification: 'unavailable' };
  }
}

// A zero-row probe reports deployment compatibility without reading message data.
export async function profileSchemaEvidence(
  database: import('@nocobase/db').DatabaseManager,
) {
  const required = [
    ['202612260023_office_profile_bindings', 'officeProfileBindings', 'id'],
    ['202612260023_office_profile_bindings', 'officeMessageTargets', 'id'],
    ['202612260023_office_profile_bindings', 'officeAssignmentLog', 'id'],
    ['202612260024_office_profile_history', 'officeProfileHistory', 'id'],
    ['202612260025_office_inbox_access', 'officeInboxAccess', 'id'],
    [
      '202612260026_office_profile_attachments',
      'officeProfileAttachments',
      'historyId',
    ],
    ['202612260028_office_profile_shares', 'officeProfileShares', 'id'],
    [
      '202612260027_office_profile_transfer_plans',
      'officeProfileTransferPlans',
      'profileId',
    ],
  ] as const;
  try {
    const history = await database
      .createMigrator({ connection: 'main', sources: [] })
      .history();
    for (const [name, table, field] of required) {
      if (!history.some((r) => r.name === name)) return 'unrecorded';
      await database.query().selectFrom(table).select(field).limit(0).execute();
    }
    return '023-028 recorded and readable';
  } catch {
    return 'unavailable';
  }
}
