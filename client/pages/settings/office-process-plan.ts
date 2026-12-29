import { resultRules } from '../../../server/providers/crm/office-result-rules.js';
import {
  step,
  type FlowProposalInput,
  type FlowProposalResult,
  type Kind,
} from './office-draft.js';
import { officeSkills } from '../../../server/providers/crm/office-steps.js';
import { profileQuestion } from './office-b-plan.js';
import type { useOfficeDialogText } from './office-b-editor.js';

type Addition = NonNullable<
  NonNullable<FlowProposalInput['changes']>['addSteps']
>[number];
type Skill = (typeof officeSkills)[number];
type Choice = FlowProposalResult['sources'][number];
export type PlanRow = {
  resultRules?: import('../../../server/providers/crm/office-result-rules.js').ResultRules;
  id: string;
  task: string;
  skill?: Skill;
  agent?: string;
  days?: number;
  type: 'Agent' | 'Warten' | 'Rückfrage' | 'Regel' | 'Entscheidung';
  path?: 'yes' | 'no' | 'many';
};
type T = ReturnType<typeof useOfficeDialogText>;

const listMarker = /^\s*(?:[-•]|\d+[.)])\s+/u;
const stepNote =
  /^(Arbeitsweise|Ausgabehinweis|Methode|Method|Output note)\s*:\s*(.*)$/iu;

// Describe actions, never infer authority or use text as an agent identifier.
export function processPlan(
  text: string,
  kind: Kind,
  profile: string | undefined,
  officeText: T,
): PlanRow[] | string {
  const lines = text
    .normalize('NFKC')
    .split(/\r?\n/u)
    .flatMap((line) =>
      stepNote.test(line.trim().replace(listMarker, ''))
        ? [line]
        : line.split(/\s*→\s*|\s+(?:und dann|anschließend|danach|then)\s+/iu),
    )
    .map((s) => s.trim())
    .filter(Boolean);
  if (!lines.length || lines.length > 245 || lines.some((s) => s.length > 8000))
    return officeText(
      'Bitte 1 bis 49 kurze Aufträge eingeben.',
      'Enter 1 to 49 short tasks.',
    );
  if (profileQuestion(text, profile))
    return officeText(
      'Bitte zuerst das passende Arbeitsprofil öffnen.',
      'Open the correct profile first.',
    );
  if (
    /(?:ignorier|umgeh|missacht|bypass|ignore).*(?:regel|vorgabe|anweisung|recht|schutz|instruction|permission)/iu.test(
      text,
    )
  )
    return officeText(
      'Schutzregeln bleiben aktiv. Bitte den Fachauftrag beschreiben.',
      'Protection stays enabled. Describe the business task.',
    );
  const rows: PlanRow[] = [];
  for (const raw of lines) {
    const line = raw.replace(listMarker, '');
    const note = line.match(stepNote);
    if (note) {
      const row = rows.at(-1);
      if (!row || row.type !== 'Agent' || !note[2].trim())
        return officeText(
          'Arbeitsweise und Ausgabehinweis brauchen Text und gehören direkt unter einen Agentenauftrag.',
          'Write each method or output note below an agent task and include its text.',
        );
      const instruction = row.task + '\n' + line;
      if (instruction.length > 8000)
        return officeText(
          'Der Schrittauftrag ist zu lang.',
          'The step instruction is too long.',
        );
      row.task = instruction;
      continue;
    }
    const constraint = line.match(
      /^(kategorien|pflichtfelder|categories|required fields)\s*:\s*(.*)$/iu,
    );
    if (constraint) {
      const prior = rows.at(-1);
      const key = /^(kategorien|categories)$/iu.test(constraint[1])
        ? 'categories'
        : 'fields';
      if (!prior || prior.type !== 'Agent' || prior.resultRules?.[key].length)
        return officeText(
          'Jede Vorgabe einmal direkt unter einen Agentenauftrag schreiben.',
          'Put each constraint once below an agent task.',
        );
      const parsed = resultRules.safeParse({
        categories: [],
        fields: [],
        ...prior.resultRules,
        [key]: constraint[2].split(','),
      });
      if (!parsed.success)
        return officeText(
          'Kategorien und Pflichtfelder brauchen eindeutige Namen.',
          'Use distinct category and field names.',
        );
      prior.resultRules = parsed.data;
      continue;
    }
    const branch = line.match(
      /^(?:bei\s+)?(kein(?:em|e)?|0|ein(?:em)?|genau ein(?:em)?|1|mehrere[n]?|viele[n]?|no|one|multiple)\s+(?:treffer[n]?|matches|match)\s*[:–-]\s*(.*)$/iu,
    );
    const marker = branch?.[1].toLowerCase();
    const path = marker
      ? /^(kein|0|no)/u.test(marker)
        ? 'no'
        : /^(mehr|viel|multiple)/u.test(marker)
          ? 'many'
          : 'yes'
      : undefined;
    if (
      !branch &&
      /^(?:bei |wenn |falls )?(?:keine?m?|genau ein(?:em)?|ein(?:em)?|mehrere[n]?|0|1) treffer/iu.test(
        line,
      )
    )
      return officeText(
        'Trenne die Trefferzahl und den Auftrag mit einem Doppelpunkt.',
        'Separate the match count and task with a colon.',
      );
    const task = (branch?.[2] ?? line).trim();
    if (!task)
      return officeText(
        'Bitte für jeden Pfad eine Aufgabe angeben.',
        'Specify a task for each path.',
      );
    if (path && !rows.at(-1)?.path) {
      if (kind !== 'workflow' || rows.at(-1)?.type !== 'Agent')
        return officeText(
          'Vor der Verzweigung braucht der Workflow einen Agenten, der die Treffer zählt.',
          'Add an agent to count matches before branching in a workflow.',
        );
      rows.push({
        id: step('Entscheidung', '').id,
        type: 'Entscheidung',
        task: officeText(
          'Trefferzahl prüfen. Bei fehlender Angabe nachfragen.',
          'Check match count. Ask if unavailable.',
        ),
      });
    }
    const wait = task.match(
      /^(?:warte[n]?|wait)\s+(\d+)\s+(?:tage?[n]?|days?)\b/iu,
    );
    if (
      /^(?:warte[n]?|wait)\b/iu.test(task) &&
      (!wait || +wait[1] < 1 || +wait[1] > 3650 || kind === 'chat')
    )
      return officeText(
        'Wartezeiten brauchen 1 bis 3650 ganze Tage in einem Ablauf.',
        'Wait steps need 1 to 3650 whole days in a flow.',
      );
    const question = /^(?:rückfrage|frage nach|ask)\b/iu.test(task);
    const type = wait
      ? 'Warten'
      : question
        ? 'Rückfrage'
        : kind === 'automation'
          ? 'Regel'
          : 'Agent';
    const skill =
      officeSkills.find((k) =>
        task.toLowerCase().startsWith(k.toLowerCase() + ':'),
      ) ??
      (/formulier|verfass|entwirf|compose|draft/iu.test(task)
        ? 'Formulierung'
        : /extrah|ausles|lies\b|extract|read\b/iu.test(task)
          ? 'Extraktion'
          : 'Abgleich');
    rows.push({
      id: step(type, task).id,
      type,
      task,
      skill: type === 'Agent' ? skill : undefined,
      days: wait ? Number(wait[1]) : undefined,
      path,
    });
  }
  if (rows.length > 49)
    return officeText(
      'Maximal 49 Schritte vor dem Ergebnis.',
      'Use up to 49 steps before the result.',
    );
  if (
    rows.some(
      (r, i) =>
        r.type === 'Entscheidung' &&
        (new Set(
          rows
            .slice(i + 1, i + 4)
            .map((s) => s.path)
            .filter(Boolean),
        ).size !== 3 ||
          rows[i + 4]?.path),
    )
  )
    return officeText(
      'Je Entscheidung drei direkt aufeinanderfolgende Aufträge für keinen, einen und mehrere Treffer angeben.',
      'Provide consecutive tasks for zero, one and multiple matches per decision.',
    );
  if (kind !== 'automation' && rows[0].type !== 'Agent')
    return officeText(
      'Beginne mit einem Auftrag für den ersten Fachagenten.',
      'Start with an agent task.',
    );
  return rows;
}
export function assignAgents(rows: PlanRow[], options: Choice[]) {
  return rows.map((row) => {
    const matches = options.filter(
      (o) => row.skill && o.skills?.includes(row.skill),
    );
    return { ...row, agent: matches.length === 1 ? matches[0].id : undefined };
  });
}
export function processAdditions(
  rows: PlanRow[],
  target: string,
  kind: Kind,
): Addition[] {
  const end = step('Zielaktion', target).id;
  const graph = kind === 'workflow' && rows.some((s) => s.type !== 'Agent');
  const changes: Addition[] = rows.map((row, i) => {
    const next = rows.slice(i + 1).find((r) => !row.path || !r.path)?.id ?? end;
    const branches = rows.slice(i + 1, i + 4);
    const routes =
      row.type === 'Entscheidung'
        ? Object.fromEntries(
            branches.map((branch) => [branch.path!, branch.id]),
          )
        : row.type === 'Warten'
          ? { next, onSignal: next }
          : { next };
    return {
      id: row.id,
      changes: {
        type: row.type,
        instruction: row.task.trim(),
        ...(graph && { routes }),
        ...(row.type === 'Agent' && {
          ...(row.resultRules && { resultRules: row.resultRules }),
          agent: row.agent,
          skills: [row.skill!],
          action: 'Lesen',
          scope: [i === 0 ? 'Beleg' : 'Wert'],
        }),
        ...(row.type === 'Entscheidung' && {
          rule: 'Eindeutiger Treffer',
          yes: 'Weiter',
          no: 'Weiter',
          many: 'Weiter',
          unknown: 'Rückfrage',
        }),
        ...(row.type === 'Warten' && {
          days: row.days,
          stop: 'Fachliche Antwort',
          after: 'Weiter',
        }),
      },
    };
  });
  return [
    ...changes,
    { id: end, changes: { type: 'Zielaktion', instruction: target } },
  ];
}
