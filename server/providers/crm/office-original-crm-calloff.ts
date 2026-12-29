import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import {
  parseBusinessRecord,
  storedRelationKey,
} from './office-business-records.js';
import { commercialSelection } from './office-commercial-review.js';
import type { originals } from './office-native-records.js';
import type {
  OriginalCandidate,
  OriginalContext,
} from './office-original-contract.js';
import {
  commercialKey,
  originalCommercialQuantity,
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
import { returnDigest } from './office-return-store.js';

const policyKeys = [
  'invoiceDays',
  'deliveryToleranceDays',
  'reportStartDay',
  'reportEndDay',
  'reportFreshMinutes',
] as const;
// Native rows are fetched in UUID order. Show business positions in
// natural order without coalescing distinct IDs such as 1 and 01.
const positionOrder = new Intl.Collator('de', { numeric: true });
const quantityTypes = ['Zahl', 'Dezimalzahl', 'Ganzzahl'];
const day = z.iso.date();
const positionLimit = 80;

type Records = ReturnType<typeof originalProfileTables>;
type Table = Records['tables'][number];
type Position = {
  lineId: string;
  unit: string;
  quantity: number;
  confirmedDate: string | null;
  cancellation?: { ref: string; quantity: number; at: string };
};

function orderBindings(records: Records, table: Table) {
  const orderId = records.field(table, 'calloff.orderId', 'Text');
  const at = records.field(table, 'calloff.at', 'Datum und Uhrzeit');
  const timeZone = records.field(table, 'calloff.policy.timeZone', 'Text');
  const policy = policyKeys.map((key) => ({
    key,
    field: records.field(table, 'calloff.policy.' + key, 'Ganzzahl'),
  }));
  if (!orderId || !at || !timeZone || policy.some(({ field }) => !field))
    return;
  return { orderId, at, timeZone, policy };
}

function positionBindings(
  records: Records,
  profile: OriginalProfile,
  orders: Table,
) {
  // Resolve the unique configured relation before filtering readers. A hidden
  // competing position table must not turn an incomplete snapshot into totals.
  const matching = profile.model.tables.filter((table) =>
    table.fields.some(
      ({ options }) =>
        options?.fieldEN === 'calloff.line.order' &&
        options.relationTableId === orders.id,
    ),
  );
  if (matching.length !== 1) return;
  const table = records.tables.find(({ id }) => id === matching[0].id);
  if (!table) return;
  const order = records.field(table, 'calloff.line.order', 'Beziehung');
  const lineId = records.field(table, 'calloff.line.id', 'Text');
  const quantity = records.field(
    table,
    'calloff.line.quantity',
    ...quantityTypes,
  );
  const unit = records.field(
    table,
    'calloff.line.unit',
    'Text',
    'Auswahlliste',
  );
  const confirmedDate = records.field(
    table,
    'calloff.line.confirmedDate',
    'Datum',
  );
  if (
    !order ||
    !lineId ||
    !quantity ||
    !unit ||
    (!confirmedDate &&
      table.fields.some(
        ({ options }) => options?.fieldEN === 'calloff.line.confirmedDate',
      ))
  )
    return;
  const cancellation = records.field(
    table,
    'calloff.line.cancellation',
    'Beziehung',
  );
  const configured = table.fields.some(
    ({ options }) => options?.fieldEN === 'calloff.line.cancellation',
  );
  const target = records.tables.find(
    ({ id }) => id === cancellation?.options?.relationTableId,
  );
  if (!configured)
    return { table, order, lineId, quantity, unit, confirmedDate };
  if (!cancellation || !target) return;
  const cancelledQuantity = records.field(
    target,
    'calloff.cancellation.quantity',
    ...quantityTypes,
  );
  const cancelledAt = records.field(
    target,
    'calloff.cancellation.at',
    'Datum und Uhrzeit',
  );
  const cancelledUnit = records.field(
    target,
    'calloff.cancellation.unit',
    'Text',
    'Auswahlliste',
  );
  if (cancelledQuantity && cancelledAt && cancelledUnit)
    return {
      table,
      order,
      lineId,
      quantity,
      unit,
      confirmedDate,
      cancellation: {
        field: cancellation,
        target,
        quantity: cancelledQuantity,
        at: cancelledAt,
        unit: cancelledUnit,
      },
    };
}

function sameUnit(
  field: NonNullable<ReturnType<Records['field']>>,
  unit: string,
) {
  return !field.options?.measure || field.options.measure.original === unit;
}

function parseCalloffRecord(row: Parameters<typeof parseBusinessRecord>[0]) {
  try {
    return parseBusinessRecord(row);
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
  }
}

function calloffMappings(records: Records, profile: OriginalProfile) {
  const mappings = [];
  for (const table of profile.model.tables) {
    if (
      table.kind !== 'Eigene Tabelle' ||
      (!table.fields.some(
        ({ options }) =>
          options?.fieldEN === 'calloff.at' ||
          options?.fieldEN.startsWith('calloff.policy.'),
      ) &&
        !profile.model.tables.some((child) =>
          child.fields.some(
            ({ options }) =>
              options?.fieldEN === 'calloff.line.order' &&
              options.relationTableId === table.id,
          ),
        ))
    )
      continue;
    if (!records.tables.includes(table)) return;
    const order = orderBindings(records, table);
    const position = order && positionBindings(records, profile, table);
    if (!order || !position) return;
    mappings.push({ table, order, position });
  }
  return mappings;
}
type CalloffMapping = NonNullable<ReturnType<typeof calloffMappings>>[number];

async function calloffRecords(
  records: Records,
  table: Table,
  companyId: string,
  read: ReturnType<typeof trackOriginalCoverage>['read'],
) {
  const rows = await read(records.companyCoverage(table, companyId));
  const readings = [];
  for (const row of rows) {
    if (!exactCompanyBinding(row, companyId)) return;
    const value = parseCalloffRecord(row);
    if (!value) return;
    readings.push(value);
  }
  return readings;
}

async function readCalloffCoverage(
  records: Records,
  companyId: string,
  mappings: CalloffMapping[],
  read: ReturnType<typeof trackOriginalCoverage>['read'],
) {
  const coverage = [];
  const uses = new Map<string, number>();
  for (const mapping of mappings) {
    const orders = await calloffRecords(
      records,
      mapping.table,
      companyId,
      read,
    );
    const lines = await calloffRecords(
      records,
      mapping.position.table,
      companyId,
      read,
    );
    if (!orders || !lines) return;
    const orderKeys = new Set(orders.map(({ id }) => id));
    const byOrder = new Map<string, ReturnType<typeof parseBusinessRecord>[]>();
    for (const line of lines) {
      const orderKey = storedRelationKey(
        line.values[mapping.position.order.id],
      );
      // An absent or broken order relation gives no safe way to decide
      // which order has lost a position. Reject this company's partial view.
      if (!orderKey || !orderKeys.has(orderKey)) return;
      const list = byOrder.get(orderKey) ?? [];
      list.push(line);
      byOrder.set(orderKey, list);
      const field = mapping.position.cancellation?.field;
      const changeKey = field && storedRelationKey(line.values[field.id]);
      if (changeKey) uses.set(changeKey, (uses.get(changeKey) ?? 0) + 1);
    }
    coverage.push({ mapping, orders, byOrder });
  }
  return { coverage, uses };
}

export async function prepareCalloffOriginals(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  profile: OriginalProfile,
  companies: Awaited<ReturnType<typeof originals>>,
): Promise<CommercialCandidateGroup[]> {
  const records = originalProfileTables(q, actor.id, profile, scope);
  const mappings = calloffMappings(records, profile);
  if (!mappings?.length) return [];
  const result: CommercialCandidateGroup[] = [];
  for (const company of companies.values()) {
    const candidates = new Map<string, OriginalCandidate>();
    const proof = trackOriginalCoverage();
    const current = await readCalloffCoverage(
      records,
      company.id,
      mappings,
      proof.read,
    );
    if (!current) continue;
    const { coverage, uses } = current;
    const ids = new Set<string>();
    const duplicateIds = new Set<string>();
    for (const { mapping, orders, byOrder } of coverage) {
      for (const record of orders) {
        const orderId = commercialKey.safeParse(
          record.values[mapping.order.orderId.id],
        ).data;
        if (!orderId) continue;
        if (ids.has(orderId)) duplicateIds.add(orderId);
        ids.add(orderId);
        const lineRecords = byOrder.get(record.id);
        if (!lineRecords?.length || lineRecords.length > positionLimit)
          continue;
        const policy = commercialSelection.shape.policy.safeParse({
          timeZone: record.values[mapping.order.timeZone.id],
          ...Object.fromEntries(
            mapping.order.policy.map(({ key, field }) => [
              key,
              field && originalCommercialQuantity(record.values[field.id]),
            ]),
          ),
        }).data;
        const at =
          policy &&
          originalCommercialTime(
            record.values[mapping.order.at.id],
            policy.timeZone,
          );
        if (!policy || !at) continue;
        const lineIds = new Set<string>();
        const lines: Position[] = [];
        const refs = [
          `crm:companies:${company.id}`,
          records.ref(mapping.table, record.id),
        ];
        const versions = [record.revision];
        for (const entry of lineRecords) {
          const layout = mapping.position;
          const lineId = commercialKey.safeParse(
            entry.values[layout.lineId.id],
          ).data;
          const unit = commercialKey.safeParse(
            originalCommercialValue(layout.unit, entry.values[layout.unit.id]),
          ).data;
          const quantity = originalCommercialQuantity(
            entry.values[layout.quantity.id],
          );
          if (
            !lineId ||
            lineIds.has(lineId) ||
            !unit ||
            !quantity ||
            !sameUnit(layout.quantity, unit)
          )
            break;
          lineIds.add(lineId);
          const confirmed =
            layout.confirmedDate && entry.values[layout.confirmedDate.id];
          const confirmedDate = day.safeParse(confirmed).data ?? null;
          if (confirmed !== undefined && !confirmedDate) break;
          const position: Position = { lineId, unit, quantity, confirmedDate };
          const link =
            layout.cancellation && entry.values[layout.cancellation.field.id];
          if (layout.cancellation && link !== undefined && link !== '') {
            const changeKey = storedRelationKey(link);
            if (!changeKey || uses.get(changeKey) !== 1) break;
            const [row] = await proof.read(
              records
                .company(layout.cancellation.target, company.id)
                .where('id', '=', changeKey),
            );
            if (!row) break;
            const change = parseCalloffRecord(row);
            if (!change) break;
            const cancelled = originalCommercialQuantity(
              change.values[layout.cancellation.quantity.id],
            );
            const cancelledAt = originalCommercialTime(
              change.values[layout.cancellation.at.id],
              policy.timeZone,
            );
            const cancelledUnit = commercialKey.safeParse(
              originalCommercialValue(
                layout.cancellation.unit,
                change.values[layout.cancellation.unit.id],
              ),
            ).data;
            if (
              !cancelled ||
              cancelled > quantity ||
              !cancelledAt ||
              cancelledUnit !== unit ||
              !sameUnit(layout.cancellation.quantity, unit)
            )
              break;
            const ref = records.ref(layout.cancellation.target, change.id);
            position.cancellation = {
              quantity: cancelled,
              at: cancelledAt,
              ref,
            };
            refs.push(ref);
            versions.push(change.revision);
          }
          lines.push(position);
          refs.push(records.ref(layout.table, entry.id));
          versions.push(entry.revision);
        }
        if (lines.length !== lineRecords.length) continue;
        lines.sort(
          (a, b) =>
            positionOrder.compare(a.lineId, b.lineId) ||
            a.lineId.localeCompare(b.lineId, 'de'),
        );
        const fields = { companyId: company.id, orderId, at, policy, lines };
        candidates.set(orderId, {
          id: record.id,
          kind: 'crm',
          label: [record.name, company.name].join(' · '),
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
    for (const id of duplicateIds) candidates.delete(id);
    if (candidates.size)
      result.push({
        companyId: company.id,
        candidates: [...candidates.values()],
        verify: proof.verify,
      });
  }
  return result;
}
