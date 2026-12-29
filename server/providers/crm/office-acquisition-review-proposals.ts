import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { conditions, type Actor } from './authorization.js';
import { signaturePreview, type SignatureField } from './c-help.js';
import { acquisitionUrl } from './office-acquisition-review-reader.js';
import { CrmError, toText } from './schema.js';
import type { CrmService } from './service.js';

export const suppliedWebsite = z.strictObject({
  url: z.string().max(512).refine(acquisitionUrl),
  text: z.string().trim().min(1).max(12_000),
});
type Website = z.output<typeof suppliedWebsite>;
type Rule = Readonly<{
  entity: 'contacts' | 'companies';
  field: string;
  from: SignatureField;
  evidence: 'signature' | 'providedWebsite';
}>;
const allowed: Record<
  Rule['entity'],
  Readonly<Partial<Record<SignatureField, string>>>
> = {
  contacts: {
    name: 'name',
    function: 'jobTitle',
    phone: 'phone',
    mobile: 'phone',
  },
  companies: { company: 'name', address: 'address', website: 'website' },
};
export type AcquisitionFieldRule = Rule;
export const defaultAcquisitionFields: readonly Rule[] = [
  { entity: 'contacts', field: 'name', from: 'name', evidence: 'signature' },
  {
    entity: 'contacts',
    field: 'jobTitle',
    from: 'function',
    evidence: 'signature',
  },
  { entity: 'contacts', field: 'phone', from: 'phone', evidence: 'signature' },
  { entity: 'contacts', field: 'phone', from: 'mobile', evidence: 'signature' },
  {
    entity: 'companies',
    field: 'name',
    from: 'company',
    evidence: 'signature',
  },
  {
    entity: 'companies',
    field: 'website',
    from: 'website',
    evidence: 'signature',
  },
  {
    entity: 'companies',
    field: 'address',
    from: 'address',
    evidence: 'providedWebsite',
  },
  {
    entity: 'companies',
    field: 'name',
    from: 'company',
    evidence: 'providedWebsite',
  },
];

export function checkedAcquisitionFields(rules: readonly Rule[]) {
  const keys = new Set<string>();
  return rules.map((rule) => {
    const key = JSON.stringify([rule.entity, rule.from, rule.evidence]);
    if (
      !allowed[rule.entity] ||
      !Object.hasOwn(allowed[rule.entity], rule.from) ||
      allowed[rule.entity][rule.from] !== rule.field ||
      !['signature', 'providedWebsite'].includes(rule.evidence) ||
      (rule.evidence === 'providedWebsite' && rule.entity !== 'companies') ||
      keys.has(key)
    )
      throw new CrmError('invalidInput', 400);
    keys.add(key);
    return { ...rule };
  });
}

// Check the source URL without fetching it. A supplied excerpt is evidence of
// its contents only. Its URL must match the selected message or CRM record.
export async function acquisitionProposals(
  crm: CrmService,
  actor: Actor,
  query: QueryAdapter,
  ids: { contacts: string; companies: string },
  message: { id: string; text: string; receivedAt: string },
  website: Website | undefined,
  rules: readonly Rule[],
) {
  const signature = signaturePreview(message.text);
  const records = {
    contacts: await crm.get(actor, 'contacts', ids.contacts, query),
    companies: await crm.get(actor, 'companies', ids.companies, query),
  };
  const proofUrl = website && acquisitionUrl(website.url);
  if (
    website &&
    ![
      acquisitionUrl(toText(records.companies.website)),
      ...signature
        .filter(({ field }) => field === 'website')
        .map(({ value }) => acquisitionUrl(value)),
    ].includes(proofUrl)
  )
    throw new CrmError('conflict', 409);
  const webFindings = website ? signaturePreview(website.text) : [];
  const proposals = [];
  for (const entity of ['contacts', 'companies'] as const) {
    const current = records[entity];
    let writable: readonly string[];
    try {
      await crm.get(actor, entity, ids[entity], query, 'update');
      writable = (await conditions(actor, entity, 'update')).fields;
    } catch (error) {
      if (!(error instanceof CrmError && [403, 404].includes(error.status)))
        throw error;
      continue;
    }
    const fields = rules.filter(
      (rule) =>
        rule.entity === entity &&
        Object.hasOwn(current, rule.field) &&
        writable.includes(rule.field),
    );
    const candidates = fields.flatMap((rule) => {
      const findings = rule.evidence === 'signature' ? signature : webFindings;
      return findings
        .filter(({ field }) => field === rule.from)
        .map(({ value, line }) => ({
          field: rule.field,
          value,
          evidence:
            rule.evidence === 'signature'
              ? {
                  kind: 'signature' as const,
                  messageId: message.id,
                  receivedAt: message.receivedAt,
                  line,
                }
              : { kind: 'providedWebsite' as const, url: proofUrl!, line },
        }));
    });
    for (const item of candidates) {
      const existing = toText(current[item.field]);
      const alternatives = candidates.some(
        ({ field, value }) => field === item.field && value !== item.value,
      );
      proposals.push({
        entity,
        recordId: ids[entity],
        ...item,
        ...(existing ? { existing } : {}),
        status:
          alternatives || (existing && existing !== item.value)
            ? ('conflict' as const)
            : existing
              ? ('confirmed' as const)
              : ('suggestion' as const),
      });
    }
  }
  return proposals;
}
