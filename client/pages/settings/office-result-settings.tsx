import { Input } from '#components/ui/input';
import { useOfficeDialogText } from './office-b-editor.js';
import {
  resultRules,
  type ResultRules,
} from '../../../server/providers/crm/office-result-rules.js';

export function ResultSettings({
  value,
  change,
}: {
  value?: ResultRules;
  change: (r?: ResultRules) => void;
}) {
  const officeText = useOfficeDialogText();
  const checked = resultRules.safeParse(value);
  return (
    <div className='guide-answer'>
      {(['categories', 'fields'] as const).map((key) => (
        <label key={key}>
          {key === 'categories'
            ? officeText('Erlaubte Kategorien', 'Allowed categories')
            : officeText(
                'Pflichtfelder mit Originalbeleg',
                'Required fields with original evidence',
              )}
          <Input
            aria-invalid={
              !!value &&
              !checked.success &&
              checked.error.issues.some(
                (issue) => issue.path[0] === key || !issue.path.length,
              )
            }
            maxLength={2600}
            value={value?.[key].join(',') ?? ''}
            placeholder={officeText(
              'Optional, durch Kommas trennen',
              'Optional, comma-separated',
            )}
            onChange={(event) => {
              const raw = event.target.value;
              const next = {
                categories: [],
                fields: [],
                ...value,
                [key]: raw ? raw.split(',') : [],
              };
              change(
                next.categories.length || next.fields.length ? next : undefined,
              );
            }}
          />
        </label>
      ))}
      {value && (
        <small role='status'>
          {checked.success
            ? officeText(
                'Unbelegte oder unvollständige Antworten halten die Kette an.',
                'Missing or unsupported answers stop the chain.',
              )
            : officeText(
                'Bitte bis zu 32 eindeutige Namen pro Liste ohne leere Einträge angeben.',
                'Use up to 32 unique names per list without empty entries.',
              )}
        </small>
      )}
    </div>
  );
}
