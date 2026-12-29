// @vitest-environment node
import { rehearseContactRecovery } from './helpers/coding06-recovery.js';
import type { Knex } from 'knex';
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type {
  PersonalContactPreview,
  Profile,
} from '../../client/c-contract.js';
import {
  editorSession,
  mutate,
} from '../playwright/office-editor-lifecycle-api.js';
import {
  setup,
  mandate,
  deskPath,
  origin,
} from '../playwright/c-access-backend.mts';
register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
it('E03 M08 stores inactive contact kinds separately from people and recognizes checked list rows', async () => {
  const b = await setup();
  try {
    const save = (profile: Profile) => b.call<Profile>('save', { profile });
    const draft = await save({
      name: 'Privat',
      id: '',
      scope: mandate,
      revision: 0,
      personalOnly: true,
      icon: 'private',
      color: 'sand',
      labels: [],
      draft: true,
      accounts: b.accounts,
      companies: [],
      contacts: [],
      domains: [],
      excluded: [],
    });
    const p = await save({ ...draft, draft: false });
    const type = {
      id: randomUUID(),
      name: 'Nachbarschaft',
      active: false,
      icon: 'neutral',
      color: 'sand',
      kind: 'contact' as const,
      related: [],
    };
    expect(
      (
        await mutate(b.actor, deskPath, {
          action: 'save',
          profile: { ...p, labels: [{ ...type, active: true }] },
        })
      ).status,
    ).toBe(409);
    const stored = await save({ ...p, labels: [type] });
    const request = {
      profileId: p.id,
      profileRevision: stored.revision,
      source: 'Freunde.csv',
      rows: [
        {
          key: '1',
          name: 'Beispiel A',
          email: 'a@example.test',
          contactType: type.id,
        },
        {
          key: '2',
          name: 'Beispiel B',
          email: 'b@example.test',
          contactType: type.id,
        },
      ],
    };
    const preview = (input: typeof request) =>
      b.call<PersonalContactPreview>('previewContacts', input);
    const confirm = (input: typeof request, proof: string) =>
      mutate(b.actor, deskPath, {
        ...input,
        action: 'confirmContacts',
        confirm: true,
        proof,
      });
    expect((await preview(request)).checks).toEqual(['error', 'error']);
    const opened = (await b.catalog()).profiles.find((e) => e.id === p.id)!;
    expect(opened.labels).toEqual([type]);
    const active = await save({
      ...opened,
      labels: [{ ...type, active: true }],
    });
    request.profileRevision = active.revision;
    expect(
      (
        await mutate(b.actor, deskPath, {
          action: 'save',
          profile: {
            ...active,
            labels: [
              ...active.labels,
              { ...type, id: randomUUID(), name: ' NACHBARSCHAFT ' },
            ],
          },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await preview({
          ...request,
          rows: [request.rows[0], { ...request.rows[0], key: '2' }],
        })
      ).checks,
    ).toEqual(['unclear', 'unclear']);
    expect(
      (
        await mutate(b.actor, deskPath, {
          ...request,
          action: 'previewContacts',
          profileId: randomUUID(),
        })
      ).status,
    ).toBe(403);

    const invalidSource = await mutate(b.actor, deskPath, {
      ...request,
      action: 'previewContacts',
      source: 'Freunde\t2026.csv',
    });
    expect(invalidSource.status).toBe(400);
    expect(await invalidSource.text()).not.toContain('proof');
    const nameCollision = {
      ...request,
      rows: [
        request.rows[0],
        { ...request.rows[1], name: ' Ｂｅｉｓｐｉｅｌ a ' },
      ],
    };
    const collisions = await preview(nameCollision);
    expect(collisions.checks).toEqual(['unclear', 'unclear']);
    expect((await confirm(nameCollision, collisions.proof)).status).toBe(409);
    const invalid = {
      ...request,
      rows: [request.rows[0], { ...request.rows[1], email: 'incomplete' }],
    };
    const failed = await preview(invalid);
    expect(failed.checks).toEqual(['new', 'error']);
    expect((await confirm(invalid, failed.proof)).status).toBe(409);
    const unknown = await preview(request);
    expect(unknown.storage?.status).toBe('unknown');
    expect((await confirm(request, unknown.proof)).status).toBe(409);
    await using provision = await rehearseContactRecovery(
      b.app.database,
      b.actor.user.id,
      p.id,
      active.revision,
    );
    provision(1);
    const tooBig = await preview({ ...request, rows: [request.rows[0]] });
    expect(tooBig.storage).toMatchObject({
      status: 'insufficient',
      blocked: ['quota'],
    });
    expect(
      (await confirm({ ...request, rows: [request.rows[0]] }, tooBig.proof))
        .status,
    ).toBe(409);
    provision(undefined, false);
    const unsafe = await preview(request);
    expect(unsafe.storage?.status).toBe('unverified');
    expect((await confirm(request, unsafe.proof)).status).toBe(409);
    provision();
    const plan = await preview(request);
    expect(plan.storage?.status).toBe('ready');
    expect(plan.checks).toEqual(['new', 'new']);
    expect(
      (await confirm({ ...request, source: 'andere.csv' }, plan.proof)).status,
    ).toBe(409);
    expect((await b.catalog()).contacts).toEqual([]);
    const client = await b.app.database.connection().client<Knex>();
    const table = b.app.database
      .query()
      .selectFrom('officeContactProfiles')
      .selectAll()
      .compile()
      .sql.match(/\bfrom\s+(\S+)$/iu)?.[1];
    if (!table) throw Error('Missing isolated contact links table');
    await client.raw(
      'CREATE TRIGGER stop_batch BEFORE INSERT ON ' +
        table +
        ' WHEN (SELECT count(*) FROM ' +
        table +
        ")>0 BEGIN SELECT RAISE(ABORT,'interrupted batch'); END",
    );
    try {
      expect(
        (await confirm(request, plan.proof)).status,
      ).toBeGreaterThanOrEqual(400);
      expect((await b.catalog()).contacts).toEqual([]);
      expect(
        await b.app.database
          .query()
          .selectFrom('officeEditorLedger')
          .select('kind')
          .where('kind', 'in', ['contactReserve', 'contactUsage'])
          .execute(),
      ).toEqual([]);
    } finally {
      await client.raw('DROP TRIGGER stop_batch');
    }
    const invoke = (key: string) =>
      b.actor.fetch(deskPath, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify({
          ...request,
          action: 'confirmContacts',
          proof: plan.proof,
          confirm: true,
        }),
      });
    const keys = [
      Date.now() + '.' + randomUUID(),
      Date.now() + '.' + randomUUID(),
    ];
    const competing = await Promise.all(keys.map(invoke));
    expect(competing.map((r) => r.status).sort()).toEqual([200, 409]);
    const saved = competing.find((r) => r.status === 200)!;
    const usage = () =>
      b.app.database
        .query()
        .selectFrom('officeEditorLedger')
        .select(['revision', 'kind'])
        .where('kind', 'in', ['contactReserve', 'contactUsage'])
        .orderBy('revision')
        .execute();
    expect((await usage()).map((r) => r.kind)).toEqual([
      'contactReserve',
      'contactUsage',
    ]);
    expect(saved.status).toBe(200);
    const receiptBody = await saved.json();
    const replay = await invoke(keys[competing.indexOf(saved)]);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(receiptBody);
    request.profileRevision = receiptBody.data.revision;
    const second = await preview(request);
    expect(second.checks).toEqual(['identical', 'identical']);
    expect(
      (await (await confirm(request, second.proof)).json()).data.created,
    ).toEqual([]);
    expect(
      (
        await preview({
          ...request,
          rows: [{ ...request.rows[0], name: 'Anderer Name' }],
        })
      ).checks,
    ).toEqual(['unclear']);
    expect(
      (
        await preview({
          ...request,
          rows: [
            {
              ...request.rows[0],
              key: 'other-line',
              email: 'other@example.test',
              name: 'BEISPIEL A',
            },
          ],
        })
      ).checks,
    ).toEqual(['unclear']);
    expect(await usage()).toHaveLength(2);
    const final = await b.catalog();
    expect(final.companies).toEqual([]);
    expect(final.contacts).toHaveLength(2);
    expect(final.profiles[0].contacts).toHaveLength(2);

    const credentials = {
      email: 'other-private-owner@example.test',
      password: randomUUID(),
    };
    const admin = await editorSession(b.app);
    expect(
      (
        await mutate(admin, '/users', {
          ...credentials,
          name: 'Synthetische zweite Profilinhaberin',
          roleScopes: {
            app: ['crm-sales-manager', 'office-acq-import-' + mandate],
          },
        })
      ).status,
    ).toBe(201);
    const otherOwner = await editorSession(b.app, credentials);
    const otherDraft = await mutate(otherOwner, deskPath, {
      action: 'save',
      profile: { ...draft, id: '', revision: 0, accounts: [] },
    });
    expect(otherDraft.status).toBe(200);
    const otherProfile = await mutate(otherOwner, deskPath, {
      action: 'save',
      profile: { ...(await otherDraft.json()).data, draft: false },
    });
    expect(otherProfile.status).toBe(200);
    expect((await otherProfile.json()).data).toMatchObject({
      name: final.profiles[0].name,
      contacts: [],
    });

    const contactLinks = b.app.database.query();
    await contactLinks
      .updateTable('officeContactProfiles')
      .set({
        sourceKey: null,
        sourceDigest: null,
        sourceKind: null,
        // Model pre-CSV mail-origin memberships, which legally share NULL keys.
        accountId: b.accounts[0],
        messageId: randomUUID(),
      })
      .where('profileId', '=', p.id)
      .execute();
    expect((await preview(request)).checks).toEqual(['unclear', 'unclear']);
    const changed = await contactLinks
      .selectFrom('officeContactProfiles')
      .select(['id', 'messageId'])
      .where('profileId', '=', p.id)
      .executeTakeFirstOrThrow();
    await contactLinks
      .updateTable('officeContactProfiles')
      .set({ messageId: null })
      .where('id', '=', changed.id)
      .execute();
    expect(
      (
        await mutate(b.actor, deskPath, {
          action: 'previewContacts',
          ...request,
        })
      ).status,
    ).toBe(409);
    await contactLinks
      .updateTable('officeContactProfiles')
      .set({ messageId: changed.messageId })
      .where('id', '=', changed.id)
      .execute();

    expect(
      (
        await preview({
          ...request,
          source: undefined,
          rows: [
            {
              ...request.rows[0],
              key: 'independent',
              name: 'Neue unabhängige Person',
              email: 'new@example.test',
            },
          ],
        })
      ).checks,
    ).toEqual(['new']);
    const beforeDenied = await b.effects();
    expect(beforeDenied.targets).toEqual([]);
    const attempt = {
      action: 'confirmContacts',
      ...request,
      profileRevision: active.revision,
      proof: plan.proof,
      confirm: true,
    };
    const anonymous = await b.app.fetch(
      new Request(origin + b.app.publicBasePath + '/api' + deskPath, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(attempt),
      }),
    );
    expect(anonymous.status).toBe(401);
    expect(
      (
        await mutate(otherOwner, deskPath, {
          ...request,
          action: 'previewContacts',
        })
      ).status,
    ).toBe(403);
    const refused = await mutate(otherOwner, deskPath, attempt);
    expect(refused.status).toBe(403);
    expect(await refused.text()).not.toContain('a@example.test');
    const grants = b.app.database.query();
    const revoke = () =>
      grants
        .deleteFrom('authorizationPermissionSetAssignments')
        .where('permissionSetKey', '=', 'office-acq-import-' + mandate)
        .where('subjectId', '=', b.actor.user.id)
        .execute();
    await using measurement = await rehearseContactRecovery(
      b.app.database,
      b.actor.user.id,
      p.id,
      request.profileRevision,
    );
    measurement();
    const raw = client.raw.bind(client);
    async function readWhile(change: () => Promise<unknown>) {
      const started = Promise.withResolvers<void>();
      const resumed = Promise.withResolvers<void>();
      const rawSpy = vi
        .spyOn(client, 'raw')
        .mockImplementation((...args: Parameters<typeof raw>) => {
          const result = raw(...args);
          if (args[0] !== 'pragma page_count') return result;
          started.resolve();
          return resumed.promise.then(() => result) as unknown as typeof result;
        });
      const check = mutate(b.actor, deskPath, {
        action: 'previewContacts',
        ...request,
        rows: [
          {
            ...request.rows[0],
            key: 'late',
            name: 'Noch nicht verifiziert',
            email: 'late@example.test',
          },
        ],
      });
      try {
        await started.promise;
        await change();
      } finally {
        resumed.resolve();
        rawSpy.mockRestore();
      }
      return check;
    }
    const contactId = receiptBody.data.created[0];
    const linked = await grants
      .selectFrom('crmContacts')
      .select('email')
      .where('id', '=', contactId)
      .executeTakeFirstOrThrow();
    const moved = await readWhile(() =>
      grants
        .updateTable('crmContacts')
        .set({ email: 'late@example.test' })
        .where('id', '=', contactId)
        .execute(),
    );
    expect(moved.status).toBe(409);
    expect(await moved.text()).not.toContain('proof');
    await grants
      .updateTable('crmContacts')
      .set({ email: linked.email })
      .where('id', '=', contactId)
      .execute();
    const membership = await grants
      .selectFrom('officeContactProfiles')
      .select(['id', 'messageId'])
      .where('contactId', '=', contactId)
      .executeTakeFirstOrThrow();
    const rebound = await readWhile(() =>
      grants
        .updateTable('officeContactProfiles')
        .set({ messageId: randomUUID() })
        .where('id', '=', membership.id)
        .execute(),
    );
    expect(rebound.status).toBe(409);
    expect(await rebound.text()).not.toContain('proof');
    await grants
      .updateTable('officeContactProfiles')
      .set({ messageId: membership.messageId })
      .where('id', '=', membership.id)
      .execute();
    const afterRevocation = await readWhile(revoke);
    expect(afterRevocation.status).toBe(403);
    expect(await afterRevocation.text()).not.toContain('proof');
    expect((await invoke(keys[competing.indexOf(saved)])).status).toBe(403);
    const links = await grants
      .selectFrom('officeContactProfiles')
      .select('contactId')
      .execute();
    expect(links.map(({ contactId }) => contactId).sort()).toEqual(
      [...receiptBody.data.created].sort(),
    );
    expect(await usage()).toHaveLength(2);
    expect(await b.effects()).toEqual(beforeDenied);
  } finally {
    await b.close();
  }
}, 60000);
