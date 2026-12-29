import { validStoredGraph } from '../../../server/providers/crm/office-routing.js';
import {
  officeRouteRequirements,
  officeSteps,
} from '../../../server/providers/crm/office-steps.js';
import type { Definition, FlowStep } from './office-draft.js';
export function profileAgentSlots(
  profile: string,
  values: Record<string, Record<string, string | undefined>>,
) {
  const prefix = 'office.r14.' + profile + '.1.0.';
  const archive = values['office.r14.' + profile + '.archive.1.0'];
  const slots = new Map<string, string>();
  for (const [key, value] of Object.entries(values)) {
    const slot = key.slice(prefix.length);
    if (
      key.startsWith(prefix) &&
      value.Name &&
      archive?.[slot] !== '1' &&
      /^[a-f0-9]{12}$/u.test(slot)
    )
      slots.set(slot, value.Name);
  }
  return slots;
}
export function agentNames(
  profile: string,
  values: Record<string, Record<string, string | undefined>>,
) {
  const archive = values['office.r14.' + profile + '.archive.1.0'] as
    Record<string, unknown> | undefined;
  const prefix = 'office.r14.' + profile + '.1.0.';
  return [
    ...new Set(
      Object.entries(values).flatMap(([k, v]) =>
        k.startsWith(prefix) &&
        archive?.[k.slice(prefix.length)] !== '1' &&
        v.Name
          ? [v.Name]
          : [],
      ),
    ),
  ];
}
export function sequenceProblem(d: Definition, agents: string[]) {
  const steps = d.steps;
  if (!steps) return '';
  if (steps.some((step) => step.routes || step.resultRules)) {
    const checked = officeSteps.safeParse(steps);
    if (!checked.success)
      return 'Eingaben, Pflichtfelder und Schrittziele prüfen.';
    if (!validStoredGraph({ ...d, steps: checked.data }))
      return 'Schrittziele, Zugriffe und Ergebnis prüfen. Verzweigte Prüfketten benötigen einen manuellen Start und die Anzeige als einziges Ziel.';
  }
  if (
    steps.at(-1)?.type !== 'Zielaktion' ||
    steps.slice(0, -1).some((s) => s.type === 'Zielaktion')
  )
    return 'Eine Zielaktion muss den Ablauf abschließen.';
  if (d.kind !== 'automation' && !steps.some((s) => s.type === 'Agent'))
    return 'Wähle mindestens einen Agentenschritt.';
  for (const [i, s] of steps.entries()) {
    const prefix = 'Schritt ' + (i + 1) + ' · ';
    if (!s.instruction.trim()) return prefix + 'Auftrag fehlt.';
    if (!s.scope.length) return prefix + 'Wähle mindestens eine Eingabe.';
    if (s.type === 'Agent' && s.skills?.length === 0)
      return prefix + 'Keine Skills gewählt.';
    if (s.type === 'Agent' && !agents.includes(s.agent))
      return prefix + 'Wähle einen Fachagenten im aktuellen Profil.';
    if (
      s.type === 'Warten' &&
      (!Number.isInteger(s.days) || s.days < 1 || s.days > 3650)
    )
      return prefix + 'Wähle 1 bis 3650 Tage.';
  }
  return '';
}

export function readSampleSteps(
  raw: string,
  d: Definition,
  values: Record<string, { Name?: string; Kennung?: string }>,
) {
  try {
    const list = (JSON.parse(raw) as Pick<Definition, 'steps'>).steps;
    if (!Array.isArray(list) || !list.length || list.length > 50) return;
    const mapped = list.map((s) => {
      if (
        !s ||
        typeof s.id !== 'string' ||
        typeof s.pdf !== 'boolean' ||
        !Array.isArray(s.scope) ||
        s.scope.some((k: unknown) => typeof k !== 'string') ||
        !Number.isInteger(s.days) ||
        [
          s.type,
          s.agent,
          s.instruction,
          s.action,
          s.model,
          s.stop,
          s.rule,
          s.yes,
          s.no,
          s.many,
          s.after,
        ].some((k) => typeof k !== 'string')
      )
        throw Error('Invalid sample');
      const agent = Object.entries(values).find(
        ([key, v]) =>
          key.startsWith('office.r14.' + d.profileId + '.1.0.') &&
          v.Kennung === s.agent,
      )?.[1].Name;
      return { ...s, agent: agent ?? '' };
    });
    if (
      mapped
        .map((s, i) => i + 1 + '. ' + s.type + ' · ' + s.instruction)
        .join('\n') !== d.instructions
    )
      return;
    return mapped;
  } catch {
    return;
  }
}

// Preserve existing destinations by identity, including broken references
// that still need a user choice. Only incompatible branches are removed.
export function routedStep(row: FlowStep, next?: string): FlowStep {
  const { routes: previous, ...base } = row;
  if (row.type === 'Zielaktion') return base;
  const routes: NonNullable<FlowStep['routes']> = {};
  for (const [key, need] of officeRouteRequirements(row)) {
    const id = previous?.[key] ?? (need === 'required' ? next : undefined);
    if (id) routes[key] = id;
  }
  return { ...base, routes };
}

export function initialRoutes(d: Definition) {
  if (
    d.kind !== 'workflow' ||
    d.start !== 'manual' ||
    d.goals.length !== 1 ||
    d.goals[0] !== 'O1' ||
    !d.steps?.length ||
    d.steps.some((s) => s.routes)
  )
    return;
  const rows = d.steps.map((row, i) => routedStep(row, d.steps?.[i + 1]?.id));
  const parsed = officeSteps.safeParse(rows);
  if (parsed.success && validStoredGraph({ ...d, steps: parsed.data }))
    return rows;
}
