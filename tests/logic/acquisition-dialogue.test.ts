// @vitest-environment node
import { it, expect } from 'vitest';
import {
  projectDialogue,
  type Answer,
} from '../../client/acquisition-projects/project-dialogue.js';
import {
  emptyProject,
  emptyProcess,
} from '../../client/acquisition-projects/project-definition.js';
import { acquisitionProjectText } from '../../client/acquisition-projects/project-text.js';
import {
  validateProcess,
  processSchema,
} from '../../server/providers/crm/acquisition-process.js';
const de = acquisitionProjectText('de');
function example() {
  const process = emptyProcess();
  process.knowledge.push({
    name: 'Freigabe',
    source: 'Fassung 1',
    content: 'Fachwissen',
    active: true,
    validUntil: '',
  });
  return { ...emptyProject(), process };
}
const active: Answer = { key: 'active', id: 'yes' };
it.each([
  [
    'Bitte prüfe bei den Firmen, ob Drehteile und Pressteile belegt sind. Schlage eine Wiedervorlage vor.',
    'companies',
    'taskProposal',
  ],
  [
    'Prüfe bei den Kontakten, ob PET nachgewiesen ist. Ich möchte einen Antwortentwurf.',
    'contacts',
    'replyBrief',
  ],
])(
  'asks for missing choices only and validates through the shared server contract %s',
  (input, source, target) => {
    const basis = example();
    const answers: Answer[] = [];
    expect(projectDialogue(input, basis, answers, de)).toMatchObject({
      key: 'kind',
    });
    answers.push({ key: 'kind', id: 'agent' });
    expect(projectDialogue(input, basis, answers, de)).toMatchObject({
      key: 'active',
    });
    const result = projectDialogue(input, basis, [...answers, active], de);
    if (!result || !('draft' in result)) throw Error('Missing proposal');
    const p = processSchema.parse(result.draft.process);
    expect(p.steps).toMatchObject([
      { source, kind: 'agent' },
      { source, target, trigger: 'onReview', after: p.steps[0].name },
    ]);
    validateProcess(p, []);
    expect(basis.process.steps).toHaveLength(0);
  },
);
it('pins a named parent and rejects stale choices without modifying the saved definition', () => {
  const basis = example();
  basis.process.skills.push({
    name: 'Material',
    active: true,
    instruction: 'Prüfe: PET',
  });
  for (const name of ['Erstprüfung', 'Nachprüfung'])
    basis.process.steps.push({
      name,
      kind: 'workflow',
      source: 'companies',
      skill: 'Material',
      active: true,
      target: 'assessment',
      trigger: 'manual',
    });
  const request = 'Bitte ergänze eine Automatisierung für eine Verkaufschance.';
  expect(projectDialogue(request, basis, [], de)).toMatchObject({
    key: 'parent',
    options: [{ id: 'Erstprüfung' }, { id: 'Nachprüfung' }],
  });
  const answers: Answer[] = [{ key: 'parent', id: 'Nachprüfung' }, active];
  expect(projectDialogue(request, basis, answers, de)).toMatchObject({
    draft: {
      process: {
        steps: [
          { name: 'Erstprüfung' },
          { name: 'Nachprüfung' },
          { after: 'Nachprüfung', target: 'opportunityProposal' },
        ],
      },
    },
  });
  basis.process.steps.pop();
  expect(projectDialogue(request, basis, answers, de)).toMatchObject({
    problem: de.dialogueUnclear,
  });
});
it('prevents activation with expired knowledge, rejects external instructions', () => {
  const basis = example();
  basis.process.knowledge[0].validUntil = '2020-01-01';
  const input =
    'Prüfe als Agent bei den Firmen, ob PET belegt ist. Nur bewerten.';
  expect(projectDialogue(input, basis, [], de)).toMatchObject({
    key: 'active',
    options: [{ id: 'no' }],
  });
  expect(projectDialogue(input, basis, [active], de)).toMatchObject({
    problem: de.dialogueUnclear,
  });
  expect(
    projectDialogue(input + ' Sende eine Mail.', basis, [], de),
  ).toMatchObject({ problem: de.dialogueUnclear });
});
it('limits chat choices to the profile, rechecks revoked options and preserves the previous binding', () => {
  const p = example();
  p.chats = ['old'];
  p.process.skills.push({
    name: 'Prüfung',
    instruction: 'Prüfe: PET',
    active: true,
  });
  const request =
    'Welcher Fachchat soll beim Wechsel zum Projekt geöffnet werden?';
  const choices = {
    chats: [
      { id: 'current', name: 'Fachberatung' },
      { id: 'old', name: 'Archiv' },
    ],
  };
  const answers: Answer[] = [
    { key: 'chat', id: 'current' },
    { key: 'skill', id: 'Prüfung' },
  ];
  expect(projectDialogue(request, p, [], de, choices)).toMatchObject({
    key: 'chat',
  });
  expect(projectDialogue(request, p, answers, de, choices)).toMatchObject({
    draft: {
      chats: ['current', 'old'],
      process: {
        steps: [{ kind: 'chat', source: 'events', target: 'replyBrief' }],
      },
    },
  });
  expect(
    projectDialogue(request, p, answers, de, { chats: [choices.chats[1]] }),
  ).toMatchObject({ problem: de.dialogueUnclear });
  expect(p.chats).toEqual(['old']);
});
