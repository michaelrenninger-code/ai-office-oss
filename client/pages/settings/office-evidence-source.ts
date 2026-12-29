import { parseISO } from 'date-fns';

import type { CheckId } from '../../../server/providers/crm/office-check-contract.js';

export type Value = string | number | boolean | null | Value[] | Evidence;
type Evidence = { [key: string]: Value };
type Scalar =
  | 'text'
  | 'number'
  | 'boolean'
  | 'date'
  | 'nullableDate'
  | 'instant'
  | 'time'
  | 'documentRows'
  | 'decimal'
  | 'currency'
  | 'zone';
export type Group = { fields: Record<string, Field | { optional: Field }> };
export type List = { item: Field; minimum: number };
type Choice = { options: readonly string[] };
type Claim = { variants: Record<string, Group> };
export type Field = Scalar | Group | List | Choice | Claim;
const group = (fields: Group['fields']): Group => ({ fields });
const list = (item: Field, minimum = 0): List => ({ item, minimum });
export const choice = (...options: string[]): Choice => ({ options });
const optional = (field: Field) => ({ optional: field });

const ref = { ref: 'text' } as const;
const party = { companyId: 'text', contactId: 'text' } as const;
const message = group({
  ...party,
  ...ref,
  date: 'date',
  kind: choice('objection', 'reply', 'automatic', 'outbound'),
});
const drawing = {
  companyId: 'text',
  drawingNumber: 'text',
  revision: 'text',
  ...ref,
} as const;
const claim = {
  companyId: 'text',
  ...ref,
  grade: choice('A', 'B', 'C'),
  scope: choice('company', 'group'),
} as const;
const contactClaim = { ...claim, contactId: 'text' } as const;
const wall = group({ day: 'date', time: 'time', zone: 'zone' });
const appointment = group({
  id: 'text',
  location: 'text',
  start: wall,
  durationMinutes: 'number',
  bufferMinutes: 'number',
  reference: 'text',
});
const batch = { position: 'number', article: 'text', batch: 'text' } as const;
const reference = { reference: 'text' } as const;
const campaign = {
  accountId: 'text',
  contactId: 'text',
  campaignId: 'text',
} as const;
const order = { orderId: 'text', at: 'instant' } as const;

export const shapes = {
  'demometal-employer': group({
    identityRef: optional('text'),
    contactId: 'text',
    companyId: optional('text'),
    roles: list(
      group({
        ...party,
        ...ref,
        role: 'text',
        from: 'date',
        until: optional('date'),
      }),
    ),
    messages: optional(list(message)),
  }),
  'demometal-project': group({
    request: group(drawing),
    projects: list(
      group({
        ...drawing,
        number: 'text',
        date: 'date',
        status: choice('open', 'closed'),
        openQuantity: optional('number'),
        approval: optional(group({ ...ref, date: 'date' })),
      }),
    ),
  }),
  'demometal-follow-up': group({
    ...party,
    identityRef: optional('text'),
    messages: list(message),
    responsibility: optional(group({ ...party, userId: 'text', ...ref })),
    tasks: optional(
      group({
        ...ref,
        items: list(group({ ...party, id: 'text', open: 'boolean', ...ref })),
      }),
    ),
  }),
  'demometal-potenzial': group({
    companyId: 'text',
    contactId: optional('text'),
    companyEvidence: optional(
      group({ ...ref, companyId: 'text', drawingNumber: 'text' }),
    ),
    claims: list({
      variants: {
        industry: group({ ...claim, value: 'text' }),
        'part-class': group({
          ...claim,
          value: choice('Verbindungselemente', 'Andere Teileklasse'),
        }),
        purchasing: group({
          ...contactClaim,
          value: choice('responsibility', 'title'),
        }),
        contact: group({
          ...contactClaim,
          value: choice('confirmed', 'uncertain'),
        }),
        mail: group({
          ...contactClaim,
          value: choice('verified', 'bounced', 'uncertain'),
        }),
      },
    }),
  }),
  'akquise-ruecklauf': group({
    ...campaign,
    replies: list(
      group({
        ...campaign,
        messageId: 'text',
        confirmed: 'boolean',
        kind: choice(
          'inquiry',
          'interest',
          'personalReply',
          'optOut',
          'permanentFailure',
          'ambiguous',
        ),
      }),
      1,
    ),
  }),
  'np-calloff': group({
    ...order,
    policy: group({
      invoiceDays: 'number',
      deliveryToleranceDays: 'number',
      reportStartDay: 'number',
      reportEndDay: 'number',
      reportFreshMinutes: 'number',
      timeZone: 'zone',
    }),
    lines: list(
      group({
        lineId: 'text',
        unit: 'text',
        quantity: 'number',
        confirmedDate: 'nullableDate',
        cancellation: optional(
          group({ ...ref, quantity: 'number', at: 'instant' }),
        ),
      }),
      1,
    ),
    documents: list(
      group({
        id: 'text',
        version: 'text',
        kind: choice('Lieferung', 'Rechnung', 'Avis'),
        received: 'instant',
        original: 'documentRows',
      }),
      1,
    ),
  }),
  'np-visit-change': group({
    confirmed: appointment,
    requested: appointment,
    previous: appointment,
    following: list(appointment),
    tour: group({ end: wall, location: 'text', ...reference }),
    travel: list(
      group({ from: 'text', to: 'text', minutes: 'number', ...reference }),
    ),
    freeWindows: list(
      group({ start: wall, end: wall, location: 'text', ...reference }),
    ),
  }),
  'np-batch': group({
    ...batch,
    documents: list(
      group({
        id: 'text',
        version: 'text',
        ...reference,
        rows: list(group({ ...batch, location: 'text', ...reference }), 1),
      }),
      1,
    ),
    confirmedVersion: optional(
      group({ documentId: 'text', version: 'text', ...reference }),
    ),
  }),
  'np-antwort': group({
    ...order,
    conditions: list('text'),
    offers: list(
      group({
        id: 'text',
        version: 'text',
        from: 'instant',
        until: optional('instant'),
        offer: group({
          orderId: 'text',
          currency: 'currency',
          price: 'decimal',
          basis: 'number',
          unit: 'text',
          priceBasis: choice('net', 'gross'),
          conditions: list(group({ id: 'text', description: 'text' })),
        }),
      }),
      1,
    ),
  }),
} satisfies Record<CheckId, Group>;

export function isObject(value: unknown): value is Evidence {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function readEvidenceSource(source: string | undefined) {
  if (!source) return;
  try {
    const parsed: unknown = JSON.parse(source);
    if (isObject(parsed) && Object.keys(parsed).length) return parsed;
  } catch {
    // The editable text can be incomplete.
  }
}

export function emptyValue(field: Field): Value {
  if (typeof field === 'string') return '';
  if ('item' in field) return [];
  if ('fields' in field)
    return Object.fromEntries(
      Object.entries(field.fields).flatMap(([key, child]) =>
        typeof child === 'object' && 'optional' in child
          ? []
          : [[key, emptyValue(child)]],
      ),
    );
  return 'variants' in field ? {} : '';
}

export function emptyEvidenceSource(check: CheckId) {
  return JSON.stringify(emptyValue(shapes[check]));
}

const calendarDate = /^\d{4}-\d{2}-\d{2}$/u;
const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const instantTime = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/u;
const instantOffset = /^(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u;

export function instantParts(value: string): {
  day: string;
  time: string;
  offset: string;
} {
  const match = /^(.*?)T([^|Z+-]*)(.*)$/u.exec(value);
  return match
    ? { day: match[1], time: match[2], offset: match[3].replace(/^\|/u, '') }
    : { day: '', time: '', offset: '' };
}

function isDay(value: string) {
  return calendarDate.test(value) && Number.isFinite(parseISO(value).getTime());
}

function isTimeZone(value: string) {
  if (/^[+-]/u.test(value)) return false;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function evidenceDocumentRows(original: string) {
  if (!original) return [];
  const rows = original.split(/\r?\n/u);
  if (!rows.at(-1)) rows.pop();
  const cells = rows.map((row) => {
    const tabbed = row.split('\t');
    if (tabbed.length === 4) return tabbed;
    const tokens = row.trim().split(/[ \t]+/u);
    return tokens.length === 4 && isDay(tokens[3]) ? tokens : [];
  });
  return cells.every((row) => row.length === 4) ? cells : undefined;
}

export function replaceDocumentRow(
  original: string,
  index: number,
  row?: string[],
) {
  // Retain every untouched line, including its original newline and spacing.
  const lines = original.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
  if (!row) {
    lines.splice(index, 1);
    return lines.join('');
  }
  if (index === lines.length) {
    const separation = original && !original.endsWith('\n') ? '\n' : '';
    return original + separation + row.join('\t');
  }
  const ending = /\r?\n$/u.exec(lines[index])?.[0] ?? '';
  lines[index] = row.join('\t') + ending;
  return lines.join('');
}

export function complete(field: Field, value: Value | undefined): boolean {
  if (typeof field === 'string') {
    if (field === 'boolean') return typeof value === 'boolean';
    if (field === 'number')
      return typeof value === 'number' && Number.isFinite(value);
    if (field === 'nullableDate' && value === null) return true;
    if (typeof value !== 'string' || !value.trim()) return false;
    if (field === 'date' || field === 'nullableDate') return isDay(value);
    if (field === 'time') return clockTime.test(value);
    if (field === 'instant') {
      const { day, time, offset } = instantParts(value);
      return (
        !value.includes('|') &&
        isDay(day) &&
        instantTime.test(time) &&
        instantOffset.test(offset)
      );
    }
    if (field === 'zone') return isTimeZone(value);
    if (field === 'currency') return /^[A-Z]{3}$/u.test(value);
    if (field === 'decimal')
      return /^\d{1,9}(?:\.\d{1,6})?$/u.test(value) && Number(value) > 0;
    if (field === 'documentRows') {
      const rows = evidenceDocumentRows(value);
      return (
        // An original such as an advance notice can have its own layout.
        // Leave the source parser on the server in charge of original text.
        !rows ||
        (rows.length > 0 &&
          rows.every(
            ([position, quantity, unit, date]) =>
              /^\S+$/u.test(position) &&
              /^\d+(?:\.\d+)?$/u.test(quantity) &&
              /^\S+$/u.test(unit) &&
              isDay(date),
          ))
      );
    }
    return true;
  }
  if ('options' in field)
    return typeof value === 'string' && field.options.includes(value);
  if ('item' in field)
    return (
      Array.isArray(value) &&
      value.length >= field.minimum &&
      value.every((item) => complete(field.item, item))
    );
  if (!isObject(value)) return false;
  if ('variants' in field) {
    const variant =
      typeof value.field === 'string' &&
      Object.hasOwn(field.variants, value.field)
        ? field.variants[value.field]
        : undefined;
    return !!variant && complete(variant, value);
  }
  return Object.entries(field.fields).every(([key, child]) =>
    typeof child === 'object' && 'optional' in child
      ? !Object.hasOwn(value, key) || complete(child.optional, value[key])
      : complete(child, value[key]),
  );
}

export function completeEvidenceSource(check: CheckId, source: string) {
  return complete(shapes[check], readEvidenceSource(source));
}

type EvidencePath = readonly (string | number)[];

function missingPaths(
  field: Field,
  value: Value | undefined,
  path: EvidencePath,
): EvidencePath[] {
  if (typeof field === 'string' || 'options' in field)
    return complete(field, value) ? [] : [path];
  if ('item' in field) {
    if (!Array.isArray(value) || value.length < field.minimum) return [path];
    return value.flatMap((item, index) =>
      missingPaths(field.item, item, [...path, index + 1]),
    );
  }
  const record = isObject(value) ? value : {};
  if ('variants' in field) {
    const key = record.field;
    const variant =
      typeof key === 'string' && Object.hasOwn(field.variants, key)
        ? field.variants[key]
        : undefined;
    return variant ? missingPaths(variant, record, path) : [[...path, 'field']];
  }
  return Object.entries(field.fields).flatMap(([key, child]) => {
    if (typeof child === 'object' && 'optional' in child) {
      return Object.hasOwn(record, key)
        ? missingPaths(child.optional, record[key], [...path, key])
        : [];
    }
    return missingPaths(child, record[key], [...path, key]);
  });
}

export function missingEvidenceFields(check: CheckId, source: string) {
  return missingPaths(shapes[check], readEvidenceSource(source), [check]);
}
