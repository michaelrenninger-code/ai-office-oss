import type { z } from 'zod';
import {
  storedGraph,
  storedRouteIssue,
  type officeStep,
} from './office-steps.js';
export {
  officeGraph,
  officeGraphIssue,
  storedGraph,
  type Edge,
  type OfficeGraph,
} from './office-steps.js';

type Step = z.infer<typeof officeStep>;

export function validStoredGraph(d: {
  steps?: Step[];
  kind: string;
  goals: string[];
  start: string;
}) {
  if (
    d.steps?.some(
      (step) =>
        step.resultRules &&
        (step.type !== 'Agent' ||
          step.action !== 'Lesen' ||
          step.pdf ||
          d.kind === 'automation' ||
          d.goals.length !== 1 ||
          d.goals[0] !== 'O1' ||
          !['manual', 'dialog'].includes(d.start)),
    )
  )
    return false;
  const graph = storedGraph(d.steps);
  if (!graph) return true;
  return (
    d.start === 'manual' &&
    d.goals.length === 1 &&
    d.goals[0] === 'O1' &&
    !storedRouteIssue(graph, d.steps!, d.kind)
  );
}
