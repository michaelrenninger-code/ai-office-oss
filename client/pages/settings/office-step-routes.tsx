import { useLayoutEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '#components/ui/button';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { officeRouteRequirements } from '../../../server/providers/crm/office-steps.js';
import { useOfficeDialogText } from './office-b-editor.js';
import { step, type FlowStep } from './office-draft.js';

export function StepRoutes({
  steps,
  index,
  update,
  expand,
}: {
  steps: FlowStep[];
  index: number;
  update: (steps: FlowStep[]) => void;
  expand: (id: string) => void;
}) {
  const officeText = useOfficeDialogText();
  const row = steps[index];
  const targets = steps.slice(index + 1);
  const labels = {
    next:
      row.type === 'Warten'
        ? officeText('Nach Ablauf', 'After expiry')
        : officeText('Danach', 'Next'),
    yes: officeText('Ja', 'Yes'),
    no: officeText('Nein', 'No'),
    many: officeText('Mehrere Treffer', 'Multiple matches'),
    unknown: officeText('Unklar', 'Unknown'),
    onSignal: officeText('Bei Signal', 'On signal'),
  };
  const requirements = [...officeRouteRequirements(row)];
  if (!requirements.length) return null;
  return (
    <fieldset className='office-step-routes grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 rounded-lg border border-border p-3'>
      <legend className='px-1 text-sm font-medium'>
        {officeText('Schrittziele', 'Step destinations')}
      </legend>
      {requirements.map(([key, need]) => {
        const current = row.routes?.[key];
        const valid = targets.some((s) => s.id === current);
        const set = (id: string, insert?: FlowStep) => {
          const routes = { ...row.routes };
          if (id) routes[key] = id;
          else delete routes[key];
          const result = steps.slice();
          result[index] = { ...row, routes };
          if (insert) {
            result.splice(index + 1, 0, insert);
            expand(insert.id);
          }
          update(result);
        };
        return (
          <div
            key={key}
            className='grid min-w-0 content-start items-start gap-2'
            data-office-cluster='field'
          >
            <OfficeSelect
              label={labels[key]}
              placeholder={
                need === 'optional'
                  ? officeText('Ohne Ziel', 'No destination')
                  : officeText('Ziel prüfen', 'Check destination')
              }
              value={current ?? ''}
              aria-invalid={need === 'required' && !valid}
              triggerClassName='data-[size=default]:h-auto whitespace-normal *:data-[slot=select-value]:line-clamp-none [&_[data-slot=select-value]>span]:whitespace-normal [&_[data-slot=select-value]>span]:overflow-visible [&_[data-slot=select-value]>span]:text-clip'
              options={[
                ...(current && !valid
                  ? [
                      {
                        id: current,
                        name: officeText('Ziel prüfen', 'Check destination'),
                        disabled: true,
                      },
                    ]
                  : []),
                ...targets.map((target, n) => ({
                  id: target.id,
                  name: `${index + n + 2} · ${target.instruction}`,
                })),
              ]}
              onChange={set}
              required={need === 'required'}
            />
            {current && valid && (
              <Button
                type='button'
                variant='outline'
                className='h-auto min-h-11 max-w-full justify-self-start whitespace-normal wrap-anywhere'
                disabled={steps.length >= 50}
                onClick={() => {
                  const added = step(
                    'Regel',
                    officeText('Eingabe prüfen', 'Check input'),
                  );
                  // Do not copy document, attachment or mail access to a new step.
                  added.scope = row.scope.filter(
                    (part) => part === 'Wert' || part === 'Schlüssel',
                  );
                  set(added.id, { ...added, routes: { next: current } });
                }}
              >
                <Plus aria-hidden='true' />
                {officeText('Schritt einfügen', 'Insert step')} · {labels[key]}
              </Button>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

export function ClearRoutes({
  steps,
  update,
}: {
  steps: FlowStep[];
  update: (steps: FlowStep[]) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const officeText = useOfficeDialogText();
  const opener = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useLayoutEffect(() => {
    if (confirm) cancel.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      opener.current?.focus();
    }
  }, [confirm]);
  function close() {
    returnFocus.current = true;
    setConfirm(false);
  }
  if (!confirm)
    return (
      <Button
        ref={opener}
        type='button'
        variant='outline'
        className='min-h-11 whitespace-normal'
        onClick={() => setConfirm(true)}
      >
        {officeText('Zur linearen Reihenfolge', 'Return to linear order')}
      </Button>
    );
  return (
    <section
      aria-label={officeText(
        'Zur linearen Reihenfolge',
        'Return to linear order',
      )}
      className='grid min-w-0 gap-3 rounded-lg border border-border bg-muted/40 p-3 wrap-anywhere'
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation();
          close();
        }
      }}
    >
      <p>
        {officeText(
          'Die Schritte bleiben in der angezeigten Reihenfolge. Alle individuellen Schrittziele entfallen.',
          'The steps keep their displayed order. All custom destinations will be removed.',
        )}
      </p>
      <div
        className='flex flex-wrap'
        data-office-region='actions'
        data-office-cluster='toolbar'
      >
        <Button
          ref={cancel}
          type='button'
          variant='outline'
          className='min-h-11'
          onClick={close}
        >
          {officeText('Abbrechen', 'Cancel')}
        </Button>
        <Button
          className='min-h-11'
          type='button'
          onClick={() =>
            update(
              steps.map((row) => {
                const copy = { ...row };
                delete copy.routes;
                return copy;
              }),
            )
          }
        >
          {officeText('Schrittziele entfernen', 'Remove destinations')}
        </Button>
      </div>
    </section>
  );
}
