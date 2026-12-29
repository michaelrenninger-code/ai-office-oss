import transfer from '../../../database/main/migrations/202612260027_office_profile_transfer_plans.js';
import bindings from '../../../database/main/migrations/202612260023_office_profile_bindings.js';
import { digest } from '../../../server/providers/crm/c-profile.js';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import ledger from '../../../database/main/migrations/202612190812_office_editor_ledger.js';
import type { Actor } from '../../../server/providers/crm/authorization.js';
import type { OfficeRun } from '../../../server/providers/crm/office-b-contract.js';
import { captureOfficeBEvent } from '../../../server/providers/crm/office-b-events.js';
import { readOfficeBRun } from '../../../server/providers/crm/office-b-transitions.js';
import { isolatedOfficeStep } from '../../../server/providers/crm/office-b-runtime.js';

export async function fixture(
  mandateId = 'm1',
  host?: { db: ReturnType<typeof createDatabaseManager>; actor: Actor },
) {
  const directory = await mkdtemp(join(tmpdir(), 'office-b-'));
  const filename = join(directory, 'main.sqlite');
  const connect = async () => {
    const db = createDatabaseManager({
      default: 'main',
      connections: { main: sqlite({ filename }) },
      metadataStore: new InMemoryCollectionMetadataStore(),
    });
    await db.connect();
    return db;
  };
  let db = host?.db ?? (await connect());
  if (!host) await ledger.up({ builder: db.builder() } as never);
  const remote = new DatabaseSync(join(directory, 'target.sqlite'));
  remote.exec(
    'create table receipts (id text primary key, receipt text not null)',
  );
  let now = 100000;
  const actor =
    host?.actor ??
    ({
      id: 'u1',
      locale: 'de-DE',
      get scope(): Actor['scope'] {
        throw Error(
          'Live authorization is unavailable in the isolated fixture',
        );
      },
      capabilities: { 'settings.manage': true },
    } satisfies Actor);
  const base = { mandateId, accountId: 'a1', source: 'mail' } as const;
  const captured = await captureOfficeBEvent(
    db,
    {
      ...base,
      allowed: true,
      stopped: false,
      startAt: now,
      startSequence: 0,
      maxAgeMs: 1000,
      maxCatchUp: 10,
      maxChainDepth: 0,
    },
    {
      ...base,
      messageId: 'e1',
      direction: 'incoming',
      sequence: 1,
      occurredAt: now,
      origin: 'synthetic',
      chainDepth: 0,
    },
    now,
  );
  if (captured.status !== 'accepted')
    throw Error('Missing isolated test entry');
  const run: OfficeRun = {
    binding: {
      version: 1,
      actorId: actor.id,
      profileId: 'a6000000-0000-4000-8000-000000000001',
      mandateId,
      rightsId: 'r1',
      kind: 'automation',
      definitionId: 'd1',
      revision: 3,
      dependencyId: 'dep1',
    },
    runId: 'l1',
    event: { source: 'mail', accountId: 'a1', eventId: 'e1' },
    effect: {
      caseId: 'case1',
      actionId: 'recognize',
      targetId: 'list1',
      occurrenceId: 'first',
    },
  };
  if (captured.status !== 'accepted') throw Error('capture');
  if (!host) await transfer.up({ builder: db.builder() } as never);
  if (!host) await bindings.up({ builder: db.builder() } as never);
  const profileId = run.binding.profileId;
  await db
    .query()
    .insertInto('officeProfileBindings')
    .values({
      id: profileId,
      ownerId: actor.id,
      scope: mandateId,
      revision: 1,
      config: JSON.stringify({
        name: 'Druckerei',
        icon: '',
        color: '',
        id: profileId,
        revision: 1,
        scope: mandateId,
        labels: [],
        companies: [],
        contacts: [],
        accounts: ['a1'],
        domains: [],
        excluded: [],
        draft: false,
      }),
    })
    .execute();
  await db
    .query()
    .insertInto('officeMessageTargets')
    .values({
      id: digest(actor.id, 'a1', 'e1'),
      ownerId: actor.id,
      profileId,
      accountId: 'a1',
      messageId: 'e1',
      operationId: 'op1',
      revision: 1,
      due: '',
      zone: '',
      at: new Date(now + 1).toISOString(),
      selection: '{}',
    })
    .execute();
  now += 2;
  const entries = {
    click: {
      via: 'click',
      actorId: actor.id,
      selectionId: run.binding.definitionId,
    },
    chat: {
      via: 'chat',
      actorId: actor.id,
      conversationId: 'thread1',
      accountId: base.accountId,
    },
    event: { via: 'event', event: run.event },
  } as const;
  const grant = {
    stops: { global: false, account: false, mandate: false, definition: false },
    allowedEntries: Object.values(entries),
    assignment: {
      operationId: 'op1',
      profileRevision: 1,
      assignmentRevision: 1,
      transferRevision: 0,
      continueEventId: captured.event.id,
    },
    startAt: 100000,
    manuallyCompleted: false,
    approvedRequestId: undefined as string | undefined,
    run: structuredClone(run),
    approvedUntil: 999999,
    approved: true,
    stopped: false,
    resolved: true,
    targetVersion: 'dep1',
    budget: { kind: 'free' } as
      { kind: 'free' } | { kind: 'reserved'; operationId: string },
  };
  const port = { current: async () => grant, now: () => now };
  return {
    host,
    grant,
    database: () => db,
    q: () => db.query(),
    run,
    remote,
    advance: (ms: number) => {
      now += ms;
    },
    step: (entry: keyof typeof entries = 'event') =>
      isolatedOfficeStep(db, actor, run, port, entries[entry]),
    state: () =>
      readOfficeBRun(db.query(), { ...run.binding, event: run.event }),
    restart: async () => {
      if (host) throw Error('Host owns the application lifecycle');
      await db.destroy();
      db = await connect();
    },
    async [Symbol.asyncDispose]() {
      remote.close();
      if (!host) await db.destroy();
    },
  };
}
