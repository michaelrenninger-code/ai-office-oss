/** The planner consumes current, permission-filtered resources and registered dependency edges. */
export type TransferResource = {
  id: string;
  revision: string;
  type: string;
  unit?: string;
  role?: string;
  direction?: 'read' | 'write' | 'both';
  copy?: boolean;
  share?: boolean;
};

export type TransferRequirement = {
  id: string;
  sourceId: string;
  type: string;
  unit?: string;
  role?: string;
  direction?: 'read' | 'write';
  optional?: boolean;
};

export type TransferConsumer = {
  id: string;
  requires: TransferRequirement[];
  dependsOn?: string[];
};

export type TransferChoice =
  | { mode: 'copy' | 'share' | 'replace'; id: string; revision: string }
  | { mode: 'omit' | 'later' | 'setup' };

export type TransferDecision = {
  consumerId: string;
  sourceId: string;
  requirementId: string;
  mode: TransferChoice['mode'];
  targetId?: string;
  revision?: string;
  state: 'ready' | 'open' | 'disabled';
};

function fits(requirement: TransferRequirement, target: TransferResource) {
  return (
    target.type === requirement.type &&
    (!requirement.unit || requirement.unit === target.unit) &&
    (!requirement.role || requirement.role === target.role) &&
    (!requirement.direction ||
      target.direction === 'both' ||
      target.direction === requirement.direction)
  );
}

export function inspectTransfer(
  consumers: TransferConsumer[],
  authorized: TransferResource[],
  choices: ReadonlyMap<string, TransferChoice>,
  copiedIds: ReadonlyMap<string, string>,
  disabled: ReadonlySet<string>,
) {
  const available = new Map(authorized.map((item) => [item.id, item]));
  const rows = consumers.map((consumer) => {
    const decisions = consumer.requires.map((requirement): TransferDecision => {
      const choice = choices.get(requirement.id);
      const base = {
        consumerId: consumer.id,
        sourceId: requirement.sourceId,
        requirementId: requirement.id,
        mode: choice?.mode ?? 'later',
      } as const;
      if (disabled.has(consumer.id)) return { ...base, state: 'disabled' };
      if (!choice || !('id' in choice)) {
        return {
          ...base,
          state:
            requirement.optional && choice?.mode === 'omit'
              ? 'disabled'
              : 'open',
        };
      }
      const resource = available.get(choice.id);
      const valid =
        resource &&
        resource.revision === choice.revision &&
        fits(requirement, resource) &&
        (choice.mode === 'copy' ? resource.copy : resource.share);
      const targetId =
        valid &&
        (choice.mode === 'copy' ? copiedIds.get(resource.id) : resource.id);
      return targetId
        ? { ...base, targetId, revision: choice.revision, state: 'ready' }
        : { ...base, state: 'open' };
    });
    let state: TransferDecision['state'] = 'ready';
    if (disabled.has(consumer.id)) state = 'disabled';
    else if (decisions.some((row) => row.state === 'open')) state = 'open';
    return { id: consumer.id, state, decisions };
  });

  // Starting from already usable leaves resolves all levels. Cycles remain
  // open as one dependent group until callers repair the links or disable it.
  const complete = new Set<string>();
  let advanced = true;
  while (advanced) {
    advanced = false;
    for (const [index, row] of rows.entries()) {
      if (
        row.state === 'ready' &&
        !complete.has(row.id) &&
        consumers[index].dependsOn?.every((id) => complete.has(id)) !== false
      ) {
        complete.add(row.id);
        advanced = true;
      }
    }
  }
  return rows.map((row) =>
    row.state === 'ready' && !complete.has(row.id)
      ? { ...row, state: 'open' as const }
      : row,
  );
}
