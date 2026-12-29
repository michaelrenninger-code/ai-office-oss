import type { Application } from '@nocobase/app-server/application';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, readdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { clearDemoBusiness } from './demo-lifecycle.js';
import { crmToken } from './index.js';

// This maintenance operation is explicitly authorized for the single, synthetic
// Railway installation. Never run on a Mac, private DEMOMETAL store or another service.
const service = '2a2730e1-1cb7-4b2e-a45f-757b657200d1';
const environment = 'e775e1c1-5627-45b8-bb22-7f3a9422ce77';
const acquisitionTables = [
  'officeAcqEventPeople',
  'officeAcqEvents',
  'officeAcqFacts',
  'officeAcqTerms',
  'officeAcqSources',
  'officeAcqPeople',
  'officeAcqMembers',
  'officeAcqMandates',
] as const;
const crmTables = [
  'crmLeads',
  'crmCompanies',
  'crmContacts',
  'crmOpportunities',
  'crmTasks',
  'crmApprovals',
] as const;

export async function clearAuthorizedRailwaySamples(app: Application): Promise<void> {
  if (
    process.env.AI_OFFICE_RAILWAY_CLEAR_SAMPLES !== '1' ||
    process.env.RAILWAY_SERVICE_ID !== service ||
    process.env.RAILWAY_ENVIRONMENT_ID !== environment ||
    process.env.RAILWAY_VOLUME_MOUNT_PATH !== '/data' ||
    process.env.APP_STORAGE_DIR !== '/data/storage' ||
    process.env.DB_FILENAME !== '/data/storage/crm.sqlite' ||
    process.env.APP_SAMPLE_DATA !== 'false' ||
    process.env.OFFICE_SAMPLE_ROUND !== '0' ||
    process.env.OFFICE_ACQUISITION_IMPORT !== '0'
  ) return;
  const marker = '/data/storage/.ai-office-samples-cleared-2026-12-24-v1';
  if (existsSync(marker)) return;
  const crm = app.container.resolve(crmToken);
  const query = crm.database.query();
  const usersBefore = (await query.selectFrom('user').select('id').execute())
    .map((row) => String(row.id)).sort().join(',');
  const mandates = await query.selectFrom('officeAcqMandates').select('slug').execute();
  if (mandates.some((row) => row.slug !== 'demometal-beispiel'))
    throw new Error('Railway sample cleanup refused: non-sample acquisition mandate found.');
  const tenant = process.env.OFFICE_TENANT_ID || 'main';
  const userIds = usersBefore ? usersBefore.split(',') : [];
  const streams = userIds.map((id) =>
    createHash('sha256').update(JSON.stringify(['sample-round-v1', tenant, id, 'Winter'])).digest('hex'),
  );
  // All business rows in this Railway-only installation are synthetic.
  // Remove custom acquisition relationships in child-first order.
  await crm.database.transaction(async ({ query: q }) => {
    for (const table of acquisitionTables)
      await q.deleteFrom(table).allowAllRows().execute();
    if (streams.length)
      await q.deleteFrom('officeEditorLedger').where('stream', 'in', streams).execute();
  });
  // Reuse the native CRM cleanup including fictional mailboxes, their messages,
  // attachments, CRM history, tasks, leads, deals, chats and orphan notifications.
  // This method does not delete user accounts, grants, or ordinary CRM settings.
  await clearDemoBusiness(app);
  for (const table of [...crmTables, ...acquisitionTables])
    if (await query.selectFrom(table).select('id').limit(1).executeTakeFirst())
      throw new Error('Railway sample cleanup verification failed: ' + table);
  const mailbox = await query.selectFrom('mailAccounts').select('id')
    .where('providerType', '=', 'crm-demo').limit(1).executeTakeFirst();
  if (mailbox) throw new Error('Synthetic mailbox still present.');
  const usersAfter = (await query.selectFrom('user').select('id').execute())
    .map((row) => String(row.id)).sort().join(',');
  if (usersBefore !== usersAfter) throw new Error('User identities changed unexpectedly.');
  // The startup safety snapshot contains the just-removed synthetic records.
  // Remove only recognized old upgrade snapshots AFTER successful verification.
  const backupDir = '/data/storage/pre-upgrade';
  if (existsSync(backupDir)) {
    const directory = await lstat(backupDir);
    if (!directory.isDirectory() || directory.isSymbolicLink())
      throw new Error('Unsafe Railway backup directory.');
    for (const name of await readdir(backupDir)) {
      if (!/^(?:[0-9a-fA-F]{40}|manual)\.sqlite(?:\.gz)?(?:\.tmp)?$/.test(name)) continue;
      const file = join(backupDir, name);
      const stat = await lstat(file);
      if (stat.isFile() && !stat.isSymbolicLink()) await unlink(file);
    }
  }
  await writeFile(marker, new Date().toISOString() + '\n', { mode: 0o600, flag: 'wx' });
  console.info('Railway sample cleanup verified: CRM and acquisition rows zero; fictional mailboxes zero; user IDs unchanged; sample generators disabled; obsolete snapshots removed.');
}
