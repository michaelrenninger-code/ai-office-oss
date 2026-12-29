import { useTranslation } from '@nocobase/i18n/client';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import type { Profile } from '../../c-contract.js';
import { contactIntentText } from '../../locales/contact-intent.js';

type Step =
  | { kind: 'open' | 'different' | 'name' | 'people' }
  | { kind: 'preview'; name: string };

type ContactIntentProps = {
  profile: Profile;
  canImport: boolean;
  onAdopt: (name: string) => void;
  onExisting: (id: string) => void;
  onPeople: (mode: 'single' | 'list') => void;
  onDirtyChange?: (dirty: boolean) => void;
};

const commands = {
  open: /^(?:neue kontakte|new contacts|新联系人)$/iu,
  people: /^(?:personen hinzufügen|add people|添加人员)$/iu,
  name: /^(?:kontaktart anlegen|create contact type|创建联系人类型)$/iu,
  different: /^(?:anders|something else|其他)$/iu,
};
const proposals = [
  /^kontaktart\s+(.+?)\s+anlegen$/iu,
  /^kontaktart anlegen[.!]\s*für\s+(.+)$/iu,
  /^create contact type\s+(.+)$/iu,
  /^create contact type[.!]\s*for\s+(.+)$/iu,
  /^创建联系人类型[。！]?\s*(.+)$/u,
];
const corrections = /^(?:lieber\s+|rather\s+|改为\s*)(.+)$/iu;
const nameReply = /^(?:für\s+|for\s+|用于\s*)(.+)$/iu;
const ambiguousName = /[.!?;。！？；]|\b(?:oder|or)\b|或者|还是/iu;

function namedStep(value: string): Step | undefined {
  const name = value
    .trim()
    .replace(/^[„“«»‹›"「『]|[„“”«»‹›"」』]$/gu, '')
    .trim();
  if (name.length && name.length <= 140 && !/[\p{Cc}]/u.test(name))
    return { kind: 'preview', name };
}

function readCommand(value: string, step: Step): Step | undefined {
  const text = value
    .trim()
    .replace(/[.!?。！？…]+$/u, '')
    .trimEnd();
  for (const [kind, pattern] of Object.entries(commands)) {
    if (pattern.test(text)) return { kind: kind as keyof typeof commands };
  }
  for (const pattern of proposals) {
    const name = pattern.exec(text)?.[1];
    if (name) return ambiguousName.test(name) ? undefined : namedStep(name);
  }
  if (step.kind === 'preview') {
    const name = corrections.exec(text)?.[1];
    if (name) return ambiguousName.test(name) ? undefined : namedStep(name);
  }
  if (step.kind === 'name')
    return namedStep(nameReply.exec(text)?.[1] ?? value);
}

function normalizedName(name: string) {
  return name.trim().normalize('NFKC').toLowerCase();
}

export function ContactIntent(props: ContactIntentProps) {
  const { profile } = props;
  return (
    <ContactIntentDraft
      key={JSON.stringify([profile.id, profile.scope, profile.revision])}
      {...props}
    />
  );
}

export default ContactIntent;

function ContactIntentDraft({
  profile,
  canImport,
  onAdopt,
  onExisting,
  onPeople,
  onDirtyChange,
}: ContactIntentProps) {
  const { i18n } = useTranslation();
  const t = contactIntentText(i18n.language);
  const titleId = useId();
  const inputId = useId();
  const feedbackId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState<Step>({ kind: 'open' });
  const [input, setInput] = useState('');
  const [error, setError] = useState(false);
  const name = step.kind === 'preview' ? step.name : undefined;
  const dirty = !!(input.trim() || name);
  useLayoutEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  const matches = name
    ? profile.labels.filter(
        (label) =>
          label.kind === 'contact' &&
          normalizedName(label.name) === normalizedName(name),
      )
    : [];
  const existing =
    matches.length === 1 && matches[0].active && matches[0].id
      ? matches[0]
      : undefined;
  const open = step.kind === 'open' || step.kind === 'different';

  function go(next: Step, focusHeading = true) {
    setStep(next);
    setInput('');
    setError(false);
    if (focusHeading) heading.current?.focus();
  }

  function review() {
    if (!input.trim()) return;
    const next = readCommand(input, step);
    if (next) go(next, next.kind === 'people');
    else setError(true);
  }

  return (
    <section aria-labelledby={titleId} className='grid min-w-0 gap-4'>
      <h3
        id={titleId}
        ref={heading}
        tabIndex={-1}
        className='text-sm font-semibold'
      >
        {t('path')}
        {open ? ` / ${t('open')}` : ''}
      </h3>
      {open && (
        <div className='grid gap-2'>
          <p>{t('question')}</p>
          {step.kind === 'different' && (
            <p className='text-sm text-muted-foreground'>{t('clarify')}</p>
          )}
          <div className='flex flex-wrap gap-2'>
            <Button
              type='button'
              variant='outline'
              onClick={() => go({ kind: 'people' })}
            >
              {t('people')}
            </Button>
            <Button
              type='button'
              variant='outline'
              onClick={() => go({ kind: 'name' })}
            >
              {t('type')}
            </Button>
            {step.kind === 'open' && (
              <Button
                type='button'
                variant='outline'
                onClick={() => go({ kind: 'different' })}
              >
                {t('other')}
              </Button>
            )}
          </div>
        </div>
      )}
      {step.kind === 'people' ? (
        <div className='grid gap-2'>
          <p>{t('peopleQuestion')}</p>
          <div className='flex flex-wrap gap-2'>
            <Button
              type='button'
              onClick={() => {
                go({ kind: 'open' });
                onPeople('single');
              }}
            >
              {t('single')}
            </Button>
            {canImport && (
              <Button
                type='button'
                variant='outline'
                onClick={() => {
                  go({ kind: 'open' });
                  onPeople('list');
                }}
              >
                {t('list')}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className='grid min-w-0 gap-2'>
          <Label htmlFor={inputId}>
            {t(
              step.kind === 'name'
                ? 'name'
                : step.kind === 'preview'
                  ? 'rename'
                  : 'describe',
            )}
          </Label>
          <div className='flex min-w-0 flex-wrap gap-2'>
            <Input
              id={inputId}
              className='min-w-0 flex-1 basis-40'
              value={input}
              aria-invalid={error}
              aria-describedby={error ? feedbackId : undefined}
              onChange={(event) => {
                setInput(event.target.value);
                setError(false);
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing)
                  return;
                event.preventDefault();
                review();
              }}
            />
            <Button
              type='button'
              variant='outline'
              disabled={!input.trim()}
              onClick={review}
            >
              {t('check')}
            </Button>
          </div>
          {error && (
            <p
              id={feedbackId}
              role='alert'
              className='text-sm text-destructive'
            >
              {t(step.kind === 'name' ? 'invalidName' : 'unknown')}
            </p>
          )}
        </div>
      )}
      {name && (
        <div className='grid min-w-0 gap-2'>
          <div role='status' className='grid min-w-0 gap-1 wrap-anywhere'>
            <p className='font-medium'>
              {existing
                ? t('matched', existing.name)
                : t(matches.length ? 'unavailable' : 'preview', name)}
            </p>
            {!matches.length && (
              <p>
                {t('optional')} · {t('unsaved')}
              </p>
            )}
            <p className='text-sm text-muted-foreground'>{t('unchanged')}</p>
          </div>
          <div className='flex flex-wrap gap-2'>
            {existing ? (
              <Button
                type='button'
                disabled={!!input.trim() || error}
                onClick={() => {
                  go({ kind: 'open' });
                  onExisting(existing.id);
                }}
              >
                {t('useExisting')}
              </Button>
            ) : !matches.length ? (
              <Button
                type='button'
                disabled={!!input.trim() || error}
                onClick={() => {
                  go({ kind: 'open' });
                  onAdopt(name);
                }}
              >
                {t('adopt')}
              </Button>
            ) : null}
          </div>
        </div>
      )}
      {!open && (
        <div>
          <Button
            type='button'
            variant='ghost'
            onClick={() => go({ kind: 'open' })}
          >
            {t('back')}
          </Button>
        </div>
      )}
    </section>
  );
}
