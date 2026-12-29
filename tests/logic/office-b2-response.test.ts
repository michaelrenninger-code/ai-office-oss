import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { setup, sources } from './helpers/office-response-fixture.js';
import { recordEditorRevision } from '../../server/providers/crm/office-editor-ledger.js';
import { fixture } from './helpers/office-b-fixture.js';
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function counts(f: Fixture) {
  const records = await f
    .q()
    .selectFrom('officeEditorLedger')
    .select(['stream', 'kind'])
    .execute();
  return {
    runs: new Set(
      records.filter((r) => r.kind === 'office-b-run').map((r) => r.stream),
    ).size,
    classifications: records.filter(
      (r) => r.kind === 'office-b-test-classification',
    ).length,
    taskProposals: records.filter(
      (r) => r.kind === 'office-b-test-task-proposal',
    ).length,
    drafts: records.filter((r) => r.kind === 'office-b-test-personal-draft')
      .length,
    external: f.remote.prepare('select * from receipts').all().length,
  };
}

const completedCounts = {
  runs: 1,
  classifications: 1,
  taskProposals: 1,
  drafts: 1,
  external: 0,
};
const waitingCounts = {
  runs: 1,
  classifications: 0,
  taskProposals: 0,
  drafts: 0,
  external: 0,
};

it.each(['click', 'chat', 'event'] as const)(
  'E: %s stores the same classification, task proposal and private draft in a fresh test database',
  async (via) => {
    await using f = await fixture();
    const local = await setup(f, 'Wir bestätigen die Bestellung.');
    f.grant.stops.account = true;
    await expect(local.api(via).start()).rejects.toMatchObject({ status: 403 });
    expect(await counts(f)).toMatchObject({ runs: 0, drafts: 0, external: 0 });
    f.grant.stops.account = false;
    const result = await local.api(via).start();
    expect(result).toMatchObject({
      status: 'completed',
      classification: {
        ruleId: 'confirmed',
        method: 'rule',
        definitionRevision: 3,
        ruleRevision: 'rule-set-7',
        agentId: 'fachagent-bestellprüfung',
        agentRevision: '12',
        evidence: {
          messageId: 'e1',
          messageVersion: 'reply-1',
          companyId: sources.companyId,
          contactId: sources.contactId,
        },
      },
      taskProposal: {
        ownerId: local.actor.id,
        status: 'proposal',
        title: 'Bestätigung zur Bestellung prüfen',
        dueAt: local.plan.policy.dueAt,
        zone: 'Europe/Berlin',
      },
      draft: {
        ownerId: local.actor.id,
        accountId: 'a1',
        threadId: 'thread1',
        inReplyTo: 'e1',
        recipient: 'kunde@example.test',
        subject: 'Re: Bestellung 101',
        text: 'Vielen Dank für Ihre Bestätigung. Wir prüfen die Bestellung.',
        delivery: 'localDraft',
      },
    });
    expect(await counts(f)).toEqual(completedCounts);
    await f.restart();
    expect(await local.api(via).inspect()).toEqual(result);
    expect(await local.api(via).start()).toEqual(result);
    expect(await counts(f)).toEqual(completedCounts);
  },
);

it('E: parallel workers serialize duplicate delivery and the other entry recovers without new effects', async () => {
  await using f = await fixture();
  const local = await setup(f, 'Bitte die Bestellung ändern.');
  await Promise.all([local.api('event').start(), local.api('event').start()]);
  const result = await local.api('click').inspect();
  expect(result).toMatchObject({
    status: 'completed',
    classification: { ruleId: 'correction' },
  });
  expect(await local.api('chat').start()).toEqual(result);
  expect(await counts(f)).toEqual(completedCounts);
});

it('E: a bound question persists, rejects injected or stale answers and rechecks rights before continuing', async () => {
  await using f = await fixture();
  const local = await setup(f, 'Noch keine Entscheidung.');
  const result = await local.api('event').start();
  if (result.status !== 'waiting') throw Error('Question missing');
  expect(result.question).toMatchObject({
    options: [{ id: 'confirmed' }, { id: 'correction' }],
  });
  const reply = {
    profileId: f.run.binding.profileId,
    subject: 'run',
    subjectId: f.run.runId,
    stepId: result.stepId,
    questionId: result.question.id,
    revision: result.question.revision,
    answerId: randomUUID(),
    optionIds: ['correction'],
    text: 'Kunde telefonisch abgeklärt.',
  };
  expect(await counts(f)).toEqual(waitingCounts);
  local.advance(31000);
  await f.restart();
  expect(await local.api('chat').inspect()).toEqual(result);
  f.grant.approved = false;
  await expect(local.api('click').answer(reply)).rejects.toMatchObject({
    status: 403,
  });
  await expect(local.api('chat').inspect()).rejects.toMatchObject({
    status: 403,
  });
  f.grant.approved = true;
  await expect(local.api('event').answer(reply)).rejects.toMatchObject({
    status: 403,
  });
  for (const patch of [
    { optionIds: ['unapproved'] },
    { questionId: 'older-question' },
    { revision: reply.revision - 1 },
    { profileId: 'other-profile' },
  ]) {
    await expect(
      local.api('click').answer({ ...reply, ...patch }),
    ).rejects.toMatchObject({ status: 403 });
  }
  expect(await counts(f)).toEqual(waitingCounts);
  const completed = await local.api('chat').answer(reply);
  expect(completed).toMatchObject({
    status: 'completed',
    classification: {
      ruleId: 'correction',
      method: 'person',
      answerId: reply.answerId,
    },
    taskProposal: { title: 'Korrektur zur Bestellung prüfen' },
    draft: { delivery: 'localDraft' },
  });
  await expect(local.api('click').answer(reply)).rejects.toMatchObject({
    status: 409,
  });
  expect(await counts(f)).toEqual(completedCounts);
});

it('E: source revision, assignment withdrawal and an expired answer never create local effects', async () => {
  await using f = await fixture();
  const local = await setup(f, 'Bitte rufen Sie an.');
  const result = await local.api('click').start();
  if (result.status !== 'waiting') throw Error('Question missing');
  const reply = {
    profileId: f.run.binding.profileId,
    subject: 'run',
    subjectId: f.run.runId,
    stepId: result.stepId,
    questionId: result.question.id,
    revision: result.question.revision,
    answerId: randomUUID(),
    optionIds: ['confirmed'],
  };
  local.advance(local.plan.policy.questionTtlMs);
  expect(await local.api('click').inspect()).toEqual({ status: 'expired' });
  await expect(local.api('click').answer(reply)).rejects.toMatchObject({
    status: 409,
  });
  await f
    .q()
    .updateTable('officeMessageTargets')
    .where('messageId', '=', f.run.event.eventId)
    .set({
      selection: JSON.stringify({
        companyId: 'unassigned',
        contactId: sources.contactId,
      }),
    })
    .execute();
  await expect(local.api('click').inspect()).rejects.toMatchObject({
    status: 403,
  });
  await f
    .q()
    .updateTable('officeMessageTargets')
    .where('messageId', '=', f.run.event.eventId)
    .set({
      selection: JSON.stringify({
        companyId: sources.companyId,
        contactId: sources.contactId,
      }),
    })
    .execute();
  await local.revise(
    { ...local.plan, message: { ...local.plan.message, version: 'reply-2' } },
    true,
  );
  await expect(local.api('click').answer(reply)).rejects.toMatchObject({
    status: 403,
  });
  expect(await counts(f)).toEqual(waitingCounts);
});

it('E: a conflict at the draft destination rolls back the earlier local outputs and the receipt', async () => {
  await using reference = await fixture();
  const baseline = await setup(reference, 'Wir bestätigen die Bestellung.');
  const result = await baseline.api('click').start();
  if (result.status !== 'completed') throw Error('Fixture receipt missing');

  await using f = await fixture();
  const local = await setup(f, 'Wir bestätigen die Bestellung.');
  await recordEditorRevision(f.q(), result.draft.id, 1, 'test-conflict', {});
  await expect(local.api('click').start()).rejects.toMatchObject({
    status: 409,
  });
  expect(await counts(f)).toEqual(waitingCounts);
  expect(await f.state()).toMatchObject({ status: 'running', receipts: [] });
});
