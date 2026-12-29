import { useId, useRef, useState } from 'react';
import { OfficeDialog } from '#components/office/office-dialog';
import { Button } from '#components/ui/button';
import { officeOriginalText } from '../../locales/office-original.js';
import type { OriginalDocumentExcerpt } from './office-original-document.js';
import { OriginalDocumentView } from './office-original-document-view.js';
import { useOriginalReturnFocus } from './office-original-focus.js';
import type { OfficeOriginal } from './office-original-picker.js';

type ExcerptProps = {
  original: OfficeOriginal;
  language: string;
  title: string;
  label?: string;
  excerpt: string | OriginalDocumentExcerpt;
  kind: 'mail' | 'document' | 'calendar' | 'certificate';
  disabled: boolean;
  verify: (original: OfficeOriginal) => Promise<boolean | undefined>;
};

export function OfficeOriginalExcerpt(props: ExcerptProps) {
  const { original, kind, excerpt, language } = props;
  const source =
    typeof excerpt === 'string'
      ? excerpt
      : excerpt.type === 'document'
        ? excerpt.original
        : undefined;
  if (source !== undefined && !source.trim())
    return (
      <p
        role='status'
        data-office-cluster='muted'
        className='text-sm text-muted-foreground'
      >
        {officeOriginalText(language)('missingExcerpt')}
      </p>
    );
  // A new version or evidence location starts with a closed view and a new trigger.
  const key = [original.token, kind];
  if (typeof excerpt !== 'string') {
    key.push(excerpt.id, excerpt.version);
    if (excerpt.type === 'certificate') key.push(excerpt.row.rowReference);
  }
  return (
    <OriginalExcerpt
      data-office-cluster='panel'
      key={JSON.stringify(key)}
      {...props}
    />
  );
}

function OriginalExcerpt({
  original,
  language,
  title,
  label,
  excerpt,
  kind,
  disabled,
  verify,
}: ExcerptProps) {
  const copy = officeOriginalText(language);
  const titleId = useId();
  const body = useRef<HTMLDivElement>(null);
  const waiting = useRef(false);
  const [stage, setStage] = useState<
    'closed' | 'opening' | 'open' | 'returning'
  >('closed');
  const { trigger, begin, cancel } = useOriginalReturnFocus(
    !disabled && stage === 'closed',
  );
  const actionKey = {
    calendar: 'openCalendar',
    certificate: 'viewCertificate',
    mail: 'openMailExcerpt',
    document: 'openDocumentExcerpt',
  } as const;
  const titleKey = {
    calendar: 'calendarExcerpt',
    certificate: 'certificateExcerpt',
    mail: 'mailExcerpt',
    document: 'documentExcerpt',
  } as const;
  const action = copy(actionKey[kind]);
  const dialogTitle = copy(titleKey[kind]);
  // Keep the full identifiers in the version disclosure. A storage key
  // plus a digest otherwise consumes most of a small dialog's heading.
  const technical =
    typeof excerpt !== 'string' &&
    (excerpt.id.length > 32 || excerpt.version.length > 32);
  const heading = technical
    ? excerpt.type === 'certificate'
      ? dialogTitle + ' · ' + excerpt.row.location
      : dialogTitle
    : title;
  const sourceLabel =
    original.label !== original.id && original.label !== title
      ? original.label
      : undefined;

  async function transition(next: 'open' | 'closed') {
    const control = trigger.current;
    if (waiting.current || !control) return;
    waiting.current = true;
    const finish =
      next === 'closed'
        ? begin(body.current?.closest('[role=dialog]'))
        : undefined;
    if (next === 'open') cancel();
    setStage(next === 'open' ? 'opening' : 'returning');
    try {
      const verified = await verify(original);
      finish?.(verified);
      if (control.isConnected) setStage(verified ? next : 'closed');
    } catch {
      finish?.(false);
      if (control.isConnected) setStage('closed');
    } finally {
      waiting.current = false;
    }
  }

  return (
    <div data-office-cluster='control'>
      <Button
        type='button'
        ref={trigger}
        variant='outline'
        className='min-h-11 min-w-0 max-w-full whitespace-normal text-start'
        aria-label={label ? action + ' · ' + label : undefined}
        aria-haspopup='dialog'
        aria-busy={stage === 'opening'}
        disabled={disabled || stage === 'opening'}
        onClick={() => void transition('open')}
      >
        {action}
      </Button>
      {(stage === 'open' || stage === 'returning') && (
        <OfficeDialog
          className='profile-desk guide-start office-single'
          aria-label={dialogTitle}
          initialFocus={body}
          finalFocus={false}
          close={() => void transition('closed')}
        >
          <div className='office-single-header'>
            <h4
              id={titleId}
              dir='auto'
              data-office-cluster='heading'
              className='font-semibold'
            >
              {stage === 'returning' ? dialogTitle : heading}
            </h4>
          </div>
          <div
            ref={body}
            role='region'
            data-office-cluster='panel'
            aria-labelledby={titleId}
            tabIndex={0}
            className='office-single-body grid min-w-0 gap-3 wrap-anywhere'
          >
            {stage === 'returning' ? (
              <p role='status' className='text-sm text-muted-foreground'>
                {copy('checkingReturn')}
              </p>
            ) : (
              <>
                {sourceLabel && (
                  <p
                    dir='auto'
                    data-office-cluster='muted'
                    className='text-sm text-muted-foreground'
                  >
                    {sourceLabel}
                  </p>
                )}
                {typeof excerpt === 'string' ? (
                  <p
                    dir='auto'
                    data-office-cluster='info'
                    className='min-w-0 wrap-anywhere whitespace-pre-wrap'
                  >
                    {excerpt}
                  </p>
                ) : (
                  <OriginalDocumentView
                    data-office-cluster='panel'
                    excerpt={excerpt}
                    language={language}
                  />
                )}
              </>
            )}
          </div>
          <div data-office-cluster='control' className='office-single-actions'>
            <Button
              type='button'
              variant='outline'
              className='min-h-11'
              aria-disabled={stage === 'returning'}
              onClick={() => void transition('closed')}
            >
              {copy('backCalculation')}
            </Button>
          </div>
        </OfficeDialog>
      )}
    </div>
  );
}
