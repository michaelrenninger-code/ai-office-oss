import type { Definition, Kind, Version } from './office-draft.js';

// A flow revision and its owning profile revision are independent.
// Legacy entry points may omit the profile revision but may never repeat it.
export function requestedWorkspaceProfile<
  T extends { profileId: string; revision: number; inactive?: boolean },
>(entries: readonly T[], params: URLSearchParams) {
  const ids = params.getAll('profile');
  const versions = params.getAll('profileRevision');
  if (ids.length !== 1 || !ids[0] || versions.length > 1) return;
  const matches = entries.filter((entry) => entry.profileId === ids[0]);
  const entry = matches[0];
  if (
    matches.length !== 1 ||
    entry.inactive ||
    (versions.length === 1 && versions[0] !== String(entry.revision))
  )
    return;
  return entry;
}

export function savedFlows(history: Version[], profile: string, kind: Kind) {
  const rows = new Map<string, { latest: Version; active?: Version }>();
  for (const v of history) {
    if (v.definition.profileId !== profile) continue;
    const row = rows.get(v.flowId) ?? { latest: v };
    if (row.latest.revision < v.revision) row.latest = v;
    if (v.active && !v.archived) row.active = v;
    rows.set(v.flowId, row);
  }
  return [...rows.values()].filter((r) => r.latest.definition.kind === kind);
}

export function duplicateFlow(
  source: Definition,
  uuid: () => string,
  suffix: string,
) {
  const d = structuredClone(source);
  delete d.isTemplate;
  d.name = d.name.slice(0, 132) + suffix;
  const ids = new Map(d.steps?.map((step) => [step.id, uuid()]));
  for (const step of d.steps ?? []) {
    step.id = ids.get(step.id)!;
    if (step.routes)
      step.routes = Object.fromEntries(
        Object.entries(step.routes).map(([key, id]) => [
          key,
          (id && ids.get(id)) || id,
        ]),
      );
  }
  return d;
}

// Never substitute the newest draft when a reviewed version has moved on.
export function requestedFlow(
  history: Version[],
  profile: string,
  params: URLSearchParams,
) {
  const [id] = params.getAll('flow');
  const [revision] = params.getAll('revision');
  if (
    !id ||
    !revision ||
    params.get('profile') !== profile ||
    ['profile', 'flow', 'revision'].some(
      (key) => params.getAll(key).length !== 1,
    )
  )
    return;
  const versions = history.filter(
    (v) => v.flowId === id && v.definition.profileId === profile,
  );
  const matches = versions.filter((v) => String(v.revision) === revision);
  if (
    matches.length !== 1 ||
    matches[0].archived ||
    versions.some((v) => v.revision > matches[0].revision)
  )
    return;
  return matches[0];
}
export function savedVersionKey(version: Version) {
  return JSON.stringify([
    version.definition.profileId,
    version.flowId,
    version.revision,
  ]);
}
