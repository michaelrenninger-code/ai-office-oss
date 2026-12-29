import { instructionIssue } from './office-instruction.js';
import { providerBindings } from './office-editor-provider.js';
import { createHash } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import type { z } from 'zod';
import type { flowDefinition } from './office-flows.js';
import type { Actor } from './authorization.js';
import { CrmError } from './schema.js';
import { officeAgentSlot, officeSkills } from './office-steps.js';
import { jsonValue } from './values.js';

type Draft = z.infer<typeof flowDefinition>;
type Agent = Record<string, unknown>;
type AgentStep = Pick<
  NonNullable<Draft['steps']>[number],
  'agent' | 'agentSlot' | 'model' | 'action' | 'scope' | 'pdf' | 'skills'
>;

export function agentSteps(d: Draft): AgentStep[] {
  const steps = d.steps?.filter((s) => s.type === 'Agent') ?? [];
  if (steps.length || (!d.agent && !d.agentSlot)) return steps;
  // Older drafts can select a profile agent without an explicit agent step.
  const scope = (d.sourceSettings?.parts ?? []).map((part) =>
    part === 'Anhänge' ? 'Anhang' : part,
  );
  return [
    {
      agent: d.agent ?? '',
      agentSlot: d.agentSlot,
      model: 'Vom Agenten',
      action: 'Lesen',
      scope,
      pdf: false,
    },
  ];
}

type AgentReference = Pick<AgentStep, 'agent' | 'agentSlot'>;

export const transferAgentField = 'outputSettings.transfer';

export function transferAgent(
  d: Draft,
  includeInactive = false,
): AgentReference | undefined {
  const target = d.outputSettings;
  if (!target || (!includeInactive && !d.goals.includes('O6'))) return;
  return { agent: target.transfer, agentSlot: target.transferSlot };
}
const missingAgent = 'Fachagent fehlt oder ist nicht eindeutig.';

export function matchesAgent(
  ref: AgentReference,
  name: unknown,
  slot?: string,
) {
  return (
    typeof name === 'string' &&
    !!name &&
    (ref.agentSlot === undefined ? ref.agent === name : ref.agentSlot === slot)
  );
}

export function editorCheck(
  d: Draft,
  agents: Agent[],
  checkCompleteness = false,
  slots: ReadonlyMap<Agent, string> = new Map(),
) {
  const steps = agentSteps(d);
  const target = d.goals.includes('O6') ? d.outputSettings : undefined;
  if (d.goals.includes('O6') && (!target?.transfer || !target.payload.length))
    return 'Übergabeziel, Kreisübergabe und Feldliste prüfen.';
  if (target)
    steps.push({
      agent: target.transfer,
      agentSlot: target.transferSlot,
      model: 'Vom Agenten',
      action: 'Lesen',
      scope: target.payload,
      pdf: false,
    });
  const selected = new Map<AgentStep, Agent>();
  for (const step of steps) {
    const matches = agents.filter((a) =>
      matchesAgent(step, a.Name, slots.get(a)),
    );
    if (matches.length !== 1) return missingAgent;
    selected.set(step, matches[0]);
  }
  const participants = [...selected.values()];
  if (target && participants.slice(0, -1).includes(participants.at(-1)!))
    return 'Übergabeziel, Kreisübergabe und Feldliste prüfen.';
  const unique = [...new Set(participants)];
  // The instruction evaluator indexes agent instructions by live name.
  if (new Set(unique.map((a) => a.Name)).size !== unique.length)
    return missingAgent;
  const conflict = instructionIssue(
    {
      ...d,
      steps: d.steps?.map((step) =>
        step.type === 'Agent'
          ? {
              ...step,
              agent:
                (selected.get(step)?.Name as string | undefined) ?? step.agent,
            }
          : step,
      ),
    },
    unique,
  );
  if (conflict) return conflict;
  for (const [step, a] of selected) {
    const list = (key: string) =>
      typeof a[key] === 'string'
        ? a[key]
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
    if (
      typeof a.Modell !== 'string' ||
      !['Kompakt', 'Analyse', 'Lokal'].includes(a.Modell) ||
      (step.model !== 'Vom Agenten' && step.model !== a.Modell)
    )
      return 'Modell fehlt oder ist für diesen Fachagenten nicht freigegeben.';
    const rights =
      a.Aktionen === undefined
        ? a.Tabellen === 'Änderungen vorschlagen'
          ? ['lesen', 'vorschlagen']
          : a.Tabellen === 'Lesen'
            ? ['lesen']
            : []
        : list('Aktionen');
    if (
      !rights.includes('lesen') ||
      (step.action === 'Vorschlag' && !rights.includes('vorschlagen'))
    )
      return 'Agentenrechte prüfen.';
    if (
      step.skills &&
      (!step.skills.length ||
        step.skills.some((k) => !list('Skills').includes(k)))
    )
      return 'Skills fehlen oder sind nicht freigegeben.';
    if (
      checkCompleteness &&
      !(step.skills ?? list('Skills')).includes('Abgleich')
    )
      return 'Für die Vollständigkeitsprüfung fehlt der Skill Abgleich.';
    if (
      !officeSkills.some((skill) => list('Skills').includes(skill)) ||
      typeof a.Anweisung !== 'string' ||
      !a.Anweisung.trim()
    )
      return 'Agentenauftrag oder Skills fehlen.';
    if (
      (step.scope.some((k) => k === 'Mailtext' || k === 'Anhang') &&
        !list('Werkzeuge').includes('Postfach')) ||
      (step.pdf && !list('Werkzeuge').includes('PDF'))
    )
      return 'Werkzeug nicht freigegeben.';
  }
  return '';
}
export async function agentInventory(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  d: Draft,
) {
  const prefix = 'office.r14.' + d.profileId + '.1.0.';
  const providerKey = 'office.r14.' + d.profileId + '.1.1';
  const archiveKey = 'office.r14.' + d.profileId + '.archive.1.0';
  const rows = await db
    .query()
    .selectFrom('userPreferences')
    .select(['id', 'key', 'value', 'updatedAt'])
    .where('userId', '=', actor.id)
    .where((eb) =>
      eb.or([
        eb('key', 'like', prefix + '%'),
        eb('key', '=', archiveKey),
        eb('key', 'like', providerKey + '%'),
        eb('key', '=', 'office.r14.' + d.profileId + '.archive.1.1'),
      ]),
    )
    .orderBy('key', 'asc')
    .execute();
  const archiveRow = rows.find((row) => row.key === archiveKey);
  const archive = archiveRow
    ? (jsonValue(archiveRow.value) as Record<string, unknown> | null)
    : {};
  if (!archive || typeof archive !== 'object' || Array.isArray(archive)) return;
  const agents = rows.flatMap((row) => {
    if (typeof row.key !== 'string' || !row.key.startsWith(prefix)) return [];
    const slot = row.key.slice(prefix.length);
    if (archive[slot] === '1') return [];
    const value = jsonValue(row.value) as Agent | null;
    return value && typeof value.Name === 'string'
      ? [{ slot, id: row.id, updatedAt: row.updatedAt, a: value }]
      : [];
  });
  return { agents, rows, providerKey };
}

export function syncAgentMirror(d: Draft): Draft {
  const first = d.steps?.find((step) => step.type === 'Agent');
  return first ? { ...d, agent: first.agent, agentSlot: first.agentSlot } : d;
}

export async function refreshAgentBindings(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  d: Draft,
  bindLegacy = false,
): Promise<Draft> {
  const refs = agentSteps(d);
  const target = transferAgent(d);
  const eligible = (ref: AgentReference) => ref.agentSlot || bindLegacy;
  if (!(target && eligible(target)) && !refs.some(eligible))
    return syncAgentMirror(d);
  const inventory = await agentInventory(db, actor, d);
  if (!inventory) return syncAgentMirror(d);

  const refresh = (ref: AgentReference): AgentReference | undefined => {
    if (!ref.agentSlot && !bindLegacy) return;
    const matches = inventory.agents.filter(({ a, slot }) =>
      matchesAgent(ref, a.Name, slot),
    );
    if (matches.length !== 1) return;
    const [{ a, slot }] = matches;
    return {
      agent: String(a.Name),
      agentSlot: officeAgentSlot.safeParse(slot).data,
    };
  };
  if (target && d.outputSettings) {
    const { agent, agentSlot } = refresh(target) ?? target;
    d = {
      ...d,
      outputSettings: {
        ...d.outputSettings,
        transfer: agent,
        transferSlot: agentSlot,
      },
    };
  }
  if (d.steps?.some((step) => step.type === 'Agent'))
    return syncAgentMirror({
      ...d,
      steps: d.steps.map((step) =>
        step.type === 'Agent' ? { ...step, ...refresh(step) } : step,
      ),
    });
  const legacy = refs[0];
  if (!legacy) return d;
  const bound = refresh(legacy);
  if (!bound && bindLegacy && !legacy.agentSlot)
    throw new CrmError('invalidInput', 400, 'agent');
  return bound ? { ...d, ...bound } : d;
}

export async function editorRevision(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  d: Draft,
  saved: boolean,
  checkCompleteness = false,
) {
  const refs: AgentReference[] = agentSteps(d);
  if (d.kind === 'workflow' && !d.steps?.some((s) => s.type === 'Agent'))
    return {
      issue: 'Ein Fachagent mit Auftrag und Zielaktion fehlt.',
      stamp: undefined,
    };
  if (d.goals.includes('O6')) refs.push(transferAgent(d) ?? { agent: '' });
  if (!refs.length) return { issue: instructionIssue(d), stamp: undefined };
  const inventory = await agentInventory(db, actor, d);
  if (!inventory) return { issue: 'Agentenarchiv prüfen.', stamp: undefined };
  const { rows, agents, providerKey } = inventory;
  const selected = agents.filter(({ a, slot }) =>
    refs.some((ref) => matchesAgent(ref, a.Name, slot)),
  );
  // Keep the existing digest for name-only revisions.
  const used = selected.map(({ id, updatedAt, a }) => ({ id, updatedAt, a }));
  const archiveProvider = jsonValue(
    rows.find((r) => r.key === 'office.r14.' + d.profileId + '.archive.1.1')
      ?.value,
  ) as Record<string, string> | undefined;
  const slots = rows.flatMap((r) =>
    typeof r.key === 'string' && r.key.startsWith(providerKey + '.')
      ? [r.key.slice(providerKey.length + 1)]
      : [],
  );
  const archived = new Set(
    ['', ...slots].filter((slot) => archiveProvider?.[slot] === '1'),
  );
  const provider = await providerBindings(
    db.query(),
    actor.id,
    d,
    used.map((r) => r.a),
    slots,
    archived,
  );
  const stamp = createHash('sha256')
    .update(
      JSON.stringify([
        actor.id,
        d.profileId,
        used,
        ...(provider.refs.some((r) => r.services.length)
          ? [provider.refs]
          : []),
        ...(refs.some((ref) => ref.agentSlot)
          ? [refs.map((ref) => ref.agentSlot)]
          : []),
      ]),
    )
    .digest('hex');
  const issue =
    editorCheck(
      d,
      used.map((r) => r.a),
      checkCompleteness,
      new Map(selected.map(({ a, slot }) => [a, slot])),
    ) ||
    provider.issue ||
    (saved && d.agentStamp !== stamp
      ? 'Agent geändert. Neue Fassung speichern und prüfen.'
      : '');
  return { issue, stamp };
}
