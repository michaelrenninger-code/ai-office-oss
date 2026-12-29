// @vitest-environment node

import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { userRoleScopeRegistryToken } from '@nocobase/app-plugin-users/server/tokens';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { Catalog, Profile } from '../../client/c-contract.js';
import {
  entityGrant,
  pageGrant,
} from '../../server/providers/crm/resources.js';
import {
  editorSession,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';

register();

type Session = Awaited<ReturnType<typeof editorSession>>;
type User = {
  id: string;
  disabledAt: string | null;
  roleScopes: { app: string[] };
};
type RoleSource = { type: string; id: string };
const sets = '/authorization/permissionSets';
const manager = 'crm-sales-manager';
const root = 'root';

async function data<T>(response: Response, status = 200): Promise<T> {
  const body = await response.text();
  expect({ status: response.status, body }).toMatchObject({ status });
  return JSON.parse(body).data as T;
}

async function createPerson(admin: Session, label: string, roles: string[]) {
  const credentials = {
    email: `${label}@coding06-test.example.test`,
    password: randomUUID(),
  };
  const user = await data<User>(
    await mutate(admin, '/users', {
      ...credentials,
      name: label,
      roleScopes: { app: roles },
    }),
    201,
  );
  return { user, credentials };
}

function replaceRoles(admin: Session, id: string, roles: string[]) {
  return mutate(admin, `/users/${id}`, { roleScopes: { app: roles } }, 'PATCH');
}

function subject(id: string) {
  return { type: 'user' as const, id };
}

it('R01 R02 keeps independent access effective when an explicit sales role is removed', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  const app = await startEditorTestApp();
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(
      new Error('External requests are disabled in this isolated test'),
    );
  try {
    const admin = await editorSession(app);
    const person = await createPerson(admin, 'rights-holder', [manager]);
    const session = await editorSession(app, person.credentials);
    const { user } = person;
    const q = app.database.query();
    const scope = randomUUID().replaceAll('-', '').repeat(2);
    const mandateRole = 'office-acq-import-' + scope;
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        ownerId: user.id,
        slug: 'scope-matrix',
        label: 'Synthetisches Zugriffsmandat',
        programIndustries: '[]',
      })
      .execute();

    const options = await data<{
      roleScopes: { key: string; options: { value: string }[] }[];
    }>(await admin.fetch('/users/options'));
    expect(
      options.roleScopes.find(({ key }) => key === 'app')?.options,
    ).toEqual(
      expect.arrayContaining(
        [manager, root, mandateRole].map((value) =>
          expect.objectContaining({ value }),
        ),
      ),
    );
    expect((await session.fetch('/users/options')).status).toBe(403);

    const companyRead = 'coding06-company-source';
    const leadRead = 'coding06-lead-source';
    const visibleContactsPage = 'coding06-contact-page';
    const assignmentIds = new Map<string, string>();
    for (const [key, grant] of [
      [
        companyRead,
        entityGrant('companies', { view: { records: 'allRecords' } }),
      ],
      [leadRead, entityGrant('leads', { view: { records: 'allRecords' } })],
      [visibleContactsPage, pageGrant('crm-contacts')],
    ] as const) {
      await data(
        await mutate(admin, sets, { key, title: key, grants: [grant] }),
        201,
      );
      const assignment = await data<{ id: string }>(
        await mutate(admin, `${sets}/${key}/assignments`, {
          subject: subject(user.id),
        }),
        201,
      );
      assignmentIds.set(key, assignment.id);
    }
    const permissionSets =
      app.application.container.resolve(authorizationToken).permissionSets;
    const company = await data<{ id: string }>(
      await mutate(session, '/companies', { name: 'SynthetischScope Firma' }),
      201,
    );
    const lead = await data<{ id: string }>(
      await mutate(session, '/leads?followUp=false', {
        name: 'SynthetischScope Anfrage',
        source: 'website',
      }),
      201,
    );
    await data<User>(
      await replaceRoles(admin, user.id, [manager, mandateRole]),
    );
    const desk = '/workspace/profileDesk';
    const profileDraft = await data<Profile>(
      await mutate(session, desk, {
        action: 'save',
        profile: {
          id: '',
          revision: 0,
          scope,
          name: 'Synthetische private Akte',
          personalOnly: true,
          draft: true,
          icon: 'private',
          color: 'sand',
          labels: [],
          companies: [],
          contacts: [],
          accounts: [],
          domains: [],
          excluded: [],
        },
      }),
    );
    const profileHistory = (reader: Session, profileId: string) =>
      mutate(reader, desk, { action: 'history', profileId });
    expect((await profileHistory(session, profileDraft.id)).status).toBe(403);
    const profile = await data<Profile>(
      await mutate(session, desk, {
        action: 'save',
        profile: { ...profileDraft, draft: false },
      }),
    );
    const ownerCatalog = await data<Catalog>(
      await mutate(session, desk, { action: 'catalog' }),
    );
    expect(ownerCatalog.profiles).toContainEqual(
      expect.objectContaining({ id: profile.id }),
    );
    const rootCatalog = await data<Catalog>(
      await mutate(admin, desk, { action: 'catalog' }),
    );
    expect(rootCatalog.profiles).not.toContainEqual(
      expect.objectContaining({ id: profile.id }),
    );
    expect((await profileHistory(session, profile.id)).status).toBe(200);
    expect((await profileHistory(admin, profile.id)).status).toBe(403);

    const companyPath = `/companies/${company.id}`;
    await q
      .insertInto('crmHistory')
      .values({
        id: randomUUID(),
        entity: 'companies',
        recordId: company.id,
        actorId: user.id,
        action: 'taskDeleted',
        changes: JSON.stringify({
          name: 'Vertraulicher Termin',
          taskId: randomUUID(),
        }),
        createdAt: new Date().toISOString(),
      })
      .execute();
    expect(
      JSON.stringify(await data(await session.fetch(companyPath))),
    ).toContain('Vertraulicher Termin');
    const search = async () => {
      const response = await session.fetch('/search?q=SynthetischScope');
      expect(response.status).toBe(200);
      return JSON.stringify(await response.json());
    };
    const assignments = async () =>
      data<{ sets: { key: string; sources: RoleSource[] }[] }>(
        await admin.fetch(
          `/authorization/inspector/configuredAccess?subjectType=user&subjectId=${user.id}`,
        ),
      );
    const sources = [companyRead, leadRead, visibleContactsPage, manager].map(
      (key) => ({ key, sources: [subject(user.id)] }),
    );
    expect((await assignments()).sets).toEqual(
      expect.arrayContaining(
        sources.map((source) => expect.objectContaining(source)),
      ),
    );
    expect((await session.fetch('/companies/export')).status).toBe(200);
    expect(await search()).toContain(lead.id);
    expect(await search()).toContain(company.id);

    const kept = await data<User>(await replaceRoles(admin, user.id, []));
    expect(kept.roleScopes.app).toEqual([]);
    expect((await assignments()).sets).not.toContainEqual(
      expect.objectContaining({ key: manager }),
    );
    expect((await assignments()).sets).toEqual(
      expect.arrayContaining(
        sources.slice(0, 3).map((source) => expect.objectContaining(source)),
      ),
    );
    const companies = await data<{ id: string }[]>(
      await session.fetch('/companies'),
    );
    expect(companies).toContainEqual(
      expect.objectContaining({ id: company.id }),
    );
    expect((await session.fetch('/companies/export')).status).toBe(403);
    expect(
      (
        await mutate(
          session,
          companyPath,
          { name: 'Unzulässige Änderung' },
          'PATCH',
        )
      ).status,
    ).toBe(403);
    const page = await data<{ effect: string }>(
      await mutate(admin, '/authorization/inspector/decide', {
        subject: subject(user.id),
        resource: { type: 'page', id: 'crm-contacts' },
        action: 'access',
      }),
    );
    expect(page.effect).toBe('permit');
    expect((await session.fetch('/contacts')).status).toBe(403);
    const both = await search();
    expect(both).toContain(lead.id);
    expect(both).toContain(company.id);

    const leadAssignment = assignmentIds.get(leadRead);
    if (!leadAssignment) throw new Error('Missing lead assignment');
    await permissionSets.revoke(leadAssignment);
    const narrowed = await search();
    expect(narrowed).toContain(company.id);
    expect(narrowed).not.toContain(lead.id);
    const detail = await data<{
      record: { id: string };
      related: object;
      relatedTotals: object;
    }>(await session.fetch(companyPath));
    expect(detail.record.id).toBe(company.id);
    expect(JSON.stringify(detail)).not.toContain('Vertraulicher Termin');
    expect(detail.related).toEqual({});
    expect(detail.relatedTotals).toEqual({});
    expect((await session.fetch('/tasks')).status).toBe(403);
    expect((await session.fetch(`/leads/${lead.id}`)).status).toBe(403);
    expect(network).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
    vi.unstubAllEnvs();
    await app.close();
  }
});

function deleteGuard(
  app: Awaited<ReturnType<typeof startEditorTestApp>>,
  admin: Session,
) {
  const scope = app.application.container
    .resolve(userRoleScopeRegistryToken)
    .get('app');
  const check = scope?.assertCanDelete?.bind(scope);
  if (!check) throw new Error('Missing installed CRM deletion hook');
  return (userId: string) =>
    app.database.transaction((connection) =>
      check(userId, admin.user.id, connection),
    );
}

it('R02 protects the last active administrator even with inactive, deleted or missing alternate assignments', async () => {
  const app = await startEditorTestApp();
  try {
    const admin = await editorSession(app);
    const id = admin.user.id;
    const q = app.database.query();
    const guard = deleteGuard(app, admin);
    const disable = (userId: string) =>
      mutate(admin, `/users/${userId}/disable`, null);
    async function rejectsRemoval() {
      const roles = await replaceRoles(admin, id, []);
      expect(roles.status).toBe(400);
      expect(await roles.json()).toMatchObject({
        error: { status: 'FAILED_PRECONDITION', reason: 'LAST_ADMINISTRATOR' },
      });
      const disabled = await disable(id);
      expect(disabled.status).toBe(400);
      expect(await disabled.json()).toMatchObject({
        error: { status: 'FAILED_PRECONDITION', reason: 'LAST_ADMINISTRATOR' },
      });
      await expect(guard(id)).rejects.toMatchObject({
        code: 'LAST_ADMINISTRATOR',
      });
      const actor = await data<User>(await admin.fetch(`/users/${id}`));
      expect(actor.roleScopes.app).toContain(root);
      expect(actor.disabledAt).toBeNull();
    }
    await rejectsRemoval();

    const alternate = await createPerson(admin, 'active-alternate', [root]);
    const other = alternate.user.id;
    const otherSession = await editorSession(app, alternate.credentials);
    expect((await otherSession.fetch('/users/options')).status).toBe(200);
    await expect(guard(other)).resolves.toBeUndefined();
    expect(
      (await data<User>(await replaceRoles(admin, other, []))).roleScopes.app,
    ).toEqual([]);
    await data<User>(await replaceRoles(admin, other, [root]));
    expect((await data<User>(await disable(other))).disabledAt).not.toBeNull();
    const disabledUser = await data<User>(await admin.fetch(`/users/${other}`));
    expect(disabledUser.roleScopes.app).toContain(root);
    expect((await otherSession.fetch('/users/options')).status).toBe(401);
    await rejectsRemoval();

    const deleted = (await createPerson(admin, 'former-alternate', [root])).user
      .id;
    // Synthetic stale states model data restored with surviving assignments.
    await q
      .updateTable('user')
      .set({ deletedAt: new Date() })
      .where('id', '=', deleted)
      .execute();
    await rejectsRemoval();

    const missing = randomUUID();
    const now = new Date();
    await q
      .insertInto('authorizationPermissionSetAssignments')
      .values({
        id: randomUUID(),
        permissionSetKey: root,
        subjectType: 'user',
        subjectId: missing,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await rejectsRemoval();

    const concurrent = await createPerson(admin, 'concurrent-alternate', [
      root,
    ]);
    const concurrentSession = await editorSession(app, concurrent.credentials);
    const results = await Promise.all([
      replaceRoles(concurrentSession, concurrent.user.id, []),
      disable(id),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 400]);
    const active = await q
      .selectFrom('authorizationPermissionSetAssignments as assignment')
      .innerJoin('user as person', 'person.id', 'assignment.subjectId')
      .select('person.id')
      .where('assignment.subjectType', '=', 'user')
      .where('assignment.permissionSetKey', '=', root)
      .where('person.deletedAt', 'is', null)
      .where('person.disabledAt', 'is', null)
      .execute();
    expect(active).toHaveLength(1);
  } finally {
    await app.close();
  }
});

it('R02 deletion hook protects references from CRM and private Office records only for their users', async () => {
  const app = await startEditorTestApp();
  try {
    const admin = await editorSession(app);
    const guard = deleteGuard(app, admin);
    const owner = admin.user.id;
    const q = app.database.query();
    const profile = (await createPerson(admin, 'profile-reference', [])).user
      .id;
    const delegate = (await createPerson(admin, 'delegation-reference', []))
      .user.id;
    const recipient = (await createPerson(admin, 'share-reference', [])).user
      .id;
    const mailbox = (await createPerson(admin, 'mailbox-reference', [])).user
      .id;
    const unreferenced = (await createPerson(admin, 'no-reference', [])).user
      .id;
    const crm = await createPerson(admin, 'crm-reference', [manager]);
    const crmSession = await editorSession(app, crm.credentials);
    const cases = [
      profile,
      delegate,
      recipient,
      mailbox,
      crm.user.id,
      unreferenced,
    ];
    for (const id of cases) await expect(guard(id)).resolves.toBeUndefined();
    await data(
      await mutate(crmSession, '/companies', {
        name: 'Synthetische Referenzfirma',
      }),
      201,
    );
    await q
      .insertInto('officeProfileData')
      .values({
        ownerId: profile,
        profileId: randomUUID(),
        revision: 1,
        model: JSON.stringify({ tables: [], receipts: [] }),
      })
      .execute();
    const accountId = randomUUID();
    const at = '2026-03-29T01:30:00.000Z';
    await q
      .insertInto('mailAccounts')
      .values({
        id: accountId,
        userId: mailbox,
        address: 'archive-reference@example.test',
        providerType: 'imap-smtp',
        providerName: 'fixture',
        credentialReference: 'no-credential',
        scopes: '[]',
        status: 'active',
        createdAt: at,
        updatedAt: at,
      })
      .execute();
    await q
      .insertInto('officeInboxAccess')
      .values({
        id: randomUUID(),
        ownerId: owner,
        accountId,
        delegateId: delegate,
        stamp: 'a'.repeat(64),
      })
      .execute();
    await q
      .insertInto('officeProfileShares')
      .values({
        id: randomUUID(),
        ownerId: owner,
        recipient,
        source: randomUUID(),
        destination: randomUUID(),
        company: randomUUID(),
        mandate: 'b'.repeat(64),
        stamp: 'c'.repeat(64),
        caption: 'Synthetischer Freigabeverweis',
        revision: 1,
      })
      .execute();
    for (const id of cases.slice(0, -1)) {
      await expect(guard(id)).rejects.toMatchObject({
        code: 'USER_HAS_CRM_RECORDS',
      });
    }
    await expect(guard(unreferenced)).resolves.toBeUndefined();
    for (const id of cases) {
      expect((await data<User>(await admin.fetch(`/users/${id}`))).id).toBe(id);
    }
  } finally {
    await app.close();
  }
});
