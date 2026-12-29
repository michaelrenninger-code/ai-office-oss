import type { Table, Column } from './use-office-profile.js';
import { z } from 'zod';
import { deadlineReview } from '../../../server/providers/crm/office-deadline-review.js';
import { validDay } from '../../../server/providers/crm/office-fall-time.js';

export const caseInputs = [
  'subject',
  'purpose',
  'source',
  'section',
  'version',
  'day',
  'expires',
] as const;
export const optionalCaseInputs = [
  'correspondent',
  'participantRole',
  'required',
  'deadlineOrigin',
  'deadlineGap',
  'deadlineZone',
  'deadlineBasis',
] as const;
export type CaseInput = Record<(typeof caseInputs)[number], string> &
  Partial<Record<(typeof optionalCaseInputs)[number], string>>;
const casePrefix = 'case.';
const uuidSchema = z.uuid();
const maxFieldName = 64;
const maxFields = 120;

function existingBindings(table: Table) {
  const keys = new Set<string>();
  const scoped = new Set<string>();
  let legacyDeadline: string | undefined;
  for (const field of table.fields) {
    const options = field.options;
    if (!options?.fieldEN.startsWith(casePrefix)) continue;
    const binding = options.fieldEN.slice(casePrefix.length);
    const [scope, key, ...extra] = binding.split('.');
    const normalized = binding.toLowerCase();
    if (!scope || extra.length || keys.has(normalized)) return undefined;
    keys.add(normalized);
    if (key !== undefined) {
      if (
        !key ||
        !uuidSchema.safeParse(scope).success ||
        (key === 'deadlineField' && options.recordValue !== scope)
      )
        return undefined;
      // Even an archived or incomplete group retains its reserved deadline ID.
      scoped.add(scope.toLowerCase());
    } else if (scope === 'deadlineField') {
      legacyDeadline = options.recordValue.trim().toLowerCase();
      if (!legacyDeadline) return undefined;
    }
  }
  if (legacyDeadline && scoped.has(legacyDeadline)) return undefined;
  if (legacyDeadline) scoped.add(legacyDeadline);
  return { hasCase: keys.size > 0, bound: scoped };
}

export function deadlineChoices(table: Table) {
  if (table.restricted !== 'Eigentümer' || table.kind !== 'Eigene Tabelle')
    return [];
  const existing = existingBindings(table);
  const ids = new Set(table.fields.map((field) => field.id.toLowerCase()));
  if (!existing || ids.size !== table.fields.length) return [];
  return table.fields.filter(
    (f) =>
      f.type === 'Datum' &&
      f.read &&
      !f.archived &&
      !f.protected &&
      f.options?.visible.includes('Leitung') &&
      !f.options.fieldEN.startsWith(casePrefix) &&
      validDay(f.options.recordValue) &&
      !existing.bound.has(f.id.toLowerCase()) &&
      (!existing.hasCase || uuidSchema.safeParse(f.id).success),
  );
}

// Append reviewed metadata only. The original column keeps its ID, value,
// type and access flags. Never infer a mailbox account from a free-text source.
export function caseColumns(
  profileId: string,
  table: Table,
  fieldId: string,
  input: CaseInput,
  uuid: () => string,
  name: (key: string) => string,
): Column[] {
  const deadline = deadlineChoices(table).find((f) => f.id === fieldId);
  if (
    !profileId ||
    !deadline ||
    caseInputs.some((key) => !input[key].trim() || input[key].length > 500) ||
    !validDay(input.day) ||
    !validDay(input.expires) ||
    Date.parse(input.expires) <= Date.now() ||
    input.day >= input.expires
  )
    return [];
  const correspondent = input.correspondent?.trim();
  const participantRole = input.participantRole?.trim();
  if (participantRole && (!correspondent || participantRole.length > 120))
    return [];
  const required = input.required?.trim();
  if (correspondent && !z.email().max(254).safeParse(correspondent).success)
    return [];
  if (
    required &&
    (required.length > 500 || required.split('|').some((v) => !v.trim()))
  )
    return [];
  const review = deadlineReview.safeParse(
    Object.fromEntries(Object.entries(input).filter(([, v]) => v?.trim())),
  );
  if (!review.success) return [];
  const values = {
    ...review.data,
    ...(correspondent ? { correspondent } : {}),
    ...(participantRole ? { participantRole } : {}),
    ...(required ? { required } : {}),
    ...Object.fromEntries(caseInputs.map((k) => [k, input[k].trim()])),
    account: 'profile:' + profileId,
    revoked: '0',
    type: table.name,
    views: '9',
    catalog: table.name,
    destination: input.subject.trim(),
    deadlineField: deadline.id,
    deadlineState: 'open',
  };
  const entries = Object.entries(values);
  if (entries.length + table.fields.length > maxFields) return [];

  const additional = table.fields.some((f) =>
    f.options?.fieldEN.startsWith(casePrefix),
  );
  const prefix = additional ? casePrefix + deadline.id + '.' : casePrefix;
  const suffix = additional ? ' · ' + deadline.name.slice(0, 24).trimEnd() : '';
  const names = new Set(table.fields.map((field) => field.name.toLowerCase()));
  const ids = new Set(
    [table.id, ...table.fields.map((field) => field.id)].map((id) =>
      id.toLowerCase(),
    ),
  );
  const fields: Column[] = [];
  for (const [key, recordValue] of entries) {
    const label = name(key).trim();
    if (!label || /[./\\\p{Cc}]/u.test(label)) return [];
    const fieldName = additional
      ? label.slice(0, maxFieldName - suffix.length).trimEnd() + suffix
      : label;
    const normalized = fieldName.toLowerCase();
    if (
      fieldName.length > maxFieldName ||
      /^(constructor|prototype|__proto__|toString)$/i.test(fieldName) ||
      names.has(normalized)
    )
      return [];
    const id = uuid();
    const normalizedId = id.toLowerCase();
    if (!uuidSchema.safeParse(id).success || ids.has(normalizedId)) return [];
    names.add(normalized);
    ids.add(normalizedId);
    fields.push({
      id,
      name: fieldName,
      type: key === 'day' || key === 'expires' ? 'Datum' : 'Text',
      read: true,
      write: false,
      options: {
        fieldEN: prefix + key,
        recordValue,
        choices: '',
        mandatory: false,
        initial: '',
        relation: '',
        legacy: false,
        visible: ['Leitung'],
        currency: '',
      },
    });
  }
  return fields;
}
