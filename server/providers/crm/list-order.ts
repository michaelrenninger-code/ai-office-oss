import type { Row } from '@nocobase/db';
import { definitions, toText, type Entity } from './schema.js';

// Ordering a list by a column the reader chose. The database adapter orders
// only by a stored column, which would put an option field in the order of
// its keys, a relation in the order of its ids and blanks first or last
// depending on the database. So the list reads the chosen column for every
// matching record, orders them here by what the page shows, and reads the
// page it needs by id (CrmService.list).

// Read the projection in bounded batches. Never switch sort semantics.
export const ORDER_IN_MEMORY_LIMIT = 20000;

// The columns the database orders well by itself: instants that every
// record has, which the list has always sorted by. A task's due time is
// not one: many have none, and those go last, which only ordering here
// does on every database.
export const DATABASE_ORDERS = new Set([
  'createdAt',
  'updatedAt',
  'submittedAt',
]);

export type OrderKind =
  | { kind: 'option'; options: readonly string[] }
  | { kind: 'relation'; target: Entity | 'users' }
  | { kind: 'number' }
  | { kind: 'boolean' }
  | { kind: 'instant' }
  | { kind: 'text' };

// How a column orders: an option field in the order its options are
// defined (a deal's stages as the pipeline runs), a relation by the name it
// shows, the rest by value.
export function orderKind(entity: Entity, key: string): OrderKind {
  const definition = definitions[entity];
  if (key === definition.statusField)
    return { kind: 'option', options: definition.statuses };
  if (key === 'ownerId' || key === 'createdById')
    return { kind: 'relation', target: 'users' };
  const field = definition.fields.find((f) => f.key === key);
  switch (field?.type) {
    case 'select':
      return { kind: 'option', options: field.options ?? [] };
    case 'relation':
      return field.relation
        ? { kind: 'relation', target: field.relation }
        : { kind: 'text' };
    case 'number':
      return { kind: 'number' };
    case 'boolean':
      return { kind: 'boolean' };
    case 'date':
    case 'datetime':
      return { kind: 'instant' };
    default:
      return field || !key.endsWith('At')
        ? { kind: 'text' }
        : { kind: 'instant' };
  }
}

type Key = number | string | undefined;

// The value a record sorts by, from its stored value and, for a relation,
// the names of what it points at; undefined for a blank.
export function orderKey(
  order: OrderKind,
  value: unknown,
  names: Record<string, string>,
): Key {
  if (value === null || value === undefined || value === '') return undefined;
  switch (order.kind) {
    case 'option': {
      const index = order.options.indexOf(toText(value));
      return index < 0 ? order.options.length : index;
    }
    case 'relation':
      return names[toText(value)] ?? undefined;
    case 'number': {
      const n = Number(value);
      return Number.isFinite(n) ? n : undefined;
    }
    case 'boolean':
      return value === true || value === 1 || value === 'true' ? 1 : 0;
    case 'instant': {
      const time =
        value instanceof Date ? value.getTime() : Date.parse(toText(value));
      return Number.isNaN(time) ? undefined : time;
    }
    default:
      return toText(value);
  }
}

// Orders records by their keys, blanks last whichever the direction; text
// compares the way the reader's language orders it (Chinese by pinyin), and
// ties put the record created later first (two tasks due at the same time:
// the one just added on top), then keep a stable order by id.
export function orderRecords(
  records: readonly Row[],
  keys: ReadonlyMap<string, Key>,
  direction: 'asc' | 'desc',
  locale: string,
): string[] {
  const compare = comparator(direction, locale);
  return records
    .map((row) => entry(row, keys.get(toText(row.id))))
    .sort(compare)
    .map((item) => item.id);
}

function entry(row: Row, key: Key) {
  return {
    id: toText(row.id),
    created: Date.parse(toText(row.createdAt ?? '')) || 0,
    key,
  };
}
type Entry = ReturnType<typeof entry>;

function comparator(direction: 'asc' | 'desc', locale: string) {
  const collator = new Intl.Collator(locale, { numeric: true });
  const sign = direction === 'asc' ? 1 : -1;

  return (a: Entry, b: Entry): number => {
    const x = a.key,
      y = b.key;
    if (x === undefined || y === undefined) {
      if (x !== y) return x === undefined ? 1 : -1;
    } else {
      const value =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : collator.compare(String(x), String(y));
      if (value) return sign * value;
    }
    return (
      b.created - a.created ||
      a.id.localeCompare(b.id) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
  };
}

// A max heap retains only the nearer end of the ordered set through the
// requested page. Reverse the complete comparator for suffixes, including
// the null rule and both tie-breakers. Never reverse the returned page.
export function orderedPage(
  total: number,
  page: number,
  size: number,
  direction: 'asc' | 'desc',
  locale: string,
) {
  const start = (page - 1) * size;
  const end = Math.min(start + size, total);
  const suffix = total - start < end;
  const limit = Math.max(0, Math.min(end, total - start));
  const compare = comparator(direction, locale);
  const worse = (a: Entry, b: Entry) =>
    suffix ? compare(a, b) < 0 : compare(a, b) > 0;
  const heap: Entry[] = [];
  return {
    add(row: Row, key: Key) {
      if (!limit) return;
      const item = entry(row, key);
      if (heap.length < limit) {
        let i = heap.length;
        while (i > 0) {
          const parent = Math.floor((i - 1) / 2);
          if (!worse(item, heap[parent])) break;
          heap[i] = heap[parent]!;
          i = parent;
        }
        heap[i] = item;
        return;
      }
      if (!worse(heap[0], item)) return;
      let i = 0;
      while (i * 2 + 1 < limit) {
        let child = i * 2 + 1;
        if (child + 1 < limit && worse(heap[child + 1], heap[child])) child++;
        if (!worse(heap[child], item)) break;
        heap[i] = heap[child]!;
        i = child;
      }
      heap[i] = item;
    },
    ids() {
      const offset = suffix ? 0 : start;
      return heap
        .sort(compare)
        .slice(offset, offset + size)
        .map((item) => item.id);
    },
  };
}
