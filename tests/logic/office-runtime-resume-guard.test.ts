import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { recordEditorRevision } from '../../server/providers/crm/office-editor-ledger.js';
import { ledgerHead } from '../../server/providers/crm/office-editor-store.js';
import { fixture } from './helpers/office-b-fixture.js';

it.each(['entry', 'approval', 'assignment'] as const)(
  'T08 rolls back a resumed local answer when its %s changes during processing',
  async (change) => {
    await using f = await fixture();
    const request = 'reviewed-request';
    f.grant.approvedRequestId = request;
    const lease = await f.step().reserve(request);
    if (!lease) throw Error('Expected initial reservation');
    const form = {
      id: 'remaining-delivery',
      revision: 3,
      mode: 'direct' as const,
      prompt: 'Wie soll die Restmenge behandelt werden?',
      reason: '400 kg sind noch offen.',
      options: [
        {
          id: 'monitor',
          label: 'Offen halten',
          consequence: 'Die Restmenge bleibt zur Nachprüfung vorgemerkt.',
        },
      ],
    };
    const waiting = await f.step().askLocal(lease, async () => ({
      kind: 'ask',
      question: {
        id: form.id,
        stepId: 'review',
        form,
        options: ['monitor'],
        expiresAt: 200000,
        onInvalid: 'end',
      },
    }));
    await f.restart();
    f.advance(31000);
    const resumed = f.step();
    const answer = {
      profileId: f.run.binding.profileId,
      subject: 'run' as const,
      subjectId: f.run.runId,
      stepId: 'review',
      questionId: form.id,
      revision: form.revision,
      answerId: randomUUID(),
      optionIds: ['monitor'],
    };
    const artifact = 'review-result';
    const entries = f.grant.allowedEntries;

    await expect(
      resumed.respondLocal(answer, async (q) => {
        await recordEditorRevision(q, artifact, 1, 'review-result', {
          decision: 'monitor',
        });
        if (change === 'entry') f.grant.allowedEntries = [];
        if (change === 'approval')
          f.grant.approvedRequestId = 'different-request';
        if (change === 'assignment')
          await q
            .updateTable('officeMessageTargets')
            .set({ revision: 2, operationId: 'different-assignment' })
            .where('messageId', '=', f.run.event.eventId)
            .execute();
        return artifact;
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(await f.state()).toEqual(waiting);
    expect(await ledgerHead(f.q(), artifact)).toBeFalsy();

    f.grant.allowedEntries = entries;
    f.grant.approvedRequestId = request;
    await expect(resumed.reserve(request)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      resumed.respondLocal(answer, async (q) => {
        await recordEditorRevision(q, artifact, 1, 'review-result', {
          decision: 'monitor',
        });
        return artifact;
      }),
    ).resolves.toBe(artifact);
    await f.restart();
    const duplicate = f.step();
    expect(await duplicate.reserve(request)).toBeNull();
    const replay = async () => {
      throw Error('A duplicate answer must never run the effect');
    };
    await expect(duplicate.respondLocal(answer, replay)).rejects.toMatchObject({
      status: 409,
    });
    expect(await f.state()).toMatchObject({
      status: 'completed',
      receipts: [artifact],
    });
    expect(await ledgerHead(f.q(), artifact)).toMatchObject({ revision: 1 });
    expect(f.remote.prepare('select * from receipts').all()).toEqual([]);
  },
);
