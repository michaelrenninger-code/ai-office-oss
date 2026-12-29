import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { measure } from './office-measure.js';
import type { officeProfileField } from './office-profile.js';

export const fieldType = z.enum([
  'Text',
  'Datum',
  'Zahl',
  'Dezimalzahl',
  'Ja/Nein',
  'Datum und Uhrzeit',
  'Ganzzahl',
  'Betrag',
  'E-Mail',
  'Währung',
  'Beziehung',
  'Auswahlliste',
  'Mehrfachauswahl',
]);
const optionName = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[^,\p{Cc}]+$/u);
const identifiers = z.array(optionName).min(1).max(120);
const common = {
  initial: z.string().trim().min(1).max(500).optional(),
  fieldEN: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^(?!case\.)[^\p{Cc}]+$/iu)
    .optional(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/u)
    .optional(),
  measure: measure.optional(),
};
export const columnInput = z.strictObject({
  ...common,
  labels: identifiers.optional(),
  initialLabels: identifiers.optional(),
  relation: z.string().trim().min(1).max(64).optional(),
});
export const columnSettings = z.strictObject({
  ...common,
  items: z
    .array(
      z.strictObject({ id: z.uuid(), label: optionName, initial: z.boolean() }),
    )
    .min(1)
    .max(120)
    .optional(),
  relationId: z.uuid().optional(),
});
type Settings = z.infer<typeof columnSettings>;
type Area = { id: string; name: string };
const normalize = (value: string) => value.normalize('NFKC').toLowerCase();
export function bindSettings(
  input: z.infer<typeof columnInput>,
  areas: Area[],
) {
  const { relation, labels, initialLabels, ...rest } = input;
  const matches = relation
    ? areas.filter((a) => normalize(a.name) === normalize(relation))
    : [];
  if (
    (relation && matches.length !== 1) ||
    (initialLabels &&
      (new Set(initialLabels).size !== initialLabels.length ||
        initialLabels.some((label) => !labels?.includes(label))))
  )
    return;
  return {
    ...rest,
    ...(relation && { relationId: matches[0].id }),
    ...(labels && {
      items: labels.map((label) => ({
        id: randomUUID(),
        label,
        initial: initialLabels?.includes(label) ?? false,
      })),
    }),
  };
}

// Materialize the native read-only schema exclusively from the reviewed data.
// Options and relations are assigned once and survive corrections by ID.
export function nativeField(
  type: z.infer<typeof fieldType>,
  settings: Settings | undefined,
  areas: Area[],
  ids: Set<string>,
): Pick<z.infer<typeof officeProfileField>, 'options'> | undefined {
  const { fieldEN, items, relationId, currency, measure } = settings ?? {};
  const relation = areas.find((a) => a.id === relationId);
  if (
    (settings?.initial && (items || relationId)) ||
    (type === 'Beziehung') !== !!relationId ||
    (relationId && !relation) ||
    (type === 'Währung') !== !!currency ||
    (type === 'Auswahlliste' || type === 'Mehrfachauswahl') !== !!items ||
    (measure && !['Zahl', 'Ganzzahl', 'Dezimalzahl'].includes(type))
  )
    return;
  if (!settings) return {};
  const initial = items?.filter((i) => i.initial) ?? [];
  if (items) {
    if (
      new Set(items.map((i) => normalize(i.label))).size !== items.length ||
      (type === 'Auswahlliste' && initial.length > 1)
    )
      return;
    for (const item of items) {
      if (ids.has(item.id)) return;
      ids.add(item.id);
    }
  }
  return {
    options: {
      fieldEN: fieldEN ?? '',
      currency: currency ?? '',
      choices: items?.map((i) => i.label).join(', ') ?? '',
      mandatory: false,
      legacy: false,
      recordValue: '',
      initial: settings.initial ?? initial.map((i) => i.label).join(', '),
      visible: ['Leitung'],
      relation: relation?.name ?? '',
      ...(relation && { relationTableId: relation.id }),
      ...(measure && { measure }),
      ...(items && {
        selection: {
          version: 1,
          items: items.map(({ id, label }) => ({ id, label })),
          initialIds: initial.map((i) => i.id),
          recordIds: [],
        },
      }),
    },
  };
}
