import { profileSchemaEvidence, railwayStartEvidence, railwayUsageEvidence } from './providers/crm/railway-start-evidence.js';
import { projectDirectory } from './providers/crm/next-directory.js';
import { historyGroups } from './providers/crm/next-archive.js';
import type { Application } from '@nocobase/app-server/application';
import {
  resolveAppRuntime,
  startApplicationInScope,
  type AppDisposer,
  type AppScope,
} from '@nocobase/app-server/runtime';

import { createApp } from './app.js';
import { clearAuthorizedRailwaySamples } from './providers/crm/railway-sample-cleanup.js';
import { crmToken } from './providers/crm/index.js';
import { ROOT_SET } from './providers/crm/roles.js';
import appRuntime from './runtime.js';

export type { AppDisposer, AppScope };

export type EmbeddedServer = Application;

// Check through NocoBase's native database manager, not physical SQLite table
// names. The gate remains closed on any mismatch, no account/grant is changed.
async function enableAuthorizedDemometalImport(app: Application): Promise<void> {
  if (
    process.env.AI_OFFICE_DATA_MODE !== 'demometal' ||
    process.env.RAILWAY_SERVICE_ID !== '2a2730e1-1cb7-4b2e-a45f-757b657200d1' ||
    process.env.RAILWAY_ENVIRONMENT_ID !== 'e775e1c1-5627-45b8-bb22-7f3a9422ce77' ||
    process.env.AI_OFFICE_DEMOMETAL_IMPORT_REQUESTED !== '1' ||
    process.env.APP_SAMPLE_DATA !== 'false' ||
    process.env.OFFICE_SAMPLE_ROUND !== '0' ||
    process.env.AI_OFFICE_RAILWAY_CLEAR_SAMPLES === '1' ||
    process.env.OFFICE_ACQUISITION_MANDATE !== 'demometal'
  ) return;
  process.env.OFFICE_ACQUISITION_IMPORT = '0';
  try {
    const crm = app.container.resolve(crmToken);
    const users = await crm.database.query().selectFrom('user')
      .select(['id', 'email', 'disabledAt']).where('deletedAt', 'is', null)
      .where('disabledAt', 'is', null).execute();
    const user = users[0];
    const expectedEmail = process.env.INITIAL_ADMIN_EMAIL?.toLowerCase();
    const rootAssignments = await crm.authz.permissionSets.listAssignments(ROOT_SET);
    const root = !!user && rootAssignments.some(
      (a) => a.subject.type === 'user' && a.subject.id === String(user.id),
    );
    if (users.length !== 1 || !user || user.disabledAt !== null || !expectedEmail ||
        String(user.email).toLowerCase() !== expectedEmail || !root) {
      console.warn('DEMOMETAL native import gate: user count or administrator role not verified; import remains disabled.');
      return;
    }
    process.env.OFFICE_ACQUISITION_IMPORT = '1';
    try {
      const q = crm.database.query();
      const mandate = await q.selectFrom('officeAcqMandates').select('id').where('slug', '=', 'demometal').executeTakeFirst();
      if (mandate) {
        const groups = await historyGroups(q, String(mandate.id));
        const records = groups.flatMap(g => g.rows);
        const count = (sheet: string) => records.filter(r => r.sheet === sheet).length;
        console.info('DEMOMETAL archive verification: ' + groups.length + ' groups, ' +
          new Set(records.map(r => r.id)).size + ' unique records, ' + count('ALTQUELLEN') +
          ' sources, ' + count('KORRESPONDENZ') + ' messages, ' + count('NEXT Verlauf') + ' events.');
        const directory = await projectDirectory(q, String(mandate.id),
          await q.selectFrom('crmCompanies').selectAll().execute(),
          await q.selectFrom('crmContacts').selectAll().execute());
        const people = Object.values(directory.contacts), firms = Object.values(directory.companies);
        console.info('DEMOMETAL directory: ' + firms.length + ' firms, ' + people.length + ' people, ' +
          people.filter(p => p.phone).length + ' phones, ' + people.filter(p => p.original).length + ' originals, ' +
          people.filter(p => p.candidate).length + ' candidates, ' + people.filter(p => p.original || p.candidate || p.proof || p.email).length + ' with address, ' +
          firms.filter(f => f.location).length + ' locations, ' + firms.filter(f => f.website).length + ' websites.');
      }
    } catch { console.warn('DEMOMETAL archive or directory verification unavailable.'); }
    console.info('DEMOMETAL native import gate: single active root administrator verified; authenticated import enabled.');
  } catch {
    console.error('DEMOMETAL native import gate: native user query failed; import remains disabled.');
  }
}

export async function createServer(scope: AppScope): Promise<EmbeddedServer> {
  const runtime = await resolveAppRuntime(appRuntime, scope);
  const app = createApp(runtime);

  const started = await startApplicationInScope(scope, app);
  await enableAuthorizedDemometalImport(started);
  const evidence = railwayStartEvidence(process.env);
  if (evidence) {
    console.info('Railway volume after startup', JSON.stringify(evidence));
    const usage = await railwayUsageEvidence(started.container.resolve(crmToken).database);
    console.info('Railway schema after startup', JSON.stringify(usage));
    console.info('Railway profile schema', await profileSchemaEvidence(started.container.resolve(crmToken).database));
  }
  // The native Mail removal queue requires a fully started server. Do not
  // block the Railway healthcheck while waiting for the background workers.
  if (process.env.AI_OFFICE_RAILWAY_CLEAR_SAMPLES === '1') {
    setTimeout(() => {
      void clearAuthorizedRailwaySamples(started).catch((error: unknown) => {
        console.error('Railway sample cleanup failed; no completion marker was written.', error);
      });
    }, 1000).unref();
  }
  return started;
}

export default createServer;
