import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import {
  parseBusinessRecord,
  storedRelationKey,
  type BusinessField,
} from './office-business-records.js';
import type { originals } from './office-native-records.js';
import type {
  OriginalCandidate,
  OriginalContext,
} from './office-original-contract.js';
import {
  commercialKey,
  type CommercialCandidateGroup,
} from './office-original-crm-commercial.js';
import {
  exactCompanyBinding,
  trackOriginalCoverage,
  originalProfileTables,
  type OriginalProfile,
} from './office-original-crm-tables.js';
import { returnDigest } from './office-return-store.js';

const label = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}]+$/u);
const positionNumber = z
  .string()
  .regex(/^\d+$/u)
  .transform(Number)
  .pipe(z.int().positive());
type Records = ReturnType<typeof originalProfileTables>;
type Table = Records['tables'][number];
type Stored = ReturnType<typeof parseBusinessRecord>;
const positionBindings = new Set([
  'batch.position.number',
  'batch.position.delivery',
  'batch.position.article',
  'batch.position.batch',
  'batch.position.confirmation',
]);

function occurrences(index: Map<string, Set<string>>, key: string, id: string) {
  const ids = index.get(key) ?? new Set<string>();
  ids.add(id);
  index.set(key, ids);
}

function storedRow(row: Parameters<typeof parseBusinessRecord>[0]) {
  try {
    return parseBusinessRecord(row);
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
  }
}

function positionMapping(records: Records, table: Table) {
  const number = records.field(table, 'batch.position.number', 'Ganzzahl');
  const delivery = records.relation(table, 'batch.position.delivery');
  const article = records.relation(table, 'batch.position.article');
  const lot = records.relation(table, 'batch.position.batch');
  if (!number || !delivery || !article || !lot) return;
  const deliveryNumber = records.field(
    delivery.target,
    'batch.delivery.number',
    'Text',
  );
  const order = records.relation(delivery.target, 'batch.delivery.order');
  const orderNumber =
    order && records.field(order.target, 'calloff.orderId', 'Text');
  const articleNumber = records.field(
    article.target,
    'batch.article.id',
    'Text',
  );
  const lotNumber = records.field(lot.target, 'batch.lot.id', 'Text');
  const lotArticle = records.relation(lot.target, 'batch.lot.article');
  if (
    !deliveryNumber ||
    !order ||
    !orderNumber ||
    !articleNumber ||
    !lotNumber ||
    lotArticle?.target.id !== article.target.id
  )
    return;
  const base = {
    table,
    number,
    delivery,
    deliveryNumber,
    order,
    orderNumber,
    article,
    articleNumber,
    lot,
    lotNumber,
    lotArticle,
  };
  const confirmed = records.relation(table, 'batch.position.confirmation');
  const configured = table.fields.some(
    ({ options }) => options?.fieldEN === 'batch.position.confirmation',
  );
  if (!configured) return { ...base, confirmation: undefined };
  if (!confirmed) return;
  const ref = records.relation(confirmed.target, 'batch.confirmation.delivery');
  const documentId = records.field(
    confirmed.target,
    'batch.confirmation.documentId',
    'Text',
  );
  const version = records.field(
    confirmed.target,
    'batch.confirmation.version',
    'Text',
  );
  const checked = records.field(
    confirmed.target,
    'batch.confirmation.confirmed',
    'Ja/Nein',
    'Ja / Nein',
  );
  if (ref?.target.id === delivery.target.id && documentId && version && checked)
    return {
      ...base,
      confirmation: { ...confirmed, ref, documentId, version, checked },
    };
}

export async function prepareBatchOriginals(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  profile: OriginalProfile,
  companies: Awaited<ReturnType<typeof originals>>,
): Promise<CommercialCandidateGroup[]> {
  const records = originalProfileTables(q, actor.id, profile, scope);
  const mappings = [];
  for (const table of profile.model.tables) {
    if (
      table.kind !== 'Eigene Tabelle' ||
      !table.fields.some(
        ({ options }) => options && positionBindings.has(options.fieldEN),
      )
    )
      continue;
    if (!records.tables.includes(table)) return [];
    const config = positionMapping(records, table);
    if (!config) return [];
    mappings.push(config);
  }
  if (!mappings.length) return [];
  const result: CommercialCandidateGroup[] = [];
  for (const company of companies.values()) {
    const candidates: OriginalCandidate[] = [];
    const coverageProof = trackOriginalCoverage();
    const rows = new Map<string, ReadonlyMap<string, Stored>>();
    const coverage = new Map<string, ReadonlyMap<string, Stored> | undefined>();
    async function read(table: Table, complete = false) {
      const cache = complete ? coverage : rows;
      if (cache.has(table.id)) return cache.get(table.id);
      const query = complete
        ? records.companyCoverage(table, company.id)
        : records.company(table, company.id);
      const found = await coverageProof.read(query);
      const byId = new Map<string, Stored>();
      for (const row of found) {
        const record = storedRow(row);
        if (!record || !exactCompanyBinding(row, company.id)) {
          if (complete) return;
          continue;
        }
        byId.set(record.id, record);
      }
      cache.set(table.id, byId);
      return byId;
    }
    function linked(
      record: Stored,
      field: BusinessField,
      target: ReadonlyMap<string, Stored>,
    ) {
      const key = storedRelationKey(record.values[field.id]);
      return key ? target.get(key) : undefined;
    }
    const selected = new Map<
      string,
      {
        orderId: string;
        deliveryId: string;
        deliveryKey: string;
        candidate: OriginalCandidate;
      }
    >();
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    const unresolvedDeliveries = new Set<string>();
    const orderKeys = new Map<string, Set<string>>();
    const orderDeliveries = new Map<string, Set<string>>();
    const deliveryKeys = new Map<string, Set<string>>();
    let complete = true;
    for (const config of mappings) {
      const positions = await read(config.table, true);
      const deliveries = await read(config.delivery.target, true);
      const orders = await read(config.order.target, true);
      if (!positions || !deliveries || !orders) {
        complete = false;
        break;
      }
      for (const row of orders.values()) {
        const orderId = commercialKey.safeParse(
          row.values[config.orderNumber.id],
        ).data;
        if (orderId) occurrences(orderKeys, orderId, row.id);
      }
      for (const row of deliveries.values()) {
        const order = linked(row, config.order.link, orders);
        const orderId =
          order &&
          commercialKey.safeParse(order.values[config.orderNumber.id]).data;
        if (!orderId) {
          complete = false;
          break;
        }
        occurrences(orderDeliveries, orderId, row.id);
        const number = commercialKey.safeParse(
          row.values[config.deliveryNumber.id],
        ).data;
        if (number)
          occurrences(deliveryKeys, JSON.stringify([orderId, number]), row.id);
        else unresolvedDeliveries.add(row.id);
      }
      if (!complete) break;
      if (!positions.size) continue;
      const articles = await read(config.article.target);
      const lots = await read(config.lot.target);
      const confirmations =
        config.confirmation && (await read(config.confirmation.target));
      if (!articles || !lots) continue;
      for (const positionRecord of positions.values()) {
        const delivery = linked(
          positionRecord,
          config.delivery.link,
          deliveries,
        );
        const deliveryNumber =
          delivery &&
          commercialKey.safeParse(delivery.values[config.deliveryNumber.id])
            .data;
        const order = delivery && linked(delivery, config.order.link, orders);
        const orderId =
          order &&
          commercialKey.safeParse(order.values[config.orderNumber.id]).data;
        const position = positionNumber.safeParse(
          positionRecord.values[config.number.id],
        ).data;
        if (!delivery || !order || !orderId) {
          complete = false;
          break;
        }
        if (!position || !deliveryNumber) {
          unresolvedDeliveries.add(delivery.id);
          continue;
        }
        const id = JSON.stringify([delivery.id, position]);
        if (seen.has(id)) duplicates.add(id);
        seen.add(id);
        const articleRecord = linked(
          positionRecord,
          config.article.link,
          articles,
        );
        const lot = linked(positionRecord, config.lot.link, lots);
        const article =
          articleRecord &&
          label.safeParse(articleRecord.values[config.articleNumber.id]).data;
        const batch =
          lot && label.safeParse(lot.values[config.lotNumber.id]).data;
        if (
          !article ||
          !batch ||
          !articleRecord ||
          !lot ||
          storedRelationKey(lot.values[config.lotArticle.link.id]) !==
            articleRecord.id
        )
          continue;
        const proof = [
          [config.table, positionRecord],
          [config.delivery.target, delivery],
          [config.order.target, order],
          [config.article.target, articleRecord],
          [config.lot.target, lot],
        ] as [Table, Stored][];
        let confirmedVersion:
          | { documentId: string; version: string; reference: string }
          | undefined;
        if (config.confirmation && confirmations) {
          const layout = config.confirmation;
          const raw = positionRecord.values[layout.link.id];
          if (raw !== undefined) {
            const decision = linked(positionRecord, layout.link, confirmations);
            if (
              !decision ||
              storedRelationKey(decision.values[layout.ref.link.id]) !==
                delivery.id
            )
              continue;
            proof.push([layout.target, decision]);
            const approved = decision.values[layout.checked.id];
            if (typeof approved !== 'boolean') continue;
            if (approved) {
              const documentId = label.safeParse(
                decision.values[layout.documentId.id],
              ).data;
              const version = label.safeParse(
                decision.values[layout.version.id],
              ).data;
              if (!documentId || !version) continue;
              confirmedVersion = {
                documentId,
                version,
                reference: records.ref(layout.target, decision.id),
              };
            }
          }
        }
        const fields = {
          companyId: company.id,
          orderId,
          deliveryNumber,
          article,
          position,
          batch,
          ...(confirmedVersion && { confirmedVersion }),
        };
        const refs = [
          `crm:companies:${company.id}`,
          ...proof.map(([table, record]) => records.ref(table, record.id)),
        ];
        selected.set(id, {
          orderId,
          deliveryId: delivery.id,
          deliveryKey: JSON.stringify([orderId, deliveryNumber]),
          candidate: {
            id: positionRecord.id,
            kind: 'crm',
            label: `${deliveryNumber} · ${position} · ${article} / ${batch}`,
            refs,
            fields,
            version: returnDigest(
              scope,
              profile.revision,
              company.version,
              refs,
              proof.map(([, record]) => record.revision),
              deliveryNumber,
              fields,
            ),
          },
        });
      }
      if (!complete) break;
    }
    if (!complete) continue;
    for (const [
      id,
      { orderId, deliveryId, deliveryKey, candidate },
    ] of selected) {
      if (
        duplicates.has(id) ||
        unresolvedDeliveries.has(deliveryId) ||
        orderKeys.get(orderId)?.size !== 1 ||
        deliveryKeys.get(deliveryKey)?.size !== 1
      )
        continue;
      // The join uses the delivery number alongside company and order. A
      // legacy certificate without one can only prove a single-delivery order.
      if ((orderDeliveries.get(orderId)?.size ?? 0) > 1) {
        candidate.fields.deliveryRequired = true;
        candidate.version = returnDigest(candidate.version, true);
      }
      candidates.push(candidate);
    }
    if (candidates.length)
      result.push({
        companyId: company.id,
        candidates,
        verify: coverageProof.verify,
      });
  }
  return result;
}
