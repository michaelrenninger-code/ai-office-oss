// Only abbreviate an identifier when it is distinct across every page.
export function shortRecordIds(rows: readonly { id: string }[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { id } of rows) {
    const ending = id.slice(-8);
    if (seen.has(ending)) repeated.add(ending);
    seen.add(ending);
  }
  return (id: string) => {
    const ending = id.slice(-8);
    return id.length <= 8 || repeated.has(ending) ? id : '…' + ending;
  };
}
