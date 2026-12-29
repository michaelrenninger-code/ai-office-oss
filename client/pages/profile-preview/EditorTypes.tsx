import { createUuid } from '@nocobase/app-client';
import { ArrowDown, ArrowUp, ChevronDown, Copy, Plus } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { StatusBadge } from '#components/status-badge';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { OfficeSelect } from '#components/office/OfficeSelect';
import type { Label as ProfileLabel } from '../../c-contract.js';
import type { EditorText } from '../../locales/c-editor.js';
import { EditorDesign, ProfileMark } from './EditorDesign.js';

const kinds: ProfileLabel['kind'][] = [
  'contact',
  'company',
  'role',
  'area',
  'field',
];

export function EditorTypes({
  labels,
  savedContactIds,
  setLabels,
  recent,
  rememberIcon,
  t: officeText,
  disabled,
}: {
  labels: ProfileLabel[];
  savedContactIds?: string[];
  setLabels: (rows: ProfileLabel[], group?: string) => void;
  recent: string[];
  rememberIcon: (icon: string) => void;
  t: EditorText;
  disabled: boolean;
}) {
  const [kind, setKind] = useState<ProfileLabel['kind']>('contact');
  const [query, setQuery] = useState('');
  const [visibility, setVisibility] = useState('all');
  const [selected, setSelected] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const titleId = useId();
  const searchId = useId();
  const detailsId = useId();
  const openingButton = useRef<HTMLButtonElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const focusName = useRef(false);
  useLayoutEffect(() => {
    if (!focusName.current) return;
    focusName.current = false;
    nameInput.current?.focus();
  });
  const group = labels.filter((label) => label.kind === kind);
  // Names can be shared across tables. Use links for orientation and keep
  // selection/editing on the immutable label ID, even after filtering.
  const keyOf = (item: ProfileLabel) =>
    item.kind + '/' + item.name.normalize('NFKC').trim().toLowerCase();
  const names = new Map<string, number>();
  const numbers = new Map<string, number>();
  for (const item of labels) {
    const key = keyOf(item);
    const count = (names.get(key) ?? 0) + 1;
    names.set(key, count);
    numbers.set(item.id, count);
  }
  const byId = new Map(labels.map((item) => [item.id, item]));
  const hints = new Map<string, Set<string>>();
  function connect(item: ProfileLabel, related: ProfileLabel) {
    if (
      item.id === related.id ||
      !related.name ||
      (names.get(keyOf(item)) ?? 0) < 2
    )
      return;
    const visible = hints.get(item.id) ?? new Set<string>();
    if (visible.size < 2) visible.add(related.name);
    hints.set(item.id, visible);
  }
  for (const item of labels)
    for (const id of item.related) {
      const related = byId.get(id);
      if (related) {
        connect(item, related);
        connect(related, item);
      }
    }
  function context(item: ProfileLabel) {
    return (names.get(keyOf(item)) ?? 0) < 2
      ? ''
      : ['#' + numbers.get(item.id), ...(hints.get(item.id) ?? [])].join(' · ');
  }
  const rows = group.filter(
    (label) =>
      [label.name, context(label)]
        .join(' ')
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()) &&
      (visibility === 'all' || label.active === (visibility === 'active')),
  );
  const current = group.find((label) => label.id === selected);
  const index = group.findIndex((label) => label.id === selected);
  const consumers = labels.filter(
    (label) =>
      label.id !== selected &&
      label.active &&
      label.related.includes(selected ?? ''),
  );
  const related = labels.filter(
    (label) =>
      label.id !== selected &&
      label.kind !== kind &&
      (label.active || current?.related.includes(label.id)),
  );

  function add(label?: ProfileLabel) {
    const next: ProfileLabel = {
      kind,
      name: '',
      icon: 'neutral',
      color: 'copper',
      active: true,
      related: [],
      ...label,
      id: createUuid(),
    };
    if (savedContactIds && kind === 'contact') next.active = false;
    setLabels([...labels, next]);
    setQuery('');
    setVisibility('all');
    focusName.current = true;
    setSelected(next.id);
    setConfirm(false);
  }

  function update(patch: Partial<ProfileLabel>, group?: string) {
    if (!current) return;
    if (patch.icon) rememberIcon(patch.icon);
    setLabels(
      labels.map((label) =>
        label.id === current.id ? { ...label, ...patch } : label,
      ),
      group,
    );
  }

  function move(direction: number) {
    if (!current) return;
    const adjacent = group[index + direction];
    if (!adjacent) return;
    setLabels(
      labels.map((label) =>
        label.id === current.id
          ? adjacent
          : label.id === adjacent.id
            ? current
            : label,
      ),
    );
  }

  function close() {
    setSelected(undefined);
    setConfirm(false);
    const opener = openingButton.current;
    if (opener?.isConnected) opener.focus();
    else addButton.current?.focus();
  }

  return (
    <div className='office-profile-types grid min-w-0 gap-4'>
      <div className='flex flex-wrap gap-2'>
        {kinds.map((entry) => (
          <Button
            type='button'
            key={entry}
            variant={entry === kind ? 'secondary' : 'outline'}
            aria-pressed={entry === kind}
            onClick={() => {
              setKind(entry);
              setSelected(undefined);
              setConfirm(false);
            }}
          >
            {officeText(entry)}
          </Button>
        ))}
      </div>
      <div className='grid min-w-0 gap-3 sm:grid-cols-2'>
        <div className='grid gap-1'>
          <Label htmlFor={searchId}>{officeText('typeSearch')}</Label>
          <Input
            id={searchId}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <OfficeSelect
          label={officeText('status')}
          value={visibility}
          placeholder={officeText('all')}
          required
          options={(['all', 'active', 'inactive'] as const).map((id) => ({
            id,
            name: officeText(id),
          }))}
          onChange={setVisibility}
        />
      </div>
      <div className='grid min-w-0 gap-2'>
        {rows.map((entry) => (
          <Button
            key={entry.id}
            type='button'
            variant={selected === entry.id ? 'secondary' : 'outline'}
            className='office-profile-type-row h-auto min-h-(--office-touch-target) max-w-full justify-between whitespace-normal'
            aria-label={[
              entry.name.trim() || officeText('labelName'),
              context(entry),
              officeText(entry.active ? 'active' : 'inactive'),
            ]
              .filter(Boolean)
              .join(' ')}
            aria-expanded={entry.id === selected}
            aria-controls={entry.id === selected ? detailsId : undefined}
            onClick={(event) => {
              if (selected === entry.id) close();
              else {
                openingButton.current = event.currentTarget;
                setSelected(entry.id);
                setConfirm(false);
              }
            }}
          >
            {context(entry) ? (
              <span className='grid min-w-0 gap-1 text-start'>
                <ProfileMark item={entry} t={officeText} />
                <span className='wrap-anywhere text-xs text-muted-foreground'>
                  {context(entry)}
                </span>
              </span>
            ) : (
              <ProfileMark item={entry} t={officeText} />
            )}
            <span className='inline-flex shrink-0 items-center gap-2 text-xs text-muted-foreground'>
              {entry.active ? officeText('active') : officeText('inactive')}
              <ChevronDown aria-hidden='true' />
            </span>
          </Button>
        ))}
        {rows.length === 0 && (
          <p role='status' className='text-sm text-muted-foreground'>
            {officeText('emptyResults')}
          </p>
        )}
        <Button
          type='button'
          variant='outline'
          className='w-fit'
          ref={addButton}
          disabled={disabled}
          onClick={(event) => {
            openingButton.current = event.currentTarget;
            add();
          }}
        >
          <Plus aria-hidden='true' />
          {officeText('add')}
        </Button>
      </div>
      {current && (
        <section
          id={detailsId}
          aria-label={officeText('labelName')}
          className='office-profile-type-detail grid min-w-0 gap-4 rounded-lg border p-3 sm:p-4'
        >
          <div className='grid gap-1'>
            <Label htmlFor={titleId}>{officeText('labelName')}</Label>
            <Input
              id={titleId}
              ref={nameInput}
              value={current.name}
              maxLength={140}
              disabled={disabled}
              onChange={(event) =>
                update({ name: event.target.value }, 'label-' + current.id)
              }
            />
          </div>
          <EditorDesign
            key={current.id}
            value={current}
            change={update}
            recent={recent}
            t={officeText}
            disabled={disabled}
          />
          <section
            aria-label={officeText('assignment')}
            className='grid gap-2 rounded-lg border bg-muted p-3'
          >
            <h4 className='text-sm font-medium'>{officeText('assignment')}</h4>
            <div className='flex flex-wrap items-center gap-2'>
              <ProfileMark item={current} t={officeText} />
              <StatusBadge tone={current.active ? 'success' : 'neutral'}>
                {officeText(current.active ? 'active' : 'inactive')}
              </StatusBadge>
            </div>
          </section>
          <fieldset className='grid gap-2'>
            <legend className='mb-2 text-sm font-medium'>
              {officeText('related')}
            </legend>
            {related.length === 0 && (
              <p className='text-sm text-muted-foreground'>
                {officeText('noChoices')}
              </p>
            )}
            {related.map((label) => (
              <Label
                key={label.id}
                className='min-h-10 min-w-0 rounded-lg border px-3 py-2'
              >
                <Checkbox
                  checked={current.related.includes(label.id)}
                  disabled={
                    disabled ||
                    (!label.active && !current.related.includes(label.id))
                  }
                  onCheckedChange={(checked) =>
                    update({
                      related: checked
                        ? [...current.related, label.id]
                        : current.related.filter((id) => id !== label.id),
                    })
                  }
                />
                <span className='min-w-0 wrap-anywhere'>
                  {[label.name || officeText('labelName'), context(label)]
                    .filter(Boolean)
                    .join(' ')}{' '}
                  · {officeText(label.kind)}
                </span>
              </Label>
            ))}
          </fieldset>
          <div className='flex flex-wrap gap-2'>
            <Button
              type='button'
              variant='outline'
              disabled={disabled || !current.name.trim()}
              onClick={() => add(current)}
            >
              <Copy aria-hidden='true' />
              {officeText('duplicate')}
            </Button>
            <Button
              type='button'
              variant='outline'
              disabled={disabled || index <= 0}
              onClick={() => move(-1)}
            >
              <ArrowUp aria-hidden='true' />
              {officeText('up')}
            </Button>
            <Button
              type='button'
              variant='outline'
              disabled={disabled || index >= group.length - 1}
              onClick={() => move(1)}
            >
              <ArrowDown aria-hidden='true' />
              {officeText('down')}
            </Button>
            <Button
              type='button'
              variant='outline'
              disabled={
                disabled ||
                (kind === 'contact' &&
                  !!savedContactIds &&
                  !savedContactIds.includes(current.id))
              }
              aria-expanded={current.active ? confirm : undefined}
              onClick={() => {
                if (current.active) setConfirm(!confirm);
                else update({ active: true });
              }}
            >
              {officeText(current.active ? 'deactivate' : 'activate')}
            </Button>
          </div>
          {confirm && current.active && (
            <Alert>
              <AlertDescription className='grid gap-2'>
                <p>{officeText('deactivatePrompt')}</p>
                <p>{officeText('deactivateReview')}</p>
                {consumers.length ? (
                  <div>
                    <p>{officeText('currentLinks')}</p>
                    <ul className='list-inside list-disc'>
                      {consumers.map((label) => (
                        <li key={label.id} className='wrap-anywhere'>
                          {label.name || officeText('labelName')}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p>{officeText('deactivateNone')}</p>
                )}
                {consumers.length === 0 && (
                  <Button
                    type='button'
                    variant='outline'
                    className='w-fit'
                    disabled={disabled}
                    onClick={() => {
                      update({ active: false });
                      setConfirm(false);
                    }}
                  >
                    {officeText('deactivate')}
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}
        </section>
      )}
    </div>
  );
}
