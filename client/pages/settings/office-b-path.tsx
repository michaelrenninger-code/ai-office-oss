import { useId, useState } from 'react';
import {
  Bot,
  Clock,
  MessagesSquare,
  Network,
  Target,
  ListChecks,
  ChevronRight,
  ChevronDown,
  ArrowRight,
} from 'lucide-react';
import { Button } from '#components/ui/button';
import { officeHover, useOfficeDialogText } from './office-b-editor.js';
import type { FlowStep } from './office-draft.js';
import { stepSkills, type SkillGrants } from './office-step-skills.js';
export function OfficePath({
  slots,
  grants,
  steps,
  edit,
}: {
  slots?: ReadonlyMap<string, string>;
  grants?: SkillGrants;
  steps: FlowStep[];
  edit: (id: string) => void;
}) {
  const officeText = useOfficeDialogText();
  const [open, setOpen] = useState<string>();
  const pathId = useId();
  return (
    <div
      className='office-path'
      role='list'
      aria-label={officeText('Ablaufschritte', 'Workflow steps')}
    >
      {steps.map((step, i) => {
        const available = stepSkills(step, slots, grants) ?? [];
        const skills =
          step.skills?.filter((skill) => available.includes(skill)) ??
          available;
        const expanded = open === step.id;
        const triggerId = pathId + '-step-' + i;
        const detailId = triggerId + '-detail';
        const Icon =
          (
            {
              Agent: Bot,
              Entscheidung: Network,
              Rückfrage: MessagesSquare,
              Zielaktion: Target,
              Warten: Clock,
            } as Record<string, typeof Bot>
          )[step.type] ?? ListChecks;
        const detail =
          step.type === 'Agent'
            ? step.agent
            : step.type === 'Zielaktion'
              ? step.action
              : step.type === 'Entscheidung'
                ? step.rule
                : undefined;
        return (
          <div key={step.id} className='office-path-step' role='listitem'>
            <Button
              type='button'
              variant='ghost'
              id={triggerId}
              className='office-path-open'
              aria-label={
                String(i + 1) +
                ' · ' +
                (step.instruction ||
                  officeText('Anweisung offen', 'Instruction pending'))
              }
              aria-description={[step.type, detail, ...skills]
                .filter(Boolean)
                .join(' · ')}
              aria-expanded={expanded}
              aria-controls={detailId}
              onPointerMove={officeHover}
              onClick={() => setOpen(expanded ? undefined : step.id)}
            >
              <Icon aria-hidden='true' />
              <span>
                <small>
                  {i + 1} · {step.type}
                  {step.type === 'Agent' && detail ? ' · ' + detail : ''}
                </small>
                {step.instruction ||
                  officeText('Anweisung offen', 'Instruction pending')}
                {step.type === 'Agent' && skills.length > 0 && (
                  <span className='office-path-skills'>
                    {skills.map((skill) => (
                      <span key={skill}>{skill}</span>
                    ))}
                  </span>
                )}
              </span>
              {expanded ? (
                <ChevronDown aria-hidden='true' />
              ) : (
                <ChevronRight aria-hidden='true' />
              )}
            </Button>
            <div
              id={detailId}
              className='office-path-detail'
              role='region'
              aria-labelledby={triggerId}
              hidden={!expanded}
            >
              {detail && <span>{detail}</span>}
              {step.scope.length > 0 && (
                <span>
                  {officeText('Zugriff', 'Access')} · {step.scope.join(', ')}
                </span>
              )}
              {step.resultRules?.categories.length ? (
                <span>
                  {officeText('Kategorien', 'Categories')} ·{' '}
                  {step.resultRules.categories.join(', ')}
                </span>
              ) : null}
              {step.resultRules?.fields.length ? (
                <span>
                  {officeText(
                    'Pflichtfelder mit Originalbeleg',
                    'Required fields with original evidence',
                  )}{' '}
                  · {step.resultRules.fields.join(', ')}
                </span>
              ) : null}
              {Object.entries(step.routes ?? {}).map(([field, target]) => {
                const index = steps.findIndex((row) => row.id === target);
                const count = step.rule === 'Eindeutiger Treffer';
                const title = {
                  next: officeText('Danach', 'Next'),
                  yes: count ? officeText('Ein Treffer', 'One match') : officeText('Ja', 'Yes'),
                  no: count ? officeText('Kein Treffer', 'No matches') : officeText('Nein', 'No'),
                  many: officeText('Mehrere Treffer', 'Multiple matches'),
                  unknown: officeText('Unklar', 'Unknown'),
                  onSignal: officeText('Bei Signal', 'On signal'),
                }[field];
                return (
                  <Button
                    key={field}
                    type='button'
                    variant='ghost'
                    disabled={index <= i}
                    onClick={() => {
                      setOpen(target);
                      requestAnimationFrame(() =>
                        document
                          .getElementById(pathId + '-step-' + index)
                          ?.focus(),
                      );
                    }}
                  >
                    {title}
                    <ArrowRight aria-hidden='true' />
                    {index > i
                      ? String(index + 1) + ' · ' + steps[index].instruction
                      : officeText('Ziel prüfen', 'Check destination')}
                  </Button>
                );
              })}
              {step.skills?.length ? (
                <span>
                  {officeText('Fähigkeiten', 'Skills')} · {step.skills.join(', ')}
                </span>
              ) : null}
              <Button
                type='button'
                variant='ghost'
                onClick={() => edit(step.id)}
              >
                {officeText('Schritt im Formular öffnen', 'Open step in form')}
                <ArrowRight aria-hidden='true' />
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
