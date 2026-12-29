import { mutationDigest } from '@nocobase/app-server/router';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { agentSteps, transferAgent } from './office-editor-check.js';
import { flowDefinition } from './office-flows.js';
import { jsonValue } from './values.js';

const use = z.strictObject({
  flowId: z.uuid(),
  name: z.string(),
  revision: z.number().int().positive(),
  sequence: z.number().int().nonnegative(),
  kind: z.enum(['automation', 'workflow', 'chat']),
  state: z.enum(['draft', 'active', 'paused', 'archived']),
  latest: z.boolean(),
});
export const officeAgentImpact = z.strictObject({
  stamp: z.string().regex(/^[a-f0-9]{64}$/u),
  uses: z.array(use),
});

type Use = z.infer<typeof use>;
type Draft = z.infer<typeof flowDefinition>;
type Agent = { slot?: string; value: Record<string, string> };

const legacySteps = z.object({
  steps: z
    .array(
      z.object({
        type: z.string(),
        instruction: z.string(),
        agent: z.string(),
      }),
    )
    .max(50),
});

function legacyNames(
  draft: Draft,
  raw: unknown,
  namesById: Map<string, string>,
) {
  if (typeof raw !== 'string') return [];
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return [];
  }
  const parsed = legacySteps.safeParse(decoded);
  if (!parsed.success) return [];
  const { steps } = parsed.data;
  if (
    steps
      .map(
        (step, index) =>
          index + 1 + '. ' + step.type + ' · ' + step.instruction,
      )
      .join('\n') !== draft.instructions
  )
    return [];
  return steps.flatMap((step) => {
    const name = step.type === 'Agent' ? namesById.get(step.agent) : undefined;
    return name ? [name] : [];
  });
}

export async function officeAgentUsesByBinding(
  q: QueryAdapter,
  owner: string,
  profileId: string,
  agents: Agent[],
) {
  const byName = new Map<string, Use[]>();
  const bySlot = new Map<string, Use[]>();
  if (!agents.some(({ slot, value }) => slot || value.Name))
    return { byName, bySlot };

  // Keep the latest saved version and any separately active older version.
  // Read the state and the version in the same statement.
  const versions = await q
    .selectFrom('officeFlowVersions as version')
    .leftJoin('officeFlowStates as state', (join) =>
      join
        .onRef('state.ownerId', '=', 'version.ownerId')
        .onRef('state.flowId', '=', 'version.flowId'),
    )
    .leftJoin('officeFlowStates as later', (join) =>
      join
        .onRef('later.ownerId', '=', 'state.ownerId')
        .onRef('later.flowId', '=', 'state.flowId')
        .onRef('later.sequence', '>', 'state.sequence'),
    )
    .select([
      'version.flowId',
      'version.revision',
      'version.definition',
      'state.state',
      'state.revision as stateRevision',
      'state.sequence',
    ])
    .select((eb) => [
      eb
        .selectFrom('officeFlowVersions as newer')
        .select('newer.revision')
        .whereRef('newer.ownerId', '=', 'version.ownerId')
        .whereRef('newer.flowId', '=', 'version.flowId')
        .orderBy('newer.revision', 'desc')
        .limit(1)
        .as('latestRevision'),
    ])
    .where('version.ownerId', '=', owner)
    .where('later.sequence', 'is', null)
    .where((eb) =>
      eb.or([
        eb.not(
          eb.exists(
            eb
              .selectFrom('officeFlowVersions as newer')
              .select('newer.revision')
              .whereRef('newer.ownerId', '=', 'version.ownerId')
              .whereRef('newer.flowId', '=', 'version.flowId')
              .whereRef('newer.revision', '>', 'version.revision'),
          ),
        ),
        eb.and([
          eb('state.state', '=', 'active'),
          eb('state.revision', '=', eb.ref('version.revision')),
        ]),
      ]),
    )
    .orderBy('version.flowId')
    .orderBy('version.revision', 'desc')
    .execute();
  const candidates = versions.flatMap((row) => {
    const parsed = flowDefinition.safeParse(jsonValue(row.definition));
    return parsed.success && parsed.data.profileId === profileId
      ? [{ row, draft: parsed.data }]
      : [];
  });
  const namesById = new Map(
    agents.flatMap(({ value }) =>
      value.Kennung && value.Name ? [[value.Kennung, value.Name]] : [],
    ),
  );
  const originals = new Map<string, unknown>();
  if (namesById.size && candidates.some(({ draft }) => !draft.steps)) {
    const prefs = await q
      .selectFrom('userPreferences')
      .select(['key', 'value'])
      .where('userId', '=', owner)
      .where('key', 'like', 'office.example.%')
      .execute();
    for (const pref of prefs) {
      const value = jsonValue(pref.value);
      if (value && typeof value === 'object' && 'original' in value)
        originals.set(String(pref.key), value.original);
    }
  }

  for (const { row, draft } of candidates) {
    const refs = agentSteps(draft);
    const target = transferAgent(draft);
    const bindings = target ? [...refs, target] : refs;
    const names = new Set(
      bindings.flatMap(({ agent, agentSlot }) =>
        !agentSlot && agent ? [agent] : [],
      ),
    );
    const slots = new Set(bindings.flatMap(({ agentSlot }) => agentSlot ?? []));
    if (!draft.steps) {
      for (const name of legacyNames(
        draft,
        originals.get('office.example.' + String(row.flowId)),
        namesById,
      ))
        names.add(name);
    }
    const revision = Number(row.revision);
    const status =
      Number(row.stateRevision) === revision ? row.state : undefined;
    const entry = use.parse({
      flowId: row.flowId,
      name: draft.name,
      revision,
      sequence: Number(row.sequence ?? 0),
      kind: draft.kind,
      state: status ?? 'draft',
      latest: Number(row.latestRevision) === revision,
    });
    for (const [map, keys] of [
      [byName, names],
      [bySlot, slots],
    ] as const) {
      for (const key of keys) {
        const list = map.get(key) ?? [];
        list.push(entry);
        map.set(key, list);
      }
    }
  }
  return { byName, bySlot };
}

type UsesByBinding = Awaited<ReturnType<typeof officeAgentUsesByBinding>>;

export function officeAgentUsesFor(uses: UsesByBinding, agent: Agent) {
  const versions = [
    ...(uses.byName.get(agent.value.Name) ?? []),
    ...(agent.slot ? (uses.bySlot.get(agent.slot) ?? []) : []),
  ];
  return [
    ...new Map(
      versions.map((use) => [use.flowId + ':' + use.revision, use]),
    ).values(),
  ].sort((a, b) => a.flowId.localeCompare(b.flowId) || b.revision - a.revision);
}

// Older consumers identify a change only by name. Conservatively require
// review for a name shared by slots until those callers pass the actual slot.
export async function officeAgentUses(
  q: QueryAdapter,
  owner: string,
  profileId: string,
  agents: Agent[],
) {
  const uses = await officeAgentUsesByBinding(q, owner, profileId, agents);
  const byName = new Map(uses.byName);
  for (const agent of agents) {
    if (!agent.slot || !agent.value.Name || !uses.bySlot.has(agent.slot))
      continue;
    const name = agent.value.Name;
    byName.set(
      name,
      officeAgentUsesFor({ byName, bySlot: uses.bySlot }, agent),
    );
  }
  return byName;
}

export function agentImpact(uses: Use[] = []) {
  return { stamp: mutationDigest(uses), uses };
}
