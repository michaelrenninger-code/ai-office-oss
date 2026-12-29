import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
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
import type { PlanView } from '../../server/providers/crm/plans/engine.js';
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
      secret: 'mail-plan-native-source-test-secret',
      trustedOrigins: [origin],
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

function post(session: TestSession, path: string, value: unknown) {
  return session.fetch(path, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify(value),
  });
}

async function view(response: Response, status: number) {
  const body = (await response.json()) as { data: PlanView };
  expect({ status: response.status, body }).toMatchObject({ status });
  return body.data;
}

test('R29 API · saves and rereads native reply and forward drafts bound to the approved version of the original', async ({
  app,
  testApp,
  connection,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'native-source-reader@example.test',
    password: randomUUID(),
  };
  expect(
    (
      await post(admin, '/users', {
        ...credentials,
        name: 'Synthetic operator',
        roleScopes: { app: ['crm-sales-representative'] },
      })
    ).status,
  ).toBe(201);
  const operator = await signIn(testApp, credentials);
  const crm = app.container.resolve(crmToken);
  const actor = crmActor(crm.authz, operator.user);
  const mail = app.container.resolve(mailServiceToken);
  const context = { actorId: actor.id };
  const address = 'operator@example.test';
  const peer = 'buyer@example.test';
  const lead = await crm.save(actor, 'leads', {
    name: 'Synthetic buyer',
    email: peer,
  });
  const box = (value: string) =>
    mail.connectAccount(context, {
      provider: { type: DEMO_MAIL_TYPE, name: DEMO_MAIL_NAME },
      address: value,
      username: value,
      password: DEMO_MAIL_SECRET,
      initialSyncReceivedAfter: new Date().toISOString(),
    });
  const account = await box(address);
  const secondBox = await box('second@example.test');
  const [alias] = await mail.listIdentities(context, account.id);
  const [secondAlias] = await mail.listIdentities(context, secondBox.id);
  const { query } = connection;
  const sourceId = randomUUID();
  const internetId = '<original@example.test>';
  const parentId = '<earlier@example.test>';
  const initial = new Date().toISOString();
  await query
    .insertInto('mailMessages')
    .values({
      id: sourceId,
      accountId: account.id,
      providerMessageId: 'native-original',
      internetMessageId: internetId,
      sender: JSON.stringify({ address: peer }),
      recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
      subject: 'Original subject',
      text: 'Original text',
      replyTo: '[]',
      attachments: '[]',
      references: JSON.stringify([parentId]),
      sortAt: initial,
      createdAt: initial,
      updatedAt: initial,
    })
    .execute();

  const payload = (
    kind: 'reply' | 'forward',
    params: object = {},
    op = 'mail.draft',
  ) => ({
    title: 'Synthetic ' + kind,
    steps: [
      {
        op,
        params: {
          accountId: account.id,
          identityId: alias.id,
          entity: 'leads',
          recordId: lead.id,
          subject: 'Approved ' + kind,
          text: 'Approved plain text',
          to: [peer],
          source: { kind, messageId: sourceId },
          ...params,
        },
      },
    ],
  });
  expect(
    (await post(operator, '/plans', payload('reply', {}, 'mail.send'))).status,
  ).toBe(400);
  expect(
    (
      await post(
        operator,
        '/plans',
        payload('reply', {
          accountId: secondBox.id,
          identityId: secondAlias.id,
        }),
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await post(
        operator,
        '/plans',
        payload('reply', { to: ['different@example.test'] }),
      )
    ).status,
  ).toBe(400);

  const nativeSave = mail.saveDraft.bind(mail);
  const save = vi.spyOn(mail, 'saveDraft');
  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  try {
    const reply = await view(
      await post(operator, '/plans', payload('reply')),
      201,
    );
    expect(reply.steps[0]?.check?.mail?.source).toMatchObject({
      kind: 'reply',
      messageId: sourceId,
      subject: 'Original subject',
    });
    // Mail commits first; this caller loses the response and cannot record
    // the acknowledgement. Reopening must only look at the saved draft.
    save.mockImplementationOnce(async (...params) => {
      await nativeSave(...params);
      throw new Error('Synthetic native draft response loss');
    });
    const run = (plan: PlanView) =>
      post(operator, '/plans/' + plan.id + '/execute', {
        revision: plan.revision,
      });
    expect((await view(await run(reply), 200)).steps[0]).toMatchObject({
      status: 'failed',
      result: { code: 'mailFailed', delivery: 'unknown' },
    });
    const reopened = await signIn(testApp, credentials);
    const reread = () =>
      reopened
        .fetch('/plans/' + reply.id + '?draft=refresh')
        .then((response) => view(response, 200));
    const replyProof = (await reread()).steps[0];
    const draftId = String(replyProof?.result?.draftId);
    expect(replyProof).toMatchObject({
      status: 'done',
      result: { draftRevision: 1 },
    });
    expect(await mail.getMessage(context, account.id, draftId)).toMatchObject({
      draft: true,
      draftSource: { replyToMessageId: sourceId },
      inReplyTo: internetId,
      references: [parentId, internetId],
      text: 'Approved plain text',
    });

    const forwardBeforeChange = await view(
      await post(operator, '/plans', payload('forward')),
      201,
    );
    await query
      .updateTable('mailMessages')
      .set({ text: 'Updated original' })
      .where('id', '=', sourceId)
      .execute();
    expect((await reread()).steps[0]).toMatchObject({
      status: 'failed',
      result: { delivery: 'unknown' },
    });
    expect((await view(await run(forwardBeforeChange), 200)).status).toBe(
      'failed',
    );
    expect(save).toHaveBeenCalledTimes(1);

    const forward = await view(
      await post(operator, '/plans', payload('forward')),
      201,
    );
    save.mockImplementationOnce(async (...params) => {
      await nativeSave(...params);
      throw new Error('Synthetic native draft response loss');
    });
    const waiting = await view(await run(forward), 200);
    expect(waiting.steps[0]).toMatchObject({
      status: 'failed',
      result: { delivery: 'unknown' },
    });
    const saved = await view(
      await reopened.fetch('/plans/' + forward.id + '?draft=refresh'),
      200,
    );
    expect(saved.steps[0]).toMatchObject({
      status: 'done',
      result: { draftId: expect.any(String) },
    });
    expect(
      await mail.getMessage(
        context,
        account.id,
        String(saved.steps[0]?.result?.draftId),
      ),
    ).toMatchObject({
      draft: true,
      draftSource: { forwardOfMessageId: sourceId },
      references: [],
      text: 'Approved plain text',
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
  } finally {
    save.mockRestore();
    send.mockRestore();
  }
}, 30_000);

test('A5 mailbox entry binds the opened source and replays one personal plan before draft confirmation', async ({
  app,
  testApp,
  connection,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'mailbox-entry@example.test',
    password: randomUUID(),
  };
  expect(
    (
      await post(admin, '/users', {
        ...credentials,
        name: 'Mailbox reader',
        roleScopes: { app: ['crm-sales-representative'] },
      })
    ).status,
  ).toBe(201);
  const reader = await signIn(testApp, credentials);
  const mail = app.container.resolve(mailServiceToken);
  const context = { actorId: reader.user.id };
  const address = 'mailbox-proposer@example.test';
  const peer = 'mailbox-buyer@example.test';
  const crm = app.container.resolve(crmToken);
  await crm.save(crmActor(crm.authz, reader.user), 'leads', {
    name: 'Synthetic buyer',
    email: peer,
  });
  const account = await mail.connectAccount(context, {
    provider: { type: DEMO_MAIL_TYPE, name: DEMO_MAIL_NAME },
    address,
    username: address,
    password: DEMO_MAIL_SECRET,
    initialSyncReceivedAfter: new Date().toISOString(),
  });
  const [alias] = await mail.listIdentities(context, account.id);
  const messageId = randomUUID();
  const now = new Date().toISOString();
  await connection.query
    .insertInto('mailMessages')
    .values({
      id: messageId,
      accountId: account.id,
      providerMessageId: 'entry-original',
      internetMessageId: '<entry-original@example.test>',
      sender: JSON.stringify({ address: peer }),
      recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
      subject: 'Order',
      text: 'Original order details',
      references: '[]',
      attachments: JSON.stringify([
        {
          id: 'excluded-attachment',
          providerAttachmentId: 'original-attachment',
          fileName: 'order.pdf',
          contentType: 'application/pdf',
          size: 12,
          inline: false,
        },
      ]),
      replyTo: '[]',
      sortAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .execute();

  const target = { accountId: account.id, messageId, kind: 'reply' };
  expect((await post(admin, '/plans/mailDraftPreview', target)).status).toBe(
    404,
  );
  const current = await mail.getMessage(context, account.id, messageId);
  const preview = await post(reader, '/plans/mailDraftPreview', {
    ...target,
    updatedAt: current?.updatedAt,
  });
  expect(preview.status).toBe(200);
  const { data: source } = (await preview.json()) as {
    data: { stamp: string };
  };
  expect(source).toMatchObject({
    replyRecipients: [peer],
    identities: [{ id: alias.id, address }],
    attachmentCount: 1,
    lastPlan: null,
  });
  const input = {
    ...target,
    stamp: source.stamp,
    identityId: alias.id,
    from: address,
    subject: 'Re: Order',
    text: 'Thanks for your order.',
  };
  const key = Date.now() + '.' + randomUUID();
  const create = (session: TestSession, body = input) =>
    session.fetch('/plans/mailDraft', {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    });
  expect(
    (
      await post(reader, '/plans/mailDraft', {
        ...input,
        identityId: randomUUID(),
      })
    ).status,
  ).toBe(400);
  expect(
    (await post(reader, '/plans/mailDraft', { ...input, to: [peer] })).status,
  ).toBe(400);
  const responses = await Promise.all([create(reader), create(reader)]);
  const first = await view(
    responses.find((response) => response.status === 201)!,
    201,
  );
  const replay = await view(
    responses.find((response) => response.status === 200)!,
    200,
  );
  expect(replay.id).toBe(first.id);
  const reopened = await post(reader, '/plans/mailDraftPreview', target);
  expect(reopened.status).toBe(200);
  expect(await reopened.json()).toMatchObject({
    data: { lastPlan: { id: first.id, status: 'pending' } },
  });
  const list = await reader.fetch('/plans');
  expect(await list.json()).toMatchObject({ data: [] });

  expect(first.steps[0]).toMatchObject({
    op: 'mail.draft',
    check: { mail: { from: address, to: [peer], source: { messageId } } },
  });
  expect(
    (await create(reader, { ...input, text: 'Changed submission' })).status,
  ).toBe(409);
  expect((await create(await signIn(testApp, credentials))).status).toBe(409);
  const messages = () =>
    connection.query
      .selectFrom('mailMessages')
      .selectAll()
      .where('accountId', '=', account.id)
      .execute();
  expect(await messages()).toHaveLength(1);
  const done = await view(
    await post(reader, `/plans/${first.id}/execute`, {
      revision: first.revision,
    }),
    200,
  );
  expect(done.steps[0].status).toBe('done');
  expect(await messages()).toHaveLength(2);
  expect((await view(await create(reader), 200)).status).toBe('executed');
  expect(await messages()).toHaveLength(2);
  const forward = { ...target, kind: 'forward' };
  const forwardPreview = await post(reader, '/plans/mailDraftPreview', forward);
  expect(forwardPreview.status).toBe(200);
  const { data: forwardSource } = (await forwardPreview.json()) as {
    data: { stamp: string };
  };
  const forwardInput = {
    ...input,
    ...forward,
    to: [peer],
    stamp: forwardSource.stamp,
    subject: 'Fwd: Order',
    text: 'Please review.',
  };
  const forwardPlan = await view(
    await post(reader, '/plans/mailDraft', forwardInput),
    201,
  );
  expect(forwardPlan.steps[0]).toMatchObject({
    params: { excludedOriginalAttachments: 1 },
    check: {
      mail: {
        text: 'Please review.\n\n> Original order details',
        source: { kind: 'forward' },
      },
    },
  });
  const forwardDone = await view(
    await post(reader, `/plans/${forwardPlan.id}/execute`, {
      revision: forwardPlan.revision,
    }),
    200,
  );
  const forwardDraft = await mail.getMessage(
    context,
    account.id,
    String(forwardDone.steps[0].result?.draftId),
  );
  expect(forwardDraft).toMatchObject({
    draft: true,
    draftSource: { forwardOfMessageId: messageId },
    attachments: [],
  });
  expect(await messages()).toHaveLength(3);

  const stalePlan = await view(
    await post(reader, '/plans/mailDraft', forwardInput),
    201,
  );
  await connection.query
    .updateTable('mailMessages')
    .set({ text: 'Correction' })
    .where('id', '=', messageId)
    .execute();
  expect((await post(reader, '/plans/mailDraft', input)).status).toBe(409);
  const stale = await view(
    await post(reader, `/plans/${stalePlan.id}/execute`, {
      revision: stalePlan.revision,
    }),
    200,
  );
  expect(stale.status).toBe('failed');
  expect(await messages()).toHaveLength(3);
  expect(
    await connection.query
      .selectFrom('mailSubmissions')
      .selectAll()
      .where('accountId', '=', account.id)
      .execute(),
  ).toHaveLength(0);
});
