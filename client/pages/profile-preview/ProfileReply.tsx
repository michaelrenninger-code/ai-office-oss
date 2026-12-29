import { profileGuidance } from '../../locales/office-profile-guidance.js';
import { createUuid } from '@nocobase/app-client';
import { useId, useState } from 'react';
import { Send } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { OfficeSelect } from '#components/office/OfficeSelect';
import type {
  Catalog,
  Label as ProfileLabel,
  Profile,
} from '../../c-contract.js';
import type { EditorText, EditorWord } from '../../locales/c-editor.js';
import { motifs } from './profile-design-options.js';
import {
  choicesFor,
  scopeChange,
  stations,
  type Decision,
} from './profile-decisions.js';
import { profileDialogText } from './profile-dialog-text.js';

type Option = {
  id: string;
  name: string;
  detail?: string;
  recommended?: boolean;
  apply: () => void;
};
const suggestions = {
  field: ['cfgDeadline', 'cfgNotes', 'cfgOrigin'],
  area: ['cfgAgreement', 'cfgTerritory', 'cfgServiceOrder'],
  role: ['cfgDecisionMaker', 'cfgTechnician', 'cfgVisit'],
  company: ['cfgMaker', 'cfgDealer', 'cfgBranch'],
  contact: ['cfgBuyer', 'cfgPurchasing'],
} as const;

type Props = {
  field: Decision | 'review';
  profile: Profile;
  catalog: Catalog;
  accept: (name: string, change: Partial<Profile>) => void;
  go: (step: number, detail?: number) => void;
  receipt?: string;
  undo?: () => void;
  t: EditorText;
  language?: string;
  disabled: boolean;
  lockedScope: boolean;
};

export function ProfileReply(props: Props) {
  const { field, profile } = props;
  const context = JSON.stringify([
    field,
    profile.id,
    profile.revision,
    profile.scope,
  ]);
  return <ReplySession key={context} {...props} />;
}

const comparisonName = (name: string) =>
  name.trim().normalize('NFKC').toLowerCase();

function shortIdentity(id: string, choices: { id: string }[]) {
  const prefix = id.slice(0, 8);
  return choices.some((row) => row.id !== id && row.id.startsWith(prefix))
    ? id
    : prefix;
}

function ReplySession({
  field,
  profile,
  catalog,
  accept,
  go,
  receipt,
  undo,
  t: officeText,
  language,
  disabled,
  lockedScope,
}: Props) {
  const words = profileDialogText(language);
  const explain = profileGuidance(language);
  const step = stations.findIndex((group) =>
    group.some((key) => key === field),
  );
  const detail = stations[step]?.findIndex((key) => key === field);
  function defer() {
    // Navigation alone does not accept a suggestion or confirm this field.
    if (stations[step]?.[detail + 1]) go(step, detail + 1);
    else go(step + 1);
  }
  const input = useId();
  const [selection, setSelection] = useState<string>();
  const defaultLabel =
    field === 'related' ? profile.labels.find((l) => l.active) : undefined;
  const selected = selection ?? defaultLabel?.id ?? '';
  const [kind, setKind] = useState<ProfileLabel['kind']>('field');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState<'same' | 'unmatched'>();
  const existing = profile.labels.find((label) => label.id === selected);
  const missingLabel = !!selected && !existing;
  const options: Option[] = [];
  function add(
    name: string,
    change: Partial<Profile>,
    recommended = false,
    detail?: string,
    id = JSON.stringify([field, name, change]),
  ) {
    options.push({
      id,
      name,
      detail,
      recommended,
      apply: () => accept(name, change),
    });
  }
  function keep() {
    add(words('keep'), {}, true);
  }
  function label(name: string) {
    if (missingLabel) {
      setError('unmatched');
      return;
    }
    const type = existing?.kind ?? kind;
    if (
      profile.labels.some(
        (l) =>
          l.id !== selected &&
          l.kind === type &&
          comparisonName(l.name) === comparisonName(name),
      )
    ) {
      setError('same');
      return;
    }
    const labels = existing
      ? profile.labels.map((l) => (l.id === selected ? { ...l, name } : l))
      : [
          ...profile.labels,
          {
            id: createUuid(),
            kind: type,
            name,
            icon: 'neutral',
            color: profile.color,
            active: true,
            related: [],
          },
        ];
    accept(name, { labels });
  }
  const legalScope = catalog.scopes.some((row) => row.id === profile.scope);
  switch (field) {
    case 'review':
      for (const [i, key] of (
        ['design', 'kinds', 'sources', 'relevance'] as const
      ).entries())
        options.push({ id: key, name: officeText(key), apply: () => go(i) });
      break;
    case 'name':
      if (profile.name) add(profile.name, {}, true);
      else add(officeText('newProfile'), { name: officeText('newProfile') });
      for (const name of new Set(
        profile.labels
          .filter((l) => l.active && l.kind === 'area')
          .map((l) => l.name),
      )) {
        if (name && name !== profile.name) add(name, { name });
      }
      break;
    case 'subtitle':
      add(profile.subtitle || words('keep'), {}, true);
      break;
    case 'scope': {
      const scopes = catalog.scopes.filter(
        (s) => !lockedScope || s.id === profile.scope,
      );
      for (const row of scopes)
        add(
          row.name,
          row.id === profile.scope ? {} : scopeChange(row.id),
          row.id === profile.scope || scopes.length === 1,
          shortIdentity(row.id, scopes),
          row.id,
        );
      break;
    }
    case 'design':
      keep();
      motifs.forEach((key, index) => add(officeText(key), { motif: index }));
      break;
    case 'kinds':
      for (const name of suggestions[existing?.kind ?? kind].map(officeText)) {
        if (
          !missingLabel &&
          !profile.labels.some(
            (l) =>
              l.kind === (existing?.kind ?? kind) &&
              comparisonName(l.name) === comparisonName(name),
          )
        )
          options.push({ id: name, name, apply: () => label(name) });
      }
      keep();
      break;
    case 'related':
      keep();
      if (existing?.active)
        for (const target of profile.labels.filter(
          (l) =>
            l.active &&
            l.kind !== existing.kind &&
            l.id !== existing.id &&
            !existing.related.includes(l.id),
        )) {
          add(
            target.name,
            {
              labels: profile.labels.map((l) =>
                l.id === existing.id
                  ? { ...l, related: [...l.related, target.id] }
                  : l,
              ),
            },
            false,
            officeText(target.kind),
            target.id,
          );
        }
      break;
    case 'domains':
    case 'excluded':
      if (legalScope) keep();
      break;
    default:
      if (legalScope) {
        keep();
        const ids = profile[field] ?? [];
        const choices = choicesFor(field, profile, catalog);
        for (const row of choices.filter((row) => !ids.includes(row.id))) {
          add(
            row.name,
            { [field]: [...ids, row.id] },
            false,
            shortIdentity(row.id, choices),
            row.id,
          );
        }
      }
  }
  options.sort(
    (a, b) => Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)),
  );
  function submit() {
    const value = answer.trim();
    if (!value || disabled) return;
    if (field === 'name' || field === 'subtitle')
      return accept(value, { [field]: value });
    if (field === 'kinds') return label(value);
    if ((field === 'domains' || field === 'excluded') && legalScope)
      return accept(value, {
        [field]: [...new Set([...profile[field], value])],
      });
    const matches = options.filter(
      (option) => comparisonName(option.name) === comparisonName(value),
    );
    const option = /^[1-9]\d*$/u.test(value)
      ? options[Number(value) - 1]
      : matches.length === 1
        ? matches[0]
        : undefined;
    if (option) option.apply();
    else setError('unmatched');
  }
  const question =
    field === 'name' ? 'chooseName' : field === 'kinds' ? 'chooseType' : field;
  return (
    <section
      className='profile-conversation'
      aria-label={officeText('guidedTitle')}
    >
      <p className='profile-question' aria-live='polite'>
        {words(question)}
      </p>
      <div className='flex flex-wrap items-center gap-1 text-sm'>
        <p className='min-w-0 flex-auto'>
          {explain(field === 'scope' && lockedScope ? 'locked' : field)}
        </p>
        {step >= 0 && (
          <Button
            variant='link'
            type='button'
            size='sm'
            disabled={disabled}
            onClick={defer}
          >
            {explain('later')}
          </Button>
        )}
      </div>
      <div className='profile-compose'>
        <Label className='sr-only' htmlFor={input}>
          {words('reply')}
        </Label>
        <Input
          id={input}
          aria-invalid={!!error}
          aria-describedby={error ? input + '-error' : undefined}
          value={answer}
          maxLength={
            field === 'name' || field === 'kinds'
              ? 140
              : field === 'subtitle'
                ? 120
                : undefined
          }
          disabled={disabled}
          placeholder={words('reply')}
          onChange={(event) => {
            setAnswer(event.target.value);
            setError(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <Button
          type='button'
          variant='outline'
          disabled={disabled || !answer.trim()}
          onClick={submit}
        >
          <Send aria-hidden='true' />
          {words('send')}
        </Button>
      </div>
      {error && (
        <p id={input + '-error'} role='alert'>
          {words(error)}
        </p>
      )}
      {(field === 'kinds' || field === 'related') && (
        <div className='profile-answer-type'>
          <OfficeSelect
            label={
              field === 'kinds' ? officeText('kinds') : words('sourceLabel')
            }
            placeholder={
              field === 'kinds' ? officeText('add') : words('sourceLabel')
            }
            value={selected}
            required={field === 'related'}
            disabled={disabled}
            options={profile.labels
              .filter((l) => field !== 'related' || l.active)
              .map((l) => ({
                id: l.id,
                name: [
                  l.name,
                  officeText(l.kind),
                  profile.labels.some(
                    (other) =>
                      other.id !== l.id &&
                      other.kind === l.kind &&
                      comparisonName(other.name) === comparisonName(l.name),
                  )
                    ? shortIdentity(l.id, profile.labels)
                    : undefined,
                ]
                  .filter(Boolean)
                  .join(' · '),
              }))}
            onChange={(id) => {
              setSelection(id);
              setAnswer('');
              setError(undefined);
            }}
          />
          {field === 'kinds' && !existing && (
            <OfficeSelect
              label={words('fieldKind')}
              placeholder={words('fieldKind')}
              value={kind}
              required
              disabled={disabled}
              options={Object.keys(suggestions).map((id) => ({
                id,
                name: officeText(id as EditorWord),
              }))}
              onChange={(id) => {
                setKind(id as ProfileLabel['kind']);
                setAnswer('');
                setError(undefined);
              }}
            />
          )}
        </div>
      )}
      {options.length > 0 && (
        <ol className='profile-options'>
          {options.map((option, index) => (
            <li key={option.id}>
              <Button
                type='button'
                variant='outline'
                disabled={disabled}
                onClick={option.apply}
              >
                <span aria-hidden='true'>{index + 1}</span>
                <strong>{option.name}</strong>
                {option.detail && <small>{option.detail}</small>}
                {option.recommended && <em>{words('recommended')}</em>}
              </Button>
            </li>
          ))}
        </ol>
      )}
      {receipt && (
        <div className='profile-receipt'>
          <span role='status'>
            {words('added')} · {receipt}
          </span>
          {undo && (
            <Button
              variant='ghost'
              size='sm'
              type='button'
              disabled={disabled}
              onClick={undo}
            >
              {officeText('restore')}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
