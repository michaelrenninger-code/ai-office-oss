import { moduleName } from '../../locales/office-modules.js';
import { useId, useState } from 'react';
import { ChevronDown, Sparkles } from 'lucide-react';
import { Button } from '#components/ui/button';
import { useOfficeDialogText } from './office-b-editor.js';
import {
  blueprintModule,
  blueprintLocations,
  type OfficeBlueprint,
} from './office-blueprints.js';
import type { ReactNode } from 'react';

export function BlueprintEntry({
  blueprint: b,
  icon,
  onSelect,
}: {
  blueprint: OfficeBlueprint;
  icon: ReactNode;
  onSelect: (item: OfficeBlueprint) => void;
}) {
  const officeText = useOfficeDialogText();
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const source = blueprintLocations[b.location];
  return (
    <>
      <div className='task-line'>
        {icon}
        <div className='task-name'>
          <h3 aria-label={officeText('Vorlage', 'Template') + ' · ' + b.title}>
            <Button
              variant='ghost'
              aria-expanded={open}
              aria-controls={detailId}
              aria-label={
                officeText('Auftrag ansehen', 'View brief') + ' · ' + b.title
              }
              onClick={() => setOpen(!open)}
            >
              {b.title}
              <ChevronDown />
            </Button>
          </h3>
          <p className='task-setup'>
            {moduleName(blueprintModule(b), officeText)} ·{' '}
            {officeText(
              'Vorlage · Noch einzurichten',
              'Template · Setup required',
            )}
          </p>
        </div>
        <Button
          variant='ghost'
          data-design=''
          onClick={() => onSelect(b)}
          aria-label={officeText('Mit Agent gestalten', 'Design with agent')}
        >
          <Sparkles />
          <span>{officeText('Mit Agent gestalten', 'Design with agent')}</span>
        </Button>
      </div>
      <div hidden={!open} id={detailId} className='task-detail'>
        <p className='mb-2 text-sm text-muted-foreground'>
          {b.group} · {officeText(source.de, source.en)}
        </p>
        <p>{b.target}</p>
        <h4>{officeText('Benötigte Quelle', 'Required source')}</h4>
        <p>{b.source}</p>
        <ol>
          {b.intent.split('\n').map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
        <small>
          {officeText(
            'Start als Entwurf. Quellen und Agenten werden im Profil geprüft.',
            'Starts as a draft. Sources and agents are checked in this profile.',
          )}
        </small>
      </div>
    </>
  );
}
