import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { digest } from './c-profile.js';
import {
  drawingNumber,
  evidenceLines,
} from './office-original-mail-evidence.js';

const industryLabel = /^(?:Branche|Industry)\s*[:：]/iu;
const partLabel = /^(?:Teileklasse|Part class)\s*[:：]/iu;
const industryValue = /^\p{L}[\p{L}\p{M}\d &+().-]{0,99}$/u;
const unresolvedIndustry =
  /\b(?:kein(?:e|en|er|es)?|nicht|weder|unklar|unbekannt|unbestätigt|mutmaßlich|eventuell|möglicherweise|ehemals|früher|oder|bzw|no|not|none|neither|unknown|unconfirmed|possibly|formerly|previously|or|maybe)\b/iu;
const groupClaim =
  /^(?:Konzern(?:branche|teileklasse)?|Unternehmensgruppe|Group(?: industry| part class)?)\s*[:：]/iu;
const companyScope =
  /^(?:Geltung|Scope)\s*[:：]\s*(?:Firma|Unternehmen|Company)\s*$/iu;
const scopeLabel = /^(?:Geltung|Scope)\s*[:：]/iu;
const row = z.object({
  id: z.string().min(1),
  factKey: z.string().min(1),
  revision: z.int().positive(),
  grade: z.string(),
  label: z.string(),
  kind: z.string(),
  state: z.string(),
  companyId: z.string(),
  contactId: z.string(),
  scope: z.string(),
  sourceId: z.string(),
  source: z.string().nullable(),
  locator: z.string().nullable(),
});
type Fact = z.infer<typeof row>;
type Field = 'industry' | 'part-class';
type Location = {
  accountId: string;
  messageId: string;
  attachment?: { id: string; fingerprint: string };
};

function industryValueOf(value: string) {
  return industryValue.test(value) && !unresolvedIndustry.test(value)
    ? value
    : undefined;
}

function partValueOf(value: string) {
  if (/^(?:Verbindungselemente|Fasteners)$/iu.test(value))
    return 'Verbindungselemente';
  if (/^(?:Andere Teileklasse|Other part class)$/iu.test(value))
    return 'Andere Teileklasse';
}

const fields = [
  {
    field: 'industry',
    kind: 'customerIndustry',
    label: industryLabel,
    parse: industryValueOf,
  },
  { field: 'part-class', kind: 'part', label: partLabel, parse: partValueOf },
] as const;

function evidenceLocator({ accountId, messageId, attachment }: Location) {
  const mailLocator = `mail:${encodeURIComponent(accountId)}:${encodeURIComponent(messageId)}`;
  return attachment
    ? `${mailLocator}:attachment:${encodeURIComponent(attachment.id)}:${attachment.fingerprint}`
    : mailLocator;
}

// Resolve current editions before applying grade and provenance. A newer
// reassignment or downgrade must not revive an older, favorable entry.
async function potentialFacts(
  q: QueryAdapter,
  scope: string,
  companyId: string,
  locator: string,
) {
  return q
    .selectFrom('officeAcqFacts as f')
    .leftJoin('officeAcqSources as s', (join) =>
      join
        .onRef('s.id', '=', 'f.sourceId')
        .onRef('s.mandateId', '=', 'f.mandateId'),
    )
    .select([
      'f.id',
      'f.factKey',
      'f.revision',
      'f.grade',
      'f.label',
      'f.kind',
      'f.state',
      'f.companyId',
      'f.contactId',
      'f.scope',
      'f.sourceId',
      's.source',
      's.locator',
    ])
    .where('f.mandateId', '=', scope)
    .where((eb) =>
      eb(
        'f.factKey',
        'in',
        eb
          .selectFrom('officeAcqFacts as scoped')
          .select('scoped.factKey')
          .where('scoped.mandateId', '=', scope)
          .where('scoped.companyId', '=', companyId)
          .where('scoped.contactId', '=', '')
          .where(
            'scoped.kind',
            'in',
            fields.map(({ kind }) => kind),
          )
          .where(
            'scoped.sourceId',
            'in',
            eb
              .selectFrom('officeAcqSources as source')
              .select('source.id')
              .where('source.mandateId', '=', scope)
              .where('source.source', '=', 'Mail')
              .where('source.locator', '=', locator),
          ),
      ),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('officeAcqFacts as newer')
            .select('newer.id')
            .whereRef('newer.factKey', '=', 'f.factKey')
            .whereRef('newer.mandateId', '=', 'f.mandateId')
            .whereRef('newer.revision', '>', 'f.revision'),
        ),
      ),
    )
    .orderBy('f.factKey')
    .orderBy('f.id')
    .limit(101)
    .execute();
}

export async function mailPotentialDocument(
  q: QueryAdapter,
  scope: string,
  source: Location,
  companyId: string,
  text: string,
) {
  const lines = evidenceLines(text);
  if (
    lines.some(
      (line) =>
        groupClaim.test(line) ||
        (scopeLabel.test(line) && !companyScope.test(line)),
    )
  )
    return;
  const drawing = drawingNumber(lines);
  if (
    !drawing &&
    !fields.some(({ label }) => lines.some((line) => label.test(line)))
  )
    return;
  const ref = source.attachment?.id ?? source.messageId;
  const companyEvidence = drawing
    ? { companyId, drawingNumber: drawing, ref }
    : undefined;
  const locator = evidenceLocator(source);
  const stored = await potentialFacts(q, scope, companyId, locator);
  const claims: {
    companyId: string;
    ref: string;
    grade: 'A' | 'B';
    scope: 'company';
    field: Field;
    value: string;
  }[] = [];
  const unresolved = new Set<Field>();
  if (stored.length > 100) {
    for (const { field } of fields) unresolved.add(field);
  } else {
    const byKey = new Map<string, Fact[]>();
    for (const raw of stored) {
      const fact = row.safeParse({
        ...raw,
        revision: Number(raw.revision),
      }).data;
      if (!fact) {
        for (const { field } of fields) unresolved.add(field);
        continue;
      }
      const current = byKey.get(fact.factKey) ?? [];
      current.push(fact);
      byKey.set(fact.factKey, current);
    }
    for (const descriptor of fields) {
      const { field, kind, label, parse } = descriptor;
      const matching = (fact: Fact) =>
        fact.kind === kind &&
        fact.companyId === companyId &&
        fact.contactId === '' &&
        fact.scope === 'company' &&
        fact.state === 'verified' &&
        fact.source === 'Mail' &&
        fact.locator === locator &&
        (fact.grade === 'A' || fact.grade === 'B');
      const facts = [];
      for (const current of byKey.values()) {
        const relevant = current.filter(matching);
        if (!relevant.length) continue;
        if (
          relevant.length !== current.length ||
          relevant.some(
            (fact) =>
              fact.grade !== relevant[0].grade ||
              fact.label !== relevant[0].label ||
              fact.sourceId !== relevant[0].sourceId,
          )
        ) {
          unresolved.add(field);
          continue;
        }
        facts.push(...relevant);
      }
      if (!facts.length) continue;
      const rawValues = lines
        .filter((line) => label.test(line))
        .map((line) => parse(line.replace(label, '').trim()));
      const [value] = rawValues;
      if (
        !value ||
        rawValues.some((current) => current !== value) ||
        facts.some((fact) => parse(fact.label) !== value)
      ) {
        unresolved.add(field);
        continue;
      }
      if (!unresolved.has(field))
        claims.push({
          companyId,
          ref,
          grade: facts.some(({ grade }) => grade === 'A') ? 'A' : 'B',
          scope: 'company',
          field,
          value,
        });
    }
  }
  return {
    fields: {
      companyId,
      ...(companyEvidence && { companyEvidence }),
      claims,
      ...(unresolved.size && { unresolvedPotential: [...unresolved] }),
    },
    versions: digest(stored),
  };
}
