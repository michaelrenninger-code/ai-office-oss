import type { Choice, Profile, MailRow } from '../../c-contract.js';

type Candidate = Pick<Profile, 'id' | 'name' | 'scope' | 'revision' | 'draft'>;

// Use the mandate only when names collide. A short reference disambiguates
// equal labels within a mandate without changing the original selection key.
export function historyProfiles(
  profiles: readonly Candidate[],
  scopes: readonly Choice[],
) {
  const active = profiles.filter((p) => !p.draft);
  const names = new Map<string, number>();
  const mandates = new Map(scopes.map((s) => [s.id, s.name]));
  for (const p of active) names.set(p.name, (names.get(p.name) ?? 0) + 1);
  const labels = active.map((p) =>
    names.get(p.name) === 1
      ? p.name
      : [p.name, mandates.get(p.scope)].filter(Boolean).join(' · '),
  );
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return active.map(({ id, revision, scope }, index) => {
    const label = labels[index];
    let length = 8;
    if (counts.get(label) !== 1)
      while (
        length < id.length &&
        active.some(
          (p, i) =>
            i !== index &&
            labels[i] === label &&
            p.id.slice(0, length) === id.slice(0, length),
        )
      )
        length++;

    return {
      id,
      revision,
      scope,
      name:
        counts.get(label) === 1 ? label : label + ' · ' + id.slice(0, length),
    };
  });
}

export function historyDestinations(
  profiles: ReturnType<typeof historyProfiles>,
  sourceId: string,
  move?: MailRow['move'],
) {
  const source = profiles.find((p) => p.id === sourceId);
  if (
    !move ||
    !source ||
    move.from.profileId !== source.id ||
    move.from.profileRevision !== source.revision
  )
    return [];
  const allowed = new Map(profiles.map((p) => [p.id, p]));
  return move.targets.flatMap((target) => {
    const current = allowed.get(target.id);
    return current &&
      current.id !== source.id &&
      !move.shares?.some((s) => s.profileId === current.id) &&
      current.scope === source.scope &&
      current.revision === target.revision
      ? [{ ...target, name: current.name }]
      : [];
  });
}

// Distinguish duplicate names even when two local IDs share their first
// eight characters. Keep the same suffix in the picker and in the review.
export function historyLabelProfile(profile: Profile) {
  const groups = new Map<string, string[]>();
  const key = (l: Profile['labels'][number]) =>
    l.kind + '-' + l.name.trim().toLowerCase();
  for (const l of profile.labels) {
    if (!l.active) continue;
    const group = groups.get(key(l)) ?? [];
    group.push(l.id);
    groups.set(key(l), group);
  }
  return {
    ...profile,
    labels: profile.labels.map((l) => {
      const ids = groups.get(key(l));
      if (!l.active || !ids || ids.length < 2) return l;
      let length = 8;
      while (
        length < l.id.length &&
        ids.some(
          (id) => id !== l.id && id.slice(0, length) === l.id.slice(0, length),
        )
      )
        length++;
      return { ...l, name: l.name + ' · ' + l.id.slice(0, length) };
    }),
  };
}

// No reconstruction from a search result or from a common sender. Partition
// the full authorized history before applying any display-only filter.
export function historyGroups(history: readonly MailRow[]) {
  const grouped = new Map<string, MailRow[]>();
  for (const row of history) {
    if (!row.operationId || !row.move?.from.groupVersion) continue;
    const rows = grouped.get(row.operationId) ?? [];
    rows.push(row);
    grouped.set(row.operationId, rows);
  }
  for (const [operation, rows] of grouped) {
    const first = rows[0].move!.from;
    if (
      rows.filter((r) => r.hasRule).length !== Number(!!first.ruleSince) ||
      rows.length < 2 ||
      rows.length > 31 ||
      new Set(rows.map((r) => r.id)).size !== rows.length ||
      rows.some((r) => {
        const from = r.move?.from;
        return (
          !from ||
          r.groupSize !== rows.length ||
          from.ruleSince !== first.ruleSince ||
          from.shareVersion !== first.shareVersion ||
          JSON.stringify(r.move?.shares) !==
            JSON.stringify(rows[0].move?.shares) ||
          (!!first.ruleSince &&
            (r.manualOnly ||
              !r.alias ||
              r.alias !== rows[0].alias ||
              r.address !== rows[0].address)) ||
          r.account !== first.account ||
          from.account !== first.account ||
          from.operationId !== operation ||
          from.groupVersion !== first.groupVersion ||
          from.profileId !== first.profileId ||
          from.profileRevision !== first.profileRevision ||
          from.roleId !== first.roleId ||
          from.contactId !== first.contactId ||
          from.companyId !== first.companyId ||
          from.contactType !== first.contactType ||
          from.companyType !== first.companyType ||
          from.linkVersion !== first.linkVersion
        );
      })
    )
      grouped.delete(operation);
  }
  return grouped;
}

// Display only currently authorized profile labels and only exact originals
// contained in the reviewed operation. Never use a partial recipient list.
export function historyRecipients(
  profiles: ReturnType<typeof historyProfiles>,
  rows: MailRow[],
) {
  const move = rows[0]?.move;
  if (!move?.from.shareVersion) return move?.shares ? undefined : [];
  if (!move.shares?.length) return;
  const available = new Map(profiles.map((p) => [p.id, p]));
  const source = available.get(move.from.profileId);
  if (!source || source.revision !== move.from.profileRevision) return;
  const current = new Map(rows.map((row) => [row.id, row]));
  const seen = new Set<string>();
  const result = [];
  for (const share of move.shares) {
    const profile = available.get(share.profileId);
    if (
      !profile ||
      profile.scope !== source.scope ||
      profile.id === source.id ||
      profile.revision !== share.revision ||
      seen.has(profile.id) ||
      !Number.isSafeInteger(share.files) ||
      share.files < 0 ||
      !share.messageIds.length ||
      new Set(share.messageIds).size !== share.messageIds.length
    )
      return;
    const originals: MailRow[] = [];
    for (const id of share.messageIds) {
      const row = current.get(id);
      if (
        !row ||
        row.account !== move.from.account ||
        row.operationId !== move.from.operationId
      )
        return;
      originals.push(row);
    }
    seen.add(profile.id);
    result.push({ profile, originals, files: share.files });
  }
  return result.sort((a, b) => a.profile.name.localeCompare(b.profile.name));
}
