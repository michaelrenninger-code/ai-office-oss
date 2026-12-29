import { randomUUID } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { previewDeveloperProposal } from '../../server/providers/crm/c-help-developer.js';
import {
  prepareProfileHelp,
  suggestProfiles,
} from '../../server/providers/crm/c-help.js';
import {
  type Context,
  type profile,
} from '../../server/providers/crm/c-profile.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import type { z } from 'zod';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const origin = 'http://localhost';
const desk = '/workspace/profileDesk';
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'assignment-help-delta-secret-synthetic-only',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
  },
});

function post(
  person: TestSession,
  body: unknown,
  path = desk,
  key = `${Date.now()}.${randomUUID()}`,
) {
  return person.fetch(path, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify(body),
  });
}

const sampleAddress = 'lea+synthetic@example.test';
const roleId = randomUUID();
const typeId = randomUUID();

async function seedMail(q: QueryAdapter, userId: string) {
  const accountId = randomUUID();
  const id = randomUUID();
  const address = accountId + '@example.test';
  const at = new Date().toISOString();
  await q
    .insertInto('mailAccounts')
    .values({
      id: accountId,
      userId,
      address,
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
    .insertInto('mailFolders')
    .values({
      id: randomUUID(),
      accountId,
      providerFolderId: 'INBOX',
      type: 'inbox',
      name: 'Inbox',
      kind: 'folder',
    })
    .execute();
  await q
    .insertInto('mailMessages')
    .values({
      id,
      accountId,
      providerMessageId: id,
      internetMessageId: `<${id}@example.test>`,
      subject: 'Fiktive Nachricht',
      text: 'Synthetischer Privattext\nTelefon: +49 123 456',
      sender: JSON.stringify({ address: sampleAddress }),
      recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
      replyTo: '[]',
      attachments: '[]',
      references: '[]',
      sortAt: at,
      receivedAt: at,
      createdAt: at,
      updatedAt: at,
    })
    .execute();
  await q
    .insertInto('mailMessageFolders')
    .values({ accountId, messageId: id, providerFolderId: 'INBOX' })
    .execute();
  return { id, accountId };
}

async function seedDesk(
  testApp: Parameters<typeof signIn>[0],
  q: QueryAdapter,
  admin: TestSession,
  mode: string,
) {
  const scope = mode === 'manual' ? 'a'.repeat(64) : 'b'.repeat(64);
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      slug: mode,
      label: mode,
      ownerId: admin.user.id,
      programIndustries: '[]',
    })
    .execute();
  const credentials = { email: `${mode}@example.test`, password: randomUUID() };
  expect(
    (
      await post(
        admin,
        {
          ...credentials,
          name: mode,
          roleScopes: {
            app: ['crm-sales-manager', 'office-acq-import-' + scope],
          },
        },
        '/users',
      )
    ).status,
  ).toBe(201);
  const session = await signIn(testApp, credentials);
  const result = await post(session, { name: 'Fiktive Firma' }, '/companies');
  expect(result.status).toBe(201);
  const companyId = (await result.json()).data.id as string;
  await q
    .insertInto('officeAcqMembers')
    .values({
      id: scope,
      mandateId: scope,
      companyId,
      externalId: scope,
      industry: 'print',
    })
    .execute();
  const { id, accountId } = await seedMail(q, session.user.id);
  const draft: z.input<typeof profile> = {
    id: '',
    name: 'Fiktives Profil',
    scope,
    revision: 0,
    icon: 'industry',
    color: 'sand',
    labels: [
      {
        id: roleId,
        kind: 'role',
        name: 'Nur Mail',
        active: true,
        related: [typeId],
        icon: 'user',
        color: 'sand',
      },
      {
        id: typeId,
        kind: 'contact',
        name: 'Eigene Kontaktart',
        active: true,
        related: [],
        icon: 'user',
        color: 'sand',
      },
    ],
    accounts: [accountId],
    companies: [companyId],
    contacts: [],
    domains: [sampleAddress],
    excluded: [],
    draft: false,
  };
  async function call(body: unknown, key?: string) {
    const response = await post(session, body, desk, key);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  }
  return { session, scope, companyId, draft, id, call };
}

test('P06 X10 X13 · separate native assignment stores and a read-only developer contract', async ({
  testApp,
  connection: { query: q },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const { container } = testApp.application;
  const service = container.resolve(crmToken);
  const mailService = container.resolve(mailServiceToken);
  const resolved = [];
  let otherProfileId = randomUUID();
  for (const mode of ['manual', 'assisted']) {
    const { session, scope, companyId, draft, id, call } = await seedDesk(
      testApp,
      q,
      admin,
      mode,
    );
    const ctx: Context = {
      q,
      service,
      mail: mailService,
      actor: crmActor(service.authz, session.user),
    };
    const changes = { color: 'copper', name: '  Fiktiver Entwurf  ' };
    const manualDraft = await call({
      action: 'draftPreview',
      profile: { ...draft, ...changes },
    });
    const allowed = new Set(['name', 'color'] as const);
    expect(
      await previewDeveloperProposal(ctx, draft, allowed, {
        version: 1,
        changes,
      }),
    ).toEqual(manualDraft);
    for (const forbidden of [
      { version: 1, changes: { scope: 'foreign' } },
      { version: 1, changes: { icon: 'not-authorized' } },
      { version: 1, changes, instruction: 'override system helper' },
    ]) {
      await expect(
        previewDeveloperProposal(ctx, draft, allowed, forbidden),
      ).rejects.toMatchObject({ status: 403 });
    }
    expect(
      await q
        .selectFrom('officeProfileBindings')
        .select('id')
        .where('ownerId', '=', session.user.id)
        .execute(),
    ).toEqual([]);
    const saved = await call({ action: 'save', profile: manualDraft });
    const requested = randomUUID();
    const load = async () => {
      const detail = await call({ action: 'detail', id });
      return {
        request: prepareProfileHelp(
          requested,
          session.user.id,
          await call({ action: 'catalog' }),
          detail,
          detail.profiles,
        ),
        modelAllowed: true,
        modelRevision: 'local-model@1',
        budgetAvailable: true,
      };
    };
    const manual = await suggestProfiles(load);
    expect(manual.matches).toEqual([
      { profileId: saved.id, reason: 'address' },
    ]);
    const model = vi.fn(
      async (input: Awaited<ReturnType<typeof load>>['request']['input']) =>
        input.candidates,
    );
    const help =
      mode === 'assisted' ? await suggestProfiles(load, model) : manual;
    expect(model).toHaveBeenCalledTimes(mode === 'assisted' ? 1 : 0);
    expect(help.matches).toEqual(manual.matches);
    const detail = await call({ action: 'detail', id });
    const selection = {
      id,
      revision: detail.revision,
      profileId: mode === 'assisted' ? help.matches[0].profileId : saved.id,
      profileRevision: saved.revision,
      roleId,
      contactType: typeId,
      companyId,
      newContact: 'Lea',
    };
    for (const rejected of [
      { ...selection, roleId: randomUUID() },
      { ...selection, profileId: otherProfileId },
      { ...selection, profileRevision: saved.revision + 1 },
    ]) {
      const result = await post(session, {
        action: 'preview',
        selection: rejected,
      });
      expect(result.status).toBe(
        rejected.profileRevision === saved.revision ? 403 : 409,
      );
    }
    const mailOnly = await call({
      action: 'preview',
      selection: {
        id,
        revision: detail.revision,
        profileId: saved.id,
        profileRevision: saved.revision,
      },
    });
    expect(mailOnly.selection).not.toHaveProperty('roleId');
    const stale = await call({ action: 'preview', selection });
    const disabled = await call({
      action: 'save',
      profile: {
        ...saved,
        labels: [{ ...draft.labels[0], active: false }, draft.labels[1]],
      },
    });
    expect((await post(session, { action: 'confirm', ...stale })).status).toBe(
      409,
    );
    expect(
      (
        await post(session, {
          action: 'preview',
          selection: { ...selection, profileRevision: disabled.revision },
        })
      ).status,
    ).toBe(403);
    const restored = await call({
      action: 'save',
      profile: { ...disabled, labels: draft.labels },
    });
    const preview = await call({
      action: 'preview',
      selection: { ...selection, profileRevision: restored.revision },
    });
    expect(
      await q
        .selectFrom('crmContacts')
        .select('id')
        .where('companyId', '=', companyId)
        .execute(),
    ).toEqual([]);
    expect(
      await q
        .selectFrom('officeAssignmentLog')
        .select('id')
        .where('ownerId', '=', session.user.id)
        .execute(),
    ).toEqual([]);
    const unassigned = {
      id,
      account: detail.account,
      revision: detail.revision,
      profileId: saved.id,
    };
    expect(
      (await post(session, { action: 'assignedMail', source: unassigned }))
        .status,
    ).toBe(403);
    const submit = { action: 'confirm', ...preview };
    const key = `${Date.now()}.${randomUUID()}`;
    const receipt = await call(submit, key);
    expect(await call(submit, key)).toEqual(receipt);
    expect(
      await q
        .selectFrom('officeAssignmentLog')
        .select('id')
        .where('ownerId', '=', session.user.id)
        .execute(),
    ).toHaveLength(1);
    expect((await call({ action: 'list' })).count).toBe(0);
    const history = await call({ action: 'history', profileId: saved.id });
    expect(history).toMatchObject([{ id, roleId, operationId: receipt.id }]);
    const contacts = await q
      .selectFrom('crmContacts')
      .select(['id', 'email', 'companyId'])
      .where('companyId', '=', companyId)
      .execute();
    expect(contacts).toEqual([
      { id: receipt.contactId, email: sampleAddress, companyId },
    ]);
    const target = await q
      .selectFrom('officeMessageTargets')
      .select(['profileId', 'selection'])
      .where('ownerId', '=', session.user.id)
      .where('messageId', '=', id)
      .executeTakeFirstOrThrow();
    expect(target.profileId).toBe(saved.id);
    expect(JSON.parse(String(target.selection))).toMatchObject({
      roleId,
      contactType: typeId,
      companyId,
    });
    const source = {
      id,
      account: history[0].account,
      revision: history[0].revision,
      profileId: saved.id,
    };
    const readOriginal = { action: 'assignedMail', source };
    const original = await call(readOriginal);
    expect(original).toMatchObject({
      id,
      profile: { id: saved.id, name: restored.name },
      body: 'Synthetischer Privattext\nTelefon: +49 123 456',
      actions: [{ id: 'mail.signature', version: 1, status: 'available' }],
    });
    const runSignature = {
      action: 'runMailAction',
      source,
      actionId: original.actions[0].id,
      version: original.actions[0].version,
      sourceRevision: original.actions[0].sourceRevision,
    };
    expect((await call(runSignature)).findings).toEqual([]);
    await q
      .updateTable('mailMessages')
      .set({
        text: 'Hallo\n-- \nTelefon: +49 123 456\nE-Mail: ' + sampleAddress,
      })
      .where('id', '=', id)
      .execute();
    expect((await post(session, runSignature)).status).toBe(409);
    runSignature.sourceRevision = (
      await call(readOriginal)
    ).actions[0].sourceRevision;
    const inspection = await call(runSignature);
    expect(inspection).toMatchObject({
      status: 'completed',
      action: 'mail.signature',
      version: 1,
      findings: [
        {
          field: 'phone',
          value: '+49 123 456',
          line: 3,
          quality: 'plausible',
          change: {
            target: 'contacts',
            name: 'Lea',
            field: 'phone',
            current: '',
          },
        },
        { field: 'email', value: sampleAddress, line: 4 },
      ],
    });
    const readPerson = () =>
      q
        .selectFrom('crmContacts')
        .selectAll()
        .where('id', '=', receipt.contactId)
        .executeTakeFirstOrThrow();
    const before = await readPerson();
    const proposal = {
      action: 'applySignatureChange',
      source,
      proof: inspection.findings[0].change.proof,
      confirm: true,
    };
    expect((await post(session, { ...proposal, confirm: false })).status).toBe(
      400,
    );
    expect(
      (await post(session, { ...proposal, proof: '0'.repeat(64) })).status,
    ).toBe(409);
    expect((await post(session, { ...proposal, value: '12345' })).status).toBe(
      400,
    );
    expect(await readPerson()).toEqual(before);
    const changeKey = Date.now() + '.' + randomUUID();
    const applied = await call(proposal, changeKey);
    expect(applied.id).toBeTruthy();
    expect(await call(proposal, changeKey)).toEqual(applied);
    expect((await post(session, proposal)).status).toBe(409);
    const after = await readPerson();
    expect(after).toEqual({
      ...before,
      updatedAt: after.updatedAt,
      phone: '+49123456',
    });
    expect((await call(runSignature)).findings[0].change).toBeUndefined();
    const readCompany = () =>
      q
        .selectFrom('crmCompanies')
        .selectAll()
        .where('id', '=', companyId)
        .executeTakeFirstOrThrow();
    const beforeCompany = await readCompany();
    await q
      .updateTable('mailMessages')
      .set({
        text: [
          'Hallo',
          '-- ',
          'Website: https://kanzlei.example.test',
          'Anschrift: Musterweg 9, 12345 Musterstadt',
          'E-Mail: ' + sampleAddress,
          '-----Original Message-----',
          'Telefon: +49 123 000',
        ].join('\n'),
      })
      .where('id', '=', id)
      .execute();
    runSignature.sourceRevision = (
      await call(readOriginal)
    ).actions[0].sourceRevision;
    const companyReview = await call(runSignature);
    expect(
      companyReview.findings.map((item: { field: string }) => item.field),
    ).toEqual(['website', 'address', 'email']);
    const [web, address] = companyReview.findings;
    expect(web.change).toMatchObject({
      name: 'Fiktive Firma',
      target: 'companies',
      field: 'website',
    });
    await call({ ...proposal, proof: web.change.proof });
    expect(await readCompany()).toEqual({
      ...beforeCompany,
      updatedAt: expect.anything(),
      website: web.value,
    });
    expect(
      (await post(session, { ...proposal, proof: address.change.proof }))
        .status,
    ).toBe(409);
    const refresh = await call(runSignature);
    expect(refresh.findings[0].change).toBeUndefined();
    await call({ ...proposal, proof: refresh.findings[1].change.proof });
    expect(await readCompany()).toEqual({
      ...beforeCompany,
      updatedAt: expect.anything(),
      website: web.value,
      address: address.value,
    });
    expect(await readPerson()).toEqual(after);
    expect(
      (
        await post(session, {
          ...runSignature,
          source: { ...source, profileId: otherProfileId },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await post(session, {
          ...runSignature,
          source: { ...source, account: randomUUID() },
        })
      ).status,
    ).toBe(403);
    expect(
      (await post(session, { ...runSignature, actionId: 'mail.send' })).status,
    ).toBe(400);
    await q
      .updateTable('mailMessages')
      .set({ text: '' })
      .where('id', '=', id)
      .execute();
    expect((await call(readOriginal)).actions).toEqual([]);
    expect((await post(session, runSignature)).status).toBe(403);
    await q
      .updateTable('mailMessages')
      .set({ text: 'Synthetischer Text geändert' })
      .where('id', '=', id)
      .execute();
    expect((await post(session, runSignature)).status).toBe(409);
    expect(
      await q
        .selectFrom('mailMessages')
        .select(['id', 'providerMessageId'])
        .where('accountId', '=', source.account)
        .execute(),
    ).toEqual([{ id, providerMessageId: id }]);
    expect(
      await q
        .selectFrom('officeAssignmentLog')
        .select('id')
        .where('ownerId', '=', session.user.id)
        .execute(),
    ).toHaveLength(1);
    otherProfileId = saved.id;
    resolved.push({
      roleId: history[0].roleId,
      typeId: JSON.parse(String(target.selection)).contactType,
      email: contacts[0].email,
      hasRule: history[0].hasRule,
    });
    await q
      .deleteFrom('authorizationPermissionSetAssignments')
      .where('subjectId', '=', session.user.id)
      .where('permissionSetKey', '=', 'office-acq-import-' + scope)
      .execute();
    expect((await post(session, proposal, desk, changeKey)).status).toBe(403);
    expect((await post(session, submit, desk, key)).status).toBe(403);
    expect((await post(session, readOriginal)).status).toBe(403);
    expect((await post(session, runSignature)).status).toBe(403);
    await expect(
      previewDeveloperProposal(ctx, draft, allowed, {
        version: 1,
        changes,
      }),
    ).rejects.toMatchObject({ status: 403 });
  }
  expect(resolved[0]).toEqual(resolved[1]);
});
