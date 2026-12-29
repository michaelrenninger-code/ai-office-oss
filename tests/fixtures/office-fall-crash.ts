import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import type { ReviewedArchiveProvider } from '../../server/providers/crm/office-beleg-adapter.js';
import {
  evidenceTarget,
  publishEvidence,
} from '../../server/providers/crm/office-beleg-target.js';
import {
  proposeReviewed,
  transactReviewed,
} from '../../server/providers/crm/office-editor-ledger.js';
import { inspectCases } from '../../server/providers/crm/office-fall-operations.js';

const scope = {
  tenantId: 'fixture-tenant',
  userId: 'fixture-owner',
  profileId: 'a6000000-0000-4000-8000-000000000001',
  relationshipId: 'fixture-case',
};
const flowId = 'a6000000-0000-4000-8000-000000000002';
const root = 'synthetic-root';
const folder = 'synthetic-folder';
const actor = {
  id: scope.userId,
  capabilities: { 'settings.manage': true },
  locale: 'en-US',
} as unknown as Parameters<typeof proposeReviewed>[1];

type Mode = 'normal' | 'before' | 'after' | 'unknown';
type Review = { id: string; revision: number };

export async function openCrashScenario(
  directory: string,
  mode: Mode = 'normal',
) {
  const db = createDatabaseManager({
    default: 'main',
    connections: {
      main: sqlite({ filename: join(directory, 'office.sqlite') }),
    },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  await db.connect();
  const remote = new DatabaseSync(join(directory, 'target.sqlite'));
  const q = db.query();

  const archive: ReviewedArchiveProvider = {
    id: 'synthetic-archive',
    async resolveWithinRoot(binding, r, f) {
      return (
        binding.tenantId === scope.tenantId &&
        binding.profileId === scope.profileId &&
        binding.relationshipId === scope.relationshipId &&
        binding.userId === scope.userId &&
        r === root &&
        f === folder
      );
    },
    async lookup(_binding, _root, _folder, key) {
      remote.prepare('INSERT INTO calls VALUES (?, ?)').run('lookup', key);
      if (mode === 'unknown') return { status: 'unknown' };
      const row = remote.prepare('SELECT * FROM files WHERE id = ?').get(key);
      return row
        ? {
            status: 'found',
            child: {
              id: String(row.id),
              name: String(row.name),
              digest: String(row.digest),
            },
          }
        : { status: 'missing' };
    },
    async createIfAbsent(_binding, _root, _folder, key, name, bytes) {
      remote.prepare('INSERT INTO calls VALUES (?, ?)').run('create', key);
      if (mode === 'before') process.kill(process.pid, 'SIGKILL');
      const digest = createHash('sha256').update(bytes).digest('hex');
      remote
        .prepare(
          'INSERT INTO files VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING',
        )
        .run(key, name, digest);
      if (mode === 'after') process.kill(process.pid, 'SIGKILL');
      const row = remote.prepare('SELECT * FROM files WHERE id = ?').get(key);
      if (!row) throw Error('Synthetic acceptance lost');
      return {
        id: String(row.id),
        name: String(row.name),
        digest: String(row.digest),
      };
    },
  };
  const target: Parameters<typeof transactReviewed>[4] = {
    reload: evidenceTarget.reload,
    apply: (query, key, effect) =>
      evidenceTarget.apply(query, key, effect, archive),
  };
  const grantKey = 'office.r14.' + scope.profileId + '.5.0';
  const actions = (allowed: boolean) => [
    'Datei ablegen',
    ...(allowed ? ['Freigeben'] : []),
  ];
  const rights = (allowed: boolean) =>
    JSON.stringify({
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': actions(allowed).join(', '),
    });
  const inspect = async () => {
    const row = await q
      .selectFrom('userPreferences')
      .select('value')
      .where('userId', '=', scope.userId)
      .where('key', '=', grantKey)
      .executeTakeFirstOrThrow();
    const raw =
      typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
    const grants = new Set<string>(
      String(raw['Aktionen je Profil']).split(', '),
    );
    return inspectCases(q, scope, grants);
  };
  const run = (review: Review, action: 'confirm' | 'execute') =>
    transactReviewed(
      db,
      actor,
      scope.tenantId,
      { id: review.id, revision: review.revision, action },
      target,
    );

  async function saveDefinition(revision: number) {
    await db.transaction(async ({ query }) => {
      await query
        .insertInto('officeFlowVersions')
        .values({
          id: randomUUID(),
          ownerId: scope.userId,
          flowId,
          revision,
          definition: JSON.stringify({
            profileId: scope.profileId,
            profileName: 'Fixture',
            name: 'Manual archive',
            instructions: 'Review originals',
            goals: ['O3'],
            event: '',
            kind: 'automation',
            mapping: [],
            start: 'manual',
          }),
          savedAt: new Date().toISOString(),
        })
        .execute();
      await query
        .insertInto('officeFlowStates')
        .values({
          ownerId: scope.userId,
          flowId,
          revision,
          sequence: revision,
          state: 'active',
          changedAt: new Date().toISOString(),
        })
        .execute();
    });
  }

  return {
    async initialize() {
      remote.exec(
        'CREATE TABLE files (id TEXT PRIMARY KEY, name TEXT UNIQUE, digest TEXT); CREATE TABLE calls (operation TEXT, key TEXT)',
      );
      for (const migration of [evidenceMigration, ledger, versions, states])
        await migration.up({ builder: db.builder() } as Parameters<
          typeof migration.up
        >[0]);
      await db.builder().createCollection('userPreferences', (c) => {
        c.string('userId');
        c.string('key');
        c.json('value');
      });
      const relation = {
        ...scope,
        sourceId: 'fixture-source',
        numberRangeId: 'fixture-range',
        customerNumber: '1',
        address: 'buyer@example.invalid',
        direction: 'in' as const,
        role: 'buyer',
        companyId: 'fixture-company',
        contactId: 'fixture-contact',
        from: 0,
        archived: false,
      };
      const bytes = Buffer.from('Synthetic original for the crash test');
      await publishEvidence(
        q,
        {
          scope,
          active: true,
          ruleVersion: '1',
          expiresAt: Date.now() + 600_000,
          accountId: 'fixture-account',
          alias: '',
          inboxId: '',
          folderIds: ['fixture-inbox'],
          labelId: '',
          move: false,
          actions: ['file'],
          services: ['file'],
          rows: ['original', 'order', 'fixture-intake'],
          fields: [],
          readMail: true,
          readFiles: true,
          readPrices: false,
          relation,
          relations: [relation],
          messages: [
            {
              ...scope,
              messageId: 'fixture-intake',
              accountId: 'fixture-account',
              threadId: 'fixture-thread',
              folderId: 'fixture-inbox',
              direction: 'in',
              revision: 1,
              text: '',
              automatic: false,
              readable: true,
              party: 'buyer',
              at: 10,
            },
          ],
          providerVerified: true,
          files: [
            {
              ...scope,
              id: 'original',
              orderId: 'order',
              version: 'v1',
              kind: 'invoice',
              messageId: 'fixture-intake',
              name: 'fixture.txt',
              mime: 'text/plain',
              readable: true,
              base64: bytes.toString('base64'),
              digest: createHash('sha256').update(bytes).digest('hex'),
            },
          ],
          rootId: root,
          folders: [
            {
              ...scope,
              id: folder,
              kind: 'invoice',
              rootId: root,
              writable: true,
              archiveProviderId: archive.id,
            },
          ],
          drafts: [],
          lines: [],
          evidence: [],
          editions: [],
          visits: [],
          tasks: { owners: [], owner: '', zone: 'UTC', existing: [] },
        },
        0,
      );
      await saveDefinition(1);
      await q
        .insertInto('userPreferences')
        .values({
          userId: scope.userId,
          key: grantKey,
          value: rights(true),
        })
        .execute();

      const { effects } = await inspect();
      const proposal = await proposeReviewed(
        db,
        actor,
        scope.tenantId,
        {
          start: {
            flowId,
            revision: 1,
            sequence: 1,
            actorId: scope.userId,
            profileId: scope.profileId,
            tenantId: scope.tenantId,
            eventId: randomUUID(),
          },
          effects,
          expiresAt: Date.now() + 600_000,
        },
        target,
      );
      return run(proposal, 'confirm');
    },
    async setGrant(allowed: boolean) {
      await q
        .updateTable('userPreferences')
        .set({ value: rights(allowed) })
        .where('userId', '=', scope.userId)
        .where('key', '=', grantKey)
        .execute();
    },
    async reviews() {
      return (await inspect()).caseView.recovery?.reviews;
    },
    async receipts() {
      return q
        .selectFrom('officeEditorLedger')
        .select(['stream', 'entry'])
        .where('kind', '=', 'receipt')
        .execute();
    },
    calls: () => remote.prepare('SELECT * FROM calls ORDER BY rowid').all(),
    files: () => remote.prepare('SELECT * FROM files ORDER BY id').all(),
    saveDefinition,
    execute: (review: Review) => run(review, 'execute'),
    async close() {
      try {
        remote.close();
      } finally {
        await db.destroy();
      }
    },
  };
}

// A single explicit human execution in the child. The target terminates it at
// the requested boundary without throwing through the application's rollback.
if (process.argv[2] === 'office-fall-crash-worker') {
  const [, , , directory, mode, id, revision] = process.argv;
  if (mode !== 'before' && mode !== 'after')
    throw Error('Invalid crash boundary');
  const scenario = await openCrashScenario(directory, mode);
  try {
    await scenario.execute({ id, revision: Number(revision) });
    throw Error('Execution unexpectedly returned before the crash');
  } finally {
    await scenario.close();
  }
}
