import { isDeepStrictEqual as equal } from 'node:util';
import type { Label, Profile } from '../../../client/c-contract.js';
import { CrmError } from './schema.js';

const properties = [
  'name',
  'subtitle',
  'icon',
  'color',
  'motif',
  'draft',
  'logo',
] as const;
const collections = [
  'accounts',
  'companies',
  'contacts',
  'tasks',
  'domains',
  'excluded',
] as const;
const labelFields = ['name', 'color', 'icon', 'active'] as const;

function conflict(): never {
  throw new CrmError('conflict', 409);
}
function difference(a: string[], b: string[]) {
  const left = new Set(a),
    right = new Set(b);
  return {
    removed: a.filter((x) => !right.has(x)),
    added: b.filter((x) => !left.has(x)),
    reordered: !equal(
      a.filter((x) => right.has(x)),
      b.filter((x) => left.has(x)),
    ),
  };
}

// Record every later edit, even if a subsequent edit returned to the same value.
// Keep only touched coordinates, never the older business data.
export function isolatedEdit() {
  const touched = new Set<string>();
  const key = (...parts: string[]) => JSON.stringify(parts);
  function change(apply: boolean, ...path: string[]) {
    const address = key(...path);
    if (apply && touched.has(address)) conflict();
    touched.add(address);
  }
  function sequence(
    field: string,
    before: string[],
    after: string[],
    live: string[] | undefined,
  ) {
    if (equal(before, after)) return live;
    const { removed, added, reordered } = difference(before, after);
    for (const id of [...removed, ...added])
      change(!!live, field, 'member', id);
    if (reordered) change(!!live, field, 'order');
    if (!live) return;
    if (equal(live, after)) return before;
    // Preserve the position of entries added later. Reordering two diverging
    // lists has no single unambiguous inverse.
    if (reordered || (removed.length && touched.has(key(field, 'order'))))
      conflict();
    const erase = new Set(added);
    const insert = new Set(removed);
    const surviving = new Set(live);
    const groups = new Map<string | undefined, string[]>();
    let anchor: string | undefined;
    for (const id of before) {
      if (insert.has(id)) {
        if (!groups.has(anchor)) groups.set(anchor, []);
        groups.get(anchor)!.push(id);
      } else if (surviving.has(id)) anchor = id;
    }
    const result = groups.get(undefined) ?? [];
    for (const id of live) {
      if (!erase.has(id)) result.push(id, ...(groups.get(id) ?? []));
    }
    return result;
  }
  return function visit(before: Profile, after: Profile, current?: Profile) {
    const apply = !!current;
    const result = current ? { ...current } : undefined;
    for (const prop of properties) {
      if (
        prop === 'logo'
          ? before.logo?.hidden === after.logo?.hidden
          : equal(before[prop], after[prop])
      )
        continue;
      change(apply, prop);
      if (result) Object.assign(result, { [prop]: before[prop] });
    }
    for (const prop of collections) {
      const prior = before[prop] ?? [],
        next = after[prop] ?? [];
      if (equal(prior, next)) continue;
      const restored = sequence(
        prop,
        prior,
        next,
        current?.[prop] ?? (apply ? [] : undefined),
      );
      if (result && restored)
        Object.assign(result, {
          [prop]:
            prop === 'tasks' && before.tasks === undefined && !restored.length
              ? undefined
              : restored,
        });
    }
    const old = new Map(before.labels.map((item) => [item.id, item]));
    const latest = new Map(current?.labels.map((item) => [item.id, item]));
    const oldIds = before.labels.map((l) => l.id),
      newIds = after.labels.map((l) => l.id);
    const order = difference(oldIds, newIds);
    if (order.removed.length) conflict();
    if (order.reordered) change(apply, 'labels', 'order');
    let retained = 0;
    for (const item of after.labels) {
      const prior = old.get(item.id);
      const live = latest.get(item.id);
      if (apply && !live) conflict();
      if (!prior) {
        if (
          apply &&
          (touched.has(key('label', item.id)) ||
            (!order.reordered && touched.has(key('labels', 'order'))))
        )
          conflict();
        if (live) latest.set(item.id, { ...live, active: false });
        retained++;
        continue;
      }
      if (prior.kind !== item.kind) conflict();
      const patch: Partial<Label> = {};
      for (const prop of labelFields) {
        if (equal(prior[prop], item[prop])) continue;
        change(apply, 'label', item.id, prop);
        touched.add(key('label', item.id));
        Object.assign(patch, { [prop]: prior[prop] });
      }
      if (!equal(prior.related, item.related)) {
        touched.add(key('label', item.id));
        const links = sequence(
          key('related', item.id),
          prior.related,
          item.related,
          live?.related,
        );
        if (links) patch.related = links;
      }
      if (live) latest.set(item.id, { ...live, ...patch });
    }
    if (!result || !current) return;
    const ids = current.labels.map((l) => l.id);
    if (order.reordered) {
      if (!equal(ids, newIds)) conflict();
      result.labels = [...oldIds, ...order.added].map((id) => latest.get(id)!);
    } else result.labels = ids.map((id) => latest.get(id)!);
    if (
      result.labels.some(
        (l) => l.active && l.related.some((id) => !latest.get(id)?.active),
      )
    )
      conflict();
    return { profile: result, retained };
  };
}
