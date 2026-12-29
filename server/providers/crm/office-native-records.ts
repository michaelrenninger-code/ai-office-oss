import {
  commercialScope,
  selectionFor,
  type RecordScope,
} from './office-profile-selection.js';
import { nativeOperands, type NativeMoney } from './office-formula.js';
import type { ExpressionBuilder, QueryAdapter, Row } from '@nocobase/db';
import { z } from 'zod';
import {
  conditions,
  compileFilter,
  outputFields,
  type Actor,
} from './authorization.js';
import { CrmError, definitions } from './schema.js';

const entity = z.enum([
  'companies',
  'contacts',
  'opportunities',
  'tasks',
  'approvals',
]);
type Entity = z.infer<typeof entity>;
export const nativeKey = z.strictObject({ entity, id: z.uuid() });
export const nativeView = nativeKey.extend({ name: z.string() });
export const nativeQuery = z.strictObject({
  profileId: z.uuid(),
  entity,
  search: z.string().trim().max(140).optional(),
  page: z.coerce.number<string>().int().min(1).max(1000000).optional(),
});
export const nativePage = z.object({
  rows: z.array(nativeView.pick({ id: true, name: true })),
  count: z.number(),
  page: z.number(),
});
type Original = z.infer<typeof nativeView> & {
  companyId: string;
  opportunityId?: string;
  version: string;
  money?: NativeMoney;
};
type Reference = z.infer<typeof nativeKey>;
function deny(): never {
  throw new CrmError('forbidden', 403);
}

// Resolve primary keys through both CRM row scopes and the acquisition
// membership. A moved contact or opportunity must be explicitly rebound.
export async function originals(
  q: QueryAdapter,
  actor: Actor,
  binding: RecordScope | string | null,
  kind: Entity,
  ids?: string[],
  readMoney?: ReadonlySet<NativeMoney['key']>,
  includeCrmFollowUps = false,
): Promise<Map<string, Original>> {
  const scope = typeof binding === 'object' ? binding?.mandate : binding;
  if (!scope || actor.origin || actor.via || actor.scope.identity.keyScope)
    deny();
  if (
    typeof binding === 'object' &&
    binding &&
    actor.recordProfileId &&
    binding.profileId !== actor.recordProfileId
  )
    deny();
  const profile =
    typeof binding === 'object' && binding
      ? binding
      : actor.recordProfileId
        ? { mandate: scope, profileId: actor.recordProfileId }
        : undefined;
  const selection = profile ? await selectionFor(q, actor, profile) : undefined;
  const access = await conditions(actor, kind, 'read');
  const companyAccess =
    kind === 'companies'
      ? access
      : await conditions(actor, 'companies', 'read');
  const fields = [
    'id',
    'name',
    'updatedAt',
    ...(kind === 'companies' || kind === 'approvals' ? [] : ['companyId']),
    ...(kind === 'tasks' || kind === 'approvals' ? ['opportunityId'] : []),
  ];
  if (
    !fields.every((key) => outputFields(kind, access).includes(key)) ||
    !outputFields('companies', companyAccess).includes('id')
  )
    deny();
  const moneyField =
    kind === 'companies'
      ? 'annualRevenue'
      : kind === 'opportunities'
        ? 'amount'
        : undefined;
  const financial =
    moneyField &&
    readMoney?.has(
      kind === 'companies' ? nativeOperands[0] : nativeOperands[1],
    ) &&
    [moneyField, 'currency'].every((key) =>
      outputFields(kind, access).includes(key),
    );
  if (financial && moneyField) fields.push(moneyField, 'currency');
  const companies = (sql: ExpressionBuilder) => {
    const base = sql
      .selectFrom('crmCompanies')
      .select('id')
      .where((eb) => compileFilter(eb, companyAccess.scope))
      .where((eb) =>
        eb(
          'id',
          'in',
          eb
            .selectFrom('officeAcqMembers')
            .select('companyId')
            .where('mandateId', '=', scope),
        ),
      );
    return selection
      ? base
      : base.where((eb) =>
          eb(
            'id',
            'not in',
            eb
              .selectFrom('officeAcqMembers')
              .select('companyId')
              .where('mandateId', '!=', scope),
          ),
        );
  };
  const scopedDeals = (eb: ExpressionBuilder) =>
    eb(
      'opportunityId',
      'in',
      eb
        .selectFrom('crmOpportunities')
        .select('id')
        .where((inner) => inner('companyId', 'in', companies(inner))),
    );
  let query = q
    .selectFrom(definitions[kind].table)
    .select(fields)
    .where((eb) => compileFilter(eb, access.scope));
  if (kind === 'tasks') {
    query = query
      .where('leadId', 'is', null)
      .where((eb) =>
        eb.or([
          eb('companyId', 'in', companies(eb)),
          eb.and([eb('companyId', 'is', null), scopedDeals(eb)]),
        ]),
      );
  } else if (kind === 'approvals') {
    query = query.where(scopedDeals);
  } else {
    query = query.where((eb) =>
      eb(kind === 'companies' ? 'id' : 'companyId', 'in', companies(eb)),
    );
  }
  if (ids) query = query.where('id', 'in', ids);
  if (kind === 'contacts') {
    query = query.where((eb) =>
      eb.exists(
        eb
          .selectFrom('officeAcqPeople')
          .select('id')
          .whereRef('officeAcqPeople.contactId', '=', 'crmContacts.id')
          .whereRef('officeAcqPeople.companyId', '=', 'crmContacts.companyId')
          .where('officeAcqPeople.mandateId', '=', scope),
      ),
    );
    if (!selection)
      query = query.where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('officeAcqPeople')
              .select('id')
              .whereRef('officeAcqPeople.contactId', '=', 'crmContacts.id')
              .where('mandateId', '!=', scope),
          ),
        ),
      );
  }
  const visible = new Map<string, Original>();
  const rows = await query.orderBy('name').orderBy('id').execute();
  // Approval and task grants do not confer permission to read the parent deal.
  const parents = new Map<string, Original>();
  if (kind === 'approvals' || kind === 'tasks') {
    const keys = [
      ...new Set(
        rows.flatMap((row) =>
          typeof row.opportunityId === 'string' ? [row.opportunityId] : [],
        ),
      ),
    ];
    for (let i = 0; i < keys.length; i += 400) {
      try {
        const batch = await originals(
          q,
          actor,
          binding,
          'opportunities',
          keys.slice(i, i + 400),
        );
        for (const [key, item] of batch) parents.set(key, item);
      } catch (error) {
        if (
          !(error instanceof CrmError && error.status === 403) ||
          kind === 'approvals'
        )
          throw error;
        break;
      }
    }
  }
  const commercial =
    profile &&
    selection &&
    (kind === 'tasks' || kind === 'opportunities' || financial)
      ? await commercialScope(
          q,
          actor,
          profile,
          [...selection.companies],
          kind === 'companies' ? [] : rows.map((r) => String(r.id)),
        )
      : undefined;
  for (const row of rows) {
    const parent =
      typeof row.opportunityId === 'string'
        ? parents.get(row.opportunityId)
        : undefined;
    if (
      (kind === 'approvals' || row.opportunityId != null) &&
      (!parent || (row.companyId != null && row.companyId !== parent.companyId))
    )
      continue;
    const companyId =
      kind === 'companies' ? row.id : (parent?.companyId ?? row.companyId);
    if (typeof companyId !== 'string') continue;
    if (
      typeof row.id !== 'string' ||
      typeof row.name !== 'string' ||
      !row.updatedAt
    )
      continue;
    if (
      selection &&
      (!selection.companies.has(companyId) ||
        (kind === 'contacts' && !selection.contacts.has(row.id)) ||
        (kind === 'tasks' &&
          !selection.tasks.has(row.id) &&
          !(includeCrmFollowUps && commercial?.linkedTask(row.id, companyId))))
    )
      continue;
    if (
      commercial &&
      (kind === 'tasks' || kind === 'opportunities') &&
      !commercial.allows(kind, row.id, companyId)
    )
      continue;
    visible.set(row.id, {
      entity: kind,
      id: row.id,
      name: row.name,
      companyId,
      ...(parent && { opportunityId: parent.id }),
      version: JSON.stringify(row.updatedAt),
      ...(financial &&
        (kind !== 'companies' || !commercial?.shared.has(companyId)) &&
        moneyField && {
          money: {
            key: kind === 'companies' ? nativeOperands[0] : nativeOperands[1],
            amount: row[moneyField],
            currency: row.currency,
          },
        }),
    });
  }
  return visible;
}

export async function requireOriginal(
  q: QueryAdapter,
  actor: Actor,
  scope: RecordScope,
  ref: Reference,
) {
  const item = (await originals(q, actor, scope, ref.entity, [ref.id])).get(
    ref.id,
  );
  if (!item) deny();
  return item;
}

export async function visibleRows<T extends Row>(
  q: QueryAdapter,
  actor: Actor,
  scope: RecordScope,
  rows: T[],
  readMoney?: ReadonlySet<NativeMoney['key']>,
) {
  const resolved = new Map<string, Original>();
  for (const kind of entity.options) {
    const ids = [
      ...new Set(
        rows
          .filter((row) => row.nativeEntity === kind)
          .map((row) => String(row.nativeId)),
      ),
    ];
    for (let offset = 0; offset < ids.length; offset += 400) {
      try {
        const batch = await originals(
          q,
          actor,
          scope,
          kind,
          ids.slice(offset, offset + 400),
          readMoney,
        );
        for (const [id, item] of batch) resolved.set(kind + '/' + id, item);
      } catch (error) {
        if (!(error instanceof CrmError && error.status === 403)) throw error;
        break;
      }
    }
  }
  return rows.flatMap((row): { row: T; original?: Original }[] => {
    if (
      row.nativeEntity == null &&
      row.nativeId == null &&
      row.nativeCompanyId == null &&
      row.nativeOpportunityId == null
    )
      return [{ row }];
    const original = resolved.get(
      String(row.nativeEntity) + '/' + String(row.nativeId),
    );
    return original &&
      original.companyId === row.nativeCompanyId &&
      original.opportunityId === (row.nativeOpportunityId ?? undefined)
      ? [{ row, original }]
      : [];
  });
}

export async function allowedNativeOperands(actor: Actor) {
  const result: NativeMoney['key'][] = [];
  if (actor.origin || actor.via || actor.scope.identity.keyScope) return result;
  for (const [kind, field, key] of [
    ['companies', 'annualRevenue', nativeOperands[0]],
    ['opportunities', 'amount', nativeOperands[1]],
  ] as const) {
    try {
      const fields = outputFields(kind, await conditions(actor, kind, 'read'));
      if (kind === 'companies' && !fields.includes('id')) return result;
      if (
        [
          'id',
          'name',
          'updatedAt',
          field,
          'currency',
          ...(kind === 'companies' ? [] : ['companyId']),
        ].every((f) => fields.includes(f))
      )
        result.push(key);
    } catch (error) {
      if (!(error instanceof CrmError && error.status === 403)) throw error;
      if (kind === 'companies') return result;
    }
  }
  return result;
}
