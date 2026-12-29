interface LinkedTable {
  id: string;
  restricted?: string;
  parent?: string;
  remote?: string;
  join?: string;
  fields: {
    id: string;
    read: boolean;
    archived?: boolean;
    options?: { visible: string[] };
  }[];
}

function knownRole(role?: string) {
  return role === undefined || ['Eigentümer', 'Team', 'Leser'].includes(role);
}

export function readableChain(
  t: LinkedTable,
  tables: LinkedTable[],
  role?: string,
  checkRole = true,
) {
  if (checkRole && !knownRole(role)) return false;
  const visited = new Set<string>();
  let current = t;
  while (true) {
    if (
      visited.has(current.id) ||
      (checkRole && current.restricted && current.restricted !== role)
    )
      return false;
    visited.add(current.id);
    if (!current.parent) return !current.remote && !current.join;
    const parent = tables.find((p) => p.id === current.parent);
    if (
      !parent ||
      !parent.fields.some(
        (f) =>
          f.id === current.remote &&
          fieldVisible(f, checkRole ? role : undefined),
      ) ||
      (current.join &&
        !current.fields.some(
          (f) =>
            f.id === current.join &&
            fieldVisible(f, checkRole ? role : undefined),
        ))
    )
      return false;
    current = parent;
  }
}

export function fieldVisible(
  field: { read: boolean; archived?: boolean; options?: { visible: string[] } },
  role?: string,
) {
  if (!field.read || field.archived || !knownRole(role)) return false;
  if (!field.options || role === undefined) return true;
  return field.options.visible.includes(
    role === 'Eigentümer' ? 'Leitung' : 'Vertrieb',
  );
}
