import { OriginalMessageText } from '#components/crm/original-message-text';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AssignedMailAttachments } from '#components/crm/assigned-mail-attachments';
import { Button } from '#components/ui/button';
import { Alert, AlertDescription } from '#components/ui/alert';
import { ChevronDown } from 'lucide-react';
import { useLocale } from '@nocobase/i18n/client';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import {
  matchesAssignedMailSource,
  retryOriginalRead,
} from '../../c-attachments.js';
import type {
  AssignedMail,
  AssignedMailSource,
  MailRow,
  OfficeClient,
} from '../../c-contract.js';
import type { InboxText } from '../../locales/c-inbox.js';
import { useTrialAccess } from '../settings/office-trial-access.js';
import {
  MailSignatureReview,
  type SignatureNotice,
} from './MailSignatureReview.js';

const actionSize =
  'h-auto min-h-(--office-touch-target) min-w-(--office-touch-target) max-w-full text-start whitespace-normal';

export function AssignedMailRow({
  row,
  profileId,
  api,
  t: officeText,
  date,
  changeProfile,
  readOnly,
  addPerson,
  undo,
}: {
  row: MailRow;
  undo?: () => void;
  addPerson?: () => void;
  changeProfile?: () => void;
  readOnly?: boolean;
  profileId?: string;
  api: OfficeClient;
  t: InboxText;
  date: (value: string) => string;
}) {
  const subjectId = useId();
  const senderId = useId();
  const originalTrigger = useRef<HTMLButtonElement>(null);
  const rowSubject = useRef<HTMLParagraphElement>(null);
  const readerHadFocus = useRef(false);
  const description = subjectId + ' ' + senderId;
  const [expanded, setExpanded] = useState<{
    source: AssignedMailSource;
    load: OfficeClient['assignedMail'];
  }>();
  const { assignedMail, runMailAction, applySignatureChange } = api;
  const source = useMemo(
    () =>
      profileId && {
        id: row.id,
        account: row.account,
        revision: row.revision,
        profileId,
      },
    [profileId, row.account, row.id, row.revision],
  );

  const open =
    !!expanded && source === expanded.source && assignedMail === expanded.load;
  if (expanded && !open) setExpanded(undefined);
  useLayoutEffect(() => {
    if (open || !readerHadFocus.current) return;
    readerHadFocus.current = false;
    const target = originalTrigger.current ?? rowSubject.current;
    if (target?.ownerDocument.activeElement !== target?.ownerDocument.body)
      return;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [open, source, assignedMail]);

  return (
    <li className='grid min-w-0 gap-2 border-b py-4 wrap-anywhere last:border-b-0'>
      <p
        id={subjectId}
        ref={rowSubject}
        tabIndex={-1}
        className='w-fit max-w-full rounded-sm text-lg leading-snug font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
      >
        {row.subject || officeText('noSubject')}
      </p>
      <p id={senderId} className='text-sm text-muted-foreground'>
        {row.sender || row.address} · {date(row.received)}
      </p>
      {(addPerson || undo || changeProfile) && (
        <div className='mt-1 flex min-w-0 flex-wrap gap-2'>
          {addPerson && (
            <Button
              className={actionSize}
              variant='outline'
              size='sm'
              aria-describedby={description}
              data-inbox-history-action='person'
              onClick={addPerson}
            >
              {officeText('addPerson')}
            </Button>
          )}
          {undo && (
            <Button
              className={actionSize}
              variant='outline'
              size='sm'
              aria-describedby={description}
              data-inbox-history-action='undo'
              onClick={undo}
            >
              {officeText('undo')}
            </Button>
          )}
          {changeProfile && (
            <Button
              className={actionSize}
              variant='outline'
              size='sm'
              aria-describedby={description}
              data-inbox-history-action='move'
              onClick={changeProfile}
            >
              {officeText('moveProfile')}
            </Button>
          )}
        </div>
      )}
      {source && assignedMail && (
        <Collapsible
          className='min-w-0'
          open={open}
          onFocusCapture={() => {
            readerHadFocus.current = true;
          }}
          onBlurCapture={(event) => {
            if (
              event.relatedTarget instanceof Node &&
              !event.currentTarget.contains(event.relatedTarget)
            )
              readerHadFocus.current = false;
          }}
          onKeyDown={(event) => {
            if (
              !open ||
              event.key !== 'Escape' ||
              event.defaultPrevented ||
              !(event.target instanceof Element) ||
              !event.currentTarget.contains(event.target) ||
              event.target.closest('[role="dialog"], [role="alertdialog"]') !==
                event.currentTarget.closest(
                  '[role="dialog"], [role="alertdialog"]',
                )
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            originalTrigger.current?.focus();
            setExpanded(undefined);
          }}
          onOpenChange={(value) =>
            setExpanded(value ? { source, load: assignedMail } : undefined)
          }
        >
          <CollapsibleTrigger
            ref={originalTrigger}
            aria-describedby={description}
            render={
              <Button
                variant='secondary'
                size='sm'
                className={actionSize + ' w-full justify-between px-3'}
              />
            }
          >
            {officeText(open ? 'closeOriginal' : 'openOriginal')}
            <ChevronDown
              aria-hidden='true'
              className={open ? 'rotate-180' : undefined}
            />
          </CollapsibleTrigger>
          <CollapsibleContent
            role='region'
            aria-labelledby={subjectId}
            className='min-w-0 pt-3'
          >
            {open && (
              <AssignedMailContent
                source={source}
                load={assignedMail}
                download={api.assignedAttachment}
                run={readOnly ? undefined : runMailAction}
                apply={readOnly ? undefined : applySignatureChange}
                t={officeText}
              />
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
    </li>
  );
}

function AssignedMailContent({
  source,
  load,
  download,
  run,
  apply,
  t: officeText,
}: {
  source: AssignedMailSource;
  load: NonNullable<OfficeClient['assignedMail']>;
  download?: OfficeClient['assignedAttachment'];
  run: OfficeClient['runMailAction'];
  apply: OfficeClient['applySignatureChange'];
  t: InboxText;
}) {
  const { locale } = useLocale();
  const context = useMemo(
    () => ({ source, load, run, apply }),
    [source, load, run, apply],
  );
  const [attempt, setAttempt] = useState(0);
  const retryFocus = useRef(false);
  const resultTarget = useRef<HTMLParagraphElement>(null);
  const readingArea = useRef<HTMLDivElement>(null);
  function retryOriginal() {
    retryFocus.current = true;
    setAttempt((value) => value + 1);
  }
  const [response, setResponse] = useState<{
    context: typeof context;
    attempt: number;
    mail?: AssignedMail;
    retry?: boolean;
  }>();
  const [notice, setNotice] = useState<{
    context: typeof context;
    notice: SignatureNotice;
    attempt: number;
  }>();
  const withdraw = useCallback(() => {
    const area = readingArea.current;
    if (area?.contains(area.ownerDocument.activeElement))
      retryFocus.current = true;
    setResponse({ context, attempt });
    setNotice(undefined);
  }, [context, attempt]);
  const access = useTrialAccess(source.profileId, withdraw);
  useEffect(() => {
    let current = true;
    const generation = access.current;
    void load(source).then(
      (mail) => {
        if (!current || generation !== access.current) return;
        setResponse({
          context,
          attempt,
          mail: matchesAssignedMailSource(mail, source) ? mail : undefined,
        });
      },
      (reason: unknown) => {
        if (!current || generation !== access.current) return;
        setResponse({
          context,
          attempt,
          retry: retryOriginalRead(reason),
        });
      },
    );
    return () => {
      current = false;
    };
  }, [load, source, context, attempt, access]);

  const relevantNotice = notice?.context === context ? notice : undefined;
  const reload = relevantNotice?.attempt === attempt;
  const result =
    response?.context === context && response.attempt === attempt
      ? response
      : undefined;
  const mail = reload ? undefined : result?.mail;
  useLayoutEffect(() => {
    if (!result || reload || !retryFocus.current) return;
    retryFocus.current = false;
    const target = resultTarget.current;
    if (target?.ownerDocument.activeElement === target?.ownerDocument.body)
      target?.focus({ preventScroll: true });
  }, [result, reload]);
  return (
    <div ref={readingArea} className='grid min-w-0 gap-4'>
      {relevantNotice &&
        ('id' in relevantNotice.notice ? (
          <p role='status' className='wrap-anywhere'>
            {officeText('signSaved')} · {officeText('signReceipt')}{' '}
            {relevantNotice.notice.id}
          </p>
        ) : (
          reload && (
            <p role='alert'>{officeText(relevantNotice.notice.error)}</p>
          )
        ))}
      {reload ? (
        <Button
          type='button'
          variant='outline'
          size='sm'
          className={actionSize + ' justify-self-start'}
          onClick={retryOriginal}
        >
          {officeText('signRetryOriginal')}
        </Button>
      ) : mail ? (
        <>
          <p
            ref={resultTarget}
            tabIndex={-1}
            className='w-fit max-w-full rounded-sm text-sm text-muted-foreground wrap-anywhere focus:outline-2 focus:outline-offset-2 focus:outline-ring'
          >
            {officeText('assigned')} {mail.profile.name}
          </p>
          <OriginalMessageText
            key={mail.revision}
            body={mail.body}
            language={locale}
          />
          <AssignedMailAttachments
            source={source}
            files={mail.attachments}
            omitted={mail.omittedAttachments}
            download={download}
            onUnavailable={withdraw}
          />
          {run &&
            mail.actions.map((action) => (
              <MailSignatureReview
                data-office-cluster='panel'
                key={action.sourceRevision}
                t={officeText}
                run={() => run(source, action)}
                apply={apply ? (proof) => apply(source, proof) : undefined}
                onInvalidate={(value) => {
                  setResponse(undefined);
                  setNotice({ context, notice: value, attempt });
                }}
              />
            ))}
        </>
      ) : (
        <>
          <Alert role={result ? 'alert' : 'status'}>
            <AlertDescription>
              <p
                ref={resultTarget}
                tabIndex={-1}
                className='w-fit max-w-full rounded-sm wrap-anywhere focus:outline-2 focus:outline-offset-2 focus:outline-ring'
              >
                {officeText(result ? 'detailError' : 'loading')}
              </p>
            </AlertDescription>
          </Alert>
          {result?.retry && (
            <Button
              variant='outline'
              size='sm'
              className={actionSize + ' justify-self-start'}
              onClick={retryOriginal}
            >
              {officeText('retry')}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
