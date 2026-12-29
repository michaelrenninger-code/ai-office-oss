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
      secret: 'synthetic-mail-attachment-revision-test-secret',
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

async function data<T>(response: Response, status: number): Promise<T> {
  const body = (await response.json()) as { data: T };
  expect({ status: response.status, body }).toMatchObject({ status });
  return body.data;
}

test('A5 W3.1 · same-count attachment replacement and recipient withdrawal block the personal forward plan', async ({
  app,
  testApp,
  connection: { query },
}) => {
  const credentials = {
    email: 'forward-operator@example.test',
    password: randomUUID(),
  };
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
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
  const recipient = 'approved-recipient@example.test';
  const lead = await crm.save(actor, 'leads', {
    name: 'Synthetic recipient',
    email: recipient,
  });
  const mail = app.container.resolve(mailServiceToken);
  const context = { actorId: actor.id };
  const from = 'operator@example.test';
  const account = await mail.connectAccount(context, {
    provider: { type: DEMO_MAIL_TYPE, name: DEMO_MAIL_NAME },
    address: from,
    username: from,
    password: DEMO_MAIL_SECRET,
    initialSyncReceivedAfter: new Date().toISOString(),
  });
  const [identity] = await mail.listIdentities(context, account.id);
  const messageId = randomUUID();
  const now = new Date().toISOString();
  const attachments = (providerAttachmentId: string) =>
    JSON.stringify([
      {
        providerAttachmentId,
        fileName: 'order.pdf',
        contentType: 'application/pdf',
        size: 12,
        inline: false,
      },
    ]);
  // Modify only the provider attachment reference in the synthetic source.
  await query
    .insertInto('mailMessages')
    .values({
      id: messageId,
      accountId: account.id,
      providerMessageId: 'original',
      sender: JSON.stringify({ address: 'original-sender@example.test' }),
      recipients: JSON.stringify({ to: [{ address: from }], cc: [], bcc: [] }),
      subject: 'Order',
      text: 'Original order details',
      references: '[]',
      attachments: attachments('version-1'),
      replyTo: '[]',
      sortAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  const replace = (version: string) =>
    query
      .updateTable('mailMessages')
      .set({ attachments: attachments(version) })
      .where('id', '=', messageId)
      .execute();
  const target = { accountId: account.id, messageId, kind: 'forward' };
  const preview = () =>
    post(operator, '/plans/mailDraftPreview', target).then((response) =>
      data<{ stamp: string; attachmentCount: number }>(response, 200),
    );
  const create = (stamp: string) =>
    post(operator, '/plans/mailDraft', {
      ...target,
      stamp,
      identityId: identity.id,
      from,
      subject: 'Fwd: Order',
      text: 'Please review.',
      to: [recipient],
    });
  const execute = (plan: PlanView) =>
    post(operator, '/plans/' + plan.id + '/execute', {
      revision: plan.revision,
    }).then((response) => data<PlanView>(response, 200));

  const earlier = await preview();
  await replace('version-2');
  const current = await preview();
  expect(earlier.attachmentCount).toBe(1);
  expect(current.attachmentCount).toBe(1);
  expect(current.stamp).not.toBe(earlier.stamp);
  expect((await create(earlier.stamp)).status).toBe(409);

  const nativeSave = mail.saveDraft.bind(mail);
  const save = vi.spyOn(mail, 'saveDraft');
  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  try {
    const stale = await data<PlanView>(await create(current.stamp), 201);
    await replace('version-3');
    expect((await execute(stale)).status).toBe('failed');
    expect(save).not.toHaveBeenCalled();

    const latestStamp = (await preview()).stamp;
    const interrupted = await data<PlanView>(await create(latestStamp), 201);
    let nativeDraftId = '';
    save.mockImplementationOnce(async (...params) => {
      nativeDraftId = (await nativeSave(...params)).id;
      throw new Error('Synthetic loss of the native draft acknowledgement');
    });
    const unresolved = {
      status: 'failed',
      result: { code: 'mailFailed', delivery: 'unknown' },
    };
    expect((await execute(interrupted)).steps[0]).toMatchObject(unresolved);
    expect(
      await mail.getMessage(context, account.id, nativeDraftId),
    ).toMatchObject({
      draft: true,
      draftSource: { forwardOfMessageId: messageId },
      attachments: [],
    });

    const reopened = await signIn(testApp, credentials);
    const readback = () =>
      reopened
        .fetch('/plans/' + interrupted.id + '?draft=refresh')
        .then((response) => data<PlanView>(response, 200));
    await replace('version-4');
    expect((await readback()).steps[0]).toMatchObject(unresolved);

    await replace('version-3');
    expect((await readback()).steps[0]).toMatchObject({
      status: 'done',
      result: { draftId: nativeDraftId, draftRevision: 1 },
    });
    const pending = await data<PlanView>(await create(latestStamp), 201);
    await crm.save(
      actor,
      'leads',
      { email: 'withdrawn@example.test' },
      String(lead.id),
    );
    expect((await execute(pending)).status).toBe('failed');
    expect((await readback()).steps[0]).toMatchObject(unresolved);
    expect(save).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  } finally {
    send.mockRestore();
    save.mockRestore();
  }
}, 30_000);
