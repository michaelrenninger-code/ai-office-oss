import { companyCountrySelection } from './office-editor-country.js';
import { safePart } from './office-file-rule.js';
import { triggerConfig, triggerIssue } from './office-trigger.js';
import { z } from 'zod';
const text = z.string().trim().max(140);
export const formulaFieldReference = z.strictObject({
  tableId: z.uuid(),
  fieldId: z.uuid(),
  recordId: z.uuid().optional(),
});
const formulaFields = z
  .array(formulaFieldReference)
  .max(16)
  .refine(
    (fields) =>
      new Set(fields.map(({ tableId, fieldId }) => `${tableId}/${fieldId}`))
        .size === fields.length,
  );
export const sourceSettings = z
  .strictObject({
    fileSource: text
      .optional()
      .describe('Path component matched by the simulated file event.'),
    trigger: triggerConfig
      .optional()
      .describe('Typed synthetic event configuration for the selected event.'),
    akLabel: text.describe('Display label for the manual action.'),
    akView: z
      .enum(['4', '5', '9', '11', '12', '17', '18'])
      .describe('View identifier for the manual action.'),
    akChat: z
      .boolean()
      .describe('Show the manual action in its chat presentation.'),
    origin: z.enum([
      'E-Mail',
      'Kunde',
      'Tabelle',
      'Termin',
      'Aufgabe',
      'Bericht',
      'Dokument',
    ]),
    view: z.enum(['Auswahl', 'Gefilterte Liste', 'Aktueller Verlauf']),
    secondary: z.boolean().describe('Include supplemental context.'),
    depth: z
      .union([z.literal(1), z.literal(2)])
      .describe('Maximum context depth.'),
    readTables: z
      .array(z.string().min(1).max(200))
      .max(100)
      .describe(
        'Stable IDs from the current readable CRM and profile table choices.',
      ),
    formulaFields: formulaFields
      .optional()
      .describe(
        'Read selected exact formula outputs. A business record reference names the source row.',
      ),
    parts: z
      .array(z.enum(['Mailtext', 'Anhänge']))
      .max(2)
      .describe('Message parts available to the flow.'),
    before: text.describe(
      'Expected prior CRM value. Empty leaves it unrestricted.',
    ),
    after: text.describe(
      'Expected new CRM value. Empty leaves it unrestricted.',
    ),
    time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    repeat: z.enum([
      'Einmalig',
      'Werktags',
      'Wöchentlich',
      'Täglich',
      'Monatlich',
      'Eigenes Intervall',
    ]),
    wait: z
      .number()
      .int()
      .min(1)
      .max(3650)
      .describe(
        'Whole days before a missing-reply event can match. When offerMinimumCents is set, count calendar days from the offer date.',
      ),
    offerMinimumCents: z
      .int()
      .nonnegative()
      .optional()
      .describe(
        'Inclusive minimum offer amount in EUR cents for a personal reminder.',
      ),
    logic: z
      .enum(['Alle', 'Mindestens eine'])
      .describe(
        'Whether all configured conditions must match or any one may match.',
      ),
    conditions: z
      .array(
        z.enum([
          'Profil passt',
          'Anhang vorhanden',
          'Wert geändert',
          'Antwort erhalten',
        ]),
      )
      .max(4),
    companyCountries: companyCountrySelection.optional(),
    filter: text.describe('Required substring in the source text.'),
    except: text.describe(
      'Substring that excludes the source even when the filter matches.',
    ),
  })
  .refine((s) =>
    [s.parts, s.readTables, s.conditions].every(
      (a) => a.length === new Set(a).size,
    ),
  )
  .superRefine((s, context) => {
    const issue = s.trigger && triggerIssue(s.trigger, s);
    if (issue)
      context.addIssue({ code: 'custom', path: ['trigger'], message: issue });
  });
export const eventFacts = z.strictObject({
  fileSource: text.optional(),
  localDay: z.iso.date().optional(),
  receivedAt: z.iso.datetime({ offset: true }).optional(),
  sentAt: z.iso.datetime({ offset: true }).optional(),
  sender: z.string().trim().max(180).optional(),
  attachment: z.boolean(),
  fileName: z.string().trim().max(2000).optional(),
  customer: text.optional(),
  before: text,
  after: text,
  weekday: z.number().int().min(1).max(7),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
});
export function excluded(
  s: z.infer<typeof sourceSettings>,
  event: string,
  input: {
    source: string;
    eventFacts?: z.infer<typeof eventFacts>;
    facts?: { elapsed: number; signal: string };
  },
  triggerChecked = false,
) {
  const f = input.eventFacts;
  if (
    event === 'Datei' &&
    (s.origin !== 'Dokument' ||
      !s.fileSource ||
      !safePart(s.fileSource) ||
      f?.fileSource !== s.fileSource ||
      !f.attachment ||
      !f.fileName ||
      !safePart(f.fileName))
  )
    return 'Dateiquelle oder Dateiname passt nicht';
  const contains = (word: string) =>
    input.source.toLocaleLowerCase('de').includes(word.toLocaleLowerCase('de'));
  if (s.except && contains(s.except)) return 'Ausnahme greift';
  if (s.filter && !contains(s.filter)) return 'Suchtext fehlt';
  if (
    event === 'CRM-Änderung' &&
    (!f ||
      f.before === f.after ||
      (s.before && f.before !== s.before) ||
      (s.after && f.after !== s.after))
  )
    return 'Wertwechsel passt nicht';
  if (
    event === 'Zeitplan' &&
    !triggerChecked &&
    (!f || s.time !== f.time || (s.repeat === 'Werktags' && f.weekday > 5))
  )
    return 'Außerhalb des Zeitplans';
  if (
    event === 'Antwort fehlt' &&
    !triggerChecked &&
    (!input.facts ||
      input.facts.elapsed < s.wait ||
      input.facts.signal === 'Fachliche Antwort')
  )
    return 'Antwort vorhanden oder Frist offen';
  if (/Mail|Antwort/.test(event) && !s.parts.length)
    return 'Kein Nachrichtenteil ausgewählt';
  const checks = s.conditions.map(
    (k) =>
      k === 'Profil passt' ||
      (k === 'Anhang vorhanden'
        ? !!f?.attachment
        : k === 'Wert geändert'
          ? !!f && f.before !== f.after
          : !(triggerChecked && event === 'Antwort fehlt') &&
            input.facts?.signal === 'Fachliche Antwort'),
  );
  if (
    checks.length &&
    !(s.logic === 'Alle' ? checks.every(Boolean) : checks.some(Boolean))
  )
    return 'Bedingung nicht erfüllt';
}
