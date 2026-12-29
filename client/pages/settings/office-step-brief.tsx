import { Sparkles, Check, ChevronRight } from 'lucide-react';
import { Button } from '#components/ui/button';
import { useOfficeDialogText } from './office-b-editor.js';
import type { FlowStep } from './office-draft.js';
import { officeSkills } from '../../../server/providers/crm/office-steps.js';
import './office-step-brief.css';

import { skillPrompts } from './office-step-skills.js';
export function StepBrief({
  step,
  allowed,
  update,
}: {
  step: FlowStep;
  allowed: readonly string[];
  update: (change: Partial<FlowStep>) => void;
}) {
  const officeText = useOfficeDialogText();
  const examples = skillPrompts(officeText);
  const effective = step.skills ?? allowed;
  const missing = effective.filter((k) => !allowed.includes(k));
  const possible = officeSkills.filter(
    (k) => allowed.includes(k) && effective.includes(k),
  );
  const lines = possible
    .map((k) => examples[k])
    .filter((line) => !step.instruction.includes(line));
  const next = [step.instruction.trim(), ...lines].filter(Boolean).join('\n');
  return (
    <section className='office-step-brief'>
      <strong>
        <Sparkles aria-hidden />
        {officeText('Auftrag für diesen Schritt', 'Task for this step')}
      </strong>
      {missing.length > 0 ? (
        <p role='alert'>
          {officeText('Nicht freigegeben', 'Not granted')} · {missing.join(', ')}
        </p>
      ) : null}
      {!allowed.length ? (
        <p role='alert'>
          {officeText(
            'Prüfe die Agentenwahl und die Freigaben im Fachprofil.',
            'Check the agent and its profile permissions.',
          )}
        </p>
      ) : (
        <>
          <small>
            {step.skills
              ? officeText('Nur hier ausgewählt', 'Selected for this step')
              : officeText('Vom Fachagenten übernommen', 'Inherited from this agent')}
          </small>
          <div>
            {allowed.map((k) => (
              <Button
                variant='ghost'
                type='button'
                key={k}
                aria-pressed={effective.includes(k)}
                onClick={() => {
                  const current = effective;
                  update({
                    skills: current.includes(k)
                      ? current.filter((x) => x !== k)
                      : [...current, k],
                  });
                }}
              >
                {effective.includes(k) && <Check aria-hidden />}
                {k}
              </Button>
            ))}
          </div>
          {step.skills === undefined && allowed.length > 1 && (
            <small>
              {officeText(
                'Klicke auf eine Fähigkeit, um sie für diesen Schritt abzuwählen.',
                'Select a skill to exclude it from this step.',
              )}
            </small>
          )}
          {step.skills !== undefined &&
            (missing.length > 0 || effective.length !== allowed.length) && (
              <Button
                variant='ghost'
                type='button'
                onClick={() => update({ skills: [...allowed] })}
              >
                {officeText('Alle freigegebenen auswählen', 'Select all granted skills')}
              </Button>
            )}
          {!missing.length && lines.length > 0 && (
            <>
              <p>{lines.join(' ')}</p>
              <Button
                type='button'
                data-brief-apply=''
                variant='ghost'
                disabled={next.length > 8000}
                onClick={() =>
                  update({ instruction: next, skills: [...effective] })
                }
              >
                {officeText('Auftrag ergänzen', 'Append to task')}
                <ChevronRight aria-hidden />
              </Button>
              {next.length > 8000 && (
                <small>
                  {officeText(
                    'Bitte kürze den Auftrag auf 8.000 Zeichen.',
                    'Shorten the task to 8,000 characters.',
                  )}
                </small>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
