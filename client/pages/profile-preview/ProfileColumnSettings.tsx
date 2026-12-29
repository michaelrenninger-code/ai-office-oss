import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { Checkbox } from '#components/ui/checkbox';
import { Input } from '#components/ui/input';
import { Options } from '../settings/office-table-draft.js';
import type { FieldOptions } from '../settings/use-office-profile.js';
import type { Profile, ProfileReview } from '../../c-contract.js';
import type { profileDialogText } from './profile-dialog-text.js';

type Column = ProfileReview['columns'][number];
export function ProfileColumnSettings({
  column,
  columns,
  profile,
  words,
  edit,
  disabled,
}: {
  column: Column;
  columns: Column[];
  profile: Profile;
  words: ReturnType<typeof profileDialogText>;
  edit: (settings: NonNullable<Column['settings']>) => void;
  disabled: boolean;
}) {
  const { id, type, settings } = column;
  const areas = profile.labels.filter(
    (a) =>
      a.kind === 'area' && a.active && columns.some((c) => c.area === a.id),
  );
  const label = profile.labels.find((l) => l.id === id)?.name ?? '';
  const select = type === 'Auswahlliste' || type === 'Mehrfachauswahl';
  const items = settings?.items ?? [];
  const initial = items.filter((i) => i.initial);
  const options: FieldOptions = {
    fieldEN: settings?.fieldEN ?? '',
    choices: items.map((i) => i.label).join(', '),
    initial: select
      ? initial.map((i) => i.label).join(', ')
      : (settings?.initial ?? ''),
    currency: settings?.currency ?? '',
    relationTableId: settings?.relationId,
    relation: areas.find((a) => a.id === settings?.relationId)?.name ?? '',
    measure: settings?.measure,
    mandatory: false,
    legacy: false,
    recordValue: '',
    visible: ['Leitung'],
    ...(select && {
      selection: {
        version: 1,
        items: items.map(({ id, label }) => ({ id, label })),
        initialIds: initial.map((i) => i.id),
        recordIds: [],
      },
    }),
  };
  function change(value: FieldOptions) {
    edit({
      fieldEN: value.fieldEN || undefined,
      currency: value.currency.toUpperCase() || undefined,
      measure: value.measure,
      relationId: value.relationTableId,
      items: value.selection?.items.map(({ id, label }) => ({
        id,
        label,
        initial: value.selection!.initialIds.includes(id),
      })),
      initial: (!select && value.initial) || undefined,
    });
  }
  return (
    <Disclosure>
      <CollapsibleTrigger disabled={disabled}>
        {words('columnOptions')} · {label}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <fieldset disabled={disabled} className='grid min-w-0 gap-2'>
          <label>
            {words('englishLabel')}
            <Input
              maxLength={64}
              value={options.fieldEN}
              onChange={(e) => change({ ...options, fieldEN: e.target.value })}
            />
          </label>
          <Options
            preparation
            field={{ id, name: label, type, read: true, write: false, options }}
            change={change}
            relationTargets={areas}
          />
          {select
            ? items.map((item) => (
                <label key={item.id} className='flex items-center gap-2'>
                  <Checkbox
                    checked={item.initial}
                    onCheckedChange={(checked) =>
                      edit({
                        ...settings,
                        items: items.map((i) =>
                          i.id === item.id
                            ? { ...i, initial: !!checked }
                            : type === 'Auswahlliste' && checked
                              ? { ...i, initial: false }
                              : i,
                        ),
                      })
                    }
                  />
                  {words('defaultOption')} · {item.label}
                </label>
              ))
            : type !== 'Beziehung' && (
                <label>
                  {words('defaultOption')}
                  <Input
                    maxLength={500}
                    value={options.initial}
                    onChange={(e) =>
                      change({ ...options, initial: e.target.value })
                    }
                  />
                </label>
              )}
        </fieldset>
      </CollapsibleContent>
    </Disclosure>
  );
}
