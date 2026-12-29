import type { QueryAdapter } from '@nocobase/db';
import type { z } from 'zod';
import type { Actor } from './authorization.js';
import { auditMappingBindings, type OfficeTable } from './office-audit.js';
import {
  agentSteps,
  editorRevision,
  matchesAgent,
  transferAgent,
} from './office-editor-check.js';
import { providerBindings } from './office-editor-provider.js';
import type { flowDefinition } from './office-flows.js';
import { flowProfileTables, readProfile } from './office-profile.js';
import { jsonValue } from './values.js';

type Draft = z.infer<typeof flowDefinition>;

export async function auditFlowBindings(
  query: QueryAdapter,
  actor: Actor,
  d: Draft,
  tables: OfficeTable[],
) {
  const reader = { query: () => query };
  const profile = await readProfile(reader, actor, d.profileId);
  const ownTables = await flowProfileTables(reader, actor, profile, tables);
  const mapping = auditMappingBindings(d, [...tables, ...ownTables]);
  // Use only profile authorization attributes. Receipt history and unrelated
  // tables remain outside a proof about the selected resources.
  const profileScope = [
    profile.profileId,
    profile.model.info?.private,
    profile.model.info?.kind,
  ];
  const prefix = 'office.r14.' + d.profileId + '.';
  // policyStamp binds policy values; additionally record the identity of
  // each related account, source and access setting even if values match.
  const policies = (
    await query
      .selectFrom('userPreferences')
      .select(['id', 'key'])
      .where('userId', '=', actor.id)
      .where('key', 'like', prefix + '%')
      .orderBy('key', 'asc')
      .orderBy('id', 'asc')
      .execute()
  ).filter(({ key }) =>
    /^(?:archive\.)?(?:2\.[01]|3\.0|5\.0|7\.[01])(?:\.|$)/u.test(
      String(key).slice(prefix.length),
    ),
  );
  const refs = agentSteps(d);
  const target = transferAgent(d);
  const bindings = target?.agent ? [...refs, target] : refs;
  if (!bindings.length)
    return {
      snapshot: { profileScope, mapping, policies },
      model:
        d.kind === 'automation'
          ? ('notRequired' as const)
          : ('notConfigured' as const),
      agent: false,
    };

  const choices = await query
    .selectFrom('userPreferences')
    .select(['id', 'key', 'updatedAt', 'value'])
    .where('userId', '=', actor.id)
    .where((eb) =>
      eb.or([
        eb('key', 'like', prefix + '1.0.%'),
        eb('key', 'like', prefix + '1.1.%'),
        eb('key', '=', prefix + 'archive.1.0'),
        eb('key', '=', prefix + 'archive.1.1'),
      ]),
    )
    .orderBy('key', 'asc')
    .orderBy('id', 'asc')
    .execute();
  const archive = (key: string) => {
    const value = jsonValue(
      choices.find((row) => row.key === prefix + key)?.value,
    );
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  };
  const agentsArchived = archive('archive.1.0');
  const providersArchived = archive('archive.1.1');
  const selected = choices.flatMap((row) => {
    const key = String(row.key);
    if (!key.startsWith(prefix + '1.0.')) return [];
    const value = jsonValue(row.value) as Record<string, unknown> | null;
    if (
      !value ||
      typeof value.Name !== 'string' ||
      !bindings.some((ref) =>
        matchesAgent(ref, value.Name, key.slice((prefix + '1.0.').length)),
      )
    )
      return [];
    const archived =
      agentsArchived[key.slice((prefix + '1.0.').length)] === '1';
    return [{ id: row.id, key, revision: row.updatedAt, value, archived }];
  });
  const slots = choices.flatMap((row) => {
    const key = String(row.key);
    return key.startsWith(prefix + '1.1.')
      ? [key.slice((prefix + '1.1.').length)]
      : [];
  });
  const disabled = new Set(
    ['', ...slots].filter((slot) => providersArchived[slot] === '1'),
  );
  const model = await providerBindings(
    query,
    actor.id,
    d,
    selected.filter((agent) => !agent.archived).map((agent) => agent.value),
    slots,
    disabled,
  );
  const editor = await editorRevision(reader, actor, d, true);
  return {
    snapshot: { profileScope, mapping, policies, selected, model, editor },
    // A verified native reference still does not imply a provider call.
    model: model.issue
      ? ('bindingUnavailable' as const)
      : model.refs.some((ref) =>
            ref.services.some(
              (service) => 'kind' in service && service.kind === 'native',
            ),
          )
        ? ('nativeBinding' as const)
        : model.refs.some((ref) => ref.services.length)
          ? ('simulationBinding' as const)
          : ('notConfigured' as const),
    agent: true,
  };
}
