import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { Check, CircleDot, FlaskConical, Footprints } from 'lucide-react';
import {
  officeDecisionBranch,
  officeSteps,
} from '../../../server/providers/crm/office-steps.js';
import { validStoredGraph } from '../../../server/providers/crm/office-routing.js';
import { useOfficeDialogText } from './office-b-editor.js';
import { TrialSection } from './office-trial-detail.js';
import type { Version } from './office-draft.js';

// Explicit structural walkthrough. No evidence, model output, receipts or
// ability to grant a pilot or to dispatch an event is exposed here.
export function OfficeRouteTrial({
  version,
  expanded,
}: {
  version: Version;
  expanded?: boolean;
}) {
  const officeText = useOfficeDialogText();
  const [route, setRoute] = useState<string[]>([]);
  const activeStep = useRef<HTMLLIElement>(null);
  const moveFocus = useRef(false);
  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    activeStep.current?.focus();
  }, [route]);

  function visit(nextRoute: string[]) {
    moveFocus.current = true;
    setRoute(nextRoute);
  }
  const { definition: d } = version;
  const parsed = officeSteps.safeParse(d.steps);
  if (!parsed.success || !validStoredGraph({ ...d, steps: parsed.data }))
    return (
      <p role='alert'>
        {officeText('Schrittziele prüfen.', 'Check destinations.')}
      </p>
    );
  const steps = parsed.data;
  const seen = [steps[0].id, ...route];
  const cursor = seen.at(-1);
  const currentIndex = steps.findIndex((s) => s.id === cursor);
  const current = steps[currentIndex];
  const implicitNext = current?.routes
    ? undefined
    : steps[currentIndex + 1]?.id;
  function next(title: string, target?: string) {
    return (
      <Button
        key={title}
        type='button'
        variant='outline'
        onClick={() => visit([...route, target ?? 'stop'])}
      >
        {title}
      </Button>
    );
  }
  return (
    <Disclosure
      className='r-trial'
      data-trial={version.flowId}
      defaultOpen={expanded}
    >
      <CollapsibleTrigger>
        <FlaskConical aria-hidden='true' />
        {officeText('Ablauf durchspielen', 'Walk through steps')} · V
        {version.revision}
      </CollapsibleTrigger>
      <CollapsibleContent keepMounted>
        <p>
          {officeText(
            'Nur Pfadprüfung. Keine KI-Aufrufe, Datenzugriffe oder Aktionen.',
            'Route check only. No model calls, data access or actions.',
          )}
        </p>
        <TrialSection
          title={officeText('Prüfpfad', 'Test path')}
          icon={Footprints}
        >
          <ol className='trial-path'>
            {seen.map((id) => {
              const i = steps.findIndex((s) => s.id === id);
              const row = steps[i];
              return row ? (
                <li
                  key={id}
                  ref={id === cursor ? activeStep : undefined}
                  tabIndex={id === cursor ? -1 : undefined}
                  aria-current={id === cursor ? 'step' : undefined}
                  data-communication={row.type === 'Agent' || undefined}
                >
                  {id === cursor ? (
                    <CircleDot aria-hidden='true' />
                  ) : (
                    <Check aria-hidden='true' />
                  )}
                  <div>
                    <strong>
                      {i + 1} · {row.type === 'Agent' ? row.agent : row.type}
                    </strong>
                    <p>{row.instruction}</p>
                  </div>
                </li>
              ) : (
                <li key={id} aria-current='step' ref={activeStep} tabIndex={-1}>
                  {officeText('Angehalten', 'Stopped')}
                </li>
              );
            })}
          </ol>
          {current?.resultRules && (
            <p>
              {officeText(
                'Erwartete Kategorien und Pflichtfelder',
                'Expected categories and required fields',
              )}{' '}
              ·{' '}
              {[
                ...current.resultRules.categories,
                ...current.resultRules.fields,
              ].join(', ')}
            </p>
          )}
          {current?.type === 'Zielaktion' && (
            <p>
              {officeText(
                'Ziel des Prüfpfads erreicht.',
                'Reached the end of the test path.',
              )}
            </p>
          )}
        </TrialSection>
        <div className='trial-path-controls'>
          {current &&
            current.type !== 'Zielaktion' &&
            (current.type === 'Entscheidung' ? (
              (current.rule === 'Antwort erhalten'
                ? [false, true]
                : [0, 1, 2]
              ).map((v) => {
                const key = officeDecisionBranch(
                  current,
                  typeof v === 'number' ? v : undefined,
                  typeof v === 'boolean' ? v : undefined,
                );
                const title =
                  typeof v === 'boolean'
                    ? v
                      ? officeText('Antwort erhalten', 'Reply received')
                      : officeText('Keine Antwort', 'No reply')
                    : v === 0
                      ? officeText('Kein Treffer', 'No matches')
                      : v === 1
                        ? officeText('Ein Treffer', 'One match')
                        : officeText('Mehrere Treffer', 'Multiple matches');
                return next(
                  current[key] === 'Rückfrage'
                    ? title +
                        ' · ' +
                        officeText('nach Klärung', 'after clarification')
                    : title,
                  current.routes?.[key] ??
                    (current[key] === 'Weiter' ? implicitNext : undefined),
                );
              })
            ) : current.type === 'Warten' ? (
              <>
                {next(
                  officeText('Frist abgelaufen', 'Deadline reached') +
                    ' · ' +
                    current.days,
                  current.routes?.next ??
                    (current.after === 'Weiter' ? implicitNext : undefined),
                )}
                {current.stop !== 'Nie' &&
                  next(current.stop, current.routes?.onSignal ?? implicitNext)}
              </>
            ) : (
              next(
                current.type === 'Rückfrage'
                  ? officeText(
                      'Nach Klärung weiter',
                      'Continue after clarification',
                    )
                  : officeText(
                      'Weiter zum Folgeschritt',
                      'Continue to next step',
                    ),
                current.routes?.next ?? implicitNext,
              )
            ))}
          {route.length > 0 && (
            <Button
              type='button'
              variant='ghost'
              onClick={() => visit(route.slice(0, -1))}
            >
              {officeText('Einen Schritt zurück', 'Back one step')}
            </Button>
          )}
          {route.length > 1 && (
            <Button type='button' variant='ghost' onClick={() => visit([])}>
              {officeText('Von vorn', 'Restart')}
            </Button>
          )}
        </div>
      </CollapsibleContent>
    </Disclosure>
  );
}
