import { z } from 'zod';

// Ids cross the developer boundary. Values are the persisted OfficeDesk
// vocabulary and stay stable even when a caption changes.
const option = (id: string, value: string, label = value) => ({
  id,
  value,
  label,
});
export const officeAgentFields = [
  {
    id: 'name',
    field: 'Name',
    kind: 'text',
    section: 'Auftrag',
    required: true,
    limit: 140,
    purpose: 'Name within this profile',
  },
  {
    id: 'task',
    field: 'Aufgabe',
    kind: 'text',
    section: 'Auftrag',
    required: true,
    limit: 2000,
    purpose: 'Intended assignment',
  },
  {
    id: 'model',
    field: 'Modell',
    kind: 'select',
    section: 'Arbeitsweise',
    required: true,
    purpose: 'Office model preset',
    options: [
      option('compact', 'Kompakt'),
      option('analysis', 'Analyse'),
      option('local', 'Lokal'),
    ],
  },
  {
    id: 'instruction',
    field: 'Anweisung',
    kind: 'text',
    section: 'Arbeitsweise',
    required: true,
    limit: 12000,
    purpose: 'Instructions for the assignment',
  },
  {
    id: 'skills',
    field: 'Skills',
    kind: 'multiple',
    section: 'Zugriff',
    required: false,
    purpose: 'Skills used in the draft',
    options: [
      option('extract', 'Extraktion'),
      option('reconcile', 'Abgleich'),
      option('compose', 'Formulierung'),
      option('research', 'Recherche'),
    ],
  },
  {
    id: 'tools',
    field: 'Werkzeuge',
    kind: 'multiple',
    section: 'Zugriff',
    required: false,
    purpose: 'Tool access. Developer proposals may only remove stored access.',
    restrict: true,
    options: [
      option('mailbox', 'Postfach'),
      option('table', 'Tabelle'),
      option('pdf', 'PDF'),
      option('draft', 'Entwurf'),
    ],
  },
  {
    id: 'actions',
    field: 'Aktionen',
    kind: 'multiple',
    section: 'Zugriff',
    required: false,
    purpose:
      'Allowed actions. Developer proposals may only remove stored access.',
    restrict: true,
    options: [option('read', 'lesen'), option('suggest', 'vorschlagen')],
  },
  {
    id: 'knowledge',
    field: 'Wissen',
    kind: 'select',
    section: 'Zugriff',
    required: false,
    purpose:
      'Profile knowledge. Enabling access requires the manual path. Use also requires a PDF tool and read access.',
    restrict: true,
    options: [
      option('none', 'Kein Zugriff'),
      option('profile', 'Profilwissen'),
    ],
  },
] as const;

type AgentField = (typeof officeAgentFields)[number];
type Values = Record<string, string>;

type OfficeOption = ReturnType<typeof option>;
type OfficeFormField = {
  id: string;
  field: string;
  section: string;
  options?: readonly OfficeOption[];
};

export function officeAgentOptionValues(
  options: readonly OfficeOption[],
  ids: readonly string[],
) {
  if (
    new Set(ids).size !== ids.length ||
    ids.some((id) => !options.some((entry) => entry.id === id))
  )
    return undefined;
  return options
    .filter((entry) => ids.includes(entry.id))
    .map((entry) => entry.value);
}

// Supply the existing picker with persisted values. Display captions through
// officeAgentOptionLabel so translated or renamed captions never change them.
export function officeAgentFormGroups(
  fields: readonly OfficeFormField[] = officeAgentFields,
) {
  const groups = new Map<string, [string, ...string[]]>();
  for (const field of fields) {
    const group = groups.get(field.section) ?? [field.section];
    const choices = field.options?.map((entry) => entry.value) ?? [];
    if (field.id === 'model') choices.unshift('');
    group.push([field.field, ...choices].join('|'));
    groups.set(field.section, group);
  }
  return [...groups.values()];
}

export function officeAgentOptionLabel(
  field: string,
  value: string,
  fields: readonly OfficeFormField[] = officeAgentFields,
) {
  const definition = fields.find((entry) => entry.field === field);
  return (
    definition?.options?.find((entry) => entry.value === value)?.label ?? value
  );
}

export const officeAgentDraftView = z.strictObject({
  Name: z.string().max(140).optional(),
  Aufgabe: z.string().max(2000).optional(),
  Anweisung: z.string().max(12000).optional(),
  Modell: z.string().max(80).optional(),
  Skills: z.string().max(200).optional(),
  Werkzeuge: z.string().max(200).optional(),
  Aktionen: z.string().max(200).optional(),
  Wissen: z.string().max(80).optional(),
  Tabellen: z.string().max(80).optional(),
});
export type OfficeAgentDraftView = z.infer<typeof officeAgentDraftView>;

export function agentDraftView(value: Values): OfficeAgentDraftView {
  return officeAgentDraftView.parse(
    Object.fromEntries(
      Object.keys(officeAgentDraftView.shape)
        .filter((key) => Object.hasOwn(value, key))
        .map((key) => [key, value[key]]),
    ),
  );
}

export const officeAgentProposalChanges = z
  .strictObject({
    name: z.string().trim().min(1).max(officeAgentFields[0].limit).optional(),
    task: z.string().trim().min(1).max(officeAgentFields[1].limit).optional(),
    model: z.string().max(80).optional(),
    instruction: z
      .string()
      .trim()
      .min(1)
      .max(officeAgentFields[3].limit)
      .optional(),
    skills: z.array(z.string().max(80)).max(8).optional(),
    tools: z.array(z.string().max(80)).max(8).optional(),
    actions: z.array(z.string().max(80)).max(8).optional(),
    knowledge: z.string().max(80).optional(),
  })
  .refine((value) => Object.values(value).some((entry) => entry !== undefined));

const storedList = (value: string | undefined) =>
  value ? value.split(/,\s*/u) : [];

export function agentFieldValues(field: AgentField, value: Values) {
  if (field.id === 'actions' && value.Aktionen === undefined) {
    if (value.Tabellen === 'Änderungen vorschlagen')
      return ['lesen', 'vorschlagen'];
    if (value.Tabellen === 'Lesen') return ['lesen'];
  }
  return storedList(value[field.field]);
}

export function agentTableAccess(actions: readonly string[]) {
  return !actions.includes('lesen')
    ? 'Kein Zugriff'
    : actions.includes('vorschlagen')
      ? 'Änderungen vorschlagen'
      : 'Lesen';
}

export function invalidAgentDraftField(value: Values, before: Values = {}) {
  for (const field of officeAgentFields) {
    const current = value[field.field];
    if (field.required && !current?.trim()) return field.field;
    if (!current || field.kind === 'text') continue;
    // Existing legacy option strings can survive an unrelated manual edit.
    if (field.id !== 'model' && current === before[field.field]) continue;
    const choices = new Set(field.options.map((option) => option.value));
    const selected =
      field.kind === 'multiple' ? storedList(current) : [current];
    if (selected.some((entry) => !choices.has(entry))) return field.field;
  }
}
