import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { signaturePreview } from '../../server/providers/crm/c-help.js';
import { crmToken } from '../../server/providers/crm/index.js';
import {
  officeCampaign,
  type CampaignRequest,
} from '../../server/providers/crm/office-campaign.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'synthetic-campaign-test-secret-at-least-32-characters',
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

test('B9-AK tracks native reply evidence and only labels the confirmed mail through the owned Mail service', async ({
  app,
  testApp,
  connection: { query },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const crm = app.container.resolve(crmToken);
  const mail = app.container.resolve(mailServiceToken);
  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  const bulk = vi
    .spyOn(mail, 'sendBulk')
    .mockRejectedValue(new Error('Unexpected bulk send'));
  const draft = vi
    .spyOn(mail, 'saveDraft')
    .mockRejectedValue(new Error('Unexpected draft'));
  const fetchSite = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Unexpected network request'));

  async function operator(name: string) {
    const email = name + '@example.test';
    const response = await admin.fetch('/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        name,
        email,
        password: 'synthetic-campaign-operator-password',
        roleScopes: { app: ['crm-sales-representative'] },
      }),
    });
    expect(response.status).toBe(201);
    const { id } = await query
      .selectFrom('user')
      .select('id')
      .where('email', '=', email)
      .executeTakeFirstOrThrow();
    return {
      actor: crmActor(crm.authz, { id: String(id) }),
      address: email,
      context: { actorId: String(id) },
    };
  }

  const clock = Date.UTC(2027, 0, 20, 12);
  const day = (offset: number) =>
    new Date(clock + offset * 86_400_000).toISOString();
  const address = 'shared-buyer@example.test';
  const subject = 'Termine und neue Unterlagen';
  const thread = randomUUID();
  const owner = await operator('b9-ak-owner');
  const outsider = await operator('b9-ak-other');

  async function mailbox(person: typeof owner) {
    const id = randomUUID();
    await query
      .insertInto('mailAccounts')
      .values({
        id,
        userId: person.actor.id,
        providerType: 'synthetic',
        providerName: 'synthetic',
        credentialReference: 'fixture-no-credential',
        address: person.address,
        scopes: '[]',
        status: 'active',
        createdAt: day(-12),
        updatedAt: day(-12),
      })
      .execute();
    return id;
  }
  const accountId = await mailbox(owner);
  const foreignAccountId = await mailbox(outsider);

  async function message({
    offset,
    text,
    parent,
    from = address,
    account = accountId,
    sent = false,
  }: {
    offset: number;
    text: string;
    parent?: string;
    from?: string;
    account?: string;
    sent?: boolean;
  }) {
    const id = randomUUID();
    const stamp = day(offset);
    const to = sent ? address : owner.address;
    await query
      .insertInto('mailMessages')
      .values({
        id,
        accountId: account,
        providerMessageId: id,
        internetMessageId: '<' + id + '@example.test>',
        providerConversationId: thread,
        inReplyTo: parent ? '<' + parent + '@example.test>' : null,
        references: '[]',
        sender: JSON.stringify({ address: from }),
        recipients: JSON.stringify({ to: [{ address: to }], cc: [], bcc: [] }),
        replyTo: '[]',
        attachments: '[]',
        subject,
        text,
        contentStatus: 'complete',
        sortAt: stamp,
        sentAt: sent ? stamp : null,
        receivedAt: sent ? null : stamp,
        createdAt: stamp,
        updatedAt: stamp,
      })
      .execute();
    return id;
  }

  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(clock);
  try {
    const company = await crm.save(owner.actor, 'companies', {
      name: 'Synthetische Nord GmbH',
      website: 'https://known.example.test',
    });
    const contact = await crm.save(owner.actor, 'contacts', {
      companyId: company.id,
      name: 'Synthetischer Einkauf',
      email: address,
      employed: true,
    });
    const original = await message({
      offset: -9,
      from: owner.address,
      sent: true,
      text: 'Erstkontakt',
    });
    const id = randomUUID();
    await officeCampaign(crm, owner.actor, {
      type: 'save',
      id,
      title: 'Synthetischer Rücklauf',
      targets: [{ contactId: contact.id, originalId: original }],
    });
    type Action = Extract<CampaignRequest, { type: 'target' }>['action'];
    const target = (action: Action) => ({
      type: 'target' as const,
      id,
      contactId: contact.id,
      action,
    });
    async function act(action: Action) {
      const result = await officeCampaign(crm, owner.actor, target(action));
      if (result.type !== 'target') throw new Error('Expected campaign target');
      return result;
    }
    const preview = { type: 'preview' } as const;

    const unrelated = await message({
      account: foreignAccountId,
      offset: -5,
      parent: original,
      text: 'Bitte löschen',
    });
    const delivery = await message({
      offset: -4,
      parent: original,
      from: 'mailer-daemon@example.test',
      text: 'Automatischer Zustellstatus',
    });
    const answer = await message({
      offset: -3,
      parent: original,
      text: [
        'Bitte senden Sie ein Angebot für beide Werke.',
        'Firma: Synthetische Nord Service GmbH',
        'Website: https://current.example.test',
        '-----Forwarded message-----',
        'Firma: Fremdes Unternehmen',
        'Website: https://unrelated.example.test',
      ].join('\n'),
    });
    const existing = await mail.createLabel(owner.context, {
      name: 'Persönlich markiert',
    });
    const inquiry = await mail.createLabel(owner.context, {
      name: 'Rücklauf · Anfrage',
    });
    const foreign = await mail.createLabel(outsider.context, {
      name: 'Fremdes Label',
    });
    await mail.updateMessageLabels(owner.context, {
      accountId,
      messageId: answer,
      addLabelIds: [existing.id],
    });

    const review = await act(preview);
    expect(review.outcome).toMatchObject({
      state: 'review',
      reason: 'unclassifiedReply',
    });
    expect(review.evidence).toEqual([
      {
        id: delivery,
        subject,
        at: Date.parse(day(-4)),
        exact: true,
        fromContact: false,
      },
      {
        id: answer,
        subject,
        at: Date.parse(day(-3)),
        exact: true,
        fromContact: true,
      },
    ]);
    await expect(
      officeCampaign(crm, outsider.actor, target(preview)),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      officeCampaign(
        crm,
        { ...owner.actor, via: 'assistant' },
        target(preview),
      ),
    ).rejects.toMatchObject({ status: 403 });

    const confirm = (
      messageId: string,
      response: Extract<Action, { type: 'feedback' }>['response'],
    ) => act({ type: 'feedback', confirmed: true, messageId, response });
    await expect(confirm(delivery, { kind: 'inquiry' })).rejects.toMatchObject({
      status: 409,
    });
    await expect(confirm(unrelated, { kind: 'optOut' })).rejects.toMatchObject({
      status: 409,
    });
    expect(
      (await confirm(delivery, { kind: 'delivered' })).outcome,
    ).toMatchObject({ state: 'recorded', kind: 'delivered', replayed: false });
    expect((await confirm(answer, { kind: 'inquiry' })).outcome).toMatchObject({
      state: 'recorded',
      kind: 'inquiry',
      replayed: false,
    });
    expect((await confirm(answer, { kind: 'inquiry' })).outcome).toMatchObject({
      state: 'recorded',
      kind: 'inquiry',
      replayed: true,
    });
    const classified = await act(preview);
    expect(classified.outcome).toMatchObject({
      state: 'paused',
      reason: 'personalReply',
    });
    expect(classified.evidence).toContainEqual({
      ...review.evidence[1],
      kind: 'inquiry',
    });
    await expect(
      confirm(answer, { kind: 'away', returnOn: '2027-01-21' }),
    ).rejects.toMatchObject({ status: 409 });

    // A confirmed campaign classification and a Mail label are separate services.
    const readAnswer = () => mail.getMessage(owner.context, accountId, answer);
    const originalAnswer = await readAnswer();
    if (!originalAnswer?.text) throw new Error('Stored reply is missing');
    expect(originalAnswer.labelIds).toEqual([existing.id]);
    expect(signaturePreview(originalAnswer.text)).toEqual([
      { field: 'company', value: 'Synthetische Nord Service GmbH', line: 2 },
      { field: 'website', value: 'https://current.example.test', line: 3 },
    ]);
    const update = { accountId, messageId: answer, addLabelIds: [inquiry.id] };
    await expect(
      mail.updateMessageLabels(outsider.context, update),
    ).rejects.toMatchObject({ reason: 'MAIL_ACCOUNT_NOT_FOUND' });
    await expect(
      mail.updateMessageLabels(owner.context, {
        ...update,
        addLabelIds: [foreign.id],
      }),
    ).rejects.toMatchObject({ reason: 'MAIL_LABEL_NOT_FOUND' });
    expect((await readAnswer())?.labelIds).toEqual([existing.id]);
    vi.setSystemTime(clock + 1000);
    await mail.updateMessageLabels(owner.context, update);
    await mail.updateMessageLabels(owner.context, update);
    const labelled = await readAnswer();
    expect([...(labelled?.labelIds ?? [])].sort()).toEqual(
      [existing.id, inquiry.id].sort(),
    );
    expect(labelled).toMatchObject({
      text: originalAnswer.text,
      updatedAt: new Date(clock + 1000).toISOString(),
    });
    expect(
      (await mail.getMessage(owner.context, accountId, delivery))?.labelIds,
    ).toEqual([]);
    expect(
      (await mail.getMessage(outsider.context, foreignAccountId, unrelated))
        ?.labelIds,
    ).toEqual([]);

    const stop = await message({
      offset: -1,
      parent: original,
      text: 'Bitte kontaktieren Sie uns nicht erneut.',
    });
    expect((await confirm(stop, { kind: 'optOut' })).outcome).toMatchObject({
      state: 'recorded',
      kind: 'optOut',
    });
    expect((await act(preview)).outcome).toMatchObject({
      state: 'blocked',
      reason: 'optOut',
    });
    expect(await crm.get(owner.actor, 'companies', company.id)).toMatchObject({
      name: company.name,
      website: 'https://known.example.test',
    });
    expect(send).not.toHaveBeenCalled();
    expect(bulk).not.toHaveBeenCalled();
    expect(draft).not.toHaveBeenCalled();
    expect(fetchSite).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});
