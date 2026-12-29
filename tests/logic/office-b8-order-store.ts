import { supportedCurrency } from '../../server/providers/crm/office-beleg-extract.js';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type {
  OfficeTargetAction,
  OfficeTargetAdapter,
  OfficeTargetPlan,
} from '../../server/providers/crm/office-b-targets.js';

export type Order = Extract<OfficeTargetAction, { kind: 'order' }>;

type OrderScope = Pick<OfficeTargetPlan, 'run'>;
function scope({ run }: OrderScope) {
  return JSON.stringify([
    run.binding.mandateId,
    run.binding.profileId,
    run.binding.actorId,
    run.binding.rightsId,
    run.event.source,
    run.event.accountId,
    run.event.eventId,
    run.effect.targetId,
  ]);
}

type Proof = {
  source_version: string;
  target_version: string;
  reference_id: string;
  kind: string;
  order_data: string;
  can_read: number;
  can_write: number;
};

export function seedOrderStore(
  file: string,
  binding: OrderScope,
  proof: {
    sourceVersion: string;
    targetVersion: string;
    basis: { kind: string; referenceId: string };
    order: Order;
  },
) {
  using db = new DatabaseSync(file);
  db.exec(`
    create table approved_documents (
      scope text primary key,
      source_version text not null,
      target_version text not null,
      kind text not null,
      reference_id text not null,
      order_data text not null,
      can_read integer not null check (can_read in (0, 1)),
      can_write integer not null check (can_write in (0, 1))
    ) strict;
    create table orders (
      id text primary key,
      version text not null,
      effect_key text not null unique,
      mandate_id text not null,
      target_id text not null,
      target_version text not null,
      document_id text not null,
      document_version text not null,
      business_id text not null,
      currency text not null,
      total_minor integer not null,
      unique (mandate_id, target_id, business_id)
    ) strict;
    create table order_lines (
      order_id text not null references orders(id),
      ordinal integer not null,
      line_id text not null,
      quantity integer not null,
      unit text not null,
      price_minor integer not null,
      primary key (order_id, ordinal),
      unique (order_id, line_id)
    ) strict;
  `);
  db.prepare(
    'insert into approved_documents values (?, ?, ?, ?, ?, ?, 1, 1)',
  ).run(
    scope(binding),
    proof.sourceVersion,
    proof.targetVersion,
    proof.basis.kind,
    proof.basis.referenceId,
    JSON.stringify(proof.order),
  );
}

export function openOrderStore(file: string) {
  const db = new DatabaseSync(file);
  const proofFor = db.prepare(
    'select * from approved_documents where scope = ?',
  );
  const orderFor = db.prepare('select * from orders where effect_key = ?');
  const positionsFor = db.prepare(`
    select line_id as lineId, quantity, unit, price_minor as unitPriceMinor
    from order_lines where order_id = ? order by ordinal
  `);
  const insertHead = db.prepare(
    'insert into orders values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertLine = db.prepare(
    'insert into order_lines values (?, ?, ?, ?, ?, ?)',
  );
  const proof = (plan: OfficeTargetPlan) =>
    proofFor.get(scope(plan)) as Proof | undefined;
  const basis = (document: Proof) => ({
    kind: document.kind,
    referenceId: document.reference_id,
  });

  const target: OfficeTargetAdapter = {
    scope: 'synthetic',
    deduplication: 'atomicPersistent',
    async check(plan) {
      const current = proof(plan);
      if (
        !current?.can_read ||
        !current.can_write ||
        !isDeepStrictEqual(JSON.parse(current.order_data), plan.action)
      ) {
        return { status: 'blocked' };
      }
      return {
        status: 'ready',
        sourceVersion: current.source_version,
        targetVersion: current.target_version,
        basis: basis(current),
      };
    },
    async read(plan) {
      const current = proof(plan);
      if (
        !current?.can_read ||
        !current.can_write ||
        current.source_version !== plan.sourceVersion ||
        current.target_version !== plan.targetVersion ||
        !isDeepStrictEqual(basis(current), plan.basis)
      ) {
        return { status: 'unknown' };
      }
      const result = orderFor.get(plan.effectKey);
      if (!result) return { status: 'notAccepted', final: true };
      const currency = String(result.currency);
      if (
        !supportedCurrency(currency) ||
        result.document_id !== current.reference_id ||
        result.document_version !== current.source_version
      ) {
        return { status: 'unknown' };
      }
      return {
        status: 'accepted',
        receipt: {
          effectKey: String(result.effect_key),
          mandateId: String(result.mandate_id),
          targetId: String(result.target_id),
          targetVersion: String(result.target_version),
          resultId: String(result.id),
          resultVersion: String(result.version),
          observed: {
            effect: 'orderEntry',
            kind: 'order',
            orderId: String(result.business_id),
            currency,
            totalMinor: Number(result.total_minor),
            lines: positionsFor.all(String(result.id)).map((row) => ({
              lineId: String(row.lineId),
              quantity: Number(row.quantity),
              unit: String(row.unit),
              unitPriceMinor: Number(row.unitPriceMinor),
            })),
          },
        },
      };
    },
    async submit(plan) {
      if (plan.action.kind !== 'order') throw new Error('Order required');
      const action = plan.action;
      db.exec('begin immediate');
      try {
        const current = proof(plan);
        if (
          !current?.can_read ||
          !current.can_write ||
          current.source_version !== plan.sourceVersion ||
          current.target_version !== plan.targetVersion ||
          !isDeepStrictEqual(basis(current), plan.basis) ||
          !isDeepStrictEqual(JSON.parse(current.order_data), action)
        ) {
          throw new Error('Order proof or grant changed');
        }

        if (!orderFor.get(plan.effectKey)) {
          const id = randomUUID();
          insertHead.run(
            id,
            '1',
            plan.effectKey,
            plan.run.binding.mandateId,
            plan.run.effect.targetId,
            current.target_version,
            current.reference_id,
            current.source_version,
            action.orderId,
            action.currency,
            action.totalMinor,
          );
          for (const [ordinal, line] of action.lines.entries()) {
            insertLine.run(
              id,
              ordinal,
              line.lineId,
              line.quantity,
              line.unit,
              line.unitPriceMinor,
            );
          }
        }
        db.exec('commit');
      } catch (error) {
        db.exec('rollback');
        throw error;
      }
    },
  };
  return { target, close: () => db.close() };
}
