import { visibleRows } from './office-native-records.js';
import { createHash } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import {
  allowedBusinessTables,
  businessRows,
  businessScopeId,
  parseBusinessRecord,
} from './office-business-records.js';
import {
  formula,
  type NativeMoney,
  nativeDependencies,
} from './office-formula.js';
import { documentAccess, profileRightsKey } from './office-grants.js';
import {
  profileFormulaResults,
  readProfile,
  type profileModel,
} from './office-profile.js';
import type { formulaFieldReference } from './office-source.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const boundProfile = z.object({
  id: z.uuid(),
  scope: z.string(),
  draft: z.literal(false),
});
export const agentFormulaInputs = z
  .array(
    z.strictObject({
      reference: z.string().regex(/^[0-9a-f]{24}$/u),
      name: z.string(),
      unit: formula.shape.unit,
      numerator: z.string(),
      denominator: z.string(),
    }),
  )
  .min(1)
  .max(16);

type Selection = readonly z.infer<typeof formulaFieldReference>[];

// Read inside the checked run's transaction. Only the exact result crosses
// the model boundary. The opaque reference has no lookup outside this run.
export async function resolveFormulaInputs(
  q: QueryAdapter,
  scope: {
    ownerId: string;
    profileId: string;
    mandateId: string;
    revision: number;
    runId: string;
  },
  model: z.infer<typeof profileModel>,
  rights: unknown,
  fields: Selection,
  actor: Actor,
  companyId?: string,
) {
  const binding = await q
    .selectFrom('officeProfileBindings')
    .select(['id', 'revision', 'config'])
    .where('id', '=', scope.profileId)
    .where('ownerId', '=', scope.ownerId)
    .where('scope', '=', scope.mandateId)
    .executeTakeFirst();
  const config = boundProfile.safeParse(jsonValue(binding?.config));
  const grant = z
    .object({
      'Rolle der Testperson': z.enum(['Leser', 'Team', 'Eigentümer']),
      'Aktionen je Profil': z.string(),
    })
    .safeParse(rights);
  if (
    !binding ||
    !config.success ||
    config.data.id !== scope.profileId ||
    config.data.scope !== scope.mandateId ||
    !grant.success ||
    !grant.data['Aktionen je Profil'].split(/,\s*/u).includes('Tabelle lesen')
  )
    throw new CrmError('forbidden', 403);

  const access = {
    role: grant.data['Rolle der Testperson'],
    canReadTables: true,
  };
  const business = new Set(
    allowedBusinessTables({ ...access, model }).map(({ id }) => id),
  );
  const money = new Map<string, NativeMoney>();
  const prices = documentAccess(rights)?.prices === true;
  const originalVersions: string[] = [];
  const sources = new Map<string, ReturnType<typeof parseBusinessRecord>>();
  const groups = new Map<string, Map<string, Set<string>>>();
  for (const { tableId, fieldId, recordId } of fields) {
    const groupKey = recordId ? tableId + '/' + recordId : tableId;
    let group = groups.get(groupKey);
    if (!group) {
      group = new Map([[tableId, new Set<string>()]]);
      groups.set(groupKey, group);
      if (recordId && !business.has(tableId))
        throw new CrmError('forbidden', 403);
      if (business.has(tableId)) {
        const rows = businessRows(
          q,
          scope.ownerId,
          scope.profileId,
          scope.mandateId,
          tableId,
        );
        if (recordId) {
          const row = await rows
            .where('id', '=', recordId)
            .selectAll()
            .executeTakeFirst();
          if (!row) throw new CrmError('forbidden', 403);
          const [source] = await visibleRows(
            q,
            actor,
            { mandate: scope.mandateId, profileId: scope.profileId },
            [row],
            prices
              ? nativeDependencies(
                  model.tables.find((t) => t.id === tableId)?.fields ?? [],
                  fields
                    .filter(
                      (f) => f.tableId === tableId && f.recordId === recordId,
                    )
                    .map((f) => f.fieldId),
                )
              : undefined,
          );
          if (
            !source ||
            (companyId &&
              source.original &&
              source.original.companyId !== companyId)
          )
            throw new CrmError('forbidden', 403);
          if (source.original?.money)
            money.set(groupKey, source.original.money);
          if (source.original)
            originalVersions.push(JSON.stringify(source.original));
          sources.set(groupKey, parseBusinessRecord(row));
        } else if (await rows.select('id').executeTakeFirst()) {
          // A legacy profile formula cannot stand in for an existing business row.
          throw new CrmError('forbidden', 403);
        }
      }
    }
    group.get(tableId)?.add(fieldId);
  }
  const projections = new Map(
    [...groups].map(([groupKey, selection]) => [
      groupKey,
      profileFormulaResults(
        model,
        prices,
        access,
        selection,
        sources.get(groupKey)?.values,
        money.get(groupKey),
      ),
    ]),
  );
  const inputs = fields.map(({ tableId, fieldId, recordId }) => {
    const table = model.tables.find((candidate) => candidate.id === tableId);
    const field = table?.fields.find((candidate) => candidate.id === fieldId);
    const result = projections.get(
      recordId ? tableId + '/' + recordId : tableId,
    )?.[fieldId];
    if (!table || !field || !result?.ok) throw new CrmError('forbidden', 403);
    return {
      reference: createHash('sha256')
        .update(
          JSON.stringify([
            'office.formula',
            scope.runId,
            scope.revision,
            tableId,
            fieldId,
            ...(recordId ? [recordId] : []),
          ]),
        )
        .digest('hex')
        .slice(0, 24),
      name: `${table.name} · ${model.fieldAliases?.[fieldId] ?? field.name}`,
      unit: result.unit,
      numerator: result.numerator,
      denominator: result.denominator,
    };
  });
  return {
    inputs: agentFormulaInputs.parse(inputs),
    bindingRevision: Number(binding.revision),
    ...(sources.size && {
      recordStamp: createHash('sha256')
        .update(
          JSON.stringify([
            scope.revision,
            originalVersions,
            [...sources].map(([key, { revision }]) => [key, revision]),
          ]),
        )
        .digest('hex'),
    }),
  };
}

// Draft checks and the isolated workflow read through the same verified
// mandate and exact calculation as a reviewed company run.
export async function resolveRecordFormulaInputs(
  query: QueryAdapter,
  actor: Actor,
  profileId: string,
  runId: string,
  fields: Selection,
) {
  if (actor.origin || actor.via || actor.scope.identity.keyScope)
    throw new CrmError('forbidden', 403);
  const profile = await readProfile({ query: () => query }, actor, profileId);
  const mandateId = await businessScopeId(query, actor, profileId);
  if (!mandateId || !profile.canReadTables)
    throw new CrmError('forbidden', 403);
  const preference = await query
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', actor.id)
    .where('key', '=', profileRightsKey(profileId))
    .executeTakeFirst();
  return resolveFormulaInputs(
    query,
    {
      ownerId: actor.id,
      profileId,
      mandateId,
      revision: profile.revision,
      runId,
    },
    profile.model,
    jsonValue(preference?.value),
    fields,
    actor,
  );
}
