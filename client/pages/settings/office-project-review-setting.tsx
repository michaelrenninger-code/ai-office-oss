import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Field, FieldLabel } from '#components/ui/field';
import { useId, type Ref } from 'react';
import type { developmentText } from '../../locales/office-development.js';

export function ProjectReviewSetting({
  text,
  required,
  disabled,
  onChange,
  onEdit,
  inputId,
  editRef,
}: {
  text: ReturnType<typeof developmentText>;
  required: boolean;
  disabled?: boolean;
  inputId?: string;
  editRef?: Ref<HTMLButtonElement>;
  onChange?: (required: boolean) => void;
  onEdit?: () => void;
}) {
  const titleId = useId();
  const controlId = inputId ?? titleId + '-choice';
  const effectId = useId();
  const boundaryId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className='grid min-w-0 gap-3 rounded-lg border border-border bg-card p-4 wrap-anywhere sm:p-5'
    >
      <h3 id={titleId} className='min-w-0 font-semibold'>
        {text('projectReviewRule')}
      </h3>
      {onChange ? (
        <Field orientation='horizontal' className='min-w-0 items-center gap-3'>
          <Checkbox
            id={controlId}
            className='shrink-0'
            checked={required}
            disabled={disabled}
            aria-describedby={`${effectId} ${boundaryId}`}
            onCheckedChange={(checked) => onChange(checked)}
          />
          <FieldLabel
            htmlFor={controlId}
            className='min-h-11 min-w-0 items-center wrap-anywhere'
          >
            {text('requireReleaseDate')}
          </FieldLabel>
        </Field>
      ) : (
        <dl className='flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1'>
          <dt className='min-w-0'>{text('requireReleaseDate')}</dt>
          <dd className='min-w-0 rounded-md bg-muted px-2 py-1 text-sm font-medium'>
            {text(required ? 'releaseDateRequired' : 'releaseDateOptional')}
          </dd>
        </dl>
      )}
      <p
        aria-live={onChange ? 'polite' : undefined}
        id={effectId}
        className='text-sm text-muted-foreground'
      >
        {text(
          required ? 'releaseDateRequiredEffect' : 'releaseDateOptionalEffect',
        )}
      </p>
      <p
        id={boundaryId}
        className='border-t border-border pt-3 text-sm text-muted-foreground'
      >
        {text('projectReviewBoundary')}
      </p>
      {onEdit && (
        <Button
          ref={editRef}
          aria-describedby={effectId}
          className='h-auto min-h-11 max-w-full justify-self-start whitespace-normal wrap-anywhere'
          type='button'
          variant='outline'
          disabled={disabled}
          onClick={onEdit}
        >
          {text('editProjectReviewRule')}
        </Button>
      )}
    </section>
  );
}
