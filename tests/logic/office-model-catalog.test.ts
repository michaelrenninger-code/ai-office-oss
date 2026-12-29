import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { modelCatalog } from '../../server/providers/crm/office-model-catalog.js';
import { officeStepDefaults } from '../../server/providers/crm/office-steps.js';

it('projects only authorized local step references and validated edge kinds, or omits the entire graph', () => {
  const ids = Array.from({ length: 4 }, () => randomUUID());
  const base = {
    ...officeStepDefaults(),
    instruction: 'Private document content',
  };
  const steps: NonNullable<
    Parameters<ReturnType<typeof modelCatalog>['routes']>[0]
  > = [
    {
      ...base,
      id: ids[0],
      type: 'Agent' as const,
      agent: 'Internal specialist',
      action: 'Lesen' as const,
      routes: { next: ids[1] },
    },
    {
      ...base,
      id: ids[1],
      type: 'Entscheidung' as const,
      routes: { yes: ids[2], no: ids[3], many: ids[3] },
    },
    { ...base, id: ids[2], type: 'Regel' as const, routes: { next: ids[3] } },
    { ...base, id: ids[3], type: 'Zielaktion' as const },
  ];
  const options = steps.map((s) => ({
    id: s.id,
    type: 'step',
    label: s.type,
    blocked: null,
  }));
  const catalog = modelCatalog(options);
  expect(catalog.routes(steps)).toStrictEqual({
    p0: { next: 'p1' },
    p1: { yes: 'p2', no: 'p3', many: 'p3' },
    p2: { next: 'p3' },
  });
  expect(catalog.routes()).toBeUndefined();
  expect(
    catalog.routes(steps.map((s) => ({ ...s, routes: undefined }))),
  ).toBeUndefined();
  expect(
    modelCatalog([...options, { ...options[0] }]).routes(steps),
  ).toBeUndefined();
  expect(
    modelCatalog(
      options.map((s, i) => (i === 3 ? { ...s, blocked: 'denied' } : s)),
    ).routes(steps),
  ).toBeUndefined();
  for (const patch of [
    { many: randomUUID() },
    { many: 'p2' },
    { many: ids[0] },
    { secret: ids[3] },
  ]) {
    const altered = steps.map((s, i) =>
      i === 1 ? { ...s, routes: { ...s.routes, ...patch } } : s,
    );
    expect(catalog.routes(altered)).toBeUndefined();
  }
});
