import type { Catalog, Label, Profile } from './c-contract.js';

export const blankProfile = {
  id: '',
  name: '',
  revision: 0,
  scope: '',
  icon: '',
  color: '',
  labels: [],
  companies: [],
  contacts: [],
  accounts: [],
  domains: [],
  excluded: [],
  draft: true,
} satisfies Profile;

export type Selection = {
  labels: string[];
  companies: string[];
  contacts: string[];
};

export type LabelMap = Readonly<Record<string, string>>;

function isAvailable<T extends { id: string; scope: string }>(
  ids: string[],
  allowed: T[],
  scope: string,
) {
  const available = new Set(
    allowed.filter((item) => item.scope === scope).map((item) => item.id),
  );
  return [...new Set(ids)].filter((id) => available.has(id));
}

export function prepareCopy(
  target: Profile,
  source: Profile | undefined,
  selection: Selection,
  catalog: Catalog,
  ids: LabelMap,
  design: boolean,
) {
  const selected = (source?.labels ?? []).filter((label) =>
    selection.labels.includes(label.id),
  );
  const mapped = new Set(selected.map((label) => label.id));
  const open = unresolvedLabelDependencies(selected);
  const companies = isAvailable(
    selection.companies,
    catalog.companies,
    target.scope,
  );
  const contacts = isAvailable(
    selection.contacts,
    catalog.contacts,
    target.scope,
  );
  const allowedScope = catalog.scopes.some(
    (scope) => scope.id === target.scope,
  );
  const labels = selected.map((label) => ({
    ...label,
    id: ids[label.id],
    related: label.related.filter((id) => mapped.has(id)).map((id) => ids[id]),
  }));
  const mappedIds = new Set(labels.map((label) => label.id));
  return {
    open,
    invalid:
      !allowedScope ||
      !target.name.trim() ||
      labels.some(({ id }) => !id) ||
      labels.length !== mappedIds.size ||
      selection.labels.length !== labels.length ||
      selection.companies.length !== companies.length ||
      selection.contacts.length !== contacts.length,
    profile: {
      ...blankProfile,
      id: target.id,
      revision: target.revision,
      name: target.name.trim(),
      scope: target.scope,
      ...(design && source?.motif !== undefined ? { motif: source.motif } : {}),
      icon: design ? (source?.icon ?? '') : '',
      color: design ? (source?.color ?? '') : '',
      labels,
      companies,
      contacts,
    },
  };
}

export type ConflictChoice = 'local' | 'offered';
const fields = ['name', 'icon', 'color', 'kind', 'active', 'related'] as const;
type Field = (typeof fields)[number] | 'presence';
type Conflict = {
  id: string;
  sourceId: string;
  field: Field;
  base: unknown;
  local: unknown;
  offered: unknown;
};
type Diff = {
  sourceId: string;
  label?: Label;
  kind: 'added' | 'removed' | 'changed' | 'local';
};

function translated(
  label: Label | undefined,
  map: LabelMap,
): Label | undefined {
  return (
    label && {
      ...label,
      id: map[label.id],
      related: label.related.map((id) => map[id]),
    }
  );
}

function equal(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function compareTemplate(
  base: Label[],
  local: Label[],
  offered: Label[],
  ids: LabelMap,
  choices: ReadonlyMap<string, ConflictChoice>,
) {
  const conflicts: Conflict[] = [];
  const changes: Diff[] = [];
  const incoming = new Map(offered.map((label) => [label.id, label]));
  const baseline = new Map(base.map((label) => [label.id, label]));
  const localById = new Map(local.map((label) => [label.id, label]));
  const known = new Set(Object.values(ids));
  const labels = local.filter((label) => !known.has(label.id));
  const nextMap: Record<string, string> = {};

  for (const sourceId of new Set([...baseline.keys(), ...incoming.keys()])) {
    const before = translated(baseline.get(sourceId), ids);
    const after = translated(incoming.get(sourceId), ids);
    const existing = localById.get(ids[sourceId]);
    function resolve<T>(field: Field, old: T, own: T, next: T): T {
      if (equal(own, old)) return next;
      if (equal(next, old) || equal(own, next)) return own;
      const id = JSON.stringify([sourceId, field]);
      if (!choices.has(id))
        conflicts.push({
          id,
          sourceId,
          field,
          base: old,
          local: own,
          offered: next,
        });
      return choices.get(id) === 'offered' ? next : own;
    }
    let label: Label | undefined;
    if (before && existing && after) {
      label = { ...existing };
      for (const field of fields) {
        const value = resolve(
          field,
          before[field],
          existing[field],
          after[field],
        );
        Object.assign(label, { [field]: value });
      }
    } else {
      label = resolve('presence', before, existing, after);
    }
    if (!equal(before, after)) {
      changes.push({
        sourceId,
        label: after ?? before,
        kind: before ? (after ? 'changed' : 'removed') : 'added',
      });
    } else if (!equal(before, existing)) {
      changes.push({ sourceId, label: existing ?? before, kind: 'local' });
    }
    if (!label && existing) {
      // Retain the technical ID for historical selections. Active dependents
      // still need an explicit substitute for this retired reference.
      label = { ...existing, active: false };
    }
    if (label) labels.push(label);
    // Keep an ID for locally omitted labels, so a later revision does not
    // silently restore a local deletion. Removed template labels become local.
    if (after) nextMap[sourceId] = ids[sourceId];
  }
  return {
    changes,
    conflicts,
    labels,
    open: unresolvedLabelDependencies(labels),
    labelMap: nextMap,
  };
}

export function unresolvedLabelDependencies(labels: Label[]) {
  const available = new Map(labels.map((label) => [label.id, label]));
  return labels.flatMap(({ id, active, related }) =>
    related.flatMap((relatedId) => {
      const dependency = available.get(relatedId);
      return !dependency || (active && !dependency.active)
        ? [{ id, relatedId }]
        : [];
    }),
  );
}

export function replaceLabelDependency(
  labels: Label[],
  base: Label[],
  destinationIds: LabelMap,
  id: string,
  previousId: string,
  nextId: string,
) {
  const previous =
    labels.find((label) => label.id === previousId) ??
    base.find((label) => destinationIds[label.id] === previousId);
  const replacement = labels.find((label) => label.id === nextId);
  if (
    !previous ||
    !replacement?.active ||
    replacement.id === id ||
    previous.kind !== replacement.kind
  )
    return labels;
  return labels.map((label) =>
    label.id === id
      ? {
          ...label,
          related: [
            ...new Set(
              label.related.map((ref) => (ref === previousId ? nextId : ref)),
            ),
          ],
        }
      : label,
  );
}
