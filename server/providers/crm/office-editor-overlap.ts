type Candidate = {
  flowId: string;
  revision: number;
  sequence?: number;
  active?: boolean;
  definition: {
    profileId: string;
    name: string;
    event: string;
    goals: string[];
    recipe?: { values: Record<string, string | string[]> };
    outputSettings?: { folder: string };
  };
};
export function activationOverlaps(current: Candidate, others: Candidate[]) {
  const d = current.definition,
    v = d.recipe?.values;
  if (!v || v.startKind !== 'E-Mail' || !d.goals.includes('O3')) return [];
  const path = (x: Candidate['definition']) => {
    const a = x.recipe!.values;
    return [a.storage, a.drive, x.outputSettings?.folder || a.folder, a.pattern]
      .join('/')
      .normalize('NFC')
      .toLowerCase();
  };
  return others
    .flatMap((o) => {
      const r = o.definition.recipe?.values;
      if (
        !o.active ||
        current.flowId === o.flowId ||
        d.profileId !== o.definition.profileId ||
        !o.definition.goals.includes('O3') ||
        !r ||
        o.definition.event !== d.event ||
        !['account', 'mailbox', 'mailEvent', 'direction'].every(
          (k) => r[k] === v[k],
        )
      )
        return [];
      return [
        {
          id: o.flowId + ':' + o.revision + ':' + o.sequence,
          name: o.definition.name,
          source: String(v.mailbox),
          target: path(o.definition),
          same: path(d) === path(o.definition),
        },
      ];
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
