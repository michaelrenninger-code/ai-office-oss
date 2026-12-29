import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import type {
  Profile,
  ProfileSourceDecision,
  ProfileSourceOption,
} from '../../c-contract.js';
import type { EditorText } from '../../locales/c-editor.js';
import type { profileDialogText } from './profile-dialog-text.js';

type Words = ReturnType<typeof profileDialogText>;
function sourceName(
  row: ProfileSourceOption,
  options: ProfileSourceOption[],
  words: Words,
) {
  const prefix = row.id.slice(0, 8);
  const unique = !options.some(
    (option) => option.id !== row.id && option.id.startsWith(prefix),
  );
  return [
    row.name,
    unique ? prefix : row.id,
    row.company && words('alsoCompany') + ' ' + row.company.name,
    row.dueAt,
    row.team && words('teamSource'),
  ]
    .filter(Boolean)
    .join(' · ');
}

type Props = {
  requests: ProfileSourceDecision[];
  profile: Profile;
  words: Words;
  t: EditorText;
  disabled: boolean;
  accept: (draft: Profile) => void;
};

export function ProfileSourceDecisions(props: Props) {
  const { requests, profile, words } = props;
  if (
    new Set(requests.map((row) => row.id)).size !== requests.length ||
    requests.some(
      ({ id, options }) =>
        !id ||
        new Set(options.map((row) => row.id)).size !== options.length ||
        options.some((row) => !row.id),
    )
  )
    return <p role='alert'>{words('unavailable')}</p>;
  const context = JSON.stringify([
    profile.id,
    profile.revision,
    profile.scope,
    requests,
  ]);
  return <SourceDecisionSession key={context} {...props} />;
}

function SourceDecisionSession({
  requests,
  profile,
  words,
  t: officeText,
  disabled: unavailable,
  accept,
}: Props) {
  const [answers, setAnswers] = useState<Record<string, string | undefined>>(
    () =>
      Object.fromEntries(
        requests.map((r) => {
          const only = r.options.length === 1 ? r.options[0] : undefined;
          return [
            r.id,
            !r.overflow && only && !only.team && only.id === r.selected
              ? only.id
              : undefined,
          ];
        }),
      ),
  );
  const [editing, setEditing] = useState<string>();
  const [submitted, setSubmitted] = useState(false);
  const started = useRef(false);
  const moveFocus = useRef(false);
  const question = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const disabled = unavailable || submitted;
  function answer(id: string, value?: string) {
    if (disabled) return;
    moveFocus.current = true;
    setEditing(value === undefined ? id : undefined);
    setAnswers((prev) => ({ ...prev, [id]: value }));
  }
  const open =
    requests.find((r) => r.id === editing) ??
    requests.find((r) => answers[r.id] === undefined);
  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (open ? question.current : next.current)?.focus();
  });
  function submit(draft: Profile) {
    started.current = true;
    setSubmitted(true);
    accept(draft);
  }
  function start() {
    if (open || disabled || started.current) return;
    if (!requests.length) return submit(profile);
    // Rebuild references from current answers. Correcting a task also drops its
    // company unless another current choice independently requires that company.
    const ids = {
      accounts: new Set<string>(),
      contacts: new Set<string>(),
      companies: new Set<string>(),
      tasks: new Set<string>(),
    };
    for (const request of requests) {
      const id = answers[request.id];
      if (!id) continue;
      const row = request.options.find((o) => o.id === id);
      if (!row) return;
      ids[request.kind].add(row.id);
      if (row.company) ids.companies.add(row.company.id);
    }
    submit({
      ...profile,
      accounts: [...ids.accounts],
      companies: [...ids.companies],
      contacts: [...ids.contacts],
      tasks: [...ids.tasks],
    });
  }
  return (
    <>
      {requests.length > 0 && (
        <section
          aria-label={officeText('sources')}
          className='grid min-w-0 gap-2'
        >
          <strong>{officeText('sources')}</strong>
          <p>{words('sourceUse')}</p>
          {requests
            .filter((r) => answers[r.id] !== undefined)
            .map((r) => {
              const option = r.options.find((o) => o.id === answers[r.id]);
              return (
                <div key={r.id} className='grid gap-1'>
                  <p>
                    {officeText(r.kind)} ·{' '}
                    {option
                      ? sourceName(option, r.options, words)
                      : r.name + ' · ' + words('withoutSource')}
                  </p>
                  <Button
                    type='button'
                    variant='outline'
                    disabled={disabled}
                    onClick={() => answer(r.id)}
                  >
                    {words('correctPlan')} · {r.name}
                  </Button>
                </div>
              );
            })}
          {open && (
            <div className='grid min-w-0 gap-2' aria-live='polite'>
              <strong ref={question} tabIndex={-1}>
                {officeText(open.kind)} · {open.name}
              </strong>
              <p>
                {words(
                  open.overflow
                    ? 'manySources'
                    : !open.options.length
                      ? 'missingSource'
                      : open.options.length === 1
                        ? open.options[0].team
                          ? 'confirmSource'
                          : 'reviewSource'
                        : 'whichSource',
                )}
              </p>
              {open.options.map((row) => (
                <Button
                  key={row.id}
                  type='button'
                  className='h-auto whitespace-normal wrap-anywhere'
                  variant='outline'
                  disabled={disabled}
                  onClick={() => answer(open.id, row.id)}
                >
                  {sourceName(row, open.options, words)}
                </Button>
              ))}
              <Button
                type='button'
                className='h-auto whitespace-normal'
                variant='outline'
                disabled={disabled}
                onClick={() => answer(open.id, '')}
              >
                {words('deferSource')}
              </Button>
            </div>
          )}
        </section>
      )}
      <p>{words('inactive')}</p>
      <Button
        type='button'
        variant='outline'
        className='h-auto whitespace-normal'
        disabled={disabled || !!open}
        ref={next}
        onClick={start}
      >
        {words('startPlan')}
      </Button>
    </>
  );
}
