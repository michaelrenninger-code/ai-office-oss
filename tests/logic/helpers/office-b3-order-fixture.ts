import { createHash, randomUUID } from 'node:crypto';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import ledger from '../../../database/main/migrations/202612190812_office_editor_ledger.js';
import type { Actor } from '../../../server/providers/crm/authorization.js';
import type { OfficeRun } from '../../../server/providers/crm/office-b-contract.js';
import {
  officeOrderReview,
  type OfficeOrderSnapshot,
  type OfficeOrderArchive,
} from '../../../server/providers/crm/office-b-order.js';

export const digestOrderFixture = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
export async function officeOrderFixture() {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  await db.connect();
  await ledger.up({ builder: db.builder() } as never);
  const actor = {
    id: 'editor',
    locale: 'de-DE',
    get scope(): Actor['scope'] {
      throw Error('Live access unavailable in this isolated fixture');
    },
    capabilities: { 'settings.manage': true },
  } satisfies Actor;
  const profileId = randomUUID();
  const scope = {
    tenantId: 'tenant',
    profileId,
    userId: actor.id,
    relationshipId: 'relationship1',
  };
  const run: OfficeRun = {
    binding: {
      version: 1,
      actorId: actor.id,
      mandateId: 'mandate',
      profileId,
      rightsId: 'grant',
      kind: 'workflow',
      definitionId: 'flow',
      revision: 1,
      dependencyId: 'target-rev',
    },
    runId: randomUUID(),
    event: { source: 'mail', accountId: 'inbox', eventId: 'mail-1' },
    effect: {
      caseId: 'case-1',
      actionId: 'archive',
      targetId: 'archive',
      occurrenceId: 'first',
    },
  };
  const bytes = Buffer.from('synthetic order');
  const snapshot: OfficeOrderSnapshot = {
    version: 'v1',
    original: {
      tenantId: scope.tenantId,
      accountId: 'inbox',
      eventId: 'mail-1',
      id: 'source-file',
      version: 'file-v1',
      orderId: 'order-1',
      name: 'Bestellung.pdf',
      bytes,
      digest: digestOrderFixture(bytes),
    },
    customers: [
      {
        scope,
        customerNumber: 'K-17',
        label: 'Kunde Nord',
        rootId: 'root',
        folders: [
          {
            ...scope,
            id: 'folder-1',
            rootId: 'root',
            kind: 'order',
            writable: true,
            orderId: 'order-1',
            archiveProviderId: 'fixture',
          },
        ],
      },
    ],
  };
  const records = new Map<
    string,
    { id: string; name: string; digest: string }
  >();
  const behavior = {
    writes: 0,
    hidden: false,
    loseReply: false,
    probeLost: false,
    granted: true,
    race: false,
  };
  const archive: OfficeOrderArchive = {
    id: 'fixture',
    scope: 'synthetic',
    async resolveWithinRoot(selected, root, folder) {
      return (
        root === 'root' &&
        folder === 'folder-1' &&
        selected.relationshipId === scope.relationshipId
      );
    },
    async listChildren() {
      return [...records.values()];
    },
    async lookup(_scope, _root, _folder, key) {
      if (behavior.hidden) return { status: 'unknown' };
      const child = records.get(key);
      return child ? { status: 'found', child } : { status: 'missing' };
    },
    async createIfAbsent(_scope, _root, _folder, key, name, content) {
      const saved = records.get(key);
      if (saved) return saved;
      if (behavior.race) {
        behavior.race = false;
        records.set('competing', {
          id: 'competing',
          name,
          digest: digestOrderFixture(Buffer.from('other content')),
        });
      }
      if (
        [...records.values()].some(
          (record) => record.name.toLowerCase() === name.toLowerCase(),
        )
      )
        throw new Error('conflicting name');
      behavior.writes++;
      const child = {
        id: 'copy-' + behavior.writes,
        name,
        digest: digestOrderFixture(content),
      };
      records.set(key, child);
      if (behavior.loseReply) {
        behavior.hidden = behavior.probeLost;
        throw new Error('Lost acceptance');
      }
      return child;
    },
  };
  return {
    db,
    run,
    snapshot,
    records,
    behavior,
    open: (subject = run) =>
      officeOrderReview(
        db,
        actor,
        subject,
        async () => (behavior.granted ? snapshot : undefined),
        archive,
      ),
  };
}
