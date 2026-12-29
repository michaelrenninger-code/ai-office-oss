import { Button } from '#components/ui/button';
import { Check, CircleAlert, LoaderCircle } from 'lucide-react';
import { useOfficeDialogText } from './office-b-editor.js';

export function OfficeProgress({
  step,
  navigate,
  task,
  blocked = false,
}: {
  navigate?: (target: number) => void;
  step: 0 | 1 | 2;
  task?: 'catalog' | 'choices' | 'preview' | 'accept';
  blocked?: boolean;
}) {
  const officeText = useOfficeDialogText();
  const steps = [
    officeText('Auftrag', 'Request'),
    officeText('Auswahl', 'Choices'),
    officeText('Vergleich', 'Compare'),
  ];
  const status =
    task &&
    {
      catalog: officeText(
        'Rechte und Einstellungen abrufen …',
        'Loading permissions and settings …',
      ),
      choices: officeText(
        'Verfügbare Einträge abrufen …',
        'Loading available entries …',
      ),
      preview: officeText(
        'Änderung am Entwurf prüfen …',
        'Checking the proposed change …',
      ),
      accept: officeText(
        'Stand vor Übernahme abgleichen …',
        'Rechecking before transfer …',
      ),
    }[task];
  return (
    <div className='office-progress'>
      <ol
        className='office-progress-steps'
        role='list'
        aria-label={officeText('Fortschritt', 'Progress')}
      >
        {steps.map((label, i) => (
          <li
            key={label}
            aria-current={i === step ? 'step' : undefined}
            data-complete={i < step}
            data-blocked={i === step && blocked}
          >
            <i aria-hidden='true'>
              {i < step ? (
                <Check />
              ) : i === step && task ? (
                <LoaderCircle className='office-progress-spin motion-safe:animate-spin' />
              ) : i === step && blocked ? (
                <CircleAlert />
              ) : (
                i + 1
              )}
            </i>
            {navigate && i < step ? (
              <Button
                type='button'
                variant='link'
                size='sm'
                className='h-auto px-1 text-inherit'
                onClick={() => navigate(i)}
              >
                {label}
              </Button>
            ) : (
              label
            )}
            {i < step && (
              <span className='sr-only'>
                {' '}
                · {officeText('Abgeschlossen', 'Completed')}
              </span>
            )}
            {i === step && blocked && !task && (
              <span className='sr-only'>
                {' '}
                · {officeText('Prüfung erforderlich', 'Needs review')}
              </span>
            )}
          </li>
        ))}
      </ol>
      <small
        aria-live='polite'
        aria-atomic='true'
        className={status ? undefined : 'sr-only'}
      >
        {status}
      </small>
    </div>
  );
}
