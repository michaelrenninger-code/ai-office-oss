import { Button } from '#components/ui/button';
import { useTranslation } from '@nocobase/i18n/client';
import { ChevronDown, Download, Eye, Paperclip, EyeOff } from 'lucide-react';
import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  originalStatus,
  canPreviewText,
  previewAttachmentText,
  downloadArchiveAttachment,
} from '../../c-attachments.js';
import type {
  ArchiveAttachment,
  AssignedMailSource,
  OfficeClient,
} from '../../c-contract.js';
import { assignedMailAttachmentText } from '../../locales/assigned-mail-attachments.js';
import { useTrialAccess } from '../../pages/settings/office-trial-access.js';

const noFiles: readonly ArchiveAttachment[] = [];

const fileSizeUnits = [
  ['gigabyte', 1_000_000_000],
  ['megabyte', 1_000_000],
  ['kilobyte', 1_000],
] as const;

function fileSize(size: number, language: string) {
  if (!Number.isSafeInteger(size) || size < 0) return;
  const [unit, bytes] = fileSizeUnits.find(([, bytes]) => size >= bytes) ?? [
    'byte',
    1,
  ];
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit,
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(size / bytes);
}

// Keep the full label accessible even when a narrow pane cannot fit it.
function FileLabel({ name, size }: { name: string; size?: string }) {
  const [expanded, setExpanded] = useState(false);
  const suffix = name.match(/\.([a-z0-9]{1,6})$/iu)?.[1]?.toUpperCase();
  return (
    <Button
      type='button'
      variant='ghost'
      className='h-auto min-h-11 w-full min-w-0 justify-start gap-2 px-1 text-start'
      aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}
    >
      <span className='grid min-w-0 flex-1 gap-0.5'>
        <span
          dir='auto'
          className={expanded ? 'whitespace-normal wrap-anywhere' : 'truncate'}
        >
          {name}
        </span>
        <span className='text-xs font-normal text-muted-foreground'>
          {[suffix, size].filter(Boolean).join(' · ')}
        </span>
      </span>
      <ChevronDown
        aria-hidden='true'
        className={expanded ? 'rotate-180' : ''}
      />
    </Button>
  );
}

export function AssignedMailAttachments({
  source,
  files = noFiles,
  omitted = 0,
  download,
  onUnavailable,
}: {
  source: AssignedMailSource;
  files?: readonly ArchiveAttachment[];
  omitted?: number;
  download?: OfficeClient['assignedAttachment'];
  onUnavailable?: () => void;
}) {
  const { i18n } = useTranslation();
  const language = i18n.language;
  const text = assignedMailAttachmentText(language);
  const titleId = useId();
  const listId = useId();
  const sourceKey = JSON.stringify([
    source.profileId,
    source.account,
    source.id,
    source.revision,
  ]);
  const [withdrawnSource, setWithdrawnSource] = useState<string>();
  const withdrawn = withdrawnSource === sourceKey;
  const idCounts = new Map<string, number>();
  for (const { id } of files) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  const availableFiles = files.filter(({ id }) => id && idCounts.get(id) === 1);
  const omittedFiles = omitted + files.length - availableFiles.length;
  const fileIdentity = JSON.stringify(
    files.map(({ id, name, size }) => JSON.stringify([id, name, size])).sort(),
  );
  const context = useMemo(
    () => ({ sourceKey, fileIdentity, download }),
    [sourceKey, fileIdentity, download],
  );
  const [expandedContext, setExpandedContext] = useState<typeof context>();
  const grouped = availableFiles.length > 1 && !withdrawn;
  const expanded = !grouped || expandedContext === context;
  const unavailable = useRef(onUnavailable);
  useLayoutEffect(() => {
    unavailable.current = onUnavailable;
  }, [onUnavailable]);
  const active = useRef<object | null>(null);
  const [view, setView] = useState<{
    context: typeof context;
    phase: 'pending' | 'failed' | 'preview' | 'unsupported';
    content?: string;
    file?: string;
  }>();
  const current = view?.context === context ? view : undefined;
  const withdraw = useCallback(() => {
    active.current = null;
    setView(undefined);
    setWithdrawnSource(sourceKey);
  }, [sourceKey]);
  const access = useTrialAccess(source.profileId, withdraw);
  useLayoutEffect(() => {
    const blur = () => {
      active.current = null;
      setView((previous) =>
        previous?.context === context &&
        (previous.phase === 'pending' || previous.phase === 'preview')
          ? undefined
          : previous,
      );
    };
    window.addEventListener('blur', blur);
    return () => {
      active.current = null;
      window.removeEventListener('blur', blur);
    };
  }, [context]);

  async function getFile(file: ArchiveAttachment, preview = false) {
    if (!download || active.current || withdrawn || document.hidden) return;
    const request = {};
    const generation = access.current;
    const canFinish = () =>
      active.current === request &&
      access.current === generation &&
      !document.hidden;
    active.current = request;
    setView({ context, phase: 'pending', file: file.id });
    try {
      const result = await download(source, file.id);
      if (!canFinish()) return;
      if (result.name !== file.name || typeof result.base64 !== 'string')
        throw new Error('Unconfirmed mail attachment');
      if (preview) {
        setView({
          context,
          phase: 'preview',
          file: file.id,
          content: previewAttachmentText(result, file),
        });
        return;
      }
      downloadArchiveAttachment(result, file.size);
      setView(undefined);
    } catch (reason) {
      if (!canFinish()) return;
      if ([401, 403, 404, 409].includes(originalStatus(reason) ?? 0)) {
        withdraw();
        unavailable.current?.();
      } else {
        setView({
          context,
          phase: preview ? 'unsupported' : 'failed',
          file: file.id,
        });
      }
    } finally {
      if (active.current === request) active.current = null;
    }
  }

  if (!availableFiles.length && !omittedFiles) return null;
  return (
    <section
      aria-labelledby={titleId}
      className='@container grid min-w-0 gap-2 border-t pt-4'
    >
      <h3 id={titleId} className='text-sm font-semibold'>
        {grouped ? (
          <Button
            type='button'
            variant='secondary'
            className='h-auto min-h-11 w-full justify-start gap-2'
            aria-controls={listId}
            aria-expanded={expanded}
            onClick={() => {
              if (expanded) {
                active.current = null;
                setView(undefined);
              }
              setExpandedContext(expanded ? undefined : context);
            }}
          >
            <Paperclip aria-hidden='true' />
            {text('title')}
            <span
              aria-hidden='true'
              className='rounded-full bg-background px-2 text-xs tabular-nums'
            >
              {availableFiles.length}
            </span>
            <ChevronDown
              aria-hidden='true'
              className={expanded ? 'ms-auto rotate-180' : 'ms-auto'}
            />
          </Button>
        ) : (
          <span className='flex items-center gap-2'>
            <Paperclip aria-hidden='true' className='size-4' />
            {text('title')}
          </span>
        )}
      </h3>
      {withdrawn ? (
        <p role='alert' className='text-sm'>
          {text('unavailable')}
        </p>
      ) : (
        <>
          {availableFiles.length > 0 && (
            <ul
              id={listId}
              hidden={!expanded}
              className='grid min-w-0 gap-1.5 hidden:hidden'
            >
              {expanded &&
                availableFiles.map((file) => {
                  const state =
                    current?.file === file.id ? current.phase : undefined;
                  const size = fileSize(file.size, language);
                  return (
                    <li
                      key={file.id}
                      className='grid min-w-0 gap-2 rounded-xl bg-muted/50 p-2'
                    >
                      <div className='grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1'>
                        <FileLabel name={file.name} size={size} />
                        {download && (
                          <div className='flex items-center gap-1'>
                            {canPreviewText(file) && (
                              <Button
                                type='button'
                                variant='ghost'
                                title={
                                  state === 'preview'
                                    ? text('closePreview')
                                    : text('preview')
                                }
                                className='min-h-11 min-w-11 px-2'
                                aria-expanded={state === 'preview'}
                                disabled={current?.phase === 'pending'}
                                focusableWhenDisabled
                                aria-label={
                                  (state === 'preview'
                                    ? text('closePreview')
                                    : text('preview')) +
                                  ' · ' +
                                  file.name
                                }
                                onClick={() =>
                                  state === 'preview'
                                    ? setView(undefined)
                                    : void getFile(file, true)
                                }
                              >
                                {state === 'preview' ? (
                                  <EyeOff aria-hidden='true' />
                                ) : (
                                  <Eye aria-hidden='true' />
                                )}
                                <span className='hidden @2xl:inline'>
                                  {state === 'preview'
                                    ? text('closePreview')
                                    : text('preview')}
                                </span>
                              </Button>
                            )}
                            <Button
                              type='button'
                              variant='ghost'
                              title={text('download')}
                              className='min-h-11 min-w-11 px-2'
                              disabled={current?.phase === 'pending'}
                              focusableWhenDisabled
                              aria-busy={state === 'pending'}
                              aria-label={text('downloadNamed').replace(
                                '{file}',
                                () => file.name,
                              )}
                              onClick={() => void getFile(file)}
                            >
                              <Download aria-hidden='true' className='size-4' />
                              <span className='hidden @2xl:inline'>
                                {text('download')}
                              </span>
                            </Button>
                          </div>
                        )}
                      </div>
                      {state === 'preview' && (
                        <div
                          role='region'
                          aria-label={text('preview') + ' · ' + file.name}
                          tabIndex={0}
                          className='max-h-[40dvh] min-w-0 overflow-auto rounded-lg bg-background p-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere'
                          dir='auto'
                        >
                          {current?.content}
                        </div>
                      )}
                      {state === 'unsupported' && (
                        <p role='alert' className='text-sm'>
                          {text('previewError')}
                        </p>
                      )}
                      {state === 'pending' && (
                        <p
                          role='status'
                          className='text-sm text-muted-foreground'
                        >
                          {text('loading')}
                        </p>
                      )}
                      {state === 'failed' && (
                        <p role='alert' className='text-sm'>
                          {text('failed')}
                        </p>
                      )}
                    </li>
                  );
                })}
            </ul>
          )}
          {files.length > 0 && !download && (
            <p className='text-sm text-muted-foreground'>
              {text('noDownload')}
            </p>
          )}
          {omittedFiles > 0 && (
            <p className='text-sm text-muted-foreground'>
              {omittedFiles === 1
                ? text('omittedOne')
                : text('omittedMany').replace(
                    '{count}',
                    new Intl.NumberFormat(language).format(omittedFiles),
                  )}
            </p>
          )}
        </>
      )}
    </section>
  );
}
