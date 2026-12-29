import { useSubmission } from '@nocobase/app-client';
import { useContext, useState } from 'react';
import { PencilLine } from 'lucide-react';
import { FieldLabels } from './field-label-state.js';
import { type Entity, useCrmText, defaultFieldKey } from './api.js';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
type Props = { entity: Entity; field: string; user: string };
export function FieldLabelEditor(props: Props) {
  const state = useContext(FieldLabels);
  if (!state || props.user !== state.user) return null;
  // Revocation must discard the draft even when permissions return later.
  const key = JSON.stringify([
    props.user,
    props.entity,
    props.field,
    state.accessRevision,
  ]);
  return <Editor key={key} {...props} state={state} />;
}

function Editor({
  entity,
  field,
  user,
  state,
}: Props & {
  state: NonNullable<React.ContextType<typeof FieldLabels>>;
}) {
  const { text } = useCrmText();
  const [draft, setDraft] = useState<{
    revision: number;
    label: string;
  }>();
  const [failed, setFailed] = useState(false);

  const id = entity + '.' + field,
    original = text(defaultFieldKey(entity, field));
  const entry = state.labels[id],
    revision = entry?.revision ?? 0;
  const submission = useSubmission({
    scope: JSON.stringify([
      'crm.personalFieldLabel',
      user,
      id,
      draft?.revision ?? revision,
      state.accessRevision,
    ]),
  });
  const busy = state.busy || submission.submitting;
  const uncertain = submission.pending && !submission.submitting;
  if (!draft)
    return (
      <Button
        type='button'
        size='sm'
        variant='ghost'
        aria-label={text('fieldPrivateLabel') + ' · ' + original}
        title={original}
        onClick={() => {
          setFailed(false);
          setDraft({ revision, label: entry?.label ?? '' });
        }}
      >
        <PencilLine aria-hidden />
      </Button>
    );
  const save = async (label: string) => {
    try {
      await state.update(
        {
          entity,
          field,
          revision: draft.revision,
          label: label.trim(),
        },
        submission,
      );
      setDraft(undefined);
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className='order-last basis-full space-y-2 rounded-md border bg-muted/30 p-2'>
      <label className='block space-y-1'>
        <span className='font-medium'>
          {text('fieldPrivateLabel')} · {original}
        </span>
        <Input
          disabled={busy}
          autoFocus
          maxLength={64}
          value={draft.label}
          placeholder={original}
          onChange={(e) => setDraft({ ...draft, label: e.target.value })}
        />
      </label>
      <div className='break-all text-xs text-muted-foreground'>
        {id} · {text('fieldRevision')} {revision}
      </div>
      {uncertain && revision === draft.revision && (
        <p role='alert'>{text('nextSaveUnknown')}</p>
      )}
      {((failed && !uncertain) || revision !== draft.revision) && (
        <p role='alert' className='text-destructive'>
          {text('fieldConflicts')} · {text('fieldRevision')} {draft.revision} →{' '}
          {revision}
        </p>
      )}
      <div className='flex flex-wrap gap-1'>
        <Button
          size='sm'
          type='button'
          disabled={busy || revision !== draft.revision || !draft.label.trim()}
          onClick={() => void save(draft.label)}
        >
          {text(uncertain ? 'globalSearch.retry' : 'save')}
        </Button>
        {entry?.label && (
          <Button
            size='sm'
            variant='outline'
            type='button'
            disabled={busy || revision !== draft.revision}
            onClick={() => void save('')}
          >
            {text('fieldReset')}
          </Button>
        )}
        <Button
          size='sm'
          variant='ghost'
          type='button'
          disabled={busy}
          onClick={() => setDraft(undefined)}
        >
          {text('cancel')}
        </Button>
      </div>
    </div>
  );
}
