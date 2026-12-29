import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type {
  OfficeTargetAction,
  OfficeTargetAdapter,
  OfficeTargetPlan,
} from '../../server/providers/crm/office-b-targets.js';

export type MailAction = Extract<
  OfficeTargetAction,
  { kind: 'forward' | 'reply' }
>;

type MailScope = {
  mandateId: string;
  profileId: string;
  accountId: string;
};

export function installOutbox(db: DatabaseSync) {
  db.exec(`
    create table source_mail (
      mandate_id text, profile_id text, account_id text, message_id text,
      thread_id text not null, version text not null,
      primary key (mandate_id, profile_id, account_id, message_id)
    );
    create table send_orders (
      id text primary key, mandate_id text, profile_id text, account_id text,
      target_id text, target_version text, action text, approved integer not null,
      basis_kind text, basis_reference text
    );
    create table outbox (
      effect_key text primary key, id text unique not null,
      mandate_id text, profile_id text, account_id text, target_id text,
      target_version text, action text
    );
  `);
}

export function storeSendOrder(
  db: DatabaseSync,
  scope: MailScope,
  action: MailAction,
  options: { basisKind: string; basisReference: string; targetVersion: string },
) {
  db.prepare(
    'insert into send_orders values (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
  ).run(
    action.sendOrderId,
    scope.mandateId,
    scope.profileId,
    scope.accountId,
    'test-outbox',
    options.targetVersion,
    JSON.stringify(action),
    options.basisKind,
    options.basisReference,
  );
}

function targetScope(plan: OfficeTargetPlan) {
  return [
    plan.run.binding.mandateId,
    plan.run.binding.profileId,
    plan.run.event.accountId,
    plan.run.effect.targetId,
  ] as const;
}

export function outboxAdapter(
  db: DatabaseSync,
  faults: {
    beforeSubmit?: () => void;
    afterSubmit?: () => void;
    readUnavailable?: boolean;
  } = {},
): OfficeTargetAdapter {
  function current(plan: OfficeTargetPlan) {
    const { action } = plan;
    if (action.kind !== 'forward' && action.kind !== 'reply') return;
    if (action.messageId !== plan.run.event.eventId) return;
    const [mandate, profile, account, target] = targetScope(plan);
    const mail = db
      .prepare(
        `
      select version from source_mail
      where mandate_id = ? and profile_id = ? and account_id = ?
        and message_id = ? and thread_id = ?
    `,
      )
      .get(mandate, profile, account, action.messageId, action.threadId);
    if (!mail) return;
    const order = db
      .prepare(
        `
      select action, approved, target_version, basis_kind, basis_reference
      from send_orders
      where id = ? and mandate_id = ? and profile_id = ? and account_id = ?
        and target_id = ?
    `,
      )
      .get(action.sendOrderId, mandate, profile, account, target);
    if (!order) return;
    const approvedAction = JSON.parse(String(order.action)) as MailAction;
    return {
      action: approvedAction,
      sourceVersion: String(mail.version),
      targetVersion: String(order.target_version),
      basis: {
        kind: String(order.basis_kind),
        referenceId: String(order.basis_reference),
      },
      sendOrderAuthorized:
        order.approved === 1 && isDeepStrictEqual(approvedAction, action),
    };
  }

  return {
    scope: 'synthetic',
    deduplication: 'atomicPersistent',
    async check(plan) {
      const match = current(plan);
      return match
        ? {
            status: 'ready',
            sourceVersion: match.sourceVersion,
            targetVersion: match.targetVersion,
            basis: match.basis,
            sendOrderAuthorized: match.sendOrderAuthorized,
            contactState: 'ready',
          }
        : { status: 'blocked' };
    },
    async submit(plan) {
      faults.beforeSubmit?.();
      db.exec('begin immediate');
      try {
        const match = current(plan);
        if (
          !match?.sendOrderAuthorized ||
          match.sourceVersion !== plan.sourceVersion ||
          match.targetVersion !== plan.targetVersion ||
          !isDeepStrictEqual(match.basis, plan.basis)
        ) {
          throw new Error('Current mail or send order changed');
        }
        db.prepare(
          `
          insert into outbox values (?, ?, ?, ?, ?, ?, ?, ?)
          on conflict(effect_key) do nothing
        `,
        ).run(
          plan.effectKey,
          randomUUID(),
          ...targetScope(plan),
          match.targetVersion,
          JSON.stringify(match.action),
        );
        db.exec('commit');
      } catch (error) {
        db.exec('rollback');
        throw error;
      }
      faults.afterSubmit?.();
    },
    async read(plan) {
      if (faults.readUnavailable) return { status: 'unknown' };
      const row = db
        .prepare(
          `
        select id, mandate_id, target_id, target_version, action from outbox
        where effect_key = ? and mandate_id = ? and profile_id = ?
          and account_id = ? and target_id = ?
      `,
        )
        .get(plan.effectKey, ...targetScope(plan));
      if (!row) return { status: 'notAccepted', final: true };
      const action = JSON.parse(String(row.action)) as MailAction;
      return {
        status: 'accepted',
        receipt: {
          effectKey: plan.effectKey,
          mandateId: String(row.mandate_id),
          targetId: String(row.target_id),
          targetVersion: String(row.target_version),
          resultId: String(row.id),
          resultVersion: '1',
          observed: {
            effect: action.kind === 'forward' ? 'forwarded' : 'replied',
            ...action,
          },
        },
      };
    },
  };
}
