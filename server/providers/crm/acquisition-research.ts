import { isEvidence, verifiedPart, type Fact } from './acquisition-model.js';

const norm = (s: string) => s.normalize('NFKC').trim().toLowerCase();
const tokens = (s: string) =>
  norm(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const unknown =
  /(?:\b(?:unbekannt|offen|fehlt|unklar|nicht|kein(?:e|en|er|es)?|ohne|unknown|missing|unconfirmed|not|no|pending|tbd)\b|\?|未知|缺失|未确认)/iu;
const fields = new Set([
  'part',
  'application',
  'program',
  'purchasing',
  'customerIndustry',
  'industryDetail',
]);

// An attributed, current source can establish a research finding. It never establishes demand.
function eligible(f: Fact) {
  return (
    f.scope === 'company' &&
    f.state === 'verified' &&
    fields.has(f.kind) &&
    (f.kind === 'part' ? verifiedPart(f) : f.grade !== 'C') &&
    isEvidence(f) &&
    Number.isSafeInteger(f.revision) &&
    f.revision > 0
  );
}

function relevant(facts: Fact[], contactId?: string) {
  return facts.filter(
    (f) =>
      eligible(f) && (!f.contactId || (contactId && contactId === f.contactId)),
  );
}

export function projectSearchText(facts: Fact[], contactId?: string) {
  return relevant(facts, contactId)
    .map((f) => [f.label, f.detail, f.source, f.locator].join(' '))
    .join(' ');
}

function matches(f: Fact, term: string) {
  const keyword = tokens(term).join(' ');
  if (!keyword) return false;
  const contains = (s: string) =>
    (' ' + tokens(s).join(' ') + ' ').includes(' ' + keyword + ' ');
  // Require a value or concrete statement, never a field heading by itself.
  const fragments = [f.label, ...f.detail.split(/[;\n。]/u)];
  if (
    tokens(f.label).join(' ') === keyword &&
    !unknown.test(f.detail) &&
    tokens(f.detail).length
  )
    return true;
  return fragments.some((fragment) => {
    if (unknown.test(fragment) || !contains(fragment)) return false;
    const value = tokens(fragment).join(' ').replace(keyword, '').trim();
    return !!value;
  });
}

export function projectResearch(
  facts: Fact[],
  instruction: string,
  contactId?: string,
) {
  const candidates = relevant(facts, contactId);
  const checks = new Map<string, string[]>(),
    labels = new Set<string>();
  const hits = new Set<string>();
  for (const line of instruction.split(/\r?\n/u)) {
    const [field, ...values] = line.split(/[:：]/u);
    const [term, note] = values
      .join(':')
      .split(/→|->/u)
      .map((x) => x.trim());
    if (!term) continue;
    const required = /^(prüfe|check|检查)$/iu.test(field.trim());
    const attribute = /^(merkmal|attribute|match|特征)$/iu.test(field.trim());
    if (!required && !attribute) continue;
    const ids = candidates.filter((f) => matches(f, term)).map((f) => f.id);
    for (const id of ids) hits.add(id);
    if (required) checks.set(term, ids);
    if (attribute && ids.length && note) labels.add('Texthinweis · ' + note);
  }
  const findings = [...checks].map(([term, evidenceIds]) => ({
    term,
    evidenceIds,
  }));
  const missing = findings
    .filter((x) => !x.evidenceIds.length)
    .map((x) => x.term);
  const evidence = candidates
    .filter((f) => hits.has(f.id) || (!checks.size && !hits.size))
    .map(({ id, revision, label, source, locator, kind, grade, detail }) => ({
      id,
      revision,
      label,
      source,
      locator,
      kind,
      grade,
      detail,
    }));
  return {
    research: { evidence, checks: findings, missing },
    labels: [...labels],
    questions: missing.map((term) => term + ' · Beleg fehlt'),
  };
}

type Firm = { id: string; name: string };
type Reference = { name: string; id: string; products: Fact[] };

// Only a unique company already selected within the project can be a comparator.
// A changed reference is a dependency of every candidate's saved review.
export function researchReference<T extends Firm>(
  instruction: string,
  rows: T[],
  factsFor: (company: T) => Fact[],
): Reference | undefined {
  const names = instruction
    .split(/\r?\n/u)
    .flatMap(
      (line) =>
        line
          .match(/^\s*(?:Referenz|Reference|参考企业)\s*[:：]\s*(.+)$/iu)?.[1]
          ?.trim() || [],
    );
  if (!names.length) return;
  const candidates = rows.filter(
    (row) =>
      names.length === 1 &&
      (row.id === names[0] || norm(row.name) === norm(names[0])),
  );
  if (candidates.length !== 1) return { name: '', id: '', products: [] };
  const company = candidates[0];
  return {
    id: company.id,
    name: company.name,
    products: relevant(factsFor(company)).filter(
      (f) => f.companyId === company.id && comparable(f),
    ),
  };
}

function comparable(f: Fact) {
  return (
    ['part', 'application'].includes(f.kind) &&
    !!f.label.trim() &&
    !unknown.test(f.label) &&
    !unknown.test(f.detail)
  );
}

export function compareReference(
  reference: Reference | undefined,
  companyId: string,
  facts: Fact[],
) {
  const pairs: {
    companyId: string;
    referenceId: string;
    factId: string;
    referenceFactId: string;
    revision: number;
    referenceRevision: number;
  }[] = [];
  const labels: string[] = [],
    questions: string[] = [];
  if (reference) {
    if (!reference.id)
      questions.push('Eine eindeutige Referenzfirma im Projekt wählen.');
    else if (!reference.products.length)
      questions.push('Produkt oder Anwendung der Referenzfirma belegen.');
    else if (reference.id === companyId)
      labels.push('Referenzfirma · ' + reference.name);
    else {
      const current = relevant(facts).filter(
        (f) => f.companyId === companyId && comparable(f),
      );
      for (const a of current)
        for (const b of reference.products) {
          if (
            a.kind !== b.kind ||
            norm(a.label) !== norm(b.label) ||
            a.sourceId === b.sourceId
          )
            continue;
          pairs.push({
            companyId,
            referenceId: reference.id,
            factId: a.id,
            referenceFactId: b.id,
            revision: a.revision,
            referenceRevision: b.revision,
          });
          if (labels.length < 3)
            labels.push(
              'Vergleich mit ' +
                reference.name +
                ' · ' +
                a.label +
                ' · ' +
                a.source +
                ' · ' +
                a.locator +
                ' / ' +
                b.source +
                ' · ' +
                b.locator,
            );
          break;
        }
      if (!pairs.length)
        questions.push(
          'Übereinstimmendes Produkt oder Anwendung mit ' +
            reference.name +
            ' anhand eigener Belege prüfen.',
        );
    }
  }
  return { pairs, labels, questions };
}
