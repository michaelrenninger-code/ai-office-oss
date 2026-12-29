import { z } from 'zod';
import {
  officeStepDefaults,
  storedGraph,
  storedRouteIssue,
  type officeStep,
} from './office-steps.js';

const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/u);
export const planLinks = z.strictObject({
  key: key.optional(),
  to: z
    .strictObject({
      next: key.optional(),
      yes: key.optional(),
      no: key.optional(),
      many: key.optional(),
      unknown: key.optional(),
      onSignal: key.optional(),
    })
    .optional(),
});
type Step = z.infer<typeof officeStep>;
type Patch = Pick<Step, 'type' | 'instruction'> &
  Partial<Omit<Step, 'id' | 'agentSlot' | 'routes'>> &
  z.infer<typeof planLinks>;

// Model-local names never become persisted IDs. Validate the entire graph
// before handing it to the ordinary proposal audit, including unused edges.
export function linkPlan(
  steps: Patch[],
  ids: string[],
  kind: string,
  agent?: string,
) {
  if (steps.length !== ids.length) return;
  const explicit = steps.some((s) => s.key !== undefined || s.to !== undefined);
  const references = new Map<string, string>();
  if (explicit) {
    if (kind !== 'workflow') return;
    for (const [i, s] of steps.entries()) {
      if (!s.key || references.has(s.key)) return;
      references.set(s.key, ids[i]);
    }
  }
  const changes = [];
  for (const [index, entry] of steps.entries()) {
    const { key, to, ...step } = entry;
    const routes: NonNullable<Step['routes']> = {};
    if (to)
      for (const [field, name] of Object.entries(to)) {
        const target = name && references.get(name);
        if (!target || target === ids[index]) return;
        routes[field as keyof typeof routes] = target;
      }
    if (key && (step.type === 'Zielaktion' ? !!to : !to)) return;
    changes.push({
      ...step,
      ...(to && { routes }),
      ...(step.type === 'Agent' && { agent, action: 'Lesen' as const }),
    });
  }
  if (explicit) {
    const draft = changes.map((step, i) => ({
      ...officeStepDefaults(),
      ...step,
      id: ids[i],
      agent: step.agent ?? '',
    }));
    const graph = storedGraph(draft);
    if (!graph || storedRouteIssue(graph, draft, kind)) return;
  }
  return changes;
}
