import { expect, it, vi } from 'vitest';
import { officeRequestId } from '../../server/providers/crm/office-b-runtime.js';
import {
  prepareOfficeTarget,
  type OfficeTargetAdapter,
  type OfficeTargetReceipt,
} from '../../server/providers/crm/office-b-targets.js';
import { fixture } from './helpers/office-b-fixture.js';

it.each(['read', 'submit'] as const)(
  'T08 stops target access when authorization is withdrawn during %s and reconciles without repeating an effect',
  async (revokedDuring) => {
    await using f = await fixture();
    const request = {
      run: f.run,
      sourceVersion: 'v1',
      targetVersion: 'dep1',
      action: {
        kind: 'recognize' as const,
        ownerId: f.run.binding.actorId,
        title: 'Synthetische Auftragsprüfung',
        dueAt: '2027-01-15T10:00:00Z',
        zone: 'Europe/Berlin',
      },
    };
    const prepared = prepareOfficeTarget(request);
    if (prepared.status !== 'ready') throw Error('Expected the target plan');
    f.grant.approvedRequestId = officeRequestId(prepared.plan);

    let revoke = true;
    const target = {
      scope: 'synthetic',
      deduplication: 'atomicPersistent',
      check: vi.fn<OfficeTargetAdapter['check']>(async () => ({
        status: 'ready',
        sourceVersion: request.sourceVersion,
        targetVersion: request.targetVersion,
        taskState: 'open',
      })),
      read: vi.fn<OfficeTargetAdapter['read']>(async (plan) => {
        if (revoke && revokedDuring === 'read') f.grant.approved = false;
        const row = f.remote
          .prepare('select receipt from receipts where id=?')
          .get(plan.effectKey);
        return row
          ? {
              status: 'accepted',
              receipt: JSON.parse(String(row.receipt)) as OfficeTargetReceipt,
            }
          : { status: 'notAccepted', final: true };
      }),
      submit: vi.fn<OfficeTargetAdapter['submit']>(async (plan) => {
        const receipt = {
          effectKey: plan.effectKey,
          mandateId: plan.run.binding.mandateId,
          targetId: plan.run.effect.targetId,
          targetVersion: plan.targetVersion,
          resultId: 'proposal1',
          resultVersion: '1',
          observed: plan.expected,
        } satisfies OfficeTargetReceipt;
        f.remote
          .prepare('insert into receipts values (?,?)')
          .run(plan.effectKey, JSON.stringify(receipt));
        if (revoke && revokedDuring === 'submit') f.grant.approved = false;
      }),
    } satisfies OfficeTargetAdapter;

    const submitted = revokedDuring === 'submit';
    await expect(f.step().deliver(request, target)).rejects.toMatchObject({
      status: 403,
    });
    expect(target.check).toHaveBeenCalledTimes(Number(submitted));
    expect(target.submit).toHaveBeenCalledTimes(Number(submitted));
    expect(target.read).toHaveBeenCalledTimes(1);
    expect((await f.state())?.receipts).toEqual([]);
    await f.restart();
    f.advance(31000);
    await expect(f.step().recover(request, target)).rejects.toMatchObject({
      status: 403,
    });
    expect(target.read).toHaveBeenCalledTimes(1);

    revoke = false;
    f.grant.approved = true;
    expect(await f.step().recover(request, target)).toBe(
      submitted ? 'completed' : 'retry',
    );
    f.advance(1001);
    expect(await f.step().deliver(request, target)).toMatchObject({
      status: 'completed',
      receipt: 'proposal1',
    });
    await f.restart();
    expect(await f.step().deliver(request, target)).toMatchObject({
      status: 'completed',
      receipt: 'proposal1',
    });
    expect(target.submit).toHaveBeenCalledTimes(1);
    expect((await f.state())?.receipts).toEqual(['proposal1']);
    expect(f.remote.prepare('select * from receipts').all()).toHaveLength(1);
  },
);
