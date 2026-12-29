import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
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
import { toText } from '../../server/providers/crm/schema.js';
import { crmToken } from '../../server/providers/crm/index.js';
import {
  crmPlansToken,
  type PlanView,
} from '../../server/providers/crm/plans/engine.js';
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
      secret: 'mail-plan-recovery-synthetic-test-secret',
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

test('R25 · reads a native draft after the CRM receipt write is interrupted, without repeating the handoff', async ({
  app,
  testApp,
  connection,
}) => {
  const { query } = connection;
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'receipt-owner@example.test',
    password: randomUUID(),
  };
  expect(
    (
      await admin.fetch('/users', {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'Idempotency-Key': Date.now() + '.' + randomUUID(),
        },
        body: JSON.stringify({
          ...credentials,
          name: 'Synthetic receipt owner',
          roleScopes: { app: ['crm-sales-representative'] },
        }),
      })
    ).status,
  ).toBe(201);
  const owner = await signIn(testApp, credentials);
  const crm = app.container.resolve(crmToken);
  const actor = crmActor(crm.authz, owner.user);
  const plans = app.container.resolve(crmPlansToken);
  const nativeMail = app.container.resolve(mailServiceToken);
  const original = await crm.save(actor, 'leads', {
    name: 'Synthetic original',
    email: 'buyer@example.test',
  });
  const mailbox = 'receipt-box@example.test';
  const context = { actorId: actor.id };
  const account = await nativeMail.connectAccount(context, {
    provider: { type: DEMO_MAIL_TYPE, name: DEMO_MAIL_NAME },
    address: mailbox,
    username: mailbox,
    password: DEMO_MAIL_SECRET,
    initialSyncReceivedAfter: new Date().toISOString(),
  });
  const [alias] = await nativeMail.listIdentities(context, account.id);
  const plan = await plans.create(
    actor,
    {
      title: 'Synthetic draft receipt',
      steps: [
        {
          op: 'mail.draft',
          params: {
            entity: 'leads',
            recordId: original.id,
            subject: 'Approved subject',
            text: 'Approved body',
            to: ['buyer@example.test'],
          },
        },
      ],
    },
    { agentId: null, agentName: null, runId: null, conversationId: null },
  );

  const db = await connection.client<{
    raw(statement: string): Promise<unknown>;
  }>();
  // The provider is entirely native. Refuse only the SQL that would store its
  // result so the application observes success from Mail before interruption.
  const table = query
    .selectFrom('crmPlanRows')
    .select('result')
    .compile()
    .sql.match(/\bfrom\s+(\S+)$/iu)?.[1];
  if (!table) throw new Error('Could not resolve the isolated receipt table.');
  await db.raw(`CREATE TRIGGER reject_draft_receipt BEFORE UPDATE OF result ON ${table}
    WHEN instr(NEW.result, 'draftId') > 0
    BEGIN SELECT RAISE(FAIL, 'synthetic receipt write interruption'); END`);
  const save = vi.spyOn(nativeMail, 'saveDraft');
  const send = vi
    .spyOn(nativeMail, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  try {
    await expect(
      plans.execute(actor, plan.id, { revision: plan.revision }),
    ).rejects.toThrow('synthetic receipt write interruption');
    expect(save).toHaveBeenCalledTimes(1);
    const draft = await save.mock.results[0]!.value;
    expect(draft).toMatchObject({
      accountId: account.id,
      draft: true,
      draftRevision: 1,
      text: 'Approved body',
    });
    const read = async (session: TestSession, refresh = false) => {
      const response = await session.fetch(
        '/plans/' + plan.id + (refresh ? '?delivery=refresh' : ''),
      );
      expect(response.status).toBe(200);
      return ((await response.json()) as { data: PlanView }).data;
    };
    await nativeMail.connectAccount(context, {
      provider: { type: DEMO_MAIL_TYPE, name: DEMO_MAIL_NAME },
      address: 'another-box@example.test',
      username: 'another-box@example.test',
      password: DEMO_MAIL_SECRET,
      initialSyncReceivedAfter: new Date().toISOString(),
    });
    const nextSession = await signIn(testApp, credentials);
    expect(nextSession.cookie).not.toBe(owner.cookie);
    const unresolved = {
      status: 'failed',
      result: { code: 'mailFailed', delivery: 'unknown' },
    };
    expect((await read(nextSession)).steps[0]).toMatchObject(unresolved);
    expect((await read(nextSession, true)).steps[0]).toMatchObject({
      status: 'done',
      result: { draftId: draft.id, draftRevision: 1 },
    });
    expect((await read(nextSession)).steps[0]).toMatchObject(unresolved);

    await query
      .updateTable('mailIdentities')
      .set({ canSend: false })
      .where('id', '=', alias.id)
      .execute();
    expect((await read(nextSession, true)).steps[0]).toMatchObject(unresolved);
    await query
      .updateTable('mailIdentities')
      .set({ canSend: true })
      .where('id', '=', alias.id)
      .execute();
    await query
      .updateTable('mailMessages')
      .set({ text: 'Another version' })
      .where('id', '=', draft.id)
      .execute();
    expect((await read(nextSession, true)).steps[0]).toMatchObject(unresolved);
    await query
      .updateTable('mailMessages')
      .set({
        text: 'Approved body',
        draftSource: JSON.stringify({ replyToMessageId: 'different-original' }),
      })
      .where('id', '=', draft.id)
      .execute();
    expect((await read(nextSession, true)).steps[0]).toMatchObject(unresolved);
    await query
      .updateTable('mailMessages')
      .set({
        draftSource: null,
        recipients: JSON.stringify({
          to: [{ address: 'other@example.test' }],
          cc: [],
          bcc: [],
        }),
      })
      .where('id', '=', draft.id)
      .execute();
    expect((await read(nextSession, true)).steps[0]).toMatchObject(unresolved);
    await query
      .updateTable('mailMessages')
      .set({
        recipients: JSON.stringify({
          to: [{ address: 'buyer@example.test' }],
          cc: [],
          bcc: [],
        }),
      })
      .where('id', '=', draft.id)
      .execute();
    // A look-alike cannot certify this handoff without the exact native key.
    await query
      .updateTable('mailMessages')
      .set({ providerMessageId: 'local-draft:another-purpose' })
      .where('id', '=', draft.id)
      .execute();
    expect((await read(nextSession, true)).steps[0]).toMatchObject(unresolved);
    await query
      .updateTable('mailMessages')
      .set({ providerMessageId: draft.providerMessageId })
      .where('id', '=', draft.id)
      .execute();
    expect((await read(nextSession, true)).steps[0]).toMatchObject({
      status: 'done',
      result: { draftId: draft.id, draftRevision: 1 },
    });

    const nativeRead = nativeMail.getMessage.bind(nativeMail);
    const interruptedRead = vi
      .spyOn(nativeMail, 'getMessage')
      .mockImplementationOnce(async (...params) => {
        const current = await nativeRead(...params);
        await query
          .updateTable('mailMessages')
          .set({ text: 'Changed during read' })
          .where('id', '=', draft.id)
          .execute();
        return current;
      });
    try {
      expect(await read(nextSession, true)).toMatchObject({
        steps: [unresolved],
      });
    } finally {
      interruptedRead.mockRestore();
    }
    await query
      .updateTable('mailMessages')
      .set({ text: 'Approved body' })
      .where('id', '=', draft.id)
      .execute();

    const baseline = await query
      .selectFrom('crmLeads')
      .select(['email', 'updatedAt'])
      .where('id', '=', toText(original.id))
      .executeTakeFirstOrThrow();
    await crm.save(
      actor,
      'leads',
      { email: 'updated@example.test' },
      toText(original.id),
    );
    expect((await read(nextSession, true)).steps[0]).toMatchObject(unresolved);
    await expect(
      plans.execute(actor, plan.id, { revision: plan.revision }),
    ).rejects.toMatchObject({ code: 'planDecided' });

    await query
      .updateTable('crmLeads')
      .set(baseline)
      .where('id', '=', toText(original.id))
      .execute();
    expect((await read(nextSession, true)).steps[0]).toMatchObject({
      status: 'done',
      result: { draftId: draft.id, draftRevision: 1 },
    });
    const rowId = plan.steps[0]!.id;
    const interruptedRow = await query
      .selectFrom('crmPlanRows')
      .select('result')
      .where('id', '=', rowId)
      .executeTakeFirstOrThrow();
    await query
      .updateTable('crmPlanRows')
      .set({
        status: 'done',
        result: JSON.stringify({ entity: 'leads', id: original.id }),
      })
      .where('id', '=', rowId)
      .execute();
    expect((await read(nextSession)).steps[0]).toMatchObject(unresolved);
    expect((await read(nextSession, true)).steps[0]).toMatchObject(unresolved);
    await query
      .updateTable('crmPlanRows')
      .set({
        status: 'failed',
        result:
          typeof interruptedRow.result === 'string'
            ? interruptedRow.result
            : JSON.stringify(interruptedRow.result),
      })
      .where('id', '=', rowId)
      .execute();
    expect((await read(nextSession, true)).steps[0]).toMatchObject({
      status: 'done',
      result: { draftId: draft.id, draftRevision: 1 },
    });
    const authz = app.container.resolve(authorizationToken);
    const assignment = await query
      .selectFrom('authorizationPermissionSetAssignments')
      .select('id')
      .where('subjectId', '=', actor.id)
      .where('permissionSetKey', '=', 'crm-sales-representative')
      .executeTakeFirstOrThrow();
    let reads = 0;
    const revokedDuringRead = vi
      .spyOn(nativeMail, 'getMessage')
      .mockImplementation(async (...params) => {
        const current = await nativeRead(...params);
        if (++reads === 2)
          await authz.permissionSets.revoke(String(assignment.id));
        return current;
      });
    try {
      expect((await read(nextSession, true)).steps[0]).toMatchObject(
        unresolved,
      );
      expect(reads).toBe(2);
    } finally {
      revokedDuringRead.mockRestore();
    }
    expect((await read(nextSession, true)).steps[0]).toMatchObject(unresolved);
    expect(
      await query
        .selectFrom('mailMessages')
        .select('id')
        .where('draft', '=', true)
        .execute(),
    ).toEqual([{ id: draft.id }]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  } finally {
    await db.raw('DROP TRIGGER reject_draft_receipt');
    save.mockRestore();
    send.mockRestore();
  }
}, 30_000);
