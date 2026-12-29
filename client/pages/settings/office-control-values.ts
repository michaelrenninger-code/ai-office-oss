import type { OfficeControlState } from '../../../server/providers/crm/office-control-state.js';
import { flowProposalText } from '../../locales/office-flow-proposal.js';
import { officeControlText } from '../../locales/office-control-state.js';
import type { Definition, Version } from './office-draft.js';

// A server projection identifies the approved revision. The history supplies
// its display values only when the identity is unambiguous in the same scope.
export function approvedVersion(
  saved: Version,
  revision: number,
  history: Version[],
) {
  const versions = history.filter(
    (v) => v.flowId === saved.flowId && v.revision === revision,
  );
  if (versions.length !== 1 || revision >= saved.revision) return;
  const [candidate] = versions;
  if (
    !candidate.active ||
    candidate.archived ||
    candidate.definition.profileId !== saved.definition.profileId ||
    candidate.definition.kind !== saved.definition.kind
  )
    return;
  return candidate;
}

// History and effective access are separate reads. Reject the projection if
// either changed, even when both responses still name the same saved version.
export function currentControl(
  saved: Version,
  history: Version[],
  profileRevision: number,
  control?: OfficeControlState,
) {
  if (
    !control ||
    control.profileRevision !== profileRevision ||
    control.saved.revision !== saved.revision ||
    saved.archived
  )
    return false;
  const versions = history.filter((row) => row.flowId === saved.flowId);
  if (
    versions.some((row) => row.revision > saved.revision) ||
    versions.filter((row) => row.revision === saved.revision).length !== 1
  )
    return false;
  if (
    [control.saved, control.active].some((state) =>
      state?.sources.some((ref) => ref.flowId !== saved.flowId),
    )
  )
    return false;
  const active = versions.filter((row) => row.active);
  if (control.active)
    return (
      active.length === 1 &&
      control.saved.launch === 'inactive' &&
      control.active.launch !== 'inactive' &&
      !!approvedVersion(saved, control.active.revision, history)
    );
  return control.saved.launch === 'inactive'
    ? active.length === 0
    : active.length === 1 && !!saved.active;
}

export function visibleDefinition(d: Definition, language: string) {
  const text = officeControlText(language);
  const steps = d.steps ?? [];
  const stepNames = new Map(
    steps.map((s, i) => [s.id, text('step') + ' ' + (i + 1)]),
  );
  // Stable binding stamps, internal step keys and inaccessible source bodies
  // are not configuration copy. Use the same projection in both columns.
  return {
    name: d.name,
    moduleKey: d.moduleKey,
    profileName: d.profileName,
    kind: d.kind,
    instructions: d.instructions,
    start: d.start,
    event: d.event,
    recipe: d.recipe && {
      ...d.recipe,
      sources: d.recipe.sources?.map((s) => ({
        name: s.name,
        version: s.version,
        read: s.read,
        text: s.read ? s.text : undefined,
      })),
    },
    documentSkill: d.documentSkill,
    sourceSettings: d.sourceSettings,
    ruleIds: d.ruleIds,
    agent: d.agent,
    agentSlot: d.agentSlot,
    steps: steps.map(({ id: _id, routes, ...step }) => ({
      ...step,
      routes:
        routes &&
        Object.fromEntries(
          Object.entries(routes).map(([outcome, target]) => [
            outcome,
            stepNames.get(target) ?? text('missingStep'),
          ]),
        ),
    })),
    goals: d.goals,
    mapping: d.mapping,
    outputSettings: d.outputSettings,
  };
}

// Compare by field path and ordered position, including false, zero, removed
// values and empty lists. Neither object insertion order nor translated text
// determines equality.
export function changedControlFields(
  saved: Definition,
  approved: Definition,
  language: string,
) {
  const copy = flowProposalText(language);
  const text = officeControlText(language);
  function flatten(d: Definition) {
    const rows = new Map<
      string,
      { label: string; value: string; raw: unknown }
    >();
    function visit(value: unknown, keys: (string | number)[]) {
      if (value === undefined) return;
      if (value && typeof value === 'object') {
        if (Array.isArray(value)) {
          if (value.length) {
            value.forEach((v, i) => visit(v, [...keys, i]));
            return;
          }
        } else {
          for (const [key, child] of Object.entries(value))
            visit(child, [...keys, key]);
          return;
        }
      }
      const label = keys
        .map((k) => (typeof k === 'number' ? String(k + 1) : copy.field(k)))
        .join(' · ');
      const display = Array.isArray(value)
        ? text('emptyList')
        : value === ''
          ? copy.text('empty')
          : typeof value === 'boolean'
            ? copy.text(value ? 'yes' : 'no')
            : typeof value !== 'string' && typeof value !== 'number'
              ? copy.text('unset')
              : String(value);
      rows.set(JSON.stringify(keys), {
        label,
        value: display,
        raw: JSON.stringify(value),
      });
    }
    visit(visibleDefinition(d, language), []);
    return rows;
  }
  const left = flatten(saved),
    right = flatten(approved);
  return [...new Set([...left.keys(), ...right.keys()])].flatMap((key) => {
    const a = left.get(key),
      b = right.get(key);
    if (a?.raw === b?.raw) return [];
    return [
      {
        key,
        label: (a ?? b)!.label,
        saved: a?.value ?? copy.text('unset'),
        approved: b?.value ?? copy.text('unset'),
      },
    ];
  });
}
