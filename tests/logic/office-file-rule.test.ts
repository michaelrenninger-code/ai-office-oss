import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  archiveOriginal,
  planFiles,
  type ArchiveProvider,
} from '../../server/providers/crm/office-beleg-adapter.js';
import {
  archivePath,
  chooseName,
  samplePaths,
  sampleTimes,
} from '../../server/providers/crm/office-file-rule.js';
import {
  evaluateTrial,
  trialInput,
} from '../../server/providers/crm/office-trials.js';
import {
  flowDefinition,
  listOfficeFlows,
  saveOfficeFlow,
} from '../../server/providers/crm/office-flows.js';
import { templates } from '../../client/pages/settings/office-templates.js';
import {
  begin,
  prepare,
  inspect,
} from '../../client/pages/settings/office-recipe.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
vi.mock('@nocobase/app-client', () => ({
  createUuid: () => crypto.randomUUID(),
}));
const recipe = begin(templates[0].groups[0].entries[0]);
const v = {
  ...recipe.values,
  pattern: '{datum}_{stamm}',
  folder: 'Archiv/{kunde}',
  sampleCustomer: 'Beispiel',
  fileName: 'Angebot.pdf',
  zone: 'Europe/Berlin',
};
it('reopens the stored name rule and applies its preview and collision policy in the isolated archive adapter', async () => {
  const values = {
    ...v,
    mailbox: 'source-received',
    pattern: 'Kopie_{datum}_{datei}-geprüft',
    conflict: 'Freie Nummer anhängen',
  };
  const draft = { ...recipe, values };
  expect(inspect('automation', draft).ok).toBe(true);
  const scope = {
    tenantId: 'tenant',
    profileId: randomUUID(),
    userId: 'owner',
    relationshipId: 'relation',
  };
  const actor = {
    id: scope.userId,
    capabilities: { 'settings.manage': true },
  } as Actor;
  const definition = flowDefinition.parse(
    prepare(
      {
        ...fresh('automation').definition,
        profileName: 'Test',
        profileId: scope.profileId,
      },
      draft,
    ),
  );
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  const storage = new DatabaseSync(':memory:');
  try {
    await db.connect();
    for (const migration of [bindingSchema, versions, states])
      await migration.up({ builder: db.builder() } as never);
    const flowId = randomUUID();
    await saveOfficeFlow(db, actor, {
      flowId,
      expectedRevision: 0,
      definition,
    });
    const [saved] = await listOfficeFlows(db, actor);
    const rule = saved.definition.recipe!.values;
    expect(rule).toMatchObject({
      mailbox: values.mailbox,
      folder: values.folder,
      pattern: values.pattern,
      conflict: 'Freie Nummer anhängen',
    });
    const currentFacts = {
      receivedAt: '2028-03-26T23:15:00+01:00',
      sentAt: '2028-03-26T12:15:00+02:00',
      sender: recipe.values.from,
      attachment: true,
      fileName: 'Angebot.v2.PDF',
      customer: 'Äther',
      weekday: 7,
      time: '23:15',
      before: '',
      after: '',
    };
    const input = trialInput.parse({
      profileId: saved.definition.profileId,
      revision: saved.revision,
      flowId,
      eventId: randomUUID(),
      trigger: saved.definition.event,
      source: 'Angebot',
      eventFacts: currentFacts,
    });
    const trial = evaluateTrial(saved.definition, input, 'test');
    const target = archivePath(
      rule,
      currentFacts.fileName,
      currentFacts.customer,
      currentFacts,
    )!;
    expect(target).toEqual({
      folder: 'Archiv/Äther',
      name: 'Kopie_2028-03-27_Angebot.v2-geprüft.PDF',
      path: 'Archiv/Äther/Kopie_2028-03-27_Angebot.v2-geprüft.PDF',
    });
    expect(trial.status).toBe('completed');
    expect(trial.outputs.map((output) => output.channel).join()).toContain(
      target.path,
    );
    expect(
      evaluateTrial(
        saved.definition,
        {
          ...input,
          eventFacts: { ...currentFacts, customer: '../other' },
        },
        'test',
      ).status,
    ).toBe('blocked');
    expect(
      evaluateTrial(
        saved.definition,
        {
          ...input,
          eventFacts: { ...currentFacts, attachment: false },
        },
        'test',
      ).outputs,
    ).toEqual([]);

    const rootId = 'verified-root';
    const destination = {
      ...scope,
      id: 'target-folder-id',
      rootId,
      kind: 'order' as const,
      writable: true,
    };
    const foreign = {
      ...destination,
      id: 'namesake-folder-id',
      tenantId: 'foreign-tenant',
    };
    const bytes = Buffer.from('synthetic original attachment');
    const hash = (data: Uint8Array) =>
      createHash('sha256').update(data).digest('hex');
    const file = {
      ...scope,
      id: 'attachment-id',
      sourceFolderId: 'source-received',
      version: 'v1',
      orderId: 'order-id',
      digest: hash(bytes),
      kind: 'order' as const,
      readable: true,
    };
    // These are synthetic verified provider projections, not IDs derived from path labels.
    const folders = [
      { folder: foreign, path: target.folder },
      { folder: destination, path: target.folder },
    ];
    storage.exec(
      'CREATE TABLE files (folder TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, nameKey TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (folder, id), UNIQUE (folder, nameKey))',
    );
    const normalized = (name: string) => name.normalize('NFKC').toLowerCase();
    const insert = (
      folder: string,
      id: string,
      name: string,
      data: Uint8Array,
    ) =>
      storage
        .prepare('INSERT INTO files VALUES (?, ?, ?, ?, ?)')
        .run(folder, id, name, normalized(name), data);
    insert(
      destination.id,
      'existing',
      target.name.toLowerCase(),
      Buffer.from('different original'),
    );
    insert(
      foreign.id,
      'foreign-existing',
      target.name,
      Buffer.from('foreign original'),
    );
    const rows = (folder: string) =>
      storage
        .prepare(
          'SELECT id, name, bytes FROM files WHERE folder = ? ORDER BY id',
        )
        .all(folder);
    const foreignBefore = rows(foreign.id);
    let allowed = true;
    let revokeOnList = false;
    const provider: ArchiveProvider = {
      resolveWithinRoot: async (context, root, folder) =>
        allowed &&
        context.tenantId === scope.tenantId &&
        context.profileId === scope.profileId &&
        context.userId === scope.userId &&
        context.relationshipId === scope.relationshipId &&
        root === rootId &&
        folder === destination.id,
      listChildren: async (_context, _root, folder) => {
        if (revokeOnList) allowed = false;
        return rows(folder).map((row) => ({
          id: String(row.id),
          name: String(row.name),
          digest: hash(row.bytes as Uint8Array),
        }));
      },
      createChild: async () => {
        throw new Error('Expected an existing reviewed folder');
      },
      createIfAbsent: async (_context, _root, folder, id, name, original) => {
        insert(folder, id, name, original);
        return { id, name, digest: hash(original) };
      },
    };
    const copy = async (
      source = file,
      policy = rule.conflict as Parameters<typeof archiveOriginal>[7],
      verified = folders,
    ) => {
      if (source.sourceFolderId !== rule.mailbox) return;
      const candidates = verified
        .filter((candidate) => candidate.path === target.folder)
        .map((candidate) => candidate.folder);
      const [plan] = planFiles(scope, rootId, [source], candidates);
      if (plan?.status !== 'ready') return;
      const selected = candidates.find(
        (candidate) => candidate.id === plan.folderId,
      )!;
      return archiveOriginal(
        provider,
        scope,
        rootId,
        selected,
        source,
        bytes,
        target.name,
        policy,
      );
    };
    expect(
      await copy({ ...file, sourceFolderId: 'other-source' }),
    ).toBeUndefined();
    expect(await copy(file, undefined, [folders[0]])).toBeUndefined();
    expect(
      await copy(file, undefined, [
        ...folders,
        { folder: { ...destination, id: 'ambiguous' }, path: target.folder },
      ]),
    ).toBeUndefined();
    expect(await copy(file, 'Überspringen')).toBeUndefined();
    expect(await copy(file, 'Zur Prüfung vorlegen')).toBeUndefined();
    revokeOnList = true;
    expect(await copy()).toBeUndefined();
    expect(rows(destination.id)).toHaveLength(1);
    revokeOnList = false;
    allowed = true;
    const id = await copy();
    expect(id).toBeTruthy();
    expect(await copy()).toBe(id);
    const written = rows(destination.id).find((row) => row.id === id);
    expect(written?.name).toBe('Kopie_2028-03-27_Angebot.v2-geprüft (2).PDF');
    expect(Buffer.from(written!.bytes as Uint8Array)).toEqual(bytes);
    expect(
      rows(destination.id).find((row) => row.id === 'existing')?.bytes,
    ).toEqual(new Uint8Array(Buffer.from('different original')));
    expect(rows(destination.id)).toHaveLength(2);
    expect(rows(foreign.id)).toEqual(foreignBefore);
    expect(file).toMatchObject({
      id: 'attachment-id',
      version: 'v1',
      digest: hash(bytes),
    });
  } finally {
    storage.close();
    await db.destroy();
  }
});
it('uses the selected instant and time zone without falling back to the current date', () => {
  for (const patch of [{ dateSource: 'Versand' }, { zone: 'America/New_York' }])
    expect(
      archivePath({ ...v, ...patch }, v.fileName, 'ABC', sampleTimes)?.name,
    ).toBe('2027-01-10_Angebot.pdf');
  for (const receivedAt of [
    undefined,
    '2027-02-30T12:00:00Z',
    '2027-01-11T00:12:00',
    '2027-01-11T00:12:00-00:00',
    '2027-01-11T24:00:00+01:00',
  ])
    expect(archivePath(v, v.fileName, 'ABC', { receivedAt })).toBeUndefined();
  expect(
    archivePath({ ...v, dateSource: 'Versand' }, v.fileName, 'ABC', {
      receivedAt: sampleTimes.receivedAt,
    }),
  ).toBeUndefined();
});
it('rejects unsafe or incomplete targets, missing permissions and foreign customer values', () => {
  for (const customer of [
    '',
    '..',
    '../X',
    'a/b',
    'A\\B',
    '%2e%2e',
    'Ａ／Ｂ',
    'CON',
    'COM¹.receipt',
    'CON .txt',
    'CONOUT$',
    'bad\uD800',
    'ABC.',
    '{datum}',
    '$&/test',
  ])
    expect(archivePath(v, v.fileName, customer, sampleTimes)).toBeUndefined();
  for (const patch of [
    { folder: '/abs' },
    { folder: 'a//b' },
    { folder: 'C:tmp' },
    { pattern: '{other}' },
    { pattern: '{datei}.exe' },
    { zone: 'Unknown' },
    { access: ['Anhang', 'Ziel schreiben'] },
    { access: ['Kundenzuordnung', 'Anhang'] },
    { drive: 'Persönlich', folder: 'kunden/{kunde}' },
  ])
    expect(
      archivePath({ ...v, ...patch }, v.fileName, 'ABC', sampleTimes),
    ).toBeUndefined();
});
it('never overwrites normalized duplicate names and only numbers when explicitly requested', () => {
  const existing = ['Ä.PDF', 'ä (2).pdf'];
  expect(chooseName('a\u0308.pdf', existing, 'Überspringen').status).toBe(
    'skip',
  );
  expect(chooseName('ä.pdf', existing, 'Zur Prüfung vorlegen').status).toBe(
    'review',
  );
  expect(chooseName('ä.pdf', existing, 'Freie Nummer anhängen')).toEqual({
    status: 'ready',
    name: 'ä (3).pdf',
  });
  expect(
    samplePaths(
      { ...v, conflict: 'Freie Nummer anhängen' },
      'Angebot.pdf,Angebot.pdf',
      'ABC',
      sampleTimes,
    ),
  ).toHaveLength(2);
});

it('preserves compound extensions and fits normalized long names before numbering without overwriting', () => {
  const original = 'Inventar.v3.tar.gz';
  expect(
    archivePath({ ...v, pattern: '{datei}.tar.gz' }, original, 'ABC', {})?.name,
  ).toBe(original);
  expect(
    archivePath({ ...v, pattern: '{stamm}-geprüft' }, original, 'ABC', {})
      ?.name,
  ).toBe('Inventar.v3-geprüft.tar.gz');
  expect(
    archivePath({ ...v, pattern: '{datei}{datei}' }, original, 'ABC', {}),
  ).toBeUndefined();
  const extended = archivePath(
    { ...v, pattern: '{kunde}_{stamm}' },
    original,
    'a\u0308'.repeat(84),
    {},
  )!.name;
  expect(Buffer.byteLength(extended)).toBeLessThanOrEqual(255);
  expect(extended).toMatch(/^(?:a\u0308)+_?\.tar\.gz$/u);
  const occupied = [extended.normalize('NFC').toUpperCase()];
  const second = chooseName(extended, occupied, 'Freie Nummer anhängen');
  if (second.status !== 'ready')
    throw new Error('Expected a fitted collision name');
  expect(second.name).toMatch(/(?:a\u0308|_) \(2\)\.tar\.gz$/u);
  expect(Buffer.byteLength(second.name)).toBeLessThanOrEqual(255);
  expect(
    chooseName(extended, [...occupied, second.name], 'Freie Nummer anhängen'),
  ).toMatchObject({
    status: 'ready',
    name: expect.stringMatching(/ \(3\)\.tar\.gz$/),
  });
  const compatibility = '㍿'.repeat(30);
  expect(archivePath(v, original, compatibility, sampleTimes)).toBeUndefined();
});
