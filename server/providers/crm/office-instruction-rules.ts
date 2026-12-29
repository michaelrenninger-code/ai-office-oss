import { scopes, type ProfileRule } from './office-profile-rules.js';

const normalize = (text: string) =>
  text.normalize('NFC').trim().replace(/\s+/gu, ' ');
function ruleKey(kind: ProfileRule['kind'], key: string) {
  // A symbol can be a number-format key too. mW must stay distinct from MW.
  return ['unit', 'number'].includes(kind)
    ? key.normalize('NFC').trim()
    : normalize(key).toLowerCase();
}
export const instructionRuleSlot = (kind: ProfileRule['kind'], key: string) =>
  JSON.stringify([kind, ruleKey(kind, key)]);

const conflict = { status: 'blocked', reason: 'ruleConflict' } as const;

export function effectiveInstructionRules(
  rows: readonly ProfileRule[],
  context: {
    companyId: string;
    day: string;
    knowledge: boolean;
    selected?: readonly ProfileRule[];
  },
) {
  const slots =
    context.selected &&
    new Set(
      context.selected.map(({ kind, key }) => instructionRuleSlot(kind, key)),
    );
  const groups = new Map<string, ProfileRule[]>();
  for (const row of rows) {
    if (
      !row.approved ||
      (row.until && row.until < context.day) ||
      (row.scope === 'customer' && row.customerId !== context.companyId)
    )
      continue;
    const slot = instructionRuleSlot(row.kind, row.key);
    if (slots && !slots.has(slot)) continue;
    const group = groups.get(slot) ?? [];
    group.push(row);
    groups.set(slot, group);
  }

  const rules: ProfileRule[] = [];
  for (const group of groups.values()) {
    const ordered = group.sort(
      (a, b) =>
        scopes.indexOf(b.scope) - scopes.indexOf(a.scope) ||
        b.priority - a.priority ||
        a.id.localeCompare(b.id),
    );
    const [first] = ordered;
    if (first.kind === 'knowledge' && !context.knowledge)
      return { status: 'blocked', reason: 'knowledgeUnavailable' } as const;
    // Approved mandatory facts have to agree even if a presentation rule at
    // the same priority would normally be overridden for this customer.
    const competing =
      first.kind === 'knowledge'
        ? ordered
        : ordered.filter(
            (r) => r.scope === first.scope && r.priority === first.priority,
          );
    if (competing.some((r) => normalize(r.value) !== normalize(first.value)))
      return conflict;
    rules.push(first);
  }
  return { status: 'ready', rules } as const;
}

export function instructionRuleValue(
  rules: readonly ProfileRule[],
  kind: ProfileRule['kind'],
  key: string,
) {
  const exact = instructionRuleSlot(kind, key);
  const match = rules.find(
    (r) => r.approved && instructionRuleSlot(r.kind, r.key) === exact,
  );
  const allowDefault =
    kind === 'number' || kind === 'language' || kind === 'salutation';
  return (
    match?.value ??
    (allowDefault
      ? rules.find((r) => r.approved && r.kind === kind && r.key === '*')?.value
      : undefined)
  );
}
