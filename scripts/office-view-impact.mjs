// Feed the existing source census and the Coding 06 register into the same
// impact review. A source hit is not a new screenshot request.
import { dirname, join, normalize } from 'node:path';
export function viewImpact(files, edges, views, changed, unresolved = []) {
  const names = new Set(files);
  const parents = new Map();
  for (const [from, specifier] of edges) {
    if (typeof specifier !== 'string') {
      unresolved.push(from);
      continue;
    }
    const name = specifier.startsWith('.')
      ? join(dirname(from), specifier)
      : /^#(components|extensions)\//.test(specifier)
        ? 'client/' + specifier.slice(1)
        : null;
    if (!name) continue;
    const stem = name.replace(/\.jsx?$/, '');
    const target = [
      name,
      stem + '.tsx',
      stem + '.ts',
      stem + '/index.tsx',
      stem + '/index.ts',
    ].find((f) => names.has(f));
    if (!target) {
      unresolved.push(from + ' → ' + specifier);
      continue;
    }
    if (!parents.has(target)) parents.set(target, new Set());
    parents.get(target).add(from);
  }
  const requested = new Set(changed.map((f) => normalize(f)));
  const consumers = new Set(requested);
  for (const file of consumers)
    for (const parent of parents.get(file) ?? []) consumers.add(parent);
  const broad = [...requested].some((path) =>
    /^client\/(styles\.css$|theme\/|layouts\/|routing\/|routes\.ts|plugins\.ts|overrides\/index\.ts)/.test(
      path,
    ),
  );
  const registered = new Set(views.flatMap((v) => v.roots));
  const matched = views.filter(
    (v) => broad || v.roots.some((f) => consumers.has(f)),
  );
  const affected = matched.map((v) => v.id);
  return {
    affected,
    routes: [...new Set(matched.flatMap((v) => v.routes ?? []))].sort(),
    broad,
    consumers: [...consumers].sort(),
    unresolved: [...new Set(unresolved)].sort(),
    unknownInputs: [...requested].filter((f) => !names.has(f)),
    missingRoots: [...registered].filter((f) => !names.has(f)),
    unassigned: [...consumers]
      .filter(
        (f) =>
          f.endsWith('.tsx') &&
          !registered.has(f) &&
          (!parents.has(f) ||
            parents.get(f).has('client/routes.ts') ||
            f.startsWith('client/overrides/')),
      )
      .sort(),
  };
}
