// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it, vi, afterEach } from 'vitest';

import { publishEvidence } from '../../server/providers/crm/office-beleg-target.js';
import { fixture } from './helpers/office-b-fixture.js';
import { mandateId, setup } from '../setup/office-delivery.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function waiting(f: Fixture, mode?: 'time' | 'record') {
  const h = await setup(f, undefined, mode && { mode });
  const first = await h.service().start();
  if (first.status !== 'waiting')
    throw Error('Expected partial delivery question');
  expect(first.stepId).toBe(h.source.decisionId);
  expect(first.question.reason).toBe('600 kg geliefert, 400 kg offen.');
  expect((await f.state())?.stepIds).toEqual([h.source.decisionId]);
  const answer = {
    profileId: f.run.binding.profileId,
    subject: 'run',
    subjectId: f.run.runId,
    stepId: first.stepId,
    questionId: first.question.id,
    revision: first.question.revision,
    answerId: randomUUID(),
    optionIds: ['clarify'],
  };
  return { ...h, first, answer };
}

it.each([
  ['2026-03-29T02:30', '01:00', 'next-valid', 'earlier', true],
  ['2026-03-29T02:30', '01:30', 'shift', 'earlier', false],
  ['2026-10-25T02:30', '00:30', 'skip', 'earlier', true],
  ['2026-10-25T02:30', '01:30', 'skip', 'later', false],
] as const)(
  'T08 checks Berlin %s at %s UTC against the stored schedule',
  async (localTime, utc, missingTime, repeatedTime, accepted) => {
    await using f = await fixture(mandateId);
    const clock = {
      localTime,
      timeZone: 'Europe/Berlin',
      scheduledAt: Date.parse(localTime.slice(0, 10) + 'T' + utc + ':00Z'),
      missingTime,
      repeatedTime,
    };
    const h = await setup(f, 599.875, { mode: 'time', clock });
    if (accepted) {
      const result = await h.service().start();
      expect(result).toMatchObject({ status: 'completed', remaining: 0 });
      await h.restart();
      expect(await h.duplicate()).toMatchObject({
        status: 'duplicate',
        event: { eventId: f.run.event.eventId },
      });
      expect(await h.service().start()).toEqual(result);
      expect(await h.receipts()).toHaveLength(1);
    } else {
      await expect(h.service().start()).rejects.toMatchObject({ status: 403 });
      expect(await f.state()).toBeFalsy();
      expect(await h.receipts()).toHaveLength(0);
    }
    expect(f.remote.prepare('select * from receipts').all()).toEqual([]);
  },
  60000,
);

it.each(['time', 'record'] as const)(
  'T08 starts the stored delivery review from one captured synthetic %s trigger and resumes exactly once',
  async (mode) => {
    await using f = await fixture(mandateId);
    const h = await waiting(f, mode);
    expect(f.run.event.source).toBe(mode);
    expect((await f.state())?.run.event).toEqual(f.run.event);
    await h.restart();
    expect(await h.duplicate()).toMatchObject({
      status: 'duplicate',
      event: { eventId: f.run.event.eventId },
    });
    expect(await h.service().start()).toEqual(h.first);
    const result = await h.service().answer(h.answer);
    expect(result).toMatchObject({
      status: 'completed',
      decision: 'clarify',
      remaining: 400,
    });
    await h.restart();
    expect(await h.service().start()).toEqual(result);
    expect(await h.service().answer(h.answer)).toEqual(result);
    expect(await h.receipts()).toHaveLength(1);
    expect(f.remote.prepare('select * from receipts').all()).toEqual([]);
  },
  60000,
);

it.each(['time', 'record'] as const)(
  'T08 rejects a captured %s trigger when the persisted schedule or target record revision does not match',
  async (mode) => {
    await using f = await fixture(mandateId);
    const h = await setup(f, undefined, { mode, mismatch: true });
    await expect(h.service().start()).rejects.toMatchObject({ status: 403 });
    expect(await f.state()).toBeUndefined();
    expect(await h.receipts()).toHaveLength(0);
  },
  60000,
);

it('T08 stops a pending scheduled delivery review after mandate rights are withdrawn', async () => {
  await using f = await fixture(mandateId);
  const h = await waiting(f, 'time');
  await f
    .q()
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('id', '=', '1')
    .execute();
  await h.restart();
  expect((await h.duplicate()).status).toBe('duplicate');
  await expect(h.service().start()).rejects.toMatchObject({ status: 403 });
  await expect(h.service().answer(h.answer)).rejects.toMatchObject({
    status: 403,
  });
  expect((await f.state())?.status).toBe('waiting');
  expect(await h.receipts()).toHaveLength(0);
}, 60000);

it('T08 emergency stop prevents a duplicate trigger or pending answer from completing a delivery review', async () => {
  await using f = await fixture(mandateId);
  const h = await waiting(f, 'record');
  const pending = await f.state();
  f.grant.stops.global = true;
  await h.restart();

  expect(await h.duplicate()).toMatchObject({
    status: 'duplicate',
    event: { eventId: f.run.event.eventId },
  });
  await expect(h.service().start()).rejects.toMatchObject({ status: 403 });
  await expect(h.service().answer(h.answer)).rejects.toMatchObject({
    status: 403,
  });
  expect(await f.state()).toEqual(pending);
  expect(await h.receipts()).toEqual([]);
  expect(f.remote.prepare('select * from receipts').all()).toEqual([]);
}, 60000);

it('T08 joins stored partial shipments once after a restart, duplicate event and concurrent replies', async () => {
  await using f = await fixture(mandateId);
  const h = await waiting(f);
  await h.restart();
  expect((await h.duplicate()).status).toBe('duplicate');
  expect(await h.service().start()).toEqual(h.first);
  await expect(
    h.service().answer({ ...h.answer, stepId: h.source.resultId }),
  ).rejects.toMatchObject({ status: 403 });
  expect(await h.receipts()).toHaveLength(0);
  const [done, replay] = await Promise.all([
    h.service().answer(h.answer),
    h.service().answer(h.answer),
  ]);
  expect(done).toMatchObject({
    status: 'completed',
    decision: 'clarify',
    remaining: 400,
    unit: 'kg',
  });
  expect(replay).toEqual(done);
  await h.restart();
  expect((await h.duplicate()).status).toBe('duplicate');
  expect(await h.service().start()).toEqual(done);
  await expect(
    h.service().answer({ ...h.answer, optionIds: ['monitor'] }),
  ).rejects.toMatchObject({ status: 409 });
  const receipts = await h.receipts();
  expect(receipts).toHaveLength(1);
  expect(JSON.stringify(receipts)).toContain(h.source.resultId);
  expect((await f.state())?.receipts).toEqual([receipts[0].stream]);
  expect(
    await f.q().selectFrom('officeEvidenceObjects').selectAll().execute(),
  ).toEqual([]);
  expect(f.remote.prepare('select * from receipts').all()).toEqual([]);
  f.grant.stops.definition = true;
  await expect(h.service().answer(h.answer)).rejects.toMatchObject({
    status: 403,
  });
  expect(await h.receipts()).toHaveLength(1);
}, 60000);

it('T08 skips the question and returns one receipt for an exactly complete split delivery', async () => {
  await using f = await fixture(mandateId);
  const h = await setup(f, 599.875);
  const result = await h.service().start();
  expect(result).toMatchObject({
    status: 'completed',
    decision: 'complete',
    remaining: 0,
  });
  await h.restart();
  expect(await h.service().start()).toEqual(result);
  expect(await h.receipts()).toHaveLength(1);
}, 60000);

it('T08 leaves the original question pending when the evidence reader fails during recovery', async () => {
  await using f = await fixture(mandateId);
  const h = await waiting(f);
  await h.restart();
  h.reader.mockResolvedValue('');
  await expect(h.service().answer(h.answer)).rejects.toMatchObject({
    status: 403,
  });
  expect(await h.receipts()).toHaveLength(0);
  expect((await f.state())?.question?.form).toEqual(h.first.question);
}, 60000);

it.each(['rights', 'source', 'revision', 'expiry'])(
  'T08 refuses continuation after changed %s',
  async (change) => {
    await using f = await fixture(mandateId);
    const h = await waiting(f);
    if (change === 'rights')
      await f
        .q()
        .updateTable('authorizationPermissionSetAssignments')
        .set({ permissionSetKey: 'office-acq-read-' + 'b'.repeat(64) })
        .where('id', '=', '1')
        .execute();
    if (change === 'source')
      await publishEvidence(f.q(), { ...h.evidence, readFiles: false }, 1);
    if (change === 'revision') await h.store(2);
    if (change === 'expiry') f.grant.approvedUntil = 131002;
    await h.restart();
    const status = change === 'revision' ? 409 : 403;
    await expect(h.service().answer(h.answer)).rejects.toMatchObject({
      status,
    });
    await expect(h.service().start()).rejects.toMatchObject({ status });
    expect(await h.receipts()).toHaveLength(0);
    expect((await f.state())?.status).toBe('waiting');
  },
  60000,
);
