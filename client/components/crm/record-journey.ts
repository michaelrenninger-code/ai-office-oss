// Retain only the connected segment nearest the current record. A revoked
// parent breaks the path even when an older ancestor is still readable.
export const maximumParents = 16;
export function connectedParents<T>(
  parents: T[],
  allowed: (entry: T) => boolean,
) {
  const cut = parents.findLastIndex((entry) => !allowed(entry));
  return cut < 0 ? parents : parents.slice(cut + 1);
}

// A link to an earlier step returns there. Distinct tabs or source events
// may represent different steps on the same record.
export function nextParents<T>(
  parents: T[],
  current: T,
  target: T,
  key: (step: T) => string,
) {
  const match = parents.findLastIndex((step) => key(step) === key(target));
  return match < 0
    ? [...parents, current].slice(-maximumParents)
    : parents.slice(0, match);
}
