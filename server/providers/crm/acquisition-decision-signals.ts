/** Stable meanings shared across projects. Custom classifications can point to
 * a meaning, but cannot give a note or an unsupported label transactional force. */
export const decisionSignals = {
  reply: 'Persönliche Antwort',
  question: 'Kundenfrage',
  followUp: 'Wiedervorlage',
  referral: 'Persönliche Empfehlung',
  forwarded: 'Weiterleitung',
  deputy: 'Vertretung',
  successor: 'Nachfolge',
  contactChange: 'Kontaktwechsel',
  decline: 'Absage',
  objection: 'Widerspruch',
  portal: 'Portalpflicht',
  interest: 'Allgemeines Interesse',
  demand: 'Konkreter Bedarf',
  rfq: 'Konkrete Anfrage',
  sample: 'Musteranfrage',
  test: 'Testanfrage',
  offer: 'Belegtes Angebot',
  negotiation: 'Verhandlung',
  order: 'Belegter Auftrag',
  meeting: 'Terminabstimmung',
  complaint: 'Reklamation',
  internal: 'Interne Rückmeldung',
  none: 'Keine weitere Aktion',
} as const;

export type DecisionSignal = keyof typeof decisionSignals;
export type DecisionScope =
  'address' | 'contact' | 'company' | 'plant' | 'topic' | 'project';

export type DecisionAssertion = {
  kind: DecisionSignal;
  topicId: string;
  evidence: string;
  status: 'confirmed' | 'uncertain' | 'quoted' | 'negated' | 'hypothetical';
  outcomeId?: string;
  scope?: DecisionScope;
  customerDeadline?: string;
  fields?: readonly string[];
  targetContactId?: string;
  reason?: string;
  effectiveUntil?: string;
};

export type DecisionDiagnostic = {
  status?: string;
  text?: string;
  outboundOriginalId?: string;
  address?: string;
};

const diagnosis = {
  invalidAddress: 'Dauerhaft ungültiges Postfach',
  temporary: 'Temporäres Zustellproblem',
  mailboxFull: 'Postfach voll',
  policy: 'Richtlinienblockade',
  unclear: 'Zustelldiagnose offen',
} as const;

export function deliveryDiagnosis(input: DecisionDiagnostic) {
  const pattern = /(?<![\d.])[245]\.\d{1,3}\.\d{1,3}(?![\d.])/gu;
  const header = [...new Set(input.status?.match(pattern) ?? [])];
  const body = [...new Set(input.text?.match(pattern) ?? [])];
  const codes = [...new Set([...header, ...body])];
  // Ambiguous DSN excerpts can describe several recipients. Never mark an
  // address invalid when the evidence has conflicting enhanced codes.
  const code = codes.length === 1 ? codes[0] : '';
  let kind: keyof typeof diagnosis = 'unclear';
  if (/^[45]\.7\./u.test(code)) kind = 'policy';
  else if (/^[45]\.2\.2$/u.test(code)) kind = 'mailboxFull';
  else if (/^4\./u.test(code)) kind = 'temporary';
  else if (code === '5.1.1') kind = 'invalidAddress';
  return { kind, label: diagnosis[kind], code };
}

export const relationshipSignals = new Set<DecisionSignal>([
  'referral',
  'forwarded',
  'deputy',
  'successor',
  'contactChange',
]);
