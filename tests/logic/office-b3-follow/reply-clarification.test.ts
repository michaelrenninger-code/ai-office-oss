import { expect, it } from 'vitest';
import { captureOfficeBEvent } from '../../../server/providers/crm/office-b-events.js';
import { inspectOfficeBFollowReply } from '../../../server/providers/crm/office-b-follow.js';
import {
  applyOfficeTarget,
  prepareOfficeTarget,
  type OfficeTargetAdapter,
  type OfficeTargetReceipt,
} from '../../../server/providers/crm/office-b-targets.js';
import { jsonValue } from '../../../server/providers/crm/values.js';
import { fixture } from '../helpers/office-b-fixture.js';

type Fixture = Awaited<ReturnType<typeof fixture>>;
const now = 100500;
const dueAt = 100100;
const threadId = 'synthetic-request-thread';
const contactId = 'original-contact';
const otherContact = 'other-verified-contact';

async function setup(f: Fixture) {
  const { binding, event: mail } = f.run;
  const profile = await f
    .q()
    .selectFrom('officeProfileBindings')
    .select('config')
    .where('id', '=', binding.profileId)
    .executeTakeFirstOrThrow();
  await f
    .q()
    .updateTable('officeProfileBindings')
    .where('id', '=', binding.profileId)
    .set({
      config: JSON.stringify({
        ...Object(jsonValue(profile.config)),
        contacts: [contactId, otherContact],
      }),
    })
    .execute();
  const source = {
    mandateId: binding.mandateId,
    accountId: mail.accountId,
    source: 'missingReply',
  } as const;
  const captured = await captureOfficeBEvent(
    f.database(),
    {
      ...source,
      startAt: 99900,
      startSequence: 0,
      maxAgeMs: 1000,
      maxCatchUp: 1,
      maxChainDepth: 0,
      stopped: false,
      allowed: true,
    },
    {
      ...source,
      sequence: 1,
      occurredAt: dueAt,
      origin: 'synthetic',
      chainDepth: 0,
      threadId,
      contactId,
      requestedAt: 99950,
      dueAt,
    },
    now,
  );
  if (captured.status !== 'accepted') throw Error('Missing fixture event');
  const run = {
    ...f.run,
    event: {
      source: source.source,
      accountId: source.accountId,
      eventId: captured.event.eventId,
    },
  };
  const entry = {
    accountId: mail.accountId,
    threadId,
    eventId: mail.eventId,
    verifiedContactId: null as string | null,
  };
  const evidence = {
    scope: 'synthetic',
    complete: true,
    threadId,
    contactId,
    dueAt,
    entries: [entry],
  };
  const changeAssignment = (revision: number, contact?: string) =>
    f
      .q()
      .updateTable('officeMessageTargets')
      .where('ownerId', '=', binding.actorId)
      .where('accountId', '=', mail.accountId)
      .where('messageId', '=', mail.eventId)
      .set({
        profileId: contact ? binding.profileId : '',
        selection: JSON.stringify({ contactId: contact }),
        revision,
        operationId: 'selection-' + revision,
        at: new Date(100200 + revision).toISOString(),
      })
      .execute();
  await changeAssignment(2);
  const state = (current = evidence) =>
    f
      .database()
      .transaction(({ query }) =>
        inspectOfficeBFollowReply(query, run, current, now),
      );
  return { run, state, evidence, changeAssignment };
}

it('F2 holds an unassigned candidate, reuses the C2 decision, and fences a changed assignment', async () => {
  await using f = await fixture();
  const flow = await setup(f);
  const proposed = prepareOfficeTarget({
    run: flow.run,
    sourceVersion: 'thread-v1',
    targetVersion: 'dep1',
    action: {
      kind: 'recognize',
      title: 'Wiedervorlage zum Testvorgang',
      ownerId: flow.run.binding.actorId,
      dueAt: '2026-12-29T11:00:00Z',
      zone: 'Europe/Berlin',
    },
  });
  if (proposed.status !== 'ready') throw Error('Missing target proposal');
  let accepted: OfficeTargetReceipt | undefined;
  const adapter: OfficeTargetAdapter = {
    scope: 'synthetic',
    deduplication: 'atomicPersistent',
    check: async (plan) => ({
      status: 'ready',
      sourceVersion: plan.sourceVersion,
      targetVersion: plan.targetVersion,
      basis: plan.basis,
      contactState: 'ready',
      replyState: await flow.state(),
      taskState: 'open',
    }),
    submit: async (plan) => {
      accepted = {
        effectKey: plan.effectKey,
        mandateId: plan.run.binding.mandateId,
        targetId: plan.run.effect.targetId,
        targetVersion: plan.targetVersion,
        resultId: 'synthetic-follow-up',
        resultVersion: '1',
        observed: plan.expected,
      };
    },
    read: async () =>
      accepted
        ? { status: 'accepted', receipt: accepted }
        : { status: 'notAccepted', final: true },
  };
  const apply = () =>
    applyOfficeTarget(proposed.plan, adapter, async () => true);

  const mailBefore = await f
    .q()
    .selectFrom('officeMessageTargets')
    .selectAll()
    .execute();
  expect(await flow.state()).toBe('uncertain');
  expect(await apply()).toEqual({
    status: 'blocked',
    reason: 'replyNotMissing',
  });
  expect(accepted).toBeUndefined();
  expect(
    await f.q().selectFrom('officeMessageTargets').selectAll().execute(),
  ).toEqual(mailBefore);

  await flow.changeAssignment(3, contactId);
  expect(await flow.state()).toBe('uncertain'); // A selection alone cannot authenticate a sender.
  flow.evidence.entries[0]!.verifiedContactId = contactId;
  expect(await flow.state()).toBe('received');
  expect(await apply()).toEqual({
    status: 'blocked',
    reason: 'replyNotMissing',
  });
  expect(accepted).toBeUndefined();

  await flow.changeAssignment(4, otherContact);
  await f.restart();
  expect(await flow.state()).toBe('uncertain'); // Prior contact proof no longer matches C2.
  expect(await apply()).toEqual({
    status: 'blocked',
    reason: 'replyNotMissing',
  });
  expect(accepted).toBeUndefined();

  flow.evidence.entries[0]!.verifiedContactId = otherContact;
  expect(await flow.state()).toBe('missing'); // The corrected evidence excludes this reply.
  expect(await apply()).toMatchObject({
    status: 'accepted',
    receipt: { resultId: 'synthetic-follow-up' },
  });
});

it('F2 does not leak or use unrelated mail and distinguishes an empty verified readback from an unavailable one', async () => {
  await using f = await fixture();
  const { state, evidence } = await setup(f);
  const unrelated = [
    {
      ...evidence.entries[0]!,
      eventId: 'foreign-mail',
      accountId: 'foreign-account',
    },
    {
      ...evidence.entries[0]!,
      eventId: 'other-thread-mail',
      threadId: 'different-thread',
    },
  ];
  expect(await state({ ...evidence, entries: [] })).toBe('missing');
  expect(await state({ ...evidence, entries: unrelated })).toBe('missing');
  expect(await state({ ...evidence, complete: false })).toBe('uncertain');
  expect(
    await state({
      ...evidence,
      entries: [{ ...evidence.entries[0]!, eventId: 'not-a-captured-event' }],
    }),
  ).toBe('uncertain');
  // The trusted readback contract has no message body or display identity.
  const unapproved = {
    ...evidence,
    entries: [
      { ...evidence.entries[0]!, body: 'Private unrelated message contents' },
    ],
  };
  expect(await state(unapproved)).toBe('uncertain');
});
