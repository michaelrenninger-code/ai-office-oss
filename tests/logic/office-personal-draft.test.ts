import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { matchesSet, pack } from '../../server/providers/crm/column-sets.js';
import {
  DEMO_MAIL_NAME,
  DEMO_MAIL_SECRET,
  DEMO_MAIL_TYPE,
} from '../../server/providers/crm/demo-mail.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { projectDirectory } from '../../server/providers/crm/next-directory.js';
import { editNext } from '../../server/providers/crm/next-work.js';
import {
  crmPlansToken,
  type PlanView,
} from '../../server/providers/crm/plans/engine.js';
import { facetValues, reachKeys } from '../../server/providers/crm/reach.js';
import { toText } from '../../server/providers/crm/schema.js';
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

test('saves one freshly confirmed draft from scoped CRM Reach and refuses late recipient changes', async ({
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
  const outsider = await createRep('draft-outsider');
  const crm = app.container.resolve(crmToken);
  const plans = app.container.resolve(crmPlansToken);
  const actor = crmActor(crm.authz, { id: owner.user.id });
  const other = crmActor(crm.authz, { id: outsider.user.id });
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
  const foreignAccount = await connect(other.id, 'foreign@example.test');
  const [identity] = await mail.listIdentities(context, account.id);

  const mandate = 'synthetic-draft-mandate';
  const companyEvidenceId = (index: number) => String(index + 1).repeat(64);
  const contactEvidenceId = (index: number) => String(index + 5).repeat(64);
  const firms: Awaited<ReturnType<typeof crm.save>>[] = [];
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
    firms.push(company);
    contacts.push(contact);
    for (const sheet of ['FIRMEN', 'KONTAKTE']) {
      const companyRow = sheet === 'FIRMEN';
      const headers = Array<string>(29).fill('');
      const values = Array<string>(29).fill('');
      if (companyRow) {
        headers[28] = 'DEMOMETAL-Entscheidung';
        values[28] = index === 3 ? 'Gesperrt' : 'Offen';
      } else {
        headers[8] = 'E-Mail-Quelle';
        headers[13] = 'Personenstatus';
        // Archived proof deliberately differs from the native compose address.
        if (index === 0) values[8] = 'archive@example.test';
      }
      await query
        .insertInto('officeNextEvidence')
        .values({
          id: companyRow ? companyEvidenceId(index) : contactEvidenceId(index),
          mandateId: mandate,
          companyId: company.id,
          contactId: companyRow ? '' : contact.id,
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

  const selection = async () => {
    const nativeCompanies = await crm.list(actor, 'companies', {
      pageSize: 50,
    });
    const nativeContacts = await crm.list(actor, 'contacts', { pageSize: 50 });
    const directory = await projectDirectory(
      query,
      mandate,
      nativeCompanies.data,
      nativeContacts.data,
    );
    const sectors = firms
      .slice(0, 2)
      .flatMap(({ id }) => facetValues(directory, 'companies', id, 'sector'));
    expect(new Set(sectors).size).toBe(2);
    const reach = (id: string) =>
      facetValues(directory, 'contacts', id, 'reach');
    expect(reach(contacts[2].id)).toContain('mailFormer');
    expect(reach(contacts[3].id)).toContain('mailDemometal');
    return {
      reach,
      people: nativeContacts.data
        .filter(
          ({ id }) =>
            matchesSet(
              facetValues(directory, 'contacts', id, 'sector'),
              sectors,
            ) &&
            matchesSet(reach(id), ['mailPresent']) &&
            matchesSet(
              reach(id),
              pack(['mailFormer', 'mailDemometal', 'mailBlocked'], true, false),
            ),
        )
        .sort((a, b) => toText(a.name).localeCompare(toText(b.name))),
    };
  };

  const source = {
    agentId: null,
    agentName: null,
    runId: null,
    conversationId: null,
  };
  const draftStep = (
    contact: (typeof contacts)[number],
    address = toText(contact.email),
  ) => ({
    op: 'mail.draft' as const,
    params: {
      accountId: account.id,
      identityId: identity.id,
      entity: 'contacts',
      recordId: contact.id,
      to: [address],
      subject: 'Draft for ' + toText(contact.name),
      text: 'Personal greeting to ' + toText(contact.name),
    },
  });
  const propose = (people: typeof contacts) =>
    plans.create(
      actor,
      { title: 'Personal drafts', steps: people.map((p) => draftStep(p)) },
      source,
    );
  const execute = (plan: { id: string; revision: number }) =>
    plans.execute(actor, plan.id, { revision: plan.revision });
  const confirm = (plan: PlanView, key: string) =>
    owner.fetch('/plans/' + plan.id + '/execute', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({ revision: plan.revision }),
    });
  const readDrafts = () =>
    query
      .selectFrom('mailMessages')
      .select(['id', 'accountId'])
      .where('draft', '=', true)
      .execute();

  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  const save = vi.spyOn(mail, 'saveDraft');
  try {
    const initial = await selection();
    expect(initial.people.map(({ id }) => id)).toEqual(
      contacts.slice(0, 2).map(({ id }) => id),
    );
    await expect(propose([contacts[2]])).rejects.toMatchObject({
      detail: 'mailFormer',
    });
    await expect(propose([contacts[3]])).rejects.toMatchObject({
      detail: 'mailDemometal',
    });
    await expect(
      plans.rehearse(actor, [draftStep(contacts[0], 'archive@example.test')]),
    ).rejects.toMatchObject({ detail: 'conflict' });

    const batch = await propose(initial.people);
    expect(batch.steps.map((step) => step.check?.id)).toEqual(
      initial.people.map(({ id }) => id),
    );
    for (const [index, step] of batch.steps.entries()) {
      expect(step.check?.mail).toMatchObject({
        to: [initial.people[index].email],
        cc: [],
        recipientStamp: expect.stringMatching(/^[a-f0-9]{64}$/u),
      });
    }
    await expect(plans.get(other, batch.id)).rejects.toMatchObject({
      code: 'notFound',
    });
    await expect(
      plans.execute(other, batch.id, { revision: batch.revision }),
    ).rejects.toMatchObject({ code: 'notFound' });
    await editNext(query, mandate, actor.id, {
      id: companyEvidenceId(1),
      revision: 0,
      changes: { 28: 'Gesperrt' },
      note: '',
    });
    expect(await execute(batch)).toMatchObject({
      status: 'failed',
      failure: { position: 2, code: 'mailDemometal' },
    });
    expect(save).not.toHaveBeenCalled();

    const updateAddress = async () => {
      await crm.save(
        actor,
        'contacts',
        { email: 'new-person0@example.test' },
        contacts[0].id,
      );
      const foreignCompany = await crm.save(other, 'companies', {
        name: 'Synthetic foreign firm',
        industry: 'technology',
      });
      // A different record has claimed the old address. Its identity must
      // never replace the contact that the plan confirmed.
      await crm.save(other, 'contacts', {
        name: 'Synthetic foreign person',
        companyId: foreignCompany.id,
        email: contacts[0].email,
        employed: true,
      });
    };
    const listIdentities = mail.listIdentities.bind(mail);
    // Execute resolves the sender once before its transaction and again at
    // handoff. Change CRM state after the plan commit, before native save.
    async function atHandoff(
      change: () => Promise<unknown>,
      run: () => Promise<unknown>,
    ) {
      const lookup = vi
        .spyOn(mail, 'listIdentities')
        .mockImplementationOnce(listIdentities)
        .mockImplementationOnce(async (...args) => {
          await change();
          return listIdentities(...args);
        });
      try {
        const result = await run();
        expect(lookup).toHaveBeenCalledTimes(2);
        return result;
      } finally {
        lookup.mockRestore();
      }
    }

    const oldAddress = await propose([contacts[0]]);
    expect(
      await atHandoff(updateAddress, () => execute(oldAddress)),
    ).toMatchObject({
      steps: [{ status: 'failed', result: { code: 'conflict' } }],
    });
    await editNext(query, mandate, actor.id, {
      id: companyEvidenceId(1),
      revision: 1,
      changes: { 28: 'Offen' },
      note: '',
    });
    const beforeOptOut = await propose([contacts[1]]);
    expect(
      await atHandoff(
        () =>
          editNext(query, mandate, actor.id, {
            id: contactEvidenceId(1),
            revision: 0,
            changes: { 13: 'Widerspruch erfasst' },
            note: '',
          }),
        () => execute(beforeOptOut),
      ),
    ).toMatchObject({
      steps: [{ status: 'failed', result: { code: 'mailDemometal' } }],
    });
    expect(save).not.toHaveBeenCalled();
    expect(await readDrafts()).toEqual([]);

    const refreshed = await selection();
    expect(refreshed.reach(contacts[1].id)).toContain('mailBlocked');
    expect(refreshed.people.map(({ id, email }) => ({ id, email }))).toEqual([
      { id: contacts[0].id, email: 'new-person0@example.test' },
    ]);
    await expect(propose([contacts[1]])).rejects.toMatchObject({
      detail: 'mailDemometal',
    });
    const copied = draftStep(refreshed.people[0]);
    await expect(
      plans.rehearse(actor, [
        { ...copied, params: { ...copied.params, cc: [contacts[1].email] } },
      ]),
    ).rejects.toMatchObject({ detail: 'mailDemometal' });

    const confirmed = await propose(refreshed.people);
    expect(confirmed.steps[0].check?.mail?.recipientStamp).not.toBe(
      batch.steps[0].check?.mail?.recipientStamp,
    );
    const key = Date.now() + '.' + crypto.randomUUID();
    const response = await confirm(confirmed, key);
    expect(response.status).toBe(200);
    const { data: result }: { data: PlanView } = await response.json();
    expect(result).toMatchObject({
      status: 'executed',
      steps: [
        {
          status: 'done',
          result: { draftId: expect.any(String), draftRevision: 1 },
        },
      ],
    });
    const draftId = toText(result.steps[0].result?.draftId);
    const replay = await confirm(confirmed, key);
    expect(replay.status).toBe(400);
    expect(await replay.json()).toMatchObject({
      error: { reason: 'PLAN_DECIDED' },
    });
    const readback = await owner.fetch('/plans/' + confirmed.id);
    expect(readback.status).toBe(200);
    expect(await readback.json()).toEqual({ data: result });
    expect(await readDrafts()).toEqual([
      { accountId: account.id, id: draftId },
    ]);
    expect(await mail.getMessage(context, account.id, draftId)).toMatchObject({
      accountId: account.id,
      subject: 'Draft for Synthetic person 0',
      to: [{ address: 'new-person0@example.test' }],
      cc: [],
      draft: true,
    });
    expect(
      (
        await mail.listMessages(
          { actorId: other.id },
          { accountIds: [foreignAccount.id] },
        )
      ).items,
    ).toEqual([]);
    expect(
      await query.selectFrom('mailSubmissions').select('id').execute(),
    ).toEqual([]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  } finally {
    send.mockRestore();
    save.mockRestore();
  }
}, 60_000);

test('Reach distinguishes archived address evidence from a valid native address', () => {
  const person = {
    primary: false,
    name: '',
    companyId: '',
    job: '',
    phone: '',
    historical: false,
    original: 'source@example.test',
    candidate: '',
    proof: '',
    status: '',
    personStatus: '',
    responsibility: '',
    sourceKey: '',
  };
  expect(reachKeys({ ...person, email: '' })).toEqual(
    expect.arrayContaining(['mailPresent', 'mailSource', 'mailBlocked']),
  );
  expect(
    reachKeys({ ...person, original: '', email: 'not an address' }),
  ).toContain('mailMissing');
  expect(reachKeys({ ...person, email: 'native@example.test' })).not.toContain(
    'mailBlocked',
  );
  expect(
    reachKeys({ ...person, email: 'native@example.test', status: 'OPT_OUT' }),
  ).toContain('mailBlocked');
});
