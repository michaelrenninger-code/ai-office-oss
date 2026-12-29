import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import {
  parseBusinessRecord,
  storedRelationKey,
} from './office-business-records.js';
import type { originals } from './office-native-records.js';
import type {
  OriginalCandidate,
  OriginalContext,
} from './office-original-contract.js';
import {
  commercialKey,
  originalCommercialTime,
  originalCommercialValue,
  type CommercialCandidateGroup,
} from './office-original-crm-commercial.js';
import {
  exactCompanyBinding,
  trackOriginalCoverage,
  originalProfileTables,
  type OriginalProfile,
} from './office-original-crm-tables.js';
import { unitRatio } from './office-measure.js';
import { returnDigest } from './office-return-store.js';
import { validScheduleZone } from './office-schedule.js';

const currencyCode = z.string().regex(/^[A-Z]{3}$/u);
const priceBasis = z.enum(['net', 'gross']);
const comparisonBindings = [
  'answer.currency',
  'answer.unit',
  'answer.priceBasis',
];
const answerBindings = new Set([
  'answer.at',
  'answer.zone',
  ...comparisonBindings,
]);
type Records = ReturnType<typeof originalProfileTables>;
type Table = Records['tables'][number];
type RecordValue = ReturnType<typeof parseBusinessRecord>;

function orderBindings(records: Records, table: Table) {
  const number = records.field(table, 'calloff.orderId', 'Text');
  const at = records.field(table, 'answer.at', 'Datum und Uhrzeit');
  const zone = records.field(table, 'answer.zone', 'Text');
  if (!number || !at || !zone) return;
  const requiresComparison = table.fields.some(
    ({ options }) => options && comparisonBindings.includes(options.fieldEN),
  );
  const comparison = comparisonBindings.map((key) =>
    records.field(table, key, 'Text', 'Auswahlliste'),
  );
  if (requiresComparison && comparison.some((field) => !field)) return;
  const [currency, unit, basis] = comparison;
  return { number, at, zone, currency, unit, basis, requiresComparison };
}

function conditionBindings(
  records: Records,
  profile: OriginalProfile,
  orderTable: Table,
) {
  const answerTarget = (id?: string) =>
    profile.model.tables.some(
      (table) =>
        table.id === id &&
        table.fields.some(
          ({ options }) => options && answerBindings.has(options.fieldEN),
        ),
    );
  const linked = profile.model.tables.filter((table) =>
    table.fields.some(
      ({ options }) =>
        options?.fieldEN === 'answer.condition.order' &&
        (options.relationTableId === orderTable.id ||
          !answerTarget(options.relationTableId)),
    ),
  );
  const mappings = linked.flatMap(({ id }) => {
    const table = records.tables.find((candidate) => candidate.id === id);
    if (!table) return [];
    const order = records.relation(table, 'answer.condition.order');
    const condition = records.field(table, 'answer.condition.id', 'Text');
    const confirmed = records.field(
      table,
      'answer.condition.confirmed',
      'Ja/Nein',
      'Ja / Nein',
    );
    const from = records.field(
      table,
      'answer.condition.from',
      'Datum und Uhrzeit',
    );
    const until = records.field(
      table,
      'answer.condition.until',
      'Datum und Uhrzeit',
    );
    return order?.target.id === orderTable.id &&
      condition &&
      confirmed &&
      from &&
      until
      ? [{ table, order, condition, confirmed, from, until }]
      : [];
  });
  if (mappings.length === linked.length) return mappings;
}

export async function prepareAnswerOriginals(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  profile: OriginalProfile,
  companies: Awaited<ReturnType<typeof originals>>,
): Promise<CommercialCandidateGroup[]> {
  const records = originalProfileTables(q, actor.id, profile, scope);
  const orders = [];
  for (const table of profile.model.tables) {
    // calloff.orderId is shared by orders for deliveries, certificates and
    // quotes. Only quote-specific fields opt a table into this review.
    if (
      table.kind !== 'Eigene Tabelle' ||
      !table.fields.some(
        ({ options }) => options && answerBindings.has(options.fieldEN),
      )
    )
      continue;
    if (!records.tables.includes(table)) return [];
    const fields = orderBindings(records, table);
    const conditions = conditionBindings(records, profile, table);
    if (!fields || !conditions) return [];
    orders.push({ table, fields, conditions });
  }
  const result: CommercialCandidateGroup[] = [];
  for (const company of companies.values()) {
    const proof = trackOriginalCoverage();
    const candidates = new Map<string, OriginalCandidate>();
    const identities = new Set<string>();
    const duplicates = new Set<string>();
    async function read(table: Table) {
      const rows = await proof.read(records.companyCoverage(table, company.id));
      if (rows.some((row) => !exactCompanyBinding(row, company.id))) return;
      try {
        return rows.map(parseBusinessRecord);
      } catch (error) {
        if (!(error instanceof z.ZodError)) throw error;
      }
    }
    let complete = true;
    for (const mapping of orders) {
      const rows = await read(mapping.table);
      if (!rows) {
        complete = false;
        break;
      }
      const orderKeys = new Set(rows.map(({ id }) => id));
      const byOrder = new Map<
        string,
        { source: RecordValue; layout: (typeof mapping.conditions)[number] }[]
      >();
      for (const layout of mapping.conditions) {
        const conditionRows = await read(layout.table);
        if (!conditionRows) {
          complete = false;
          break;
        }
        for (const source of conditionRows) {
          const orderKey = storedRelationKey(
            source.values[layout.order.link.id],
          );
          // An orphaned decision could belong to any of these orders.
          if (!orderKey || !orderKeys.has(orderKey)) {
            complete = false;
            break;
          }
          const related = byOrder.get(orderKey) ?? [];
          related.push({ source, layout });
          byOrder.set(orderKey, related);
        }
        if (!complete) break;
      }
      if (!complete) break;
      for (const order of rows) {
        const orderId = commercialKey.safeParse(
          order.values[mapping.fields.number.id],
        ).data;
        if (!orderId) continue;
        if (identities.has(orderId)) duplicates.add(orderId);
        identities.add(orderId);
        const zone = commercialKey.safeParse(
          order.values[mapping.fields.zone.id],
        ).data;
        if (!zone || !validScheduleZone(zone)) continue;
        const at = originalCommercialTime(
          order.values[mapping.fields.at.id],
          zone,
        );
        if (!at) continue;
        const { currency, unit, basis } = mapping.fields;
        const rawCurrency =
          currency &&
          originalCommercialValue(currency, order.values[currency.id]);
        const rawUnit =
          unit && originalCommercialValue(unit, order.values[unit.id]);
        const rawBasis =
          basis && originalCommercialValue(basis, order.values[basis.id]);
        const code = currencyCode.safeParse(rawCurrency).data;
        const measure = commercialKey.safeParse(rawUnit).data;
        const taxBasis = priceBasis.safeParse(rawBasis).data;
        const comparison =
          code && measure && taxBasis && unitRatio(measure, measure)
            ? { currency: code, unit: measure, priceBasis: taxBasis }
            : undefined;
        if (mapping.fields.requiresComparison && !comparison) continue;
        const refs = [
          `crm:companies:${company.id}`,
          records.ref(mapping.table, order.id),
        ];
        const versions: unknown[] = [order.revision];
        const active = new Map<string, boolean[]>();
        const invalid = new Set<string>();
        let identified = true;
        for (const { source, layout } of byOrder.get(order.id) ?? []) {
          const id = commercialKey.safeParse(
            source.values[layout.condition.id],
          ).data;
          if (!id) {
            identified = false;
            break;
          }
          const confirmed = source.values[layout.confirmed.id];
          const from = originalCommercialTime(
            source.values[layout.from.id],
            zone,
          );
          const rawEnd = source.values[layout.until.id];
          const until =
            rawEnd === undefined || rawEnd === ''
              ? undefined
              : originalCommercialTime(rawEnd, zone);
          const ref = records.ref(layout.table, source.id);
          refs.push(ref);
          versions.push([source.revision, id, confirmed, from, until]);
          if (
            !from ||
            (rawEnd !== undefined && rawEnd !== '' && !until) ||
            (until && from >= until) ||
            typeof confirmed !== 'boolean'
          ) {
            invalid.add(id);
            continue;
          }
          if (at < from || (until && at >= until)) continue;
          const samples = active.get(id) ?? [];
          samples.push(confirmed);
          active.set(id, samples);
        }
        if (!identified) continue;
        const conditions = [...active]
          .flatMap(([id, samples]) =>
            samples.length === 1 && samples[0] && !invalid.has(id) ? [id] : [],
          )
          .sort();
        if (conditions.length > 30) continue;
        const fields = {
          companyId: company.id,
          orderId,
          at,
          conditions,
          ...(comparison && { comparison }),
        };
        candidates.set(orderId, {
          id: order.id,
          label: `${order.name} · ${company.name}`,
          kind: 'crm',
          fields,
          refs,
          version: returnDigest(
            scope,
            profile.revision,
            company.version,
            refs,
            versions,
            fields,
          ),
        });
      }
    }
    if (!complete) continue;
    const verified = [...candidates].flatMap(([id, candidate]) =>
      duplicates.has(id) ? [] : [candidate],
    );
    if (verified.length)
      result.push({
        companyId: company.id,
        candidates: verified,
        verify: proof.verify,
      });
  }
  return result;
}
