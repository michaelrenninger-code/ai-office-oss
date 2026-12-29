import { assertProfileOwner } from './office-profile-owner.js';
import { isDeepStrictEqual } from 'node:util';
import type { QueryAdapter } from '@nocobase/db';
import type { z } from 'zod';
import type { Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import {
  auditDefinition,
  officeTables,
  type OfficeTable,
} from './office-audit.js';
import { exampleFlows } from './office-example-flows.js';
import { flowDefinition, type saveFlow } from './office-flows.js';
import { flowProfileTables, readProfile } from './office-profile.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

// A form may keep an incomplete draft, but cannot take over an identity or
// retain a binding that disappeared after the form was opened.
export async function bindManualFlow(
  q: QueryAdapter,
  actor: Actor,
  input: z.infer<typeof saveFlow>,
) {
  const check = await bindGrants(q, actor.id);
  const { definition: d, flowId } = input;
  const tables =
    d.mapping.length ||
    d.sourceSettings?.readTables.length ||
    d.sourceSettings?.formulaFields?.length ||
    d.sourceSettings?.companyCountries
      ? await officeTables(actor)
      : [];
  const example =
    input.expectedRevision === 0 &&
    exampleFlows.some(
      (row) => row.flowId === flowId && isDeepStrictEqual(row, input),
    );
  return async (query: QueryAdapter) => {
    await check(query);
    await flowIdentity(query, actor.id, flowId, d, example);
    if (example) return;
    const reader = { query: () => query };
    const profile = await readProfile(reader, actor, d.profileId);
    checkFlowReferences(d, [
      ...tables,
      ...(await flowProfileTables(reader, actor, profile, tables)),
    ]);
  };
}

// Both entry points resolve the private identity on their own transaction.
// A receipt replay may refer to an older revision, so revision comparison
// remains with the operation that reads or appends the version.
export async function flowIdentity(
  query: QueryAdapter,
  ownerId: string,
  flowId: string,
  d: z.infer<typeof flowDefinition>,
  example = false,
) {
  const versions = query
    .selectFrom('officeFlowVersions')
    .where('flowId', '=', flowId);
  const own = await versions
    .select(['definition', 'revision'])
    .where('ownerId', '=', ownerId)
    .orderBy('revision', 'desc')
    .executeTakeFirst();
  if (!own && !example && (await versions.select('flowId').executeTakeFirst()))
    throw new CrmError('conflict', 409);
  const prior = own && flowDefinition.parse(jsonValue(own.definition));
  if (prior && (prior.kind !== d.kind || prior.profileId !== d.profileId))
    throw new CrmError('conflict', 409);
  if (!example) await assertProfileOwner(query, ownerId, d.profileId);
  return { prior, revision: Number(own?.revision ?? 0) };
}

export function checkFlowReferences(
  d: z.infer<typeof flowDefinition>,
  tables: OfficeTable[],
) {
  const issues = auditDefinition(d, tables);
  if (
    issues.some(
      (issue) =>
        issue.code === 'unknownSource' ||
        issue.code === 'unknownTarget' ||
        issue.code === 'duplicateTarget' ||
        issue.code === 'conflictingFilter',
    )
  )
    throw new CrmError('conflict', 409);
}
