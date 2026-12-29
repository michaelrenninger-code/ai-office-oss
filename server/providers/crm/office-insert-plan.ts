import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { officeStep, storedGraph, storedRouteIssue } from './office-steps.js';

type Step = z.infer<typeof officeStep>;
const instruction = officeStep.shape.instruction;
const inserted = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('Agent'), instruction }),
  z.strictObject({ type: z.literal('Rückfrage'), instruction }),
  z.strictObject({
    type: z.literal('Warten'),
    instruction,
    days: officeStep.shape.days,
  }),
]);
const proposal = z.strictObject({
  from: z.int().positive(),
  via: z.enum(['next', 'yes', 'no', 'many', 'unknown', 'onSignal']),
  to: z.int().positive(),
  insert: z.array(inserted).min(1).max(20),
});

const batch = z.union([
  proposal.transform((step) => [step]),
  z
    .strictObject({ insertions: z.array(proposal).min(1).max(20) })
    .transform(({ insertions }) => insertions),
]);

// The planner sees positions and edge roles, never stored IDs or old free text.
// Offer changes only when the entire workflow can be described to this caller.
export function insertionScope(steps: Step[], allowed: Set<string>, goal = '') {
  const graph = storedGraph(steps);
  if (
    !graph ||
    storedRouteIssue(graph, steps, 'workflow') ||
    steps.length >= 50 ||
    steps.some((s) => !allowed.has(s.id))
  )
    return;
  const positions = new Map(steps.map((s, i) => [s.id, i + 1]));
  const available = steps.flatMap((step, i) =>
    Object.entries(step.routes ?? {}).map(([via, target]) => ({
      from: i + 1,
      via,
      to: positions.get(target),
      sourceType: step.type,
      targetType: steps[positions.get(target)! - 1].type,
    })),
  );
  // Explicit endpoints constrain both the model input and the returned patch.
  // Position numbers refer to the unchanged revision, even for a batch.
  const pairs = new Set(
    Array.from(
      goal.matchAll(
        /\b(?:zwischen|between)\s+(?:Schritt|step)\s+(\d+)\s+(?:und|and)\s+(?:(?:Schritt|step)\s+)?(\d+)\b/giu,
      ),
      ([, from, to]) => Number(from) + ':' + Number(to),
    ),
  );
  const edges = pairs.size
    ? available.filter(({ from, to }) => pairs.has(from + ':' + to))
    : available;
  if (!edges.length) return;
  return {
    edges,
    compile(value: unknown, reader?: string) {
      const plans = batch.safeParse(value).data;
      if (!plans) return;
      const remaining = new Set(pairs);
      const used = new Set<string>();
      let count = 0;
      for (const plan of plans) {
        const key = plan.from + ':' + plan.via;
        count += plan.insert.length;
        if (
          used.has(key) ||
          count > 20 ||
          count + steps.length > 50 ||
          (!reader && plan.insert.some((step) => step.type === 'Agent')) ||
          !edges.some(
            (edge) =>
              edge.from === plan.from &&
              edge.via === plan.via &&
              edge.to === plan.to,
          )
        )
          return;
        remaining.delete(plan.from + ':' + plan.to);
        used.add(key);
      }
      if (remaining.size) return;
      // Multiple branches may start at one decision or rejoin at one target.
      // Merge by source ID and keep each chain anchored to its original target.
      const routes = new Map<string, NonNullable<Step['routes']>>();
      // Reader questions use the same positions as the resulting editor order.
      const addSteps = plans
        .sort((a, b) => a.to - b.to)
        .flatMap((plan) => {
          const source = steps[plan.from - 1],
            target = steps[plan.to - 1];
          const ids = plan.insert.map(() => randomUUID());
          routes.set(source.id, {
            ...(routes.get(source.id) ?? source.routes),
            [plan.via]: ids[0],
          });
          return plan.insert.map((step, i) => ({
            id: ids[i],
            beforeId: target.id,
            changes: {
              ...step,
              routes: { next: ids[i + 1] ?? target.id },
              ...(step.type === 'Agent' && {
                agent: reader,
                action: 'Lesen' as const,
                scope: ['Wert'],
              }),
              ...(step.type === 'Warten' && {
                stop: 'Nie' as const,
                after: 'Weiter' as const,
              }),
            },
          }));
        });
      return {
        steps: Array.from(routes, ([id, routes]) => ({
          id,
          changes: { routes },
        })),
        addSteps,
      };
    },
  };
}
