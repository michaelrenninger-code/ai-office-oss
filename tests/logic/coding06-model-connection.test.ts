// @vitest-environment node

import { expect, it, vi } from 'vitest';
import type { OfficeModelSetupResult } from '../../server/providers/crm/office-model-setup.js';
import { officeModelLifecycleFixture } from './office-model-lifecycle-fixture.js';

async function data<T>(response: Response): Promise<T> {
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  return (await response.json()).data as T;
}

it.each([
  ['R06-R09-native-01', 'disable'],
  ['R06-R09-native-02', 'replace'],
] as const)(
  '%s refuses a reviewed turn after changing the approved connection (%s)',
  async (id, change) => {
    const network = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(
        new Error('External requests are disabled in this isolated test'),
      );
    const simulated = `Simulation ${id}: synthetic reply`;
    try {
      const f = await officeModelLifecycleFixture(async () => simulated);
      try {
        const operator = await f.operator('first');
        const plan = operator.plan('first', {
          version: 'v1',
          input: '2',
          output: '5',
        });
        const preview = await f.cli(plan);
        expect(preview.json()).toMatchObject({
          ok: true,
          result: { status: 'preview' },
        });
        const approval = (preview.result as OfficeModelSetupResult).approval;
        expect((await f.cli(plan, approval)).json()).toMatchObject({
          ok: true,
          result: { status: 'applied' },
        });

        const control = await operator.open(`Control ${id}`);
        const { reviewId: controlReview } = await data<{ reviewId: string }>(
          await operator.review(control),
        );
        expect(
          await data(await operator.submit(control, controlReview)),
        ).toEqual({
          status: 'ready',
          text: simulated,
        });
        expect(f.calls.map(({ endpoint }) => endpoint)).toEqual(['first']);
        expect(f.calls[0].call.prompt).toContain(id);

        const run = await operator.open(`Recheck ${id}`);
        const { reviewId } = await data<{ reviewId: string }>(
          await operator.review(run),
        );
        const services = f.native.services;
        await services.update(
          f.native.first.name,
          change === 'disable'
            ? { enabled: false }
            : { models: [{ value: 'another-model', kind: 'chat' }] },
        );
        expect(await services.list()).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              name: 'office-fixture-second',
              enabled: true,
            }),
          ]),
        );
        const ledger = await f.ledger();
        expect(await data(await operator.readiness(run))).toMatchObject({
          status: 'blocked',
          reason: 'modelUnavailable',
        });
        expect(await data(await operator.submit(run, reviewId))).toEqual({
          status: 'blocked',
        });
        expect(await data(await operator.charge(run))).toBeNull();
        expect(await f.ledger()).toEqual(ledger);

        const manual = await operator.open(`Manual without model ${id}`);
        expect(manual.runId).not.toBe(run.runId);
        expect(await data(await operator.charge(manual))).toBeNull();
        expect(f.calls.map(({ endpoint }) => endpoint)).toEqual(['first']);
        expect(
          (await f.ledger()).filter(({ kind }) => kind.startsWith('cost-')),
        ).toEqual(ledger.filter(({ kind }) => kind.startsWith('cost-')));
        expect(network).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    } finally {
      network.mockRestore();
    }
  },
);
