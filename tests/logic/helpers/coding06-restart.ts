import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { createTestApp } from '@nocobase/app-testing/server';
import { expect } from 'vitest';
import {
  outputDefaults,
  sourceDefaults,
} from '../../../client/pages/settings/office-draft.js';
import type { Profile } from '../../../client/c-contract.js';
import { crmActor } from '../../../server/providers/crm/authorization.js';
import { digest } from '../../../server/providers/crm/c-profile.js';
import { openLocalReviewedArchive } from '../../../server/providers/crm/office-archive-provider.js';
import { isolatedArchiveSequence } from '../../../server/providers/crm/office-archive-sequence.js';
import type { OfficeRun } from '../../../server/providers/crm/office-b-contract.js';
import { captureOfficeBEvent } from '../../../server/providers/crm/office-b-events.js';
import type { FilingTrial } from '../../../server/providers/crm/office-b-mail-filing.js';
import {
  isolatedOfficeStep,
  officeRequestId,
} from '../../../server/providers/crm/office-b-runtime.js';
import { readOfficeBRun } from '../../../server/providers/crm/office-b-transitions.js';
import { isolatedInvoiceFiling } from '../../../server/providers/crm/office-b7-effect-filing.js';
import {
  profileRightsKey,
  readDocumentGrant,
} from '../../../server/providers/crm/office-grants.js';
import { officeArchiveToken } from '../../../server/providers/crm/office-modul-chat.js';
import { requireProfileMandate } from '../../../server/providers/crm/office-profile-mandate.js';
import { jsonValue } from '../../../server/providers/crm/values.js';
import { createStandaloneServer } from '../../helpers/office-desktop-server.js';
import {
  editorSession,
  mutate,
  origin,
} from '../../playwright/office-editor-lifecycle-api.js';
import { samplePdf } from '../office-beleg-fixtures.js';

const digestBytes = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

export const restartRoot = 'r08-local-archive';
const subject = 'Synthetischer Rechnungsbeleg R08';
const sender = 'r08-invoice@example.test';
const name = 'R808.pdf';
const orderId = 'R808';
const trigger = 'E-Mail eingegangen';
const fullActions = 'Tabelle lesen, Anhänge, Datei ablegen, Freigeben';
const archiveFilename = 'archive.sqlite';

type Fixture = Awaited<ReturnType<typeof startRestartApp>>;
type Target = { stepId: string; run: OfficeRun };
type Scenario = {
  scope: FilingTrial['scope'];
  targets: Target[];
  at: number;
  expiresAt: number;
};
type Approved = (Target & { requestId: string })[];

export async function startRestartApp(directory: string) {
  const app = await createTestApp({
    createServer: createStandaloneServer,
    connections: ['main'],
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    server: {
      env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' },
    },
    config: {
      app: { publicOrigin: origin },
      database: {
        connections: { main: { filename: join(directory, 'office.sqlite') } },
      },
      auth: {
        secret: 'isolated-coding06-restart-test-only',
        trustedOrigins: [origin],
      },
      ai: { llmServices: {} },
      notification: {
        channels: {
          'system-email': {
            type: 'smtp',
            host: '127.0.0.1',
            port: 1,
            secure: true,
            auth: { user: 'unused@example.test', pass: 'unused' },
            from: 'unused@example.test',
          },
        },
      },
    },
  });
  try {
    const session = await editorSession(app);
    const container = app.application.container;
    const actor = crmActor(container.resolve(authorizationToken), session.user);
    const archive = container.resolve(officeArchiveToken);
    const preferences = container.resolve(userPreferencesServiceToken);
    return {
      app,
      session,
      actor,
      archive,
      directory,
      setRight(profileId: string, allowed: boolean) {
        return preferences.set(actor.id, profileRightsKey(profileId), {
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': allowed
            ? fullActions
            : 'Tabelle lesen, Anhänge, Freigeben',
        });
      },
      [Symbol.asyncDispose]: () => app.close(),
    };
  } catch (error) {
    await app.close();
    throw error;
  }
}

export async function prepareRestart(f: Fixture): Promise<Scenario> {
  const q = f.app.database.query();
  const actorId = f.actor.id;
  const mandateId = randomUUID().replaceAll('-', '').repeat(2);
  const accountId = randomUUID();
  const eventId = randomUUID();
  const flowId = randomUUID();
  const runId = randomUUID();
  const at = Date.now();
  const when = new Date(at).toISOString();
  const expiresAt = at + 180_000;
  const bytes = samplePdf('Rechnung: ' + orderId, ['Belegdatum: 31.12.2030']);
  await writeFile(join(f.directory, name), bytes, { mode: 0o600 });
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: mandateId,
      ownerId: actorId,
      slug: 'restart-fixture',
      label: 'Synthetisches Wiederanlaufmandat',
      programIndustries: '[]',
    })
    .execute();
  await q
    .insertInto('mailAccounts')
    .values({
      id: accountId,
      userId: actorId,
      address: 'r08-owner@example.test',
      providerType: 'imap-smtp',
      providerName: 'fixture',
      credentialReference: 'no-credential',
      scopes: '[]',
      status: 'active',
      createdAt: when,
      updatedAt: when,
    })
    .execute();
  await q
    .insertInto('mailMessages')
    .values({
      id: eventId,
      accountId,
      subject,
      providerMessageId: eventId,
      sender: JSON.stringify({ address: sender }),
      recipients: '{}',
      replyTo: '[]',
      references: '[]',
      attachments: '[]',
      receivedAt: when,
      sortAt: when,
      createdAt: when,
      updatedAt: when,
    })
    .execute();
  const save = async (profile: Profile) => {
    const response = await mutate(f.session, '/workspace/profileDesk', {
      action: 'save',
      profile,
    });
    const body = await response.json();
    expect({ status: response.status, body }).toMatchObject({ status: 200 });
    return body.data as Profile;
  };
  const draft = await save({
    id: '',
    revision: 0,
    name: 'Synthetisches R08-Profil',
    scope: mandateId,
    accounts: [accountId],
    draft: true,
    personalOnly: true,
    icon: 'private',
    color: 'sand',
    companies: [],
    contacts: [],
    labels: [],
    domains: [],
    excluded: [],
  });
  const profile = await save({ ...draft, draft: false });
  const profileId = profile.id;
  const scope = {
    tenantId: mandateId,
    userId: actorId,
    profileId,
    relationshipId: randomUUID(),
  };
  await f.setRight(profileId, true);

  const definition = {
    profileId,
    name: 'Rechnungsoriginale ablegen',
    profileName: profile.name,
    kind: 'automation',
    documentSkill: 'invoice',
    instructions: 'Belegdatum prüfen',
    start: 'event',
    event: trigger,
    goals: ['O3'],
    mapping: [],
    sourceSettings: {
      ...sourceDefaults,
      origin: 'E-Mail',
      secondary: false,
      parts: ['Anhänge'],
      conditions: ['Profil passt', 'Anhang vorhanden'],
      trigger: {
        event: trigger,
        tenantId: mandateId,
        owner: actorId,
        sourceId: accountId,
      },
    },
    outputSettings: { ...outputDefaults, file: 'Original', folder: 'Einkauf' },
  };
  await q
    .insertInto('officeFlowVersions')
    .values({
      id: randomUUID(),
      ownerId: actorId,
      flowId,
      revision: 1,
      savedAt: when,
      definition: JSON.stringify(definition),
    })
    .execute();
  await q
    .insertInto('officeFlowStates')
    .values({
      ownerId: actorId,
      flowId,
      revision: 1,
      sequence: 1,
      state: 'active',
      changedAt: when,
    })
    .execute();
  const source = { mandateId, accountId, source: 'mail' } as const;
  const captured = await captureOfficeBEvent(
    f.app.database,
    {
      ...source,
      allowed: true,
      stopped: false,
      startAt: at,
      startSequence: 0,
      maxAgeMs: 180_000,
      maxCatchUp: 1,
      maxChainDepth: 0,
    },
    {
      ...source,
      messageId: eventId,
      direction: 'incoming',
      sequence: 1,
      occurredAt: at,
      origin: 'synthetic',
      chainDepth: 0,
    },
    at,
  );
  if (captured.status !== 'accepted')
    throw Error('Missing captured synthetic source');
  await q
    .insertInto('officeMessageTargets')
    .values({
      id: digest(actorId, accountId, eventId),
      ownerId: actorId,
      profileId,
      accountId,
      messageId: eventId,
      operationId: randomUUID(),
      due: '',
      zone: '',
      at: when,
      revision: 1,
      selection: '{}',
    })
    .execute();
  const targets: Target[] = [];
  const store = openLocalReviewedArchive(f.directory);
  try {
    for (let index = 0; index < 3; index++) {
      const targetId = randomUUID();
      store.grantFolder(scope, restartRoot, targetId, expiresAt);
      targets.push({
        stepId: randomUUID(),
        run: {
          binding: {
            version: 1,
            actorId,
            profileId,
            mandateId,
            rightsId: profileRightsKey(profileId),
            kind: 'automation',
            definitionId: flowId,
            revision: 1,
            dependencyId: f.archive.id,
          },
          runId,
          event: { source: 'mail', accountId, eventId },
          effect: {
            caseId: orderId,
            actionId: 'archive',
            targetId,
            occurrenceId: 'original',
          },
        },
      });
    }
  } finally {
    store.close();
  }
  return { scope, targets, at, expiresAt };
}

export async function restartDeliveries(
  f: Fixture,
  scenario: Scenario,
  now: number,
) {
  const db = f.app.database;
  const q = db.query();
  const { scope } = scenario;
  const authorize = async (query: typeof q, run: OfficeRun) => {
    await requireProfileMandate(query, f.actor, scope.profileId);
    const rights = await readDocumentGrant(
      { query: () => query },
      f.actor,
      scope.profileId,
    );
    if (!rights || rights.access.role === 'Leser') return;
    const actions = rights.access.actions.split(', ');
    if (!actions.includes('Datei ablegen') || !actions.includes('Freigeben'))
      return;
    const active = await query
      .selectFrom('officeFlowStates')
      .select('flowId')
      .where('flowId', '=', run.binding.definitionId)
      .where('ownerId', '=', scope.userId)
      .where('revision', '=', run.binding.revision)
      .where('state', '=', 'active')
      .executeTakeFirst();
    return active ? rights.value : undefined;
  };
  const port = isolatedArchiveSequence(
    db,
    f.actor,
    () => now,
    scenario.at,
    scenario.expiresAt,
    f.archive.id,
  );
  const deliveries = [];
  for (const { stepId, run } of scenario.targets) {
    const filing = await isolatedInvoiceFiling(
      run,
      async () => {
        const rights = await authorize(q, run);
        if (!rights) return;
        const row = await q
          .selectFrom('mailMessages as message')
          .innerJoin(
            'mailAccounts as account',
            'account.id',
            'message.accountId',
          )
          .select(['message.receivedAt', 'message.subject', 'message.sender'])
          .where('message.id', '=', run.event.eventId)
          .where('message.accountId', '=', run.event.accountId)
          .where('account.userId', '=', f.actor.id)
          .where('account.status', '=', 'active')
          .executeTakeFirst();
        if (!row) return;
        const definition = await q
          .selectFrom('officeFlowVersions')
          .select('definition')
          .where('flowId', '=', run.binding.definitionId)
          .where('ownerId', '=', scope.userId)
          .where('revision', '=', run.binding.revision)
          .executeTakeFirstOrThrow();
        const bytes = await readFile(join(f.directory, name));
        const originalSender = jsonValue(row.sender) as { address: string };
        return {
          trial: {
            mode: 'synthetic',
            scope,
            definition: jsonValue(definition.definition),
            rights: jsonValue(rights),
            sender,
            subject,
            rootId: restartRoot,
            folders: [
              {
                ...scope,
                id: run.effect.targetId,
                rootId: restartRoot,
                path: 'Einkauf/2030/12',
                kind: 'invoice',
                writable: true,
                archiveProviderId: f.archive.id,
                existing: [],
              },
            ],
          },
          events: [
            {
              accountId: run.event.accountId,
              eventId: run.event.eventId,
              direction: 'in',
              sender: originalSender.address,
              subject: String(row.subject),
              receivedAt: String(row.receivedAt),
              file: {
                ...scope,
                id: run.event.eventId,
                kind: 'invoice',
                orderId,
                readable: true,
                original: true,
                mime: 'application/pdf',
                name,
                version: '1',
                bytes,
                digest: digestBytes(bytes),
              },
            },
          ],
        };
      },
      f.archive,
    );
    if (!filing) throw Error('Missing local filing plan');
    deliveries.push({
      stepId,
      run,
      ...filing,
      requestId: officeRequestId(filing.plan),
    });
  }
  const sequence = deliveries.map(({ stepId, run, requestId }) => ({
    stepId,
    run,
    requestId,
  }));
  const control = (item: Target, approved: Approved = sequence) =>
    isolatedOfficeStep(
      db,
      f.actor,
      item.run,
      port,
      { via: 'event', event: item.run.event },
      item.stepId,
      approved,
    );
  return {
    sequence,
    control,
    deliverables: deliveries.map((item) => ({
      ...item,
      control: control(item),
    })),
    run: () =>
      readOfficeBRun(q, {
        ...sequence[0].run.binding,
        event: sequence[0].run.event,
      }),
    approve(approved: Approved = sequence) {
      return port.approve(approved);
    },
  };
}

export async function setRestartMailbox(
  f: Fixture,
  scenario: Scenario,
  active: boolean,
) {
  await f.app.database
    .query()
    .updateTable('mailAccounts')
    .set({ status: active ? 'active' : 'suspended' })
    .where('id', '=', scenario.targets[0].run.event.accountId)
    .where('userId', '=', f.actor.id)
    .execute();
}

export function archiveContents(directory: string) {
  using store = new DatabaseSync(join(directory, archiveFilename), {
    readOnly: true,
  });
  return store
    .prepare(
      'SELECT files.id, folders.folder, files.name, files.bytes FROM files JOIN folders ON folders.id=files.folder_id ORDER BY folders.folder',
    )
    .all()
    .map((row) => ({
      id: String(row.id),
      folder: String(row.folder),
      name: String(row.name),
      digest: digestBytes(row.bytes as Uint8Array),
    }));
}

export function replaceArchivedBytes(
  directory: string,
  id: string,
  bytes: Uint8Array,
) {
  // Operate on the private fixture database to represent storage damage or recovery.
  using store = new DatabaseSync(join(directory, archiveFilename));
  expect(
    store.prepare('UPDATE files SET bytes = ? WHERE id = ?').run(bytes, id)
      .changes,
  ).toBe(1);
}
