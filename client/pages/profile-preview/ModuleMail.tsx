import { OriginalMessageText } from '#components/crm/original-message-text';
import { Button } from '#components/ui/button';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useLayoutEffect,
  useState,
} from 'react';
import { AssignedMailAttachments } from '#components/crm/assigned-mail-attachments';
import { Loading } from '#components/loading';
import { useCrmText } from '#components/crm/api';
import { Alert, AlertDescription } from '#components/ui/alert';
import {
  matchesAssignedMailSource,
  retryOriginalRead,
} from '../../c-attachments.js';
import type { AssignedMail, OfficeClient, Profile } from '../../c-contract.js';
import type { ModuleRow } from '../../c-modules.js';
import { moduleMailText } from '../../locales/c-module-mail.js';
import { useTrialAccess } from '../settings/office-trial-access.js';

export function ModuleMail({
  api,
  profile,
  id,
  row,
  children,
}: {
  children?: ReactNode;
  api: OfficeClient;
  profile: Profile;
  id: string;
  row: ModuleRow;
}) {
  const { language } = useCrmText();
  const text = moduleMailText(language);
  const load = api.assignedMail;
  const { account, revision, profileId, id: originalId } = row.mailSource ?? {};
  const accessible =
    !profile.draft &&
    row.id === id &&
    originalId === id &&
    profileId === profile.id &&
    !!account &&
    profile.accounts.includes(account);
  const profileRevision = profile.revision;
  const request = useMemo(
    () =>
      accessible && load && account && revision && profileId && originalId
        ? {
            load,
            profileRevision,
            row,
            source: { id: originalId, account, revision, profileId },
          }
        : undefined,
    [
      accessible,
      account,
      load,
      originalId,
      row,
      profileId,
      profileRevision,
      revision,
    ],
  );
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{
    request: NonNullable<typeof request>;
    attempt: number;
    message?: AssignedMail;
    retryable?: boolean;
    withdrawn?: boolean;
  }>();
  const userRequested = useRef<typeof request>(undefined);
  const reader = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();

  const withdraw = useCallback(() => {
    const article = reader.current;
    if (article?.contains(article.ownerDocument.activeElement))
      heading.current?.focus();
    setResponse(
      request
        ? { request, attempt, retryable: true, withdrawn: true }
        : undefined,
    );
  }, [attempt, request]);
  const access = useTrialAccess(profile.id, withdraw);
  useEffect(() => {
    if (!request) return;
    let current = true;
    const generation = access.current;
    const { load, source } = request;
    void load(source).then(
      (message) => {
        if (!current || generation !== access.current) return;
        setResponse({
          request,
          attempt,
          message: matchesAssignedMailSource(message, source)
            ? message
            : undefined,
        });
      },
      (reason: unknown) => {
        if (current && generation === access.current)
          setResponse({
            request,
            attempt,
            retryable: retryOriginalRead(reason),
          });
      },
    );
    return () => {
      current = false;
    };
  }, [request, access, attempt]);

  const result =
    response?.request === request && response?.attempt === attempt
      ? response
      : undefined;
  const message = result?.message;
  const pending = Boolean(request && !result);
  useLayoutEffect(() => {
    if (pending || !userRequested.current) return;
    const requested = userRequested.current;
    userRequested.current = undefined;
    const target = heading.current;
    if (
      request === requested &&
      target &&
      target.ownerDocument.activeElement === target.ownerDocument.body
    )
      target.focus({ preventScroll: true });
  }, [pending, request]);
  function retry() {
    userRequested.current = request;
    heading.current?.focus({ preventScroll: true });
    setAttempt((current) => current + 1);
  }

  const displayName =
    message?.sender === message?.address ? undefined : message?.sender;
  const sender = [displayName, message?.address].filter(Boolean).join(' · ');
  const instant = message?.received ? new Date(message.received) : undefined;
  const received =
    instant && Number.isFinite(instant.getTime())
      ? new Intl.DateTimeFormat(language, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(instant)
      : undefined;
  const metadata = [
    { label: text('sender'), value: sender },
    { label: text('received'), value: received },
    { label: text('mailbox'), value: row.account },
    {
      label: text('alias'),
      value: message?.alias !== row.account ? message?.alias : undefined,
    },
  ].filter(({ value }) => Boolean(value));

  return (
    <article
      ref={reader}
      aria-labelledby={headingId}
      data-profile-mail=''
      className='grid min-w-0 gap-4 sm:gap-5'
    >
      <header className='grid min-w-0 gap-1 border-b pb-3 sm:pb-4'>
        {message && (
          <p className='text-sm text-muted-foreground'>{text('original')}</p>
        )}
        <h2
          id={headingId}
          ref={heading}
          tabIndex={-1}
          dir='auto'
          className='w-fit max-w-full scroll-mt-24 rounded-sm text-start text-lg leading-snug font-semibold wrap-anywhere focus:outline-2 focus:outline-offset-2 focus:outline-ring sm:text-xl'
        >
          {message ? message.subject || text('noSubject') : text('original')}
        </h2>
      </header>
      {pending ? (
        <Loading
          identity={request}
          label={text('loading')}
          className='min-h-24'
        />
      ) : !message ? (
        <div className='grid min-w-0 gap-3'>
          <Alert role='alert'>
            <AlertDescription>
              {text(
                result?.retryable && !result.withdrawn
                  ? 'failed'
                  : 'unavailable',
              )}
            </AlertDescription>
          </Alert>
          {result?.retryable && (
            <Button
              type='button'
              variant='outline'
              className='h-auto min-h-(--office-touch-target) w-fit max-w-full whitespace-normal'
              onClick={retry}
            >
              {text('retry')}
            </Button>
          )}
        </div>
      ) : (
        <>
          {!!metadata.length && (
            <dl className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-3 rounded-lg bg-muted/50 p-3 sm:p-4'>
              {metadata.map(({ label, value }) => (
                <div className='min-w-0 wrap-anywhere' key={label}>
                  <dt className='text-xs font-medium text-muted-foreground'>
                    {label}
                  </dt>
                  <dd dir='auto' className='mt-0.5 text-start'>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <OriginalMessageText
            key={message.revision}
            body={message.body}
            language={language}
          />
          {children}
          {request && (
            <AssignedMailAttachments
              source={request.source}
              files={message.attachments}
              omitted={message.omittedAttachments}
              download={api.assignedAttachment}
              onUnavailable={withdraw}
            />
          )}
        </>
      )}
    </article>
  );
}
