import { randomUUID } from 'node:crypto';
import type { TestSession } from '@nocobase/app-plugin-authentication/testing';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import type { Label, Profile } from '../../client/c-contract.js';
import type { TransferPlanView } from '../../client/c-transfer-connections.js';
import {
  blankProfile,
  compareTemplate,
  replaceLabelDependency,
} from '../../client/c-transfer.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { catalog, digest } from '../../server/providers/crm/c-profile.js';
import {
  transferCommands,
  transferDesk,
} from '../../server/providers/crm/c-transfer.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const origin = 'http://localhost';
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'transfer-test-only-at-least-32-characters',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    mail: {
      providers: {
        fixture: {
          type: 'imap-smtp',
          imap: { host: 'localhost', port: 993, secure: true },
          smtp: { host: 'localhost', port: 465, secure: true },
        },
      },
    },
  },
});

const key = () => Date.now() + '.' + randomUUID();
const scopeId = 'c'.repeat(64);

function post(session: TestSession, body: unknown) {
  return session.fetch('/workspace/profileDesk', {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': key(),
    },
    body: JSON.stringify(body),
  });
}

async function save(
  session: TestSession,
  profile: Profile,
  from?: Profile,
  labelMap?: Record<string, string>,
) {
  const response = await post(session, {
    action: 'save',
    profile,
    origin: from && {
      sourceId: from.id,
      sourceRevision: from.revision,
      template: labelMap && { labelMap },
    },
  });
  const result = await response.json();
  expect(response.status).toBe(200);
  return result.data as Profile;
}

function field(name: string, related: string[] = []): Label {
  return {
    id: randomUUID(),
    active: true,
    kind: 'field',
    name,
    color: '',
    icon: '',
    related,
  };
}

function resource({ id, revision }: { id: string; revision: string }) {
  return { id, revision };
}

test('P08 persists three inactive personal decisions and redacts exactly the withdrawn connection', async ({
  testApp,
  app,
  connection: { query: q },
}) => {
  const session = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const service = app.container.resolve(crmToken);
  const mail = app.container.resolve(mailServiceToken);
  const context = {
    actor: crmActor(service.authz, session.user),
    service,
    mail,
    q,
  };
  const at = new Date().toISOString();
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: scopeId,
      slug: 'replace',
      label: 'Replace',
      ownerId: session.user.id,
      programIndustries: '[]',
    })
    .execute();

  const mailboxes = ['Original', 'Sales', 'Office', 'Foreign'].map((name) => ({
    name,
    id: randomUUID(),
    folder: randomUUID(),
    alias: randomUUID(),
  }));
  for (const [index, account] of mailboxes.entries()) {
    const address = account.name.toLowerCase() + '@example.test';
    await q
      .insertInto('mailAccounts')
      .values({
        id: account.id,
        userId: session.user.id,
        address,
        displayName: account.name,
        providerType: 'imap-smtp',
        providerName: index === 3 ? 'other-provider' : 'fixture',
        credentialReference: 'fixture-without-credential',
        scopes: '[]',
        status: 'active',
        createdAt: at,
        updatedAt: at,
      })
      .execute();
    await q
      .insertInto('mailFolders')
      .values({
        id: account.folder,
        accountId: account.id,
        providerFolderId: 'INBOX',
        type: 'inbox',
        name: 'Inbox',
        kind: 'folder',
      })
      .execute();
    await q
      .insertInto('mailIdentities')
      .values({
        id: account.alias,
        accountId: account.id,
        address,
        canSend: true,
      })
      .execute();
  }
  const [original, sales, office, foreign] = mailboxes;
  const source = await save(session, {
    ...blankProfile,
    name: 'Source',
    scope: scopeId,
    draft: false,
    accounts: [original.id],
    labels: [field('Source field')],
  });
  const replacement = field('Destination field');
  const target = await save(
    session,
    {
      ...blankProfile,
      name: 'Copy',
      scope: scopeId,
      labels: [replacement],
    },
    source,
  );
  const open = async (historyAt?: number) => {
    const view = await transferDesk(context, await catalog(context), {
      action: 'transferPlanLoad',
      historyAt,
      profileId: target.id,
    });
    expect(view).not.toBeNull();
    return view as TransferPlanView;
  };
  const view = await open();
  expect(view.sources.map(({ id }) => id)).toEqual([original.id]);
  expect(view.accounts.map(({ id }) => id).sort()).toEqual(
    [sales.id, office.id].sort(),
  );
  expect(JSON.stringify(view)).not.toContain(foreign.id);
  const salesOption = view.accounts.find(({ id }) => id === sales.id)!;
  const officeOption = view.accounts.find(({ id }) => id === office.id)!;
  const validated = transferCommands[1].parse({
    action: 'transferPlanSave',
    profileId: target.id,
    profileRevision: target.revision,
    sourceId: source.id,
    sourceRevision: source.revision,
    revision: 0,
    choices: {
      inbox: {
        mode: 'replace',
        account: resource(salesOption),
        folder: resource(salesOption.folders[0]),
        field: resource(view.fields[0]),
        omitHistory: true,
      },
      drafts: {
        mode: 'replace',
        account: resource(officeOption),
        alias: resource(officeOption.aliases[0]),
      },
      filing: { mode: 'off' },
    },
  });
  const operation = key();
  const persist = async (input = validated, idempotencyKey = operation) =>
    transferDesk(
      { ...context, operation: idempotencyKey },
      await catalog(context),
      input,
    );
  const unavailable = {
    ...validated,
    choices: {
      ...validated.choices,
      inbox: {
        ...validated.choices.inbox,
        account: { ...resource(salesOption), id: original.id },
      },
    },
  } as typeof validated;
  await expect(persist(unavailable, key())).rejects.toMatchObject({
    status: 409,
  });
  expect((await open()).revision).toBe(0);
  const folders = mail.listFolders.bind(mail);
  const duplicate = vi
    .spyOn(mail, 'listFolders')
    .mockImplementation(async (ctx, id) => {
      const rows = await folders(ctx, id);
      return id === sales.id
        ? [...rows, { ...rows[0], id: randomUUID() }]
        : rows;
    });
  await expect(persist(validated, key())).rejects.toMatchObject({
    status: 409,
  });
  duplicate.mockRestore();
  const accounts = mail.listAccounts.bind(mail);
  const reduced = vi
    .spyOn(mail, 'listAccounts')
    .mockImplementation(async (ctx) =>
      (await accounts(ctx)).map((a) =>
        a.id === sales.id ? { ...a, syncFolderIds: ['OTHER'] } : a,
      ),
    );
  await expect(persist(validated, key())).rejects.toMatchObject({
    status: 409,
  });
  reduced.mockRestore();
  // The alias is visible on entry and withdrawn before the transaction.
  const identities = mail.listIdentities.bind(mail);
  const ambiguous = vi
    .spyOn(mail, 'listIdentities')
    .mockImplementation(async (ctx, id) => {
      const rows = await identities(ctx, id);
      return id === office.id
        ? [
            ...rows,
            {
              ...rows[0],
              id: randomUUID(),
              address: rows[0].address.toUpperCase(),
            },
          ]
        : rows;
    });
  expect(JSON.stringify(await open())).not.toContain(office.alias);
  await expect(persist(validated, key())).rejects.toMatchObject({
    status: 409,
  });
  ambiguous.mockRestore();
  let reads = 0;
  const changed = vi
    .spyOn(mail, 'listIdentities')
    .mockImplementation(async (ctx, id) => {
      const rows = await identities(ctx, id);
      if (id === office.id && ++reads > 1) return [];
      return rows;
    });
  await expect(persist(validated, key())).rejects.toMatchObject({
    status: 409,
  });
  changed.mockRestore();
  expect((await open()).revision).toBe(0);
  expect(await persist()).toMatchObject({
    revision: 1,
    states: { inbox: 'ready', drafts: 'ready', filing: 'off' },
  });
  expect(await persist()).toEqual(await open());
  const previous = (await open()).previous;
  expect(previous).toEqual({
    inbox: { mode: 'later' },
    drafts: { mode: 'later' },
    filing: { mode: 'later' },
  });
  const restored = await persist(
    transferCommands[1].parse({
      ...validated,
      choices: previous,
      revision: 1,
      restoreRevision: 0,
    }),
    key(),
  );
  expect(restored?.revision).toBe(2);
  expect(restored?.previous).toEqual(validated.choices);
  await expect(persist()).rejects.toMatchObject({ status: 409 });
  await expect(
    persist({ ...validated, revision: 1 }, key()),
  ).rejects.toMatchObject({ status: 409 });
  expect(restored?.history?.map((item) => item.revision)).toEqual([1, 0]);
  await expect(
    persist({ ...validated, revision: 2, restoreRevision: 0 }, key()),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    persist({ ...validated, revision: 2, restoreRevision: 3 }, key()),
  ).rejects.toMatchObject({ status: 409 });
  const latestKey = key();
  const subset = transferCommands[1].parse({
    ...validated,
    revision: 2,
    restoreRevision: 1,
    restoreConsumers: ['inbox', 'drafts'],
    choices: { ...validated.choices, filing: previous!.filing },
  });
  for (const altered of [
    { ...subset, restoreRevision: undefined },
    { ...subset, restoreConsumers: ['inbox', 'inbox'] as const },
    { ...subset, choices: validated.choices },
    { ...subset, restoreRevision: 0 },
  ])
    await expect(
      persist(transferCommands[1].parse(altered), key()),
    ).rejects.toMatchObject({ status: 409 });
  const partialKey = key();
  const partial = await persist(subset, partialKey);
  expect(partial?.choices).toEqual(subset.choices);
  expect((await persist(subset, partialKey))?.revision).toBe(3);
  const renewed = await persist({ ...validated, revision: 3 }, latestKey);
  expect(renewed?.revision).toBe(4);
  expect(renewed?.history?.map((item) => item.revision)).toEqual([3, 2, 1, 0]);
  const persisted = await q
    .selectFrom('officeProfileTransferPlans')
    .selectAll()
    .execute();
  expect(persisted).toHaveLength(1);
  expect(
    (await catalog(context)).result.profiles.find(({ id }) => id === target.id)
      ?.accounts,
  ).toEqual([]);

  await q
    .updateTable('mailAccounts')
    .set({ status: 'suspended' })
    .where('id', '=', office.id)
    .execute();
  const revoked = await open();
  expect(revoked.history).toBeUndefined();
  expect(revoked.states).toEqual({
    inbox: 'ready',
    drafts: 'open',
    filing: 'off',
  });
  expect(revoked.choices.drafts).toEqual({ mode: 'replace' });
  expect(revoked.choices.inbox).toEqual(validated.choices.inbox);
  expect(JSON.stringify(revoked)).not.toContain(office.id);
  expect(
    JSON.stringify(await persist({ ...validated, revision: 3 }, latestKey)),
  ).not.toContain(office.alias);
  const changedFiling = transferCommands[1].parse({
    ...validated,
    revision: 4,
    choices: { ...revoked.choices, filing: { mode: 'later' } },
  });
  const filtered = await persist(changedFiling, key());
  expect(filtered?.choices.drafts).toEqual({ mode: 'replace' });
  expect(JSON.stringify(filtered)).not.toContain(office.id);
  await q
    .updateTable('mailAccounts')
    .set({ status: 'active' })
    .where('id', '=', office.id)
    .execute();
  // The ten most recent entries are only the first window. Even at the
  // initial state every intervening resource must still be readable.
  const baseline = (await open()).revision;
  for (let revision = baseline; revision < 35; revision++) {
    await persist(
      {
        ...validated,
        revision,
        choices: {
          ...validated.choices,
          filing: { mode: revision % 2 ? 'off' : 'later' },
        },
      },
      key(),
    );
  }
  const stableScope = await catalog(context);
  let inspections = 0;
  const revokedDuringHistory = vi
    .spyOn(mail, 'listIdentities')
    .mockImplementation(async (ctx, id) => {
      const original = await identities(ctx, id);
      return id === office.id && ++inspections === 2
        ? original.map((item) => ({ ...item, canSend: false }))
        : original;
    });
  await expect(
    transferDesk(context, stableScope, {
      action: 'transferPlanLoad',
      profileId: target.id,
      historyAt: 0,
    }),
  ).rejects.toMatchObject({ status: 409 });
  revokedDuringHistory.mockRestore();
  const latest = await open();
  expect(latest.earlier).toBe(true);
  expect(latest.history?.map((h) => h.revision)).toEqual([
    34, 33, 32, 31, 30, 29, 28, 27, 26, 25,
  ]);
  const middle = await open(19);
  expect(middle.history?.map((h) => h.revision)).toEqual([
    34, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15,
  ]);
  expect(middle.earlier).toBe(true);
  const old = await open(0);
  expect(old.earlier).toBeUndefined();
  expect(old.history?.map((h) => h.revision)).toEqual([34, 4, 3, 2, 1, 0]);
  expect(old.previous).toEqual(latest.previous);
  const partialOld = transferCommands[1].parse({
    ...validated,
    revision: 35,
    restoreRevision: 0,
    restoreConsumers: ['inbox'],
    choices: { ...latest.choices, inbox: { mode: 'later' } },
  });
  const oldKey = key();
  const applied = await persist(partialOld, oldKey);
  expect(applied?.revision).toBe(36);
  expect(applied?.choices).toEqual(partialOld.choices);
  expect((await persist(partialOld, oldKey))?.revision).toBe(36);
  const targetKey = digest(
    'connection-plan-v1',
    context.actor.id,
    target.id,
    source.id,
    target.revision,
    source.revision,
    21,
  );
  const log = await q
    .selectFrom('officeAssignmentLog')
    .selectAll()
    .where('target', '=', targetKey)
    .executeTakeFirstOrThrow();
  await q
    .insertInto('officeAssignmentLog')
    .values({ ...log, id: randomUUID() })
    .execute();
  expect((await open(0)).history?.map((h) => h.revision)).toEqual([35]);
  await expect(
    persist({ ...partialOld, revision: 36 }, key()),
  ).rejects.toMatchObject({ status: 409 });
  expect((await open()).revision).toBe(36);
  expect((await open()).choices.drafts).toEqual(validated.choices.drafts);
  expect(
    await q.selectFrom('officeProfileTransferPlans').selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await q.selectFrom('officeMessageTargets').selectAll().execute(),
  ).toEqual([]);
});

test('X05/X12 an accepted template deletion retains the old target ID and rewires only the selected dependency', async ({
  testApp,
  connection: { query: q },
}) => {
  const scopeId = 'd'.repeat(64);
  const session = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: scopeId,
      slug: 'template',
      label: 'Template',
      ownerId: session.user.id,
      programIndustries: '[]',
    })
    .execute();
  const required = field('Required'),
    named = field('Base', [required.id]),
    replacement = field('Replacement');
  const base = await save(session, {
    ...blankProfile,
    name: 'Base template',
    scope: scopeId,
    draft: false,
    labels: [required, named],
  });
  const old = field('Required'),
    local = field('Local edit', [old.id]);
  const consumer = field('Local filter', [old.id]);
  const ids = { [required.id]: old.id, [named.id]: local.id };
  const copy = await save(
    session,
    {
      ...blankProfile,
      name: 'Copy',
      scope: scopeId,
      draft: false,
      labels: [old, local, replacement, consumer],
    },
    base,
    ids,
  );
  const added = field('Optional');
  // The source preserves the technical ID and marks the field inactive.
  const offered = await save(session, {
    ...base,
    labels: [
      { ...required, active: false },
      { ...named, name: 'Offered edit', related: [] },
      added,
    ],
  });
  const nextId = randomUUID();
  const mapping = { ...ids, [added.id]: nextId };
  const first = compareTemplate(
    base.labels,
    copy.labels,
    offered.labels,
    mapping,
    new Map(),
  );
  expect(first.conflicts.map(({ local, offered }) => [local, offered])).toEqual(
    [['Local edit', 'Offered edit']],
  );
  expect(first.open).toEqual([{ id: consumer.id, relatedId: old.id }]);
  const comparison = compareTemplate(
    base.labels,
    copy.labels,
    offered.labels,
    mapping,
    new Map([[first.conflicts[0].id, 'local']]),
  );
  const labels = replaceLabelDependency(
    comparison.labels,
    base.labels,
    mapping,
    consumer.id,
    old.id,
    replacement.id,
  );
  const saved = await save(
    session,
    { ...copy, labels },
    offered,
    comparison.labelMap,
  );
  expect(saved.labels).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: old.id, active: false }),
      expect.objectContaining({
        id: local.id,
        name: 'Local edit',
        related: [],
      }),
      expect.objectContaining({ id: nextId, name: 'Optional' }),
      expect.objectContaining({ id: consumer.id, related: [replacement.id] }),
    ]),
  );
  expect(copy.labels.find(({ id }) => id === consumer.id)?.related).toEqual([
    old.id,
  ]);

  const preview = await post(session, {
    action: 'previousProfile',
    id: saved.id,
    revision: saved.revision,
  });
  expect(preview.status).toBe(200);
  const inverse = (await preview.json()).data;
  expect(inverse.template).toBe(true);
  expect(inverse.profile.labels).toEqual([
    ...copy.labels,
    { ...saved.labels.find((l) => l.id === nextId), active: false },
  ]);
  const restore = {
    action: 'save',
    profile: inverse.profile,
    restoreTemplate: true,
  };
  expect(
    (
      await post(session, {
        ...restore,
        profile: { ...inverse.profile, name: 'Changed' },
      })
    ).status,
  ).toBe(409);
  expect((await post(session, restore)).status).toBe(200);
  expect((await post(session, restore)).status).toBe(409);
  const restored = (await (await post(session, { action: 'catalog' })).json())
    .data;
  expect(restored.templateLinks[copy.id]).toMatchObject({
    sourceId: base.id,
    sourceRevision: base.revision,
    labelMap: ids,
    base: base.labels,
  });
  expect(
    restored.profiles.find((p: Profile) => p.id === copy.id),
  ).toMatchObject({ ...inverse.profile, revision: saved.revision + 1 });
  expect(restored.profiles.find((p: Profile) => p.id === base.id)).toEqual(
    offered,
  );
  const readPrevious = (revision: number) =>
    post(session, { action: 'previousProfile', id: copy.id, revision });
  const redo = await readPrevious(saved.revision + 1);
  expect(redo.status).toBe(200);
  const forward = (await redo.json()).data;
  expect(forward.template).toBe(true);
  expect(forward.profile).toEqual({ ...saved, revision: saved.revision + 1 });
  expect(
    (await post(session, { ...restore, profile: forward.profile })).status,
  ).toBe(200);
  const reapplied = (await (await post(session, { action: 'catalog' })).json())
    .data;
  expect(reapplied.templateLinks[copy.id]).toMatchObject({
    sourceId: base.id,
    sourceRevision: offered.revision,
    base: offered.labels,
  });
  expect((await readPrevious(saved.revision + 2)).status).toBe(200);
  await save(session, { ...offered, subtitle: 'Newer source' });
  expect((await readPrevious(saved.revision + 2)).status).toBe(409);
});
