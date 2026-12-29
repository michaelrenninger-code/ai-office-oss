import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import {
  DEMO_MAIL_NAME,
  DEMO_MAIL_SECRET,
  DEMO_MAIL_TYPE,
} from '../../server/providers/crm/demo-mail.js';
import { crmToken } from '../../server/providers/crm/index.js';
import {
  officeRecipientDraft,
  recipientDraftRequest,
  type RecipientDraftRequest,
} from '../../server/providers/crm/office-recipient-draft.js';
import { editNext } from '../../server/providers/crm/next-work.js';
import { crmPlansToken } from '../../server/providers/crm/plans/engine.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');

const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'test-auth-secret-at-least-32-characters',
      trustedOrigins: ['http://localhost'],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: 'localhost',
          port: 465,
          secure: true,
          auth: { user: 'test@example.test', pass: 'test-password' },
          from: 'test@example.test',
        },
      },
    },
  },
});

test('A5-RECIP-B requires a fresh confirmation for the surviving target from all three entries', async ({
  app,
  testApp,
  connection: { query },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  async function createRep(name: string) {
    const credentials = {
      email: name + '@example.test',
      password: 'synthetic-personal-draft-password',
    };
    const response = await admin.fetch('/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + crypto.randomUUID(),
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        ...credentials,
        name,
        roleScopes: { app: ['crm-sales-representative'] },
      }),
    });
    expect(response.status).toBe(201);
    return signIn(testApp, credentials);
  }

  const owner = await createRep('draft-owner');
  const crm = app.container.resolve(crmToken);
  const plans = app.container.resolve(crmPlansToken);
  const actor = crmActor(crm.authz, { id: owner.user.id });
  const mail = app.container.resolve(mailServiceToken);
  const context = { actorId: actor.id };
  const connect = (actorId: string, address: string) =>
    mail.connectAccount(
      { actorId },
      {
        provider: { type: DEMO_MAIL_TYPE, name: DEMO_MAIL_NAME },
        address,
        username: address,
        password: DEMO_MAIL_SECRET,
        initialSyncReceivedAfter: new Date(Date.now() - 60_000).toISOString(),
      },
    );
  const account = await connect(actor.id, 'personal@example.test');
  const backup = await connect(actor.id, 'backup@example.test');
  const [identity] = await mail.listIdentities(context, account.id);

  const mandate = 'a'.repeat(64);
  const reader = 'office-acq-read-' + mandate;
  await crm.authz.permissionSets.create({
    key: reader,
    title: reader,
    grants: [],
  });
  await crm.authz.permissionSets.assign({
    permissionSet: reader,
    subject: { type: 'user', id: actor.id },
  });
  await query
    .insertInto('officeAcqMandates')
    .values({
      id: mandate,
      slug: 'synthetic',
      ownerId: actor.id,
      label: 'Synthetic',
      programIndustries: '[]',
    })
    .execute();
  const companyEvidenceId = (index: number) => String(index + 1).repeat(64);

  const contacts: Awaited<ReturnType<typeof crm.save>>[] = [];
  for (let index = 0; index < 4; index++) {
    const company = await crm.save(actor, 'companies', {
      name: 'Synthetic firm ' + index,
      industry: index % 2 ? 'technology' : 'manufacturing',
    });
    const contact = await crm.save(actor, 'contacts', {
      name: 'Synthetic person ' + index,
      companyId: company.id,
      email: 'person' + index + '@example.test',
      employed: index !== 2,
    });
    contacts.push(contact);
    await query
      .insertInto('officeAcqMembers')
      .values({
        id: 'member-' + index,
        mandateId: mandate,
        companyId: company.id,
        externalId: String(index),
        industry: company.industry,
      })
      .execute();
    await query
      .insertInto('officeAcqPeople')
      .values({
        id: 'person-' + index,
        mandateId: mandate,
        contactId: contact.id,
        companyId: company.id,
        externalId: String(index),
      })
      .execute();
    {
      const sheet = 'FIRMEN';
      const headers = Array<string>(29).fill('');
      const values = Array<string>(29).fill('');
      headers[28] = 'DEMOMETAL-Entscheidung';
      values[28] = index === 3 ? 'Gesperrt' : 'Offen';
      await query
        .insertInto('officeNextEvidence')
        .values({
          id: companyEvidenceId(index),
          mandateId: mandate,
          companyId: company.id,
          contactId: '',
          domain: 'draft',
          sheet,
          sourceKey: sheet + index,
          otherCompanyId: '',
          otherContactId: '',
          nativeId: '',
          mailKey: '',
          taskKey: '',
          caseKey: '',
          trackingKey: '',
          eventKey: '',
          payload: JSON.stringify({ headers, values }),
        })
        .execute();
    }
  }

  // Change attempts after a human has already seen an eligible row must
  // lead back to the preview without storing a draft.
  const call = (command: RecipientDraftRequest) =>
    officeRecipientDraft(
      crm,
      plans,
      mail,
      actor,
      recipientDraftRequest.parse(command),
      async () => actor,
    );
  const nativeSave = mail.saveDraft.bind(mail);
  const save = vi.spyOn(mail, 'saveDraft');
  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  try {
    let revision = 0;
    const block = async (value: string) => {
      await editNext(query, mandate, actor.id, {
        id: companyEvidenceId(1),
        revision,
        changes: { 28: value },
        note: '',
      });
      revision++;
    };
    for (const [index, entry] of (
      ['crm', 'acquisition', 'chat'] as const
    ).entries()) {
      if (index) await block('Offen');
      const request: RecipientDraftRequest = {
        type: 'preview',
        requestId: crypto.randomUUID(),
        selection: {
          entry,
          industries: ['manufacturing', 'technology'],
          ...(entry === 'acquisition' ? { mandateId: mandate } : {}),
        },
        sender: { accountId: account.id, identityId: identity.id },
        subject: entry + ' draft',
        text: 'Personal greeting',
      };
      const initial = await call(request);
      expect(await call(request)).toEqual(initial);
      await expect(
        call({ ...request, subject: 'Different content' }),
      ).rejects.toMatchObject({
        code: 'conflict',
      });
      if (initial.type !== 'review' || !initial.planId || !initial.approval)
        throw new Error('Expected an eligible draft preview');
      expect(initial.eligible.map(({ id }) => id).sort()).toEqual(
        contacts
          .slice(0, 2)
          .map(({ id }) => id)
          .sort(),
      );
      expect(
        initial.eligible.every(({ version }) =>
          /^[a-f0-9]{64}$/u.test(version),
        ),
      ).toBe(true);
      expect(initial.skipped).toEqual([
        { id: contacts[3].id, reason: 'mailDemometal' },
      ]);
      const confirm = (approval: string) =>
        call({
          type: 'confirm',
          confirmed: true,
          planId: initial.planId!,
          approval,
        });
      await block('Gesperrt');
      const changed = await confirm(initial.approval);
      expect(save).toHaveBeenCalledTimes(index);
      if (changed.type !== 'review' || !changed.approval)
        throw new Error('Expected a new confirmation after the late block');
      expect(changed.approval).not.toBe(initial.approval);
      expect(changed.eligible).toEqual(
        initial.eligible.filter(({ id }) => id === contacts[0].id),
      );
      expect(changed.skipped).toEqual([
        { id: contacts[1].id, reason: 'mailDemometal' },
      ]);
      if (entry === 'chat')
        save.mockImplementationOnce(async (...args) => {
          await nativeSave(...args);
          throw new Error('Synthetic native draft response lost');
        });
      const result = await confirm(changed.approval);
      if (entry === 'chat') {
        expect(result).toMatchObject({
          type: 'receipt',
          status: 'executed',
          drafts: [],
          skipped: expect.arrayContaining([
            { id: contacts[0].id, reason: 'unverified' },
          ]),
        });
      } else {
        expect(result).toMatchObject({
          type: 'receipt',
          status: 'executed',
          drafts: [{ id: contacts[0].id, draftId: expect.any(String) }],
          skipped: [{ id: contacts[1].id, reason: 'mailDemometal' }],
        });
      }
      expect(await confirm(changed.approval)).toMatchObject({
        type: 'receipt',
        status: 'executed',
        drafts: [{ id: contacts[0].id, draftId: expect.any(String) }],
        skipped: [{ id: contacts[1].id, reason: 'mailDemometal' }],
      });
      expect(save).toHaveBeenCalledTimes(index + 1);
    }
    const beforeRevocation = await call({
      type: 'preview',
      requestId: crypto.randomUUID(),
      selection: { entry: 'chat', industries: ['manufacturing', 'technology'] },
      sender: { accountId: account.id, identityId: identity.id },
      subject: 'Mailbox revocation',
      text: 'Never save this in the backup account',
    });
    if (
      beforeRevocation.type !== 'review' ||
      !beforeRevocation.planId ||
      !beforeRevocation.approval
    )
      throw new Error('Expected a preview before account revocation');
    await mail.updateAccount(context, {
      accountId: account.id,
      status: 'suspended',
    });
    expect(
      await call({
        type: 'confirm',
        confirmed: true,
        planId: beforeRevocation.planId,
        approval: beforeRevocation.approval,
      }),
    ).toMatchObject({
      type: 'review',
      approval: null,
      eligible: [],
      skipped: [{ id: contacts[0].id, reason: 'noMailbox' }],
    });
    const native = await query
      .selectFrom('mailMessages')
      .select(['accountId'])
      .where('draft', '=', true)
      .execute();
    expect(native).toEqual(
      Array.from({ length: 3 }, () => ({ accountId: account.id })),
    );
    expect(native.some(({ accountId }) => accountId === backup.id)).toBe(false);
    expect(save).toHaveBeenCalledTimes(3);
    expect(send).not.toHaveBeenCalled();
  } finally {
    send.mockRestore();
    save.mockRestore();
  }
});

test('A5-RECIP-HTTP protects the mounted recipient options and rejects an unassigned user', async ({
  testApp,
}) => {
  const path = '/officeRecipients/workspace';
  const headers = {
    'Content-Type': 'application/json',
    Origin: 'http://localhost',
  };
  const init = {
    method: 'POST',
    headers,
    body: JSON.stringify({ type: 'options' }),
  };
  const guest = await testApp.fetch(
    new Request(
      'http://localhost' + testApp.publicBasePath + '/api' + path,
      init,
    ),
  );
  expect(guest.status).toBe(401);
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const allowed = await admin.fetch(path, init);
  expect(allowed.status).toBe(200);
  expect(allowed.headers.get('Cache-Control')).toContain('no-store');
  expect(await allowed.json()).toMatchObject({
    data: { type: 'options', senders: [] },
  });
  const credentials = {
    email: 'no-office@example.test',
    password: 'synthetic-unassigned-account',
  };
  const created = await admin.fetch('/users', {
    method: 'POST',
    headers: {
      ...headers,
      'Idempotency-Key': Date.now() + '.' + crypto.randomUUID(),
    },
    body: JSON.stringify({
      ...credentials,
      name: 'No Office',
      roleScopes: { app: [] },
    }),
  });
  expect(created.status).toBe(201);
  const person = await signIn(testApp, credentials);
  const denied = await person.fetch(path, init);
  expect(denied.status).toBe(403);
  expect(denied.headers.get('Cache-Control')).toContain('no-store');
});
