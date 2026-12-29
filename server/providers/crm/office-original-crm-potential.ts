import { createHash } from 'node:crypto';
import type { QueryAdapter, Row } from '@nocobase/db';
import { z } from 'zod';
import { compileFilter, conditions, outputFields } from './authorization.js';
import { parseBusinessRecord } from './office-business-records.js';
import { originalCommercialValue } from './office-original-crm-commercial.js';
import type {
  OriginalCandidate,
  OriginalContext,
} from './office-original-contract.js';
import type { originals } from './office-native-records.js';
import {
  exactCompanyBinding,
  exactContactBinding,
  trackOriginalCoverage,
  verifyCompleteOriginalRows,
  originalProfileTables,
  type OriginalProfile,
} from './office-original-crm-tables.js';
import { returnDigest } from './office-return-store.js';
import { CrmError } from './schema.js';

const label = z.string().trim().min(1).max(255);
const grade = z.enum(['A', 'B', 'C']);
const level = z.enum(['company', 'group']);
const claimValues = {
  industry: label,
  'part-class': z.enum(['Verbindungselemente', 'Andere Teileklasse']),
  purchasing: z.enum(['responsibility', 'title']),
  contact: z.enum(['confirmed', 'uncertain']),
  mail: z.enum(['verified', 'bounced', 'uncertain']),
};
const field = z.enum([
  'industry',
  'part-class',
  'purchasing',
  'contact',
  'mail',
]);
const identitySchema = z.object({
  companyId: label,
  contactId: label.optional(),
});
type Identity = z.infer<typeof identitySchema>;
const claimSchema = identitySchema
  .extend({
    field,
    value: label,
    grade,
    scope: level,
    ref: label,
  })
  .refine(
    (claim) =>
      claimValues[claim.field].safeParse(claim.value).success &&
      !!claim.contactId ===
        (claim.field !== 'industry' && claim.field !== 'part-class'),
  );

type Claim = { claim: z.infer<typeof claimSchema>; version: unknown };
type DrawingEvidence = {
  companyId: string;
  drawingNumber: string;
  ref: string;
  version: number;
};
type NativeOriginals = Awaited<ReturnType<typeof originals>>;

const potentialBindings = new Set([
  'potential.field',
  'potential.value',
  'potential.grade',
  'potential.scope',
  'potential.reviewed',
]);
const drawingBindings = new Set(['drawing.number', 'drawing.revision']);
type Records = ReturnType<typeof originalProfileTables>;
type Table = Records['tables'][number];
type Verify = () => Promise<boolean>;
type ReadCoverage = ReturnType<typeof trackOriginalCoverage>['read'];

function profileSources(
  profile: OriginalProfile,
  bindings: ReadonlySet<string>,
) {
  return profile.model.tables.filter(
    (table) =>
      table.kind === 'Eigene Tabelle' &&
      table.fields.some(
        ({ options }) => options && bindings.has(options.fieldEN),
      ),
  );
}

function coveredRecords(
  records: Records,
  table: Table,
  { companyId, contactId }: Identity,
  read: ReadCoverage,
) {
  return read(
    contactId
      ? records.contactCoverage(table, contactId, companyId)
      : records.companyCoverage(table, companyId),
  );
}

async function profileClaims(
  records: Records,
  tables: Table[],
  identity: Identity,
  read: ReadCoverage,
) {
  const claims: Claim[] = [];
  for (const table of tables) {
    if (!records.tables.includes(table)) return;
    const kind = records.field(
      table,
      'potential.field',
      'Text',
      'Auswahlliste',
    );
    const value = records.field(
      table,
      'potential.value',
      'Text',
      'Auswahlliste',
    );
    const quality = records.field(
      table,
      'potential.grade',
      'Text',
      'Auswahlliste',
    );
    const scope = records.field(
      table,
      'potential.scope',
      'Text',
      'Auswahlliste',
    );
    const reviewed = records.field(
      table,
      'potential.reviewed',
      'Ja/Nein',
      'Ja / Nein',
    );
    if (!kind || !value || !quality || !scope || !reviewed) return;
    const rows = await coveredRecords(records, table, identity, read);
    for (const row of rows) {
      const { companyId, contactId } = identity;
      if (
        contactId
          ? exactCompanyBinding(row, companyId)
          : typeof row.nativeId === 'string' &&
            exactContactBinding(row, row.nativeId, companyId)
      )
        continue;
      const exact = contactId
        ? exactContactBinding(row, contactId, companyId)
        : exactCompanyBinding(row, companyId);
      if (!exact) return;
      const source = parseBusinessRecord(row);
      if (source.values[reviewed.id] !== true) continue;
      const claim = claimSchema.safeParse({
        ...identity,
        field: originalCommercialValue(kind, source.values[kind.id]),
        value: originalCommercialValue(value, source.values[value.id]),
        grade: originalCommercialValue(quality, source.values[quality.id]),
        scope: originalCommercialValue(scope, source.values[scope.id]),
        ref: records.ref(table, source.id),
      }).data;
      if (!claim) return;
      claims.push({ claim, version: source.revision });
    }
  }
  return claims;
}

async function profileDrawings(
  records: Records,
  tables: Table[],
  companyId: string,
  read: ReadCoverage,
) {
  const drawings: DrawingEvidence[] = [];
  for (const table of tables) {
    if (!records.tables.includes(table)) return;
    const number = records.field(table, 'drawing.number', 'Text');
    const index = records.field(table, 'drawing.revision', 'Text');
    if (!number || !index) return;
    const rows = await coveredRecords(records, table, { companyId }, read);
    for (const row of rows) {
      if (!exactCompanyBinding(row, companyId)) return;
      const source = parseBusinessRecord(row);
      const drawingNumber = label.safeParse(source.values[number.id]);
      if (
        !drawingNumber.success ||
        !label.safeParse(source.values[index.id]).success
      )
        return;
      drawings.push({
        companyId,
        drawingNumber: drawingNumber.data,
        ref: records.ref(table, source.id),
        version: source.revision,
      });
    }
  }
  return drawings;
}

function unreadableRecord(error: unknown) {
  if (!(error instanceof z.ZodError)) throw error;
}

async function readableContactFields(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  contacts: NativeOriginals,
) {
  const empty = { active: new Set<string>(), fields: [] as string[] };
  if (!contacts.size) return empty;
  const access = await conditions(actor, 'contacts', 'read');
  const fields = outputFields('contacts', access);
  if (!fields.includes('employed')) return empty;
  const active = new Set<string>();
  const ids = [...contacts.keys()];
  for (let offset = 0; offset < ids.length; offset += 400) {
    const rows = await q
      .selectFrom('crmContacts')
      .select(['id', 'companyId', 'employed', 'updatedAt'])
      .where('id', 'in', ids.slice(offset, offset + 400))
      .where((eb) => compileFilter(eb, access.scope))
      .execute();
    for (const row of rows) {
      if (
        typeof row.id !== 'string' ||
        (row.employed !== true && row.employed !== 1)
      )
        continue;
      const contact = contacts.get(row.id);
      if (
        contact?.companyId === row.companyId &&
        contact?.version === JSON.stringify(row.updatedAt)
      )
        active.add(row.id);
    }
  }
  return { active, fields };
}

// Only exact CRM context or a recorded website can use this reader.
// A caption pointing to mail, private documents or another record cannot.
function nonMailSource(source: string, locator: string, identity: Identity) {
  if (/^mail:/iu.test(locator)) return false;
  if (
    source === `crm:companies:${identity.companyId}` ||
    (identity.contactId && source === `crm:contacts:${identity.contactId}`)
  )
    return true;
  try {
    const url = new URL(source);
    return (
      !url.username &&
      !url.password &&
      ['https:', 'http:'].includes(url.protocol) &&
      !/(?:^|\.)(?:[a-z-]*mail[a-z-]*|outlook|owa)(?:\.|$)/iu.test(
        url.hostname,
      ) &&
      !/(?:^|[/_-])(?:e-?mail|messages|inbox)(?:[/_-]|$)/iu.test(url.pathname)
    );
  } catch {
    return false;
  }
}

async function acquisitionEvidence(
  q: QueryAdapter,
  scope: string,
  identity: Identity,
  allowedFields: string[],
  checks: Verify[],
) {
  const query = q
    .selectFrom('officeAcqFacts as f')
    .leftJoin('officeAcqSources as s', 'f.sourceId', 's.id')
    .select([
      'f.id',
      'f.factKey',
      'f.revision',
      'f.kind',
      'f.grade',
      'f.scope',
      'f.state',
      'f.label',
      'f.sourceId',
      'f.companyId',
      'f.contactId',
      's.mandateId as sourceMandate',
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
          .where('scoped.companyId', '=', identity.companyId)
          .where('scoped.contactId', '=', identity.contactId ?? ''),
      ),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('officeAcqFacts as newer')
            .select('newer.id')
            .whereRef('newer.mandateId', '=', 'f.mandateId')
            .whereRef('newer.factKey', '=', 'f.factKey')
            .whereRef('newer.revision', '>', 'f.revision'),
        ),
      ),
    )
    .orderBy('f.factKey')
    .orderBy('f.id');
  const rows = await query.execute();
  // Source rows have no revision counter. Scope, verification, claim value,
  // source identity and locator all contribute to the observed proof.
  function fingerprint(entries: Row[]) {
    const materialKeys = new Set(
      entries
        .filter(
          (row) =>
            row.companyId === identity.companyId &&
            row.contactId === (identity.contactId ?? '') &&
            (identity.contactId
              ? row.kind === 'purchasing' && allowedFields.includes('jobTitle')
              : row.kind === 'part' ||
                (row.kind === 'customerIndustry' &&
                  allowedFields.includes('industry'))),
        )
        .map(({ factKey }) => factKey),
    );
    // Include tied versions that could contradict a material fact.
    return returnDigest(
      entries.filter(({ factKey }) => materialKeys.has(factKey)),
    );
  }
  const expected = fingerprint(rows);
  checks.push(async () => expected === fingerprint(await query.execute()));
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    if (typeof row.factKey !== 'string' || !row.factKey) return;
    const group = groups.get(row.factKey) ?? [];
    group.push(row);
    groups.set(row.factKey, group);
  }
  const claims: Claim[] = [];
  for (const group of groups.values()) {
    const scoped = group.filter(
      (row) =>
        row.companyId === identity.companyId &&
        row.contactId === (identity.contactId ?? ''),
    );
    if (!scoped.length) continue;
    const initialClaims = claims.length;
    for (const row of scoped) {
      const revision = Number(row.revision);
      const material =
        row.state === 'verified' &&
        row.scope === 'company' &&
        (row.grade === 'A' || row.grade === 'B') &&
        (identity.contactId
          ? row.kind === 'purchasing' && allowedFields.includes('jobTitle')
          : row.kind === 'part' ||
            (row.kind === 'customerIndustry' &&
              allowedFields.includes('industry')));
      if (material && row.sourceMandate !== scope) return;
      if (
        typeof row.id !== 'string' ||
        !Number.isSafeInteger(revision) ||
        revision <= 0 ||
        row.state !== 'verified' ||
        row.sourceMandate !== scope ||
        typeof row.source !== 'string' ||
        typeof row.locator !== 'string' ||
        !row.locator.trim() ||
        !nonMailSource(row.source.trim(), row.locator.trim(), identity)
      )
        continue;
      const common = {
        ...identity,
        ref: `crm:acquisition-facts:${row.id}`,
        grade: row.grade,
        scope: row.scope,
      };
      let evidence: unknown;
      if (!identity.contactId) {
        if (
          row.kind === 'customerIndustry' &&
          allowedFields.includes('industry')
        )
          evidence = { ...common, field: 'industry', value: row.label };
        else if (row.kind === 'part')
          evidence = { ...common, field: 'part-class', value: row.label };
      } else if (
        row.kind === 'purchasing' &&
        allowedFields.includes('jobTitle')
      ) {
        evidence = { ...common, field: 'purchasing', value: 'responsibility' };
      }
      const claim = claimSchema.safeParse(evidence).data;
      if (claim)
        claims.push({
          claim,
          version: [row.id, revision, row.sourceId, row.source, row.locator],
        });
    }
    // Tied current versions may disagree on permission-relevant attributes or
    // verification. A surviving member alone cannot establish the finding.
    const projected = claims.length - initialClaims;
    if (
      projected &&
      (projected !== group.length ||
        group.some((row) => {
          const first = group[0];
          return (
            row.kind !== first.kind ||
            row.scope !== first.scope ||
            row.grade !== first.grade
          );
        }))
    )
      return;
  }
  return claims;
}

export async function preparePotentialOriginals(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  profile: OriginalProfile,
  companies: NativeOriginals,
  contacts: NativeOriginals,
  contactOnly: boolean,
) {
  const companyFields = outputFields(
    'companies',
    await conditions(actor, 'companies', 'read'),
  );
  // Without the company-field grant a mailbox claim must not stand in for
  // the unavailable CRM side of this company-level comparison.
  if (!companyFields.includes('industry')) return;
  const records = originalProfileTables(q, actor.id, profile, scope);
  const claimTables = profileSources(profile, potentialBindings);
  const drawingTables = profileSources(profile, drawingBindings);
  const contactRights = await contactEvidenceRights(q, actor, contacts);
  const byCompany = new Map<
    string,
    NonNullable<ReturnType<NativeOriginals['get']>>[]
  >();
  for (const contact of contacts.values()) {
    const people = byCompany.get(contact.companyId) ?? [];
    people.push(contact);
    byCompany.set(contact.companyId, people);
  }
  const groups: {
    companyChecks: Verify[];
    entries: {
      candidate: OriginalCandidate;
      personChecks?: Verify[];
      personClaims: Claim[];
    }[];
  }[] = [];
  for (const company of companies.values()) {
    const companyCoverage = trackOriginalCoverage();
    const companyChecks = [companyCoverage.verify];
    const entries: (typeof groups)[number]['entries'] = [];
    const identity = { companyId: company.id };
    const fromProfile = await profileClaims(
      records,
      claimTables,
      identity,
      companyCoverage.read,
    ).catch(unreadableRecord);
    const fromAcquisition = await acquisitionEvidence(
      q,
      scope,
      identity,
      companyFields,
      companyChecks,
    );
    if (!fromProfile || !fromAcquisition) continue;
    const companyClaims = [...fromProfile, ...fromAcquisition];
    const drawings = await profileDrawings(
      records,
      drawingTables,
      company.id,
      companyCoverage.read,
    ).catch(unreadableRecord);
    const [drawing] = drawings ?? [];
    const companyEvidence =
      drawings?.length === 1
        ? {
            companyId: company.id,
            drawingNumber: drawing.drawingNumber,
            ref: drawing.ref,
          }
        : undefined;
    function candidate(
      contact?: { id: string; name: string; version: string },
      personClaims: Claim[] = [],
      personChecks?: Verify[],
    ) {
      const claims = [...companyClaims, ...personClaims];
      if (claims.length > 100) return;
      const fields = {
        ...identity,
        ...(contact && { contactId: contact.id }),
        ...(companyEvidence && { companyEvidence }),
        claims: claims.map(({ claim }) => claim),
      };
      const refs = [
        `crm:companies:${company.id}`,
        ...(contact ? [`crm:contacts:${contact.id}`] : []),
        ...(companyEvidence ? [companyEvidence.ref] : []),
        ...claims.map(({ claim }) => claim.ref),
      ];
      const candidate: OriginalCandidate = {
        kind: 'crm',
        id: contact?.id ?? company.id,
        label: contact ? `${contact.name} · ${company.name}` : company.name,
        fields,
        refs: [...new Set(refs)],
        version: createHash('sha256')
          .update(
            JSON.stringify([
              scope,
              profile.revision,
              company.version,
              contact?.version,
              drawings,
              claims,
            ]),
          )
          .digest('hex'),
      };
      entries.push({ candidate, personClaims, personChecks });
    }
    if (!contactOnly) candidate();
    for (const contact of byCompany.get(company.id) ?? []) {
      if (!contactRights.active.has(contact.id)) {
        candidate(contact);
        continue;
      }
      const context = { ...identity, contactId: contact.id };
      const personCoverage = trackOriginalCoverage();
      const personChecks = [personCoverage.verify];
      const entered = await profileClaims(
        records,
        claimTables,
        context,
        personCoverage.read,
      ).catch(unreadableRecord);
      const sourced = await acquisitionEvidence(
        q,
        scope,
        context,
        contactRights.fields,
        personChecks,
      );
      const personClaims =
        entered && sourced
          ? [...entered, ...sourced].filter(
              ({ claim }) =>
                claim.field === 'contact' ||
                (claim.field === 'purchasing' &&
                  contactRights.fields.includes('jobTitle')) ||
                (claim.field === 'mail' &&
                  contactRights.fields.includes('email')),
            )
          : [];
      candidate(contact, personClaims, personChecks);
    }
    if (entries.length) groups.push({ companyChecks, entries });
  }
  if (!groups.length) return;
  return async () => {
    const currentFields = outputFields(
      'companies',
      await conditions(actor, 'companies', 'read'),
    );
    if (!currentFields.includes('industry')) return [];
    const currentContacts = await contactEvidenceRights(q, actor, contacts);
    const verified: OriginalCandidate[] = [];
    for (const { companyChecks, entries } of groups) {
      if (!(await verifyCompleteOriginalRows(companyChecks))) continue;
      for (const { candidate, personClaims, personChecks } of entries) {
        if (
          personClaims.length &&
          (!currentContacts.active.has(candidate.id) ||
            personClaims.some(
              ({ claim }) =>
                (claim.field === 'purchasing' &&
                  !currentContacts.fields.includes('jobTitle')) ||
                (claim.field === 'mail' &&
                  !currentContacts.fields.includes('email')),
            ))
        )
          continue;
        if (personChecks && !(await verifyCompleteOriginalRows(personChecks)))
          continue;
        verified.push(candidate);
      }
    }
    return verified;
  };
}

async function contactEvidenceRights(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  contacts: NativeOriginals,
) {
  return readableContactFields(q, actor, contacts).catch((error: unknown) => {
    if (error instanceof CrmError && error.status === 403)
      return { active: new Set<string>(), fields: [] as string[] };
    throw error;
  });
}
