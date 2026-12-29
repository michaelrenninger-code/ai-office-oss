import {
  emptyProcess,
  type ProjectDefinition,
  type ProjectOptions,
  type ProjectStep,
  stepSources,
  stepTargets,
} from './project-definition.js';
import type { acquisitionProjectText } from './project-text.js';
type Copy = ReturnType<typeof acquisitionProjectText>;
type Key =
  'chat' | 'source' | 'kind' | 'skill' | 'target' | 'parent' | 'active';
type Option = { id: string; label: string };
export type Answer = { key: Key; id: string };
type Result =
  | { question: string; options: Option[]; key: Key }
  | { draft: ProjectDefinition; summary: string[] }
  | { problem: string };
const clean = (value: string) => value.trim().normalize('NFKC').toLowerCase();
function unique<T extends string>(
  choices: readonly T[],
  matches: (item: T) => boolean,
) {
  const hits = choices.filter(matches);
  return hits.length === 1 ? hits[0] : undefined;
}
// Interpret only proposals. All resource IDs, rights and saved versions remain
// outside the language parser. Rebuild the choices from the live draft each turn.
export function projectDialogue(
  input: string,
  basis: ProjectDefinition,
  answers: Answer[],
  t: Copy,
  catalog: ProjectOptions = {},
): Result | undefined {
  const line = input.trim();
  if (
    !line ||
    line.length > 1200 ||
    /[|:=]/u.test(line) ||
    !/(prüf|pruef|recherch|analys|nachfass|wiedervorlag|automati|ablauf|workflow|agent|chanc|beleg|fachchat)/iu.test(
      line,
    )
  )
    return;
  const bad = { problem: t.dialogueUnclear };
  if (
    /(?:\bnicht\b|\bkein\w*|lösch|versend|sende|verschick|überschreib|berechtig|andere[ns]? projekt|\balle projekte\b|deaktivier|entfern|umbenenn|\bohne\b|ausschließ)/iu.test(
      line,
    )
  )
    return bad;
  const draft = structuredClone(basis);
  const p = (draft.process ??= emptyProcess());
  const options = (
    ids: readonly string[],
    label: (id: string) => string = (x) => x,
  ) => ids.map((id) => ({ id, label: label(id) }));
  let pos = 0;
  function choose<T extends string>(
    key: Key,
    list: Option[],
    question: string,
  ): T | Result {
    const answer = answers[pos++];
    if (!list.length) return bad;
    if (!answer) return { key, options: list, question };
    if (answer.key !== key || !list.some((x) => x.id === answer.id)) return bad;
    return answer.id as T;
  }
  if (/fachchat/iu.test(line)) {
    if (/automatisierung|workflow|aufgabe|chance/iu.test(line)) return bad;
    const available = catalog.chats ?? [];
    const choices = available.filter(
      (c) =>
        available.filter((other) => clean(c.name) === clean(other.name))
          .length === 1,
    );
    if (!choices.length) return { problem: t.dialogueNoChat };
    const chat = choose<string>(
      'chat',
      choices.map((x) => ({ id: x.id, label: x.name })),
      t.dialogueChat,
    );
    if (typeof chat !== 'string') return chat;
    const skill = choose<string>(
      'skill',
      options(p.skills.filter((x) => x.active).map((x) => x.name)),
      t.dialogueSkill,
    );
    if (typeof skill !== 'string') return skill;
    const selected = choices.find((c) => c.id === chat);
    if (
      !selected ||
      pos !== answers.length ||
      !p.knowledge.some(
        (k) =>
          k.active &&
          (!k.validUntil ||
            k.validUntil >= new Date().toISOString().slice(0, 10)),
      )
    )
      return bad;
    const current = p.steps.find((s) => s.kind === 'chat' && s.active);
    if (current) current.skill = skill;
    else {
      const name = t.chat + ' · ' + skill;
      if (
        name.length > 100 ||
        p.steps.length >= 20 ||
        p.steps.some((x) => clean(x.name) === clean(name))
      )
        return bad;
      p.steps.push({
        name,
        kind: 'chat',
        source: 'events',
        target: 'replyBrief',
        skill,
        active: true,
        trigger: 'manual',
      });
    }
    draft.chats = [chat, ...draft.chats.filter((id) => id !== chat)];
    return {
      draft,
      summary: [
        t.chat + ' → ' + selected.name,
        t.skills + ' → ' + skill,
        t.enabled,
      ],
    };
  }
  const sourcePatterns = {
    companies: /firmen|unternehmen/iu,
    contacts: /kontakt|ansprechpartner/iu,
    events: /mail|ereignis|historie|verlauf/iu,
    sources: /quellen|dokumente|datenblätter|belege\b/iu,
  };
  const targets = {
    taskProposal: /aufgabe|wiedervorlage/iu,
    opportunityProposal: /chance|opportunity/iu,
    replyBrief: /antwortentwurf|antwortbriefing/iu,
    assessment: /nur bewert|nur einschätz/iu,
  };
  const parents = p.steps.filter(
    (s) =>
      s.active &&
      s.trigger === 'manual' &&
      s.kind !== 'chat' &&
      p.skills.some((skill) => skill.active && skill.name === s.skill),
  );
  const attach =
    /(?:nach dem|nach der|im anschluss an|bestehenden|vorhandenen)\s+(?:ablauf|workflow|prüfung|agent|firmenanalyse)|^\s*(?:bitte )?ergänze .*automat/iu.test(
      line,
    );
  let parent: ProjectStep | undefined;
  if (attach) {
    const identified = unique(
      parents.map((x) => x.name),
      (name) => clean(line).includes(clean(name)),
    );
    const id =
      identified ??
      choose<string>(
        'parent',
        options(parents.map((x) => x.name)),
        t.dialogueParent,
      );
    if (typeof id !== 'string') return id;
    parent = parents.find((x) => x.name === id);
    if (!parent) return bad;
  }
  const source =
    parent?.source ??
    unique(stepSources, (id) => sourcePatterns[id].test(line)) ??
    choose<ProjectStep['source']>(
      'source',
      stepSources.map((id) => ({ id, label: t[id] })),
      t.dialogueSource,
    );
  if (typeof source !== 'string') return source;
  const kinds = ['workflow', 'agent'] as const;
  const kind =
    parent?.kind ??
    unique(kinds, (id) =>
      (id === 'agent' ? /agent/iu : /workflow|ablauf/iu).test(line),
    ) ??
    choose<'workflow' | 'agent'>(
      'kind',
      kinds.map((id) => ({ id, label: t[id] })),
      t.dialogueKind,
    );
  if (typeof kind !== 'string') return kind;
  let skill = parent?.skill;
  const found =
    line.match(
      /\bob\s+([^.!?\n]{1,125}?)\s+(?:belegt|nachgewiesen|vorhanden|dokumentiert)\s+(?:ist|sind)\b/iu,
    ) ?? line.match(/\bauf\s+([^.!?\n]{1,100})(?:[.!?]|$)/iu);
  if (!skill && found) {
    const terms = [
      ...new Set(found[1].split(/\s+und\s+|,\s*/iu).map((s) => s.trim())),
    ];
    if (
      terms.length > 6 ||
      terms.some(
        (x) =>
          !/^\p{L}[\p{L}\p{N} ()+/-]{0,47}$/u.test(x) ||
          /\b(?:oder|dann|danach|sowie)\b/iu.test(x),
      )
    )
      return bad;
    skill = terms.join(' + ');
    const instruction = terms.map((name) => 'Prüfe: ' + name).join('\n');
    const prior = p.skills.find((x) => clean(x.name) === clean(skill!));
    if (prior && (!prior.active || prior.instruction !== instruction))
      return bad;
    if (!prior) p.skills.push({ name: skill, instruction, active: true });
    else skill = prior.name;
  }
  if (!skill) {
    const result = choose<string>(
      'skill',
      options(p.skills.filter((x) => x.active).map((x) => x.name)),
      t.dialogueSkill,
    );
    if (typeof result !== 'string') return result;
    skill = result;
  }
  const allowed = stepTargets.filter((x) => !parent || x !== 'assessment');
  const target =
    unique(allowed, (id) => targets[id].test(line)) ??
    choose<ProjectStep['target']>(
      'target',
      allowed.map((id) => ({ id, label: t[id] })),
      t.dialogueTarget,
    );
  if (typeof target !== 'string') return target;
  const active = choose<'yes' | 'no'>(
    'active',
    [
      ...(p.knowledge.some(
        (k) =>
          k.active &&
          (!k.validUntil ||
            k.validUntil >= new Date().toISOString().slice(0, 10)),
      )
        ? [{ id: 'yes', label: t.enabled }]
        : []),
      { id: 'no', label: t.disabled },
    ],
    t.dialogueActive,
  );
  if (typeof active !== 'string') return active;
  const base = { source, skill, active: active === 'yes' };
  const name = parent?.name ?? t[kind] + ' · ' + skill;
  const entries: ProjectStep[] = parent
    ? []
    : [{ ...base, name, kind, trigger: 'manual', target: 'assessment' }];
  if (target !== 'assessment')
    entries.push({
      ...base,
      kind: 'automation',
      trigger: 'onReview',
      after: name,
      target,
      name: t.automation + ' · ' + name + ' (' + t[target] + ')',
    });
  if (
    pos !== answers.length ||
    p.steps.length + entries.length > 20 ||
    p.skills.length > 20 ||
    entries.some(
      (x) =>
        x.name.length > 100 ||
        x.skill.length > 100 ||
        p.steps.some((y) => clean(y.name) === clean(x.name)),
    )
  )
    return bad;
  p.steps.push(...entries);
  return {
    draft,
    summary: [
      t[source] + ' → ' + name,
      ...entries
        .filter((x) => x.after)
        .map((x) => t.onReview + ' → ' + t[x.target]),
      active === 'yes' ? t.enabled : t.disabled,
    ],
  };
}
