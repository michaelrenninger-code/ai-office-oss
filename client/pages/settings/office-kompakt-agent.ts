import { validChoice } from './office-guided-state.js';
import { flowProposalText } from '../../locales/office-flow-proposal.js';
import { guidedText } from '../../locales/office-guided-editor.js';
import type { Definition } from './office-draft.js';
import type { ProfileReview, SettingFix } from './office-diagnosis.js';
import { inspectIntent, planStartIssue } from './office-intent.js';
import { reviewSettings } from './office-settings-review.js';
import { sequenceProblem } from './office-sequence.js';
import { topics } from './office-topics.js';
import type { Choice, Problems, Submission } from './office-kompakt-release.js';

const goals: Record<string, string> = {
  O1: 'Anzeige',
  O2: 'Tabellenänderung',
  O3: 'Dokument',
  O4: 'E-Mail-Entwurf',
  O5: 'Nachverfolgung',
  O6: 'Weitergabe',
};
export function workflowRows(d: Definition, agents: string[], editAgent = true, language?: string): Choice[] {
  const { field } = flowProposalText(language);
  const rows: Choice[] = [
    {
      id: 'name',
      basis: JSON.stringify(d),
      group: 'Name',
      label: 'Name des Ablaufs',
      proposal: d.name,
      editable: 'text',
    },
    {
      id: 'event',
      group: d.kind === 'chat' ? 'Ansicht' : 'Auslöser',
      label: 'Start',
      proposal:
        d.start === 'both'
          ? 'Manuell oder ' + d.event
          : d.event || (d.kind === 'chat' ? 'Dialog' : 'Manuell'),
    },
  ];
  const source = d.sourceSettings;
  if (source && d.event === 'Zeitplan')
    rows.push({
      id: 'time',
      group: 'Auslöser',
      label: 'Uhrzeit',
      proposal: source.time,
      editable: 'time',
      depends: ['event'],
    });
  if (source) {
    rows.push({
      id: 'logic',
      group: 'Bedingungen',
      label: 'Filterlogik',
      proposal: source.logic,
      options: ['Alle', 'Mindestens eine'],
      depends: ['event'],
    });
    if (source.filter || source.except)
      rows.push({
        id: 'filter',
        group: 'Filtergruppen',
        label: 'Filter',
        proposal: [source.filter, source.except && 'Außer ' + source.except]
          .filter(Boolean)
          .join(' · '),
        depends: ['logic'],
      });
    rows.push({
      id: 'access',
      group: 'Zugriff',
      label: source.origin,
      proposal:
        [...source.parts, ...source.readTables].join(' · ') ||
        'Nur aktuelle Auswahl',
      depends: ['event'],
    });
  }
  for (const [i, s] of (d.steps ?? []).entries()) {
    if (s.type === 'Zielaktion') continue;
    rows.push({
      id: 'step' + i,
      group: s.type === 'Agent' ? 'KI-Experte' : 'Schritte',
      label: i + 1 + ' · ' + (s.type === 'Warten' ? 'Warten in Tagen' : s.type),
      proposal:
        s.type === 'Agent'
          ? s.agent
          : s.type === 'Warten'
            ? String(s.days)
            : s.instruction,
      editable: s.type === 'Warten' ? 'number' : undefined,
      options: s.type === 'Agent' && editAgent ? [...new Set(agents)] : undefined,
      note: s.type === 'Agent' ? s.instruction : undefined,
      depends: rows.slice(1).map((r) => r.id),
    });
  }
  const simpleGoal =
    d.goals.length === 1 &&
    ['O1', 'O4', 'O5'].includes(d.goals[0]) &&
    d.kind === 'workflow' &&
    !d.recipe &&
    !d.mapping.length;
  rows.push({
    id: 'result',
    group:
      d.kind === 'chat'
        ? 'Antwort'
        : d.kind === 'automation'
          ? 'Aktion'
          : 'Ergebnis',
    label: 'Ausgabe',
    options: simpleGoal ? [goals.O1, goals.O4, goals.O5] : undefined,
    proposal: d.goals.map((g) => goals[g]).join(' · '),
    depends: rows.slice(1).map((r) => r.id),
  });
  for (const [index, mapping] of d.mapping.entries()) {
    if (!mapping.source || !mapping.table || !mapping.field ||
        mapping.source === 'Musterbeleg A-9.Wunschposition 02') continue;
    rows.push({
      id: 'mapping' + index,
      group: field('mapping'),
      label: field('mapping') + ' ' + (index + 1),
      proposal: mapping.source + ' → ' + mapping.table + '.' + mapping.field,
      depends: ['result'],
    });
  }
  rows.push({
    id: 'test',
    group: 'Test',
    label: 'Prüfumfang',
    proposal: 'Entwurf und Abhängigkeiten prüfen',
    depends: ['result', ...rows.filter(({ id }) => id.startsWith('mapping')).map(({ id }) => id)],
  });
  return rows;
}
export function reviewWorkflow(d: Definition, agents: string[], s: Submission) {
  const errors: Problems = {};
  const rows = workflowRows(d, agents, true, s.language);
  const officeText = guidedText(s.language);
  for (const row of rows) {
    const vote = s.votes[row.id];
    if (row.basis !== undefined && s.basis && row.basis !== s.basis[row.id]) {
      errors.extra = officeText('stale');
      return { next: d, errors };
    }
    if (
      s.agent !== 'Entwickler' ||
      vote?.decision !== 'confirmed' ||
      !validChoice(row, vote.value)
    )
      errors[row.id] = officeText('invalid');
  }
  if (Object.keys(errors).length) return { next: d, errors };
  const next: Definition = { ...d };
  if (s.votes.name.value !== d.name) next.name = s.votes.name.value.trim();
  if (d.steps) {
    next.steps = d.steps.map((step, i) => {
      const value = s.votes['step' + i]?.value;
      if (step.type === 'Agent' && value !== step.agent)
        return { ...step, agent: value };
      if (step.type === 'Warten' && Number(value) !== step.days)
        return { ...step, days: Number(value) };
      return step;
    });
  }
  const output = rows.find((row) => row.id === 'result');
  if (output?.options) {
    const chosen = s.votes.result?.value;
    const goal = Object.keys(goals).find((id) => goals[id] === chosen);
    if (!goal || !output.options.includes(chosen))
      errors.result = 'Bitte ein gültiges Ergebnis wählen.';
    else next.goals = [goal];
  }
  if (!next.name.trim() || next.name.length > 140)
    errors.name = 'Name mit 1 bis 140 Zeichen wählen.';
  if (next.sourceSettings && s.votes.logic)
    next.sourceSettings = {
      ...next.sourceSettings,
      logic: s.votes.logic.value,
      ...(d.event === 'Zeitplan' && s.votes.time
        ? { time: s.votes.time.value }
        : {}),
    };
  if (s.extra) {
    const prompt = d.instructions + '\nZusatzauftrag: ' + s.extra;
    const intent = inspectIntent(prompt);
    const extraIntent = inspectIntent('Prüfe den Zusatz. ' + s.extra);
    if (intent.question || extraIntent.question)
      errors.extra = intent.question || extraIntent.question;
    else if (
      /^(?:bitte\s+)?(?:nur|ausschließlich|only)\s+/iu.test(s.extra.trim()) &&
      !/^(?:bitte\s+)?nur (?:eine? )?(?:interne )?aufgabe[.! ]*$/iu.test(
        s.extra.trim(),
      )
    )
      errors.extra = officeText('assignment');
    else if (prompt.length > 8000 || s.extra.length > 2000)
      errors.extra = 'Bitte den Zusatzauftrag kürzen.';
    else if (
      /(?:keine?|ohne)\s+(?:antwort|mailentwurf|e-mail-entwurf)/iu.test(
        s.extra,
      ) &&
      next.goals.includes('O4')
    )
      errors.result =
        'Der Zusatz schließt den bestätigten Antwortentwurf aus. Bitte das Ergebnis ändern.';
    else if (
      /(?:stattdessen|nur) (?:eine? )?(?:interne )?aufgabe/iu.test(s.extra) &&
      !next.goals.includes('O5')
    )
      errors.result =
        'Der Zusatz verlangt eine Aufgabe. Bitte das Ausgabeziel anpassen.';
    else {
      const delta = extraIntent;
      if (
        delta.time &&
        (next.event !== 'Zeitplan' || next.sourceSettings?.time !== delta.time)
      )
        errors[s.votes.time ? 'time' : 'event'] =
          'Die Startzeit weicht vom Zusatz ab. Bitte abgleichen.';
      if (delta.wait) {
        const index = next.steps?.findIndex((t) => t.type === 'Warten') ?? -1;
        if (index < 0 || next.steps?.[index].days !== delta.wait)
          errors[index < 0 ? 'test' : 'step' + index] =
            'Die Wartezeit weicht vom Zusatz ab.';
      }
      next.instructions = prompt;
      const last = next.steps?.findLastIndex((t) => t.type === 'Agent') ?? -1;
      if (last >= 0 && next.steps) {
        const t = next.steps[last];
        next.steps[last] = {
          ...t,
          instruction: t.instruction + '\nZusatzauftrag: ' + s.extra,
        };
      }
    }
  }
  const start = planStartIssue(next);
  if (start) errors.event = start;
  const issue = sequenceProblem(next, agents);
  if (issue) {
    const index = Number(issue.match(/Schritt (\d+)/u)?.[1]) - 1;
    const id = 'step' + index;
    errors[s.votes[id] ? id : 'test'] = issue;
  }
  return { next: Object.keys(errors).length ? d : next, errors };
}
// Keep the guided dialog on the same patch builder as the advanced controls.
export { reviewedFlowChanges } from './office-flow-changes.js';

export const fieldKey = (f: SettingFix) =>
  (f.part ?? f.area + '.0') + '/' + f.field;
export function auditRows(fixes: SettingFix[]): Choice[] {
  return fixes.map((f) => {
    const name = f.field,
      number = name === 'Wartezeit in Tagen',
      part = f.part ?? f.area + '.0',
      topic = topics[f.area]?.[Number(part.split('.')[1])];
    const choices = topic?.groups
      .flatMap((g) => g.slice(1))
      .find((x) => x.startsWith(name + '|'))
      ?.split('|')
      .slice(1);
    const options =
      name === 'Art der Erinnerung' ||
      name === 'Prüft' ||
      name === 'Diktat anbieten'
        ? choices?.filter(
            (choice) =>
              choice !== f.before &&
              (name !== 'Art der Erinnerung' ||
                f.after !== 'Hinweis' ||
                choice === 'Hinweis'),
          )
        : f.after
          ? [f.after]
          : [];
    return {
      id: fieldKey(f),
      basis: JSON.stringify(f),
      depends: fixes
        .filter((other) => other !== f && f.related?.includes(other.area))
        .map(fieldKey),
      label: name,
      group: topic?.title ?? 'Einstellungen',
      note: f.note,
      testCase: f.test,
      proposal: f.after ?? '',
      options,
      editable: number ? 'number' : undefined,
      before: f.before,
    };
  });
}
export function reviewAudit(
  fields: ProfileReview['fields'],
  fixes: SettingFix[],
  s: Submission,
) {
  const errors: Problems = {},
    next = { ...fields },
    changes: SettingFix[] = [];
  const rows = auditRows(fixes);
  for (const [index, f] of fixes.entries()) {
    const key = fieldKey(f),
      part = f.part ?? f.area + '.0',
      vote = s.votes[key];
    if (s.basis && s.basis[key] !== rows[index].basis) {
      errors[key] = guidedText(s.language)('stale');
      continue;
    }
    if (s.agent !== 'Auditor' || vote?.decision !== 'confirmed') {
      errors[key] = 'Abgelehnt. Bitte eine andere Lösung wählen.';
      continue;
    }
    if (f.area === 5 && f.field !== 'Aktionen je Profil') {
      errors[key] = guidedText(s.language)('blocked');
      continue;
    }
    if (fields[part]?.[f.field] !== f.before) {
      errors[key] = 'Ausgangswert geändert. Bitte erneut prüfen.';
      continue;
    }
    if (vote.value === f.before || !validChoice(rows[index], vote.value)) {
      errors[key] = 'Option nicht zulässig.';
      continue;
    }
    if (
      f.field === 'Aktionen je Profil' &&
      (vote.value !== f.after ||
        vote.value
          .split(/,\s*/u)
          .some((value) => !f.before.split(/,\s*/u).includes(value)))
    ) {
      errors[key] = 'Keine Rechteerweiterung möglich.';
      continue;
    }
    next[part] = { ...next[part], [f.field]: vote.value };
    changes.push({ ...f, after: vote.value });
  }
  const previous = new Set(reviewSettings(fields).map(fieldKey));
  for (const f of reviewSettings(next)) {
    if (fixes.some((t) => fieldKey(t) === fieldKey(f)))
      errors[fieldKey(f)] ??= f.note;
    else if (!previous.has(fieldKey(f))) errors.extra = f.note;
  }
  if (s.extra) {
    const note = s.extra.normalize('NFKC').trim();
    const match = note.match(
      /^(?:bitte\s+)?(?:nur\s+)?(?:(?:als|per|stattdessen)\s+)?(?:eine?n?\s+)?(?:(Hinweis|Aufgabe|Kalender)(?:\s+(?:nach|in)\s+)?|(?:nach|in)\s+)?(?:(\d{1,4})\s+Tage?n?)?[.! ]*$/iu,
    );
    const channel = match?.[1],
      wait = match?.[2];
    if (
      !wait &&
      !channel &&
      !/^(?:bitte )?(?:nur )?(?:als )?entwurf[.! ]*$/iu.test(note)
    )
      errors.extra =
        'Die lokale Probe kann den Zusatz nicht sicher zuordnen. Bitte präzisieren oder entfernen.';
    if (wait && next['4.0']?.['Wartezeit in Tagen'] !== wait)
      errors[
        s.votes['4.0/Wartezeit in Tagen'] ? '4.0/Wartezeit in Tagen' : 'extra'
      ] = 'Der Zusatz nennt eine andere Frist. Bitte abgleichen.';
    if (
      channel &&
      next['4.0']?.['Art der Erinnerung']?.toLowerCase() !==
        channel.toLowerCase()
    )
      errors[
        s.votes['4.0/Art der Erinnerung'] ? '4.0/Art der Erinnerung' : 'extra'
      ] = 'Die Erinnerungsart widerspricht dem Zusatz.';
  }
  return { changes: Object.keys(errors).length ? [] : changes, errors };
}
