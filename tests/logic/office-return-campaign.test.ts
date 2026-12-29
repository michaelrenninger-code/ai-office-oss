import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import {
  campaignReturn,
  type CampaignReturnCommand,
  type CampaignReturnTarget,
} from '../../server/providers/crm/office-return-campaign.js';
import { recipientStamp } from '../../server/providers/crm/plans/mail-recipients.js';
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

test('manual campaign returns persist, fence overlapping handoffs and respect live Mail evidence', async ({
  app,
  testApp,
  connection: { query },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  async function operator(name: string) {
    const email = name + '@example.test';
    const response = await admin.fetch('/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + crypto.randomUUID(),
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        name,
        email,
        password: 'synthetic-campaign-rep-password',
        roleScopes: { app: ['crm-sales-representative'] },
      }),
    });
    expect(response.status).toBe(201);
    return (
      await query
        .selectFrom('user')
        .select('id')
        .where('email', '=', email)
        .executeTakeFirstOrThrow()
    ).id as string;
  }
  const crm = app.container.resolve(crmToken);
  const actor = crmActor(crm.authz, { id: await operator('campaign-owner') });
  const outsider = crmActor(crm.authz, {
    id: await operator('campaign-outsider'),
  });
  const mailService = app.container.resolve(mailServiceToken);
  const send = vi
    .spyOn(mailService, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  const save = vi
    .spyOn(mailService, 'saveDraft')
    .mockRejectedValue(new Error('Unexpected draft'));
  const mailbox = 'campaign-owner@example.test';
  const date = (day: number, hour = 12) =>
    new Date(Date.UTC(2027, 0, day, hour)).toISOString();
  async function mailboxFixture(address: string) {
    const id = crypto.randomUUID();
    await query
      .insertInto('mailAccounts')
      .values({
        id,
        userId: actor.id,
        providerType: 'synthetic',
        providerName: 'synthetic',
        credentialReference: 'fixture-no-credential',
        address,
        scopes: '[]',
        status: 'active',
        createdAt: date(1),
        updatedAt: date(1),
      })
      .execute();
    return { id, address };
  }
  const { id: account } = await mailboxFixture(mailbox);
  const secondMailbox = await mailboxFixture('secondary-campaign@example.test');

  async function message({
    id = crypto.randomUUID(),
    mailboxId = account,
    sender,
    to,
    at,
    original,
    replyTo,
    thread,
  }: {
    id?: string;
    mailboxId?: string;
    sender: string;
    to: string;
    at: string;
    original?: boolean;
    replyTo?: string;
    thread: string;
  }) {
    await query
      .insertInto('mailMessages')
      .values({
        id,
        accountId: mailboxId,
        providerMessageId: id,
        internetMessageId: '<' + id + '@example.test>',
        providerConversationId: thread,
        inReplyTo: replyTo ? '<' + replyTo + '@example.test>' : null,
        references: JSON.stringify(
          replyTo ? ['<' + replyTo + '@example.test>'] : [],
        ),
        sender: JSON.stringify({ address: sender }),
        recipients: JSON.stringify({ to: [{ address: to }], cc: [], bcc: [] }),
        replyTo: '[]',
        attachments: '[]',
        subject: 'Synthetic campaign mail',
        sortAt: at,
        sentAt: original ? at : null,
        receivedAt: original ? null : at,
        createdAt: at,
        updatedAt: at,
      })
      .execute();
    return id;
  }
  const firm = await crm.save(actor, 'companies', {
    name: 'Synthetic original employer',
    industry: 'technology',
  });
  const replacement = await crm.save(actor, 'companies', {
    name: 'Synthetic later employer',
    industry: 'manufacturing',
  });
  async function target(
    name: string,
    company = firm.id,
  ): Promise<CampaignReturnTarget> {
    const address = name + '@example.test';
    const contact = await crm.save(actor, 'contacts', {
      name,
      companyId: company,
      email: address,
      employed: true,
    });
    const original = await message({
      sender: mailbox,
      to: address,
      at: date(1),
      original: true,
      thread: name,
    });
    return {
      source: {
        office: 'main',
        account,
        campaign: 'Inbound follow-up',
        company,
        site: 'north',
        contact: contact.id,
        tracking: name,
        original,
      },
      step: 'manual-continuation',
      address,
      dueAt: date(2),
      gapDays: 2,
      zone: 'Europe/Berlin',
      retry: { delayHours: 24, expiresHours: 168 },
    };
  }
  const run = (
    target: CampaignReturnTarget,
    command: CampaignReturnCommand,
    at = date(5),
  ) => campaignReturn(crm, actor, target, command, () => Date.parse(at));
  const preview = (target: CampaignReturnTarget, at?: string) =>
    run(target, { type: 'preview' }, at);
  async function approval(target: CampaignReturnTarget, at?: string) {
    const view = await preview(target, at);
    expect(view.state).toBe('ready');
    if (view.state !== 'ready') throw new Error('Expected campaign approval');
    return view.approval;
  }
  const reply = (
    target: CampaignReturnTarget,
    sender = target.address,
    at = date(3),
  ) =>
    message({
      sender,
      to: mailbox,
      at,
      replyTo: target.source.original,
      thread: target.source.tracking,
    });
  const eraseLocalMail = (id: string) =>
    query
      .deleteFrom('mailMessages')
      .where('accountId', '=', account)
      .where('id', '=', id)
      .execute();
  const otherCampaign = (target: CampaignReturnTarget) => ({
    ...target,
    source: { ...target.source, campaign: 'Parallel campaign' },
  });

  async function parallelOriginal(
    current: CampaignReturnTarget,
    at = date(2),
    other = { id: account, address: mailbox },
  ) {
    const parallel = otherCampaign(current);
    parallel.source.account = other.id;
    parallel.source.tracking += '-parallel';
    parallel.source.original = await message({
      mailboxId: other.id,
      sender: other.address,
      to: parallel.address,
      at,
      original: true,
      thread: parallel.source.tracking,
    });
    return parallel;
  }

  try {
    const late = await target('late-reply');
    const before = await approval(late);
    await message({
      sender: late.address,
      to: mailbox,
      at: date(4),
      thread: 'unrelated',
    });
    expect(await approval(late)).toBe(before);
    const lateId = await reply(late, late.address, date(5, 11));
    const handoff = { type: 'handoff' as const, approval: before };
    expect(await run(late, handoff)).toMatchObject({
      state: 'review',
      reason: 'unclassifiedReply',
    });
    await expect(
      campaignReturn(
        crm,
        outsider,
        late,
        {
          type: 'feedback',
          messageId: lateId,
          response: { kind: 'optOut' },
        },
        () => Date.parse(date(5)),
      ),
    ).rejects.toMatchObject({ status: expect.toBeOneOf([403, 404]) });
    const personal = {
      type: 'feedback' as const,
      messageId: lateId,
      response: { kind: 'personalReply' as const },
    };
    expect(await run(late, personal)).toMatchObject({
      state: 'recorded',
      replayed: false,
    });
    expect(await run(late, personal)).toMatchObject({
      state: 'recorded',
      replayed: true,
    });
    await eraseLocalMail(lateId);
    expect(await preview(late)).toMatchObject({
      state: 'paused',
      reason: 'personalReply',
    });

    const contested = await target('reply-in-parallel-campaign');
    const sibling = await parallelOriginal(contested, date(1, 10));
    const stale = await approval(contested);
    const siblingApproval = await approval(sibling);
    const siblingReply = await reply(sibling, sibling.address, date(5, 11));
    const contestedHandoff = { type: 'handoff' as const, approval: stale };
    expect(await run(contested, contestedHandoff)).toMatchObject({
      state: 'review',
      reason: 'unclassifiedReply',
    });
    expect(
      await run(sibling, { type: 'handoff', approval: siblingApproval }),
    ).toMatchObject({ state: 'review', reason: 'unclassifiedReply' });
    await run(sibling, {
      type: 'feedback',
      messageId: siblingReply,
      response: { kind: 'personalReply' },
    });
    await eraseLocalMail(siblingReply);
    expect(await run(contested, contestedHandoff)).toMatchObject({
      state: 'paused',
      reason: 'personalReply',
    });

    const outreach = await target('cross-campaign-contact-gap');
    const outreachApproval = await approval(outreach);
    await parallelOriginal(outreach, date(6));
    expect(
      await run(
        outreach,
        { type: 'handoff', approval: outreachApproval },
        date(7),
      ),
    ).toMatchObject({ state: 'wait', until: date(8) });
    await expect(
      run(outreach, { type: 'handoff', approval: outreachApproval }, date(8)),
    ).rejects.toMatchObject({ status: 409 });

    const optedOut = await target('opted-out');
    const optOutParallel = await parallelOriginal(optedOut);
    const optOutPreview = await approval(optOutParallel);
    const optedOutProof = await reply(optedOut);
    const optOut = {
      type: 'feedback' as const,
      messageId: optedOutProof,
      response: { kind: 'optOut' as const },
    };
    // Persisted suppression applies across campaigns and to the actual Plan check.
    await run(optedOut, { ...optOut, response: { kind: 'personalReply' } });
    expect(await run(optedOut, optOut)).toMatchObject({
      state: 'recorded',
      replayed: false,
    });
    expect(await run(optedOut, optOut)).toMatchObject({
      state: 'recorded',
      replayed: true,
    });
    await eraseLocalMail(optedOutProof);
    expect(await preview(otherCampaign(optedOut))).toMatchObject({
      state: 'blocked',
      reason: 'optOut',
    });
    expect(
      await run(optOutParallel, { type: 'handoff', approval: optOutPreview }),
    ).toMatchObject({ state: 'blocked', reason: 'optOut' });
    const movedAddress = 'opted-out-new@example.test';
    await crm.save(
      actor,
      'contacts',
      { email: movedAddress },
      optedOut.source.contact,
    );
    await expect(
      recipientStamp(crm, actor, query, { to: [movedAddress], cc: [] }),
    ).rejects.toMatchObject({ code: 'forbidden' });

    const duplicateOptOut = await crm.save(actor, 'contacts', {
      companyId: replacement.id,
      name: 'Duplicate opt-out address',
      email: optedOut.address,
      employed: true,
    });
    await expect(
      recipientStamp(
        crm,
        actor,
        query,
        { to: [optedOut.address], cc: [] },
        { entity: 'contacts', id: duplicateOptOut.id },
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });

    const spaced = await target('recent-other-outreach');
    const secondary = crypto.randomUUID();
    const secondaryAddress = 'temporary-second-account@example.test';
    await query
      .insertInto('mailAccounts')
      .values({
        id: secondary,
        userId: actor.id,
        providerType: 'synthetic',
        providerName: 'synthetic',
        credentialReference: 'fixture-no-credential',
        address: secondaryAddress,
        scopes: '[]',
        status: 'active',
        createdAt: date(1),
        updatedAt: date(1),
      })
      .execute();
    const newer = await message({
      sender: secondaryAddress,
      to: spaced.address,
      at: date(4),
      mailboxId: secondary,
      original: true,
      thread: 'second-original-after-proposal',
    });
    await query
      .insertInto('mailMessageParticipants')
      .values({
        accountId: secondary,
        messageId: newer,
        address: spaced.address,
        role: 'to',
        domain: 'example.test',
      })
      .execute();
    expect(await preview(spaced)).toMatchObject({
      state: 'wait',
      until: date(6),
    });

    const hiddenCopy = await target('blind-copy-contact-gap');
    const beforeCopy = await approval(hiddenCopy);
    const copied = await message({
      sender: secondaryAddress,
      to: 'direct-recipient@example.test',
      at: date(5, 10),
      mailboxId: secondary,
      original: true,
      thread: 'parallel-mail-with-blind-copy',
    });
    await query
      .updateTable('mailMessages')
      .set({
        recipients: JSON.stringify({
          to: [{ address: 'direct-recipient@example.test' }],
          cc: [],
          bcc: [{ address: hiddenCopy.address }],
        }),
      })
      .where('id', '=', copied)
      .execute();
    expect(
      await run(hiddenCopy, { type: 'handoff', approval: beforeCopy }),
    ).toMatchObject({ state: 'wait', until: date(7, 10) });

    const returning = await target('returning');
    const parallel = {
      ...(await parallelOriginal(returning, date(2), secondMailbox)),
      zone: 'Asia/Tokyo',
    };
    const beforeAway = await approval(parallel);
    const awayProof = await reply(returning);
    expect(
      await run(returning, {
        type: 'feedback',
        messageId: awayProof,
        response: { kind: 'away', returnOn: '2027-01-08' },
      }),
    ).toMatchObject({ state: 'recorded', kind: 'away' });
    expect(await preview(returning)).toMatchObject({
      state: 'wait',
      until: '2027-01-07T23:00:00.000Z',
    });
    await eraseLocalMail(awayProof);
    expect(await preview(returning)).toMatchObject({
      state: 'wait',
      until: '2027-01-07T23:00:00.000Z',
    });
    const duplicateAway = await crm.save(actor, 'contacts', {
      companyId: firm.id,
      name: 'Duplicate away recipient',
      email: returning.address,
      employed: true,
    });
    expect(
      await preview({
        ...returning,
        source: {
          ...returning.source,
          campaign: 'Separate campaign',
          contact: duplicateAway.id,
        },
      }),
    ).toMatchObject({ state: 'wait', until: '2027-01-07T23:00:00.000Z' });
    expect(await preview(parallel)).toMatchObject({
      state: 'wait',
      until: '2027-01-07T23:00:00.000Z',
    });
    const priorHandoff = { type: 'handoff' as const, approval: beforeAway };
    expect(await run(parallel, priorHandoff)).toMatchObject({
      state: 'wait',
      until: '2027-01-07T23:00:00.000Z',
    });
    const dateOfReturn = date(8);
    await expect(
      run(parallel, priorHandoff, dateOfReturn),
    ).rejects.toMatchObject({
      status: 409,
    });
    const [mainApproval, parallelApproval] = [
      await approval(returning, dateOfReturn),
      await approval(parallel, dateOfReturn),
    ];
    const attempts = await Promise.all([
      run(returning, { type: 'handoff', approval: mainApproval }, dateOfReturn),
      run(
        parallel,
        { type: 'handoff', approval: parallelApproval },
        dateOfReturn,
      ),
    ]);
    expect(attempts.map(({ state }) => state).sort()).toEqual([
      'prepared',
      'wait',
    ]);
    const winner = attempts[0].state === 'prepared' ? returning : parallel;
    const winnerApproval =
      attempts[0].state === 'prepared' ? mainApproval : parallelApproval;
    expect(
      await run(
        winner,
        { type: 'handoff', approval: winnerApproval },
        dateOfReturn,
      ),
    ).toEqual({ state: 'prepared', replayed: true, receipt: winnerApproval });

    await eraseLocalMail(winner.source.original);
    expect(await run(winner, { type: 'receipt' }, dateOfReturn)).toMatchObject({
      state: 'prepared',
      receipt: winnerApproval,
      receiptAt: dateOfReturn,
    });

    const moving = await target('employer-change');
    const movingParallel = await parallelOriginal(moving);
    const old = await approval(movingParallel);
    const notice = await reply(moving);
    await run(moving, {
      type: 'feedback',
      messageId: notice,
      response: { kind: 'employerChange' },
    });
    await eraseLocalMail(notice);
    const oldHandoff = { type: 'handoff' as const, approval: old };
    expect(await run(movingParallel, oldHandoff)).toMatchObject({
      state: 'review',
      reason: 'employerChange',
    });
    await crm.save(
      actor,
      'contacts',
      { companyId: replacement.id },
      moving.source.contact,
    );
    expect(await run(movingParallel, oldHandoff)).toMatchObject({
      state: 'review',
      reason: 'relationshipChanged',
    });

    const oldAddressProof = await reply(moving);
    const selection = { guard: async () => 'stopped' as const };
    const stop = await campaignReturn(
      crm,
      actor,
      moving,
      {
        type: 'feedback',
        messageId: oldAddressProof,
        response: { kind: 'optOut' },
      },
      () => Date.parse(date(5)),
      selection,
    );
    expect(stop).toMatchObject({ state: 'recorded', kind: 'optOut' });
    await expect(
      recipientStamp(crm, actor, query, { to: [moving.address], cc: [] }),
    ).rejects.toMatchObject({ code: 'forbidden' });

    const temporary = await target('temporary-failure');
    const tempId = await reply(temporary, 'postmaster@example.test');
    await run(temporary, {
      type: 'feedback',
      messageId: tempId,
      response: { kind: 'temporaryFailure' },
    });
    expect(await preview(temporary, date(3, 13))).toMatchObject({
      state: 'wait',
      until: date(4),
    });
    expect(await preview(temporary, date(10))).toMatchObject({
      state: 'blocked',
      reason: 'retryExpired',
    });
    const retryApproval = await approval(temporary);
    expect(
      await run(temporary, { type: 'handoff', approval: retryApproval }),
    ).toMatchObject({ state: 'prepared' });
    expect(
      await preview({ ...temporary, step: 'duplicate-retry' }, date(8)),
    ).toMatchObject({ state: 'blocked', reason: 'retryExhausted' });

    const duplicateTemporary = await crm.save(actor, 'contacts', {
      companyId: firm.id,
      name: 'Duplicate transient failure',
      email: temporary.address,
      employed: true,
    });
    const parallelRetry = {
      ...temporary,
      source: {
        ...temporary.source,
        campaign: 'Parallel retry',
        contact: duplicateTemporary.id,
      },
    };
    await run(parallelRetry, {
      type: 'feedback',
      messageId: tempId,
      response: { kind: 'temporaryFailure' },
    });
    expect(await preview(parallelRetry, date(8))).toMatchObject({
      state: 'blocked',
      reason: 'retryExhausted',
    });

    const delivered = await target('delivered-after-delay');
    const delayed = await reply(delivered, 'postmaster@example.test');
    await run(delivered, {
      type: 'feedback',
      messageId: delayed,
      response: { kind: 'temporaryFailure' },
    });
    const deliveredProof = await reply(
      delivered,
      'postmaster@example.test',
      date(4),
    );
    await run(delivered, {
      type: 'feedback',
      messageId: deliveredProof,
      response: { kind: 'delivered' },
    });
    expect(await preview(delivered)).toMatchObject({
      state: 'blocked',
      reason: 'retryAlreadyDelivered',
    });

    const permanent = await target('permanent-failure');
    const permanentId = await reply(permanent, 'postmaster@example.test');
    await run(permanent, {
      type: 'feedback',
      messageId: permanentId,
      response: { kind: 'permanentFailure' },
    });
    await crm.save(
      actor,
      'contacts',
      { email: 'corrected-permanent@example.test' },
      permanent.source.contact,
    );
    const replacementPerson = await crm.save(actor, 'contacts', {
      companyId: replacement.id,
      name: 'Different synthetic person',
      email: permanent.address,
      employed: true,
    });
    await expect(
      recipientStamp(
        crm,
        actor,
        query,
        { to: [permanent.address], cc: [] },
        { entity: 'contacts', id: replacementPerson.id },
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });

    for (const [kind, next] of [
      ['delivered', { state: 'ready' }],
      ['personalReply', { state: 'paused', reason: 'personalReply' }],
      ['interest', { state: 'paused', reason: 'personalReply' }],
      ['inquiry', { state: 'paused', reason: 'personalReply' }],
    ] as const) {
      const observed = await target('separate-' + kind);
      const proof = await reply(
        observed,
        kind === 'delivered' ? 'postmaster@example.test' : observed.address,
      );
      const feedback = {
        type: 'feedback',
        messageId: proof,
        response: { kind },
      } as const;
      expect(await run(observed, feedback)).toEqual({
        state: 'recorded',
        kind,
        replayed: false,
      });
      expect(await run(observed, feedback)).toEqual({
        state: 'recorded',
        kind,
        replayed: true,
      });
      expect(await preview(observed)).toMatchObject(next);
    }
    expect(
      await query
        .selectFrom('officeEditorLedger')
        .select('kind')
        .where('kind', '=', 'handoff')
        .execute(),
    ).toHaveLength(2);
    expect(
      await query.selectFrom('mailSubmissions').select('id').execute(),
    ).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  } finally {
    send.mockRestore();
    save.mockRestore();
  }
}, 60_000);
