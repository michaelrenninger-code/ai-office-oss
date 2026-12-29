import { expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { officeRequestId } from '../../server/providers/crm/office-b-runtime.js';
import {
  inspectOfficeTarget,
  prepareOfficeTarget,
  type OfficeTargetInput,
} from '../../server/providers/crm/office-b-targets.js';
import { fixture } from './helpers/office-b-fixture.js';
import {
  installOutbox,
  outboxAdapter,
  storeSendOrder,
  type MailAction,
} from './office-b8-outbox-adapter.js';

type Fixture = Awaited<ReturnType<typeof fixture>>;

function setup(f: Fixture, kind: MailAction['kind']) {
  const { remote, run } = f;
  run.effect.actionId = kind;
  run.effect.targetId = 'test-outbox';
  f.grant.run = structuredClone(run);
  const scope = {
    mandateId: run.binding.mandateId,
    profileId: run.binding.profileId,
    accountId: run.event.accountId,
  };
  const threadId = 'approved-thread';
  const action = {
    messageId: run.event.eventId,
    threadId,
    sendOrderId: 'approved-send-order',
    recipientIds: kind === 'forward' ? ['service', 'dispatch'] : ['requester'],
    ...(kind === 'forward' ? { kind, purpose: 'Serviceübergabe' } : { kind }),
  } satisfies MailAction;
  const basis = {
    kind: kind === 'forward' ? 'approvedRecipients' : 'threadAndSendOrder',
    referenceId: 'approved-decision',
  };
  const request = {
    run,
    sourceVersion: 'v1',
    targetVersion: 'dep1',
    basis,
    action,
  } satisfies OfficeTargetInput;
  installOutbox(remote);
  remote
    .prepare('insert into source_mail values (?, ?, ?, ?, ?, ?)')
    .run(
      scope.mandateId,
      scope.profileId,
      scope.accountId,
      action.messageId,
      threadId,
      request.sourceVersion,
    );
  function approveOrder(order = action, orderScope = scope) {
    storeSendOrder(remote, orderScope, order, {
      targetVersion: request.targetVersion,
      basisKind: basis.kind,
      basisReference: basis.referenceId,
    });
  }
  const prepared = prepareOfficeTarget(request);
  if (prepared.status !== 'ready')
    throw new Error(`Invalid fixture: ${prepared.reason}`);
  const { plan } = prepared;
  f.grant.approvedRequestId = officeRequestId(plan);
  return { request, plan, approveOrder, scope };
}

function outboxRows(db: DatabaseSync) {
  return db.prepare('select * from outbox').all();
}

it.each(['forward', 'reply'] as const)(
  'B-03 %s reads the exact durable target after lost acknowledgement and restart',
  async (kind) => {
    await using f = await fixture();
    const flow = setup(f, kind);
    flow.approveOrder();
    const faults = {
      readUnavailable: false,
      afterSubmit() {
        faults.readUnavailable = true;
        throw new Error('Synthetic transport response lost after commit');
      },
    };
    const first = outboxAdapter(f.remote, faults);
    const submit = vi.spyOn(first, 'submit');
    expect(await f.step('click').deliver(flow.request, first)).toEqual({
      status: 'uncertain',
      attempt: 1,
      receipt: undefined,
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect((await f.state())?.receipts).toEqual([]);

    const [saved] = outboxRows(f.remote);
    expect(saved).toMatchObject({
      effect_key: flow.plan.effectKey,
      mandate_id: flow.scope.mandateId,
      profile_id: flow.scope.profileId,
      account_id: flow.scope.accountId,
      target_id: 'test-outbox',
      target_version: 'dep1',
      action: JSON.stringify(flow.request.action),
    });
    const targetFile = f.remote
      .prepare('pragma database_list')
      .all()
      .find((entry) => entry.name === 'main')?.file;
    expect(targetFile).toEqual(expect.any(String));

    await f.restart();
    // Start the reader with a new connection and adapter, without transport state.
    using restarted = new DatabaseSync(String(targetFile));
    const second = outboxAdapter(restarted);
    const replay = vi.spyOn(second, 'submit');
    const read = vi.spyOn(second, 'read');
    f.grant.approved = false;
    await expect(
      f.step('chat').recover(flow.request, second),
    ).rejects.toMatchObject({
      status: 403,
    });
    expect(read).not.toHaveBeenCalled();
    f.grant.approved = true;
    expect(await f.step('chat').recover(flow.request, second)).toBe(
      'completed',
    );
    expect(await f.step('event').deliver(flow.request, second)).toEqual({
      status: 'completed',
      attempt: 1,
      receipt: saved?.id,
    });
    expect(await f.state()).toMatchObject({
      status: 'completed',
      receipts: [saved?.id],
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(replay).not.toHaveBeenCalled();
    expect(outboxRows(restarted)).toEqual([saved]);
  },
);

it.each([
  { label: 'missing distinct send order', kind: 'forward', issue: 'missing' },
  { label: 'unapproved recipients', kind: 'forward', issue: 'recipient' },
  { label: 'wrong thread', kind: 'reply', issue: 'thread' },
  { label: 'foreign mandate', kind: 'reply', issue: 'mandate' },
  { label: 'foreign account', kind: 'reply', issue: 'account' },
  { label: 'foreign profile', kind: 'forward', issue: 'profile' },
] as const)(
  'B-03 $kind holds $label even with a pinned execution request',
  async ({ kind, issue }) => {
    await using f = await fixture();
    const flow = setup(f, kind);
    const { action } = flow.request;
    if (issue === 'recipient') {
      flow.approveOrder({
        ...action,
        recipientIds: ['unauthorized-recipient'],
      });
    } else if (issue !== 'missing') {
      flow.approveOrder(action, {
        ...flow.scope,
        ...(issue === 'mandate' ? { mandateId: 'other-mandate' } : {}),
        ...(issue === 'account' ? { accountId: 'other-account' } : {}),
        ...(issue === 'profile' ? { profileId: 'other-profile' } : {}),
      });
    }
    if (issue === 'thread') {
      f.remote
        .prepare("update source_mail set thread_id = 'other-thread'")
        .run();
    }
    const adapter = outboxAdapter(f.remote);
    const submit = vi.spyOn(adapter, 'submit');
    expect(await f.step().deliver(flow.request, adapter)).toMatchObject({
      status: 'uncertain',
      receipt: undefined,
    });
    expect(submit).not.toHaveBeenCalled();
    expect(outboxRows(f.remote)).toEqual([]);
    expect((await f.state())?.receipts).toEqual([]);
  },
);

it('B-03 denies a modified request, runtime stop and assignment withdrawal before target access', async () => {
  await using f = await fixture();
  const flow = setup(f, 'forward');
  flow.approveOrder();
  const adapter = outboxAdapter(f.remote);
  const read = vi.spyOn(adapter, 'read');
  const submit = vi.spyOn(adapter, 'submit');
  const changed = {
    ...flow.request,
    action: {
      ...flow.request.action,
      recipientIds: ['unauthorized-recipient'],
    },
  };
  await expect(f.step().deliver(changed, adapter)).rejects.toMatchObject({
    status: 403,
  });
  f.grant.stops.account = true;
  await expect(f.step().deliver(flow.request, adapter)).rejects.toMatchObject({
    status: 403,
  });
  f.grant.stops.account = false;
  await f
    .q()
    .updateTable('officeMessageTargets')
    .where('messageId', '=', flow.request.action.messageId)
    .set({ revision: 2, operationId: 'revoked-assignment', profileId: '' })
    .execute();
  await expect(f.step().deliver(flow.request, adapter)).rejects.toMatchObject({
    status: 403,
  });
  expect(read).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(outboxRows(f.remote)).toEqual([]);
  expect(await f.state()).toBeUndefined();
});

it('B-03 rechecks an order withdrawn between preflight and the target write', async () => {
  await using f = await fixture();
  const flow = setup(f, 'reply');
  flow.approveOrder();
  const adapter = outboxAdapter(f.remote, {
    beforeSubmit() {
      f.remote
        .prepare('update send_orders set approved = 0 where id = ?')
        .run(flow.request.action.sendOrderId);
    },
  });
  const submit = vi.spyOn(adapter, 'submit');
  expect(await f.step().deliver(flow.request, adapter)).toMatchObject({
    status: 'uncertain',
    receipt: undefined,
  });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(outboxRows(f.remote)).toEqual([]);
  expect((await f.state())?.receipts).toEqual([]);
});

it('B-03 rejects a readback from a different thread with the original effect key', async () => {
  await using f = await fixture();
  const flow = setup(f, 'reply');
  flow.approveOrder();
  const adapter = outboxAdapter(f.remote, {
    afterSubmit() {
      f.remote.prepare('update outbox set action = ? where effect_key = ?').run(
        JSON.stringify({
          ...flow.request.action,
          threadId: 'unrelated-thread',
        }),
        flow.plan.effectKey,
      );
    },
  });
  expect(await f.step().deliver(flow.request, adapter)).toMatchObject({
    status: 'uncertain',
    receipt: undefined,
  });
  await f.restart();
  const reader = outboxAdapter(f.remote);
  expect(await inspectOfficeTarget(flow.plan, reader)).toEqual({
    status: 'uncertain',
    reason: 'conflictingReceipt',
  });
  expect(await f.step().recover(flow.request, reader)).toBe('uncertain');
  expect((await f.state())?.receipts).toEqual([]);
});

it('B-03 preserves the one target receipt when isolated adapters submit the same effect', async () => {
  await using f = await fixture();
  const flow = setup(f, 'forward');
  flow.approveOrder();
  const competing = outboxAdapter(f.remote, {
    afterSubmit() {
      throw new Error('Second synthetic transport response lost');
    },
  });
  const first = outboxAdapter(f.remote);
  await first.submit(flow.plan);
  const initial = outboxRows(f.remote);
  expect(initial).toHaveLength(1);
  await expect(competing.submit(flow.plan)).rejects.toThrow(
    'Second synthetic transport response lost',
  );
  expect(outboxRows(f.remote)).toEqual(initial);
  expect(await inspectOfficeTarget(flow.plan, competing)).toMatchObject({
    status: 'accepted',
    receipt: { resultId: initial[0]?.id },
  });
});
