import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { Input } from '#components/ui/input';
import { Checkbox } from '#components/ui/checkbox';
import { ApiClientError } from '@nocobase/app-client';
import { useLocale } from '@nocobase/i18n/client';
import {
  downloadArchiveAttachment,
  type ArchiveAttachment,
  type AttachmentArchiveClient,
  type AttachmentRequest,
} from '../../c-attachments.js';
import { archiveAttachmentText } from '../../locales/c-attachments.js';
import type { RecordView } from '../../c-contract.js';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { moduleText } from '../../locales/c-modules.js';
import { useTrialAccess } from '../settings/office-trial-access.js';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import type { MailRow, OfficeClient, Profile } from '../../c-contract.js';
import type { EditorText } from '../../locales/c-editor.js';
import { TransferSelect } from './TransferFields.js';

type HistoryProps = {
  api: OfficeClient & AttachmentArchiveClient;
  profiles: Profile[];
  t: EditorText;
};

const touchButton =
  'h-auto min-h-(--office-touch-target) max-w-full whitespace-normal wrap-anywhere';

export default function History({ api, profiles, t }: HistoryProps) {
  const [id, setId] = useState('');
  const choices = profiles
    .filter((profile) => !profile.draft)
    .map((profile) => ({
      ...profile,
      name: profile.name + ' · ' + profile.id.slice(0, 8),
    }));
  const selected = choices.find((profile) => profile.id === id);
  if (id && !selected) setId('');

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('history')}</CardTitle>
      </CardHeader>
      <CardContent className='grid min-w-0 gap-3'>
        <TransferSelect
          label={t('historySource')}
          options={choices}
          value={selected?.id ?? ''}
          onChange={setId}
          placeholder={t('historySource')}
        />
        {selected && (
          <ProfileHistory
            key={JSON.stringify([
              selected.id,
              selected.revision,
              selected.scope,
            ])}
            api={api}
            selected={selected}
            profiles={choices}
            t={t}
          />
        )}
      </CardContent>
    </Card>
  );
}

function useHistoryRead<T>(
  read: () => Promise<T>,
  enabled: boolean,
  generation: { current: number },
  refresh: number,
  delay = 0,
) {
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt((value) => value + 1);
  const [result, setResult] = useState<{
    read: typeof read;
    attempt: number;
    generation: number;
    refresh: number;
    data?: T;
    failed?: boolean;
  }>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const version = generation.current;
    async function load() {
      try {
        const data = await read();
        if (active && generation.current === version)
          setResult({ read, attempt, generation: version, refresh, data });
      } catch {
        if (active && generation.current === version)
          setResult({
            read,
            attempt,
            generation: version,
            refresh,
            failed: true,
          });
      }
    }
    const timer = delay
      ? window.setTimeout(() => void load(), delay)
      : undefined;
    if (!delay) void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [read, enabled, attempt, generation, refresh, delay]);
  const current =
    enabled &&
    result?.read === read &&
    result.attempt === attempt &&
    result.refresh === refresh &&
    result.generation === generation.current
      ? result
      : undefined;
  return { data: current?.data, failed: current?.failed, retry };
}

function ProfileHistory({
  api,
  profiles,
  selected,
  t: officeText,
}: HistoryProps & { selected: Profile }) {
  const { locale } = useLocale();
  const formatter = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const received = (value: string) =>
    Number.isFinite(Date.parse(value))
      ? formatter.format(new Date(value))
      : value;
  const fileText = archiveAttachmentText(locale);
  const labels = moduleText(locale);
  const { id } = selected;
  const [search, setSearch] = useState('');
  const [customerId, setCustomerId] = useState('');
  const rulesId = useId();
  const [target, setTarget] = useState('');
  const [preview, setPreview] = useState<{
    request: AttachmentRequest;
    attachments?: ArchiveAttachment[];
    body: string;
    token: string;
  }>();
  const previewOpener = useRef<HTMLButtonElement>(null);
  const returnPreviewFocus = useRef(false);
  const previewHeading = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [openEntry, setOpenEntry] = useState<{
    id: string;
    version?: string;
  }>();
  const [archiveFilter, setArchiveFilter] = useState('');
  const [entryLimit, setEntryLimit] = useState(20);
  const archiveList = useRef<HTMLDivElement>(null);
  const addedEntry = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (addedEntry.current === undefined) return;
    archiveList.current?.children[addedEntry.current]
      ?.querySelector('button')
      ?.focus();
    addedEntry.current = undefined;
  }, [entryLimit]);
  const [remove, setRemove] = useState('');
  const [failed, setFailed] = useState(false);
  const [authorized, setAuthorized] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const operation = useRef(0);
  const cancelOperation = useCallback(() => {
    operation.current++;
  }, []);
  const invalidatePreview = useCallback(() => {
    cancelOperation();
    setPreview(undefined);
    setBusy(false);
  }, [cancelOperation]);
  const invalidate = useCallback(() => {
    invalidatePreview();
    setAuthorized(false);
    setOpenEntry(undefined);
    setCustomerId('');
    setRemove('');
    setFailed(false);
  }, [invalidatePreview]);
  const generation = useTrialAccess(id, invalidate);
  const targetOptions = profiles.filter(
    (profile) => profile.id !== id && profile.scope === selected.scope,
  );
  const destination = targetOptions.find((profile) => profile.id === target);
  useTrialAccess(destination?.id ?? id, invalidatePreview);
  const targetRevision = destination?.revision;
  const [previewScope, setPreviewScope] = useState({ api, targetRevision });
  if (
    previewScope.api !== api ||
    previewScope.targetRevision !== targetRevision
  ) {
    setPreviewScope({ api, targetRevision });
    setPreview(undefined);
    setBusy(false);
  }
  useLayoutEffect(
    () => cancelOperation,
    [api, destination?.id, targetRevision, cancelOperation],
  );
  const shouldLoad = authorized && !document.hidden;
  const records = useHistoryRead(
    useCallback(() => api.records(id, search), [api, id, search]),
    shouldLoad,
    generation,
    refresh,
    200,
  );
  const customer = useHistoryRead(
    useCallback(
      () => api.records(id, '', false, customerId),
      [api, id, customerId],
    ),
    shouldLoad && Boolean(customerId),
    generation,
    refresh,
  );
  const archive = useHistoryRead(
    useCallback(() => api.archive(id), [api, id]),
    shouldLoad,
    generation,
    refresh,
  );
  const matches = archive.data?.filter((e) =>
    [
      e.subject,
      e.address,
      officeText(e.mode === 'share' ? 'shareText' : 'copyText'),
    ].some((s) =>
      s.toLocaleLowerCase().includes(archiveFilter.trim().toLocaleLowerCase()),
    ),
  );
  const entryId = openEntry?.id;
  const entryVersion = openEntry?.version;
  const activeEntry = matches?.find(
    (e) => e.id === entryId && e.version === entryVersion,
  );
  const opened = useHistoryRead(
    useCallback(async () => {
      if (!api.archiveEntry || !entryVersion || !entryId) throw Error();
      const entries = await api.archiveEntry(id, entryId, entryVersion);
      const item = entries[0];
      if (
        entries.length !== 1 ||
        !item ||
        item.version !== entryVersion ||
        item.id !== entryId ||
        (item.mode === 'share' && !item.sourceId)
      )
        throw Error();
      return item;
    }, [api, id, entryId, entryVersion]),
    shouldLoad && !!activeEntry && !!api.archiveEntry,
    generation,
    refresh,
  );
  const detail = api.archiveEntry ? opened.data : activeEntry;
  const mismatch =
    detail &&
    activeEntry &&
    (detail.mode !== activeEntry.mode ||
      detail.subject !== activeEntry.subject ||
      detail.address !== activeEntry.address ||
      detail.received !== activeEntry.received);
  const origin = profiles.find(
    (p) => p.id === detail?.sourceId && p.scope === selected.scope && !p.draft,
  );
  useTrialAccess(detail?.sourceId ?? id, invalidate);
  const history = useHistoryRead(
    useCallback(() => api.history(id), [api, id]),
    shouldLoad,
    generation,
    refresh,
  );
  const reload = useCallback(() => {
    setAuthorized(true);
    setRefresh((value) => value + 1);
  }, []);
  useEffect(() => {
    function refreshOnFocus() {
      if (document.hidden) return;
      invalidate();
      reload();
    }
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshOnFocus);
    return () => {
      window.removeEventListener('focus', refreshOnFocus);
      document.removeEventListener('visibilitychange', refreshOnFocus);
    };
  }, [invalidate, reload]);
  const currentPreview =
    preview?.request.profileRevision === destination?.revision
      ? preview
      : undefined;
  useLayoutEffect(() => {
    if (currentPreview && !currentPreview.request.attachmentIds)
      previewHeading.current?.focus({ preventScroll: true });
  }, [currentPreview]);
  useLayoutEffect(() => {
    if (busy || !returnPreviewFocus.current) return;
    returnPreviewFocus.current = false;
    previewOpener.current?.focus({ preventScroll: true });
  }, [busy, currentPreview]);
  function closePreview() {
    returnPreviewFocus.current = true;
    invalidatePreview();
  }
  async function perform<T>(
    task: () => Promise<T>,
    commit?: (value: T) => void,
    onFailure?: (error: unknown) => void,
  ) {
    const ticket = ++operation.current;
    const version = generation.current;
    const active = () =>
      ticket === operation.current && version === generation.current;
    setBusy(true);
    setFailed(false);
    try {
      const result = await task();
      if (active()) commit?.(result);
    } catch (error) {
      if (active()) {
        setFailed(true);
        onFailure?.(error);
      }
    } finally {
      if (active()) setBusy(false);
    }
  }
  function changed() {
    setOpenEntry(undefined);
    closePreview();
    setRemove('');
    reload();
  }
  function download(data: RecordView[]) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    );
    link.download = 'profile-' + id + '.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  function inspectFiles(request: AttachmentRequest) {
    void perform(
      () => api.inspect(request),
      (data) => setPreview({ request, ...data }),
      closePreview,
    );
  }
  function readError(
    failed: boolean | undefined,
    retry: () => void,
    description: string,
  ) {
    if (!failed) return null;
    return (
      <div
        data-office-cluster='toolbar'
        className='flex min-w-0 flex-wrap items-center gap-2'
      >
        <p role='alert'>
          {description} · {officeText('loadError')}
        </p>
        <Button
          type='button'
          variant='outline'
          className={touchButton}
          onClick={retry}
        >
          {labels('refresh')}
        </Button>
      </div>
    );
  }
  function inspect(row: MailRow, mode: 'copy' | 'share') {
    if (!destination) return;
    inspectFiles({
      sourceId: id,
      sourceRevision: selected.revision,
      profileId: target,
      profileRevision: destination.revision,
      messageId: row.id,
      revision: row.revision,
      ...(api.attachment ? { account: row.account } : {}),
      mode,
    });
  }
  if (!authorized) return readError(true, reload, officeText('history'));

  return (
    <div
      data-office-cluster='panel'
      aria-busy={busy}
      className='grid min-w-0 gap-4'
    >
      <Collapsible>
        <CollapsibleTrigger
          render={
            <Button type='button' variant='outline' className={touchButton} />
          }
        >
          {officeText('records')}
        </CollapsibleTrigger>
        <CollapsibleContent className='grid min-w-0 gap-2 pt-2'>
          <Input
            aria-label={officeText('catalogSearch')}
            className='min-h-(--office-touch-target)'
            value={search}
            readOnly={busy}
            onChange={(event) => {
              setCustomerId('');
              setSearch(event.target.value);
            }}
          />
          {readError(records.failed, records.retry, officeText('records'))}
          {records.data?.map((row) => {
            const expanded = row.kind === 'companies' && customerId === row.id;
            const detail = customer.data?.find(
              (item) => item.id === row.id && item.kind === row.kind,
            );
            return (
              <div
                key={JSON.stringify([row.kind, row.id])}
                className='min-w-0 wrap-anywhere'
              >
                <p>
                  {officeText(row.kind)} · {row.name} · {row.id.slice(0, 8)}{' '}
                  {row.email} {row.dueAt}
                </p>
                {row.kind === 'companies' && (
                  <Button
                    type='button'
                    variant='link'
                    className={touchButton}
                    aria-expanded={expanded}
                    aria-controls={expanded ? rulesId : undefined}
                    onClick={() => setCustomerId(expanded ? '' : row.id)}
                  >
                    {officeText('companyRules')}
                  </Button>
                )}
                {expanded && (
                  <div id={rulesId}>
                    {readError(
                      customer.failed ||
                        (customer.data !== undefined && !detail),
                      customer.retry,
                      officeText('companyRules'),
                    )}
                    {detail?.rules?.map((rule) => (
                      <p key={rule.id}>
                        {rule.key} · {rule.value}
                      </p>
                    ))}
                    {detail?.rules?.length === 0 && '—'}
                  </div>
                )}
              </div>
            );
          })}
          <Button
            type='button'
            className={touchButton}
            variant='outline'
            disabled={busy || !records.data}
            onClick={() =>
              void perform(() => api.records(id, search, true), download)
            }
          >
            {officeText('exportSelection')}
          </Button>
        </CollapsibleContent>
      </Collapsible>
      {readError(archive.failed, archive.retry, fileText.files)}
      {archive.data && (archive.data.length > 5 || archiveFilter) && (
        <div className='grid min-w-0 gap-1'>
          <Input
            type='search'
            aria-label={officeText('archiveSearch')}
            placeholder={officeText('archiveSearch')}
            readOnly={busy}
            value={archiveFilter}
            onChange={(event) => {
              setArchiveFilter(event.target.value);
              setOpenEntry(undefined);
              setRemove('');
              setEntryLimit(20);
            }}
          />
          <p role='status' className='text-xs text-muted-foreground'>
            {officeText('archiveResults')} · {matches?.length ?? 0} /{' '}
            {archive.data.length}
          </p>
        </div>
      )}
      <div ref={archiveList} className='grid min-w-0 gap-2 empty:hidden'>
        {matches?.slice(0, entryLimit).map((summary) => {
          const e = detail?.id === summary.id && !mismatch ? detail : undefined;
          return (
            <Collapsible
              open={activeEntry === summary}
              onOpenChange={(value) => {
                setOpenEntry(
                  value
                    ? { id: summary.id, version: summary.version }
                    : undefined,
                );
                setRemove('');
              }}
              key={summary.id}
              className='rounded-lg border p-3 wrap-anywhere'
            >
              <CollapsibleTrigger
                render={
                  <Button
                    type='button'
                    variant='ghost'
                    disabled={busy}
                    className={touchButton + ' text-left'}
                  />
                }
              >
                {officeText(
                  summary.mode === 'share' ? 'shareText' : 'copyText',
                )}{' '}
                · {summary.subject}
              </CollapsibleTrigger>
              <CollapsibleContent className='grid min-w-0 gap-2 pt-2'>
                {opened.failed || mismatch ? (
                  readError(
                    true,
                    () => {
                      setOpenEntry(undefined);
                      setRemove('');
                      archive.retry();
                    },
                    fileText.files,
                  )
                ) : !e ? (
                  <p role='status'>{officeText('archiveLoading')}</p>
                ) : (
                  <>
                    {origin && (
                      <p className='text-sm text-muted-foreground'>
                        {officeText('archiveOriginal')} · {origin.name}
                      </p>
                    )}
                    <p>
                      {e.address} ·{' '}
                      <time dateTime={e.received}>{received(e.received)}</time>
                    </p>
                    <p className='whitespace-pre-wrap'>{e.body}</p>
                    {api.attachment &&
                      e.attachments?.map((file) => (
                        <div key={file.id} data-office-cluster='panel'>
                          <Button
                            type='button'
                            variant='link'
                            aria-label={fileText.download + ' · ' + file.name}
                            disabled={busy}
                            className={touchButton}
                            onClick={() => {
                              const read = api.attachment;
                              if (read)
                                void perform(
                                  () => read(id, e.id, file.id),
                                  downloadArchiveAttachment,
                                  (error) => {
                                    if (accessFailure(error)) archive.retry();
                                  },
                                );
                            }}
                          >
                            <span className='truncate' title={file.name}>
                              {file.name}
                            </span>
                          </Button>
                          {e.mode === 'copy' && file.pdfPreview === 'limit' && (
                            <p className='text-sm text-muted-foreground'>
                              {fileText.tooLarge}
                            </p>
                          )}
                          {e.mode === 'copy' &&
                            file.pdfPreview === 'ready' &&
                            api.previewPdf &&
                            /\.pdf$/iu.test(file.name) && (
                              <PdfReview
                                key={id + e.id + file.id}
                                name={file.name}
                                read={() => api.previewPdf!(id, e.id, file.id)}
                              />
                            )}
                        </div>
                      ))}
                    <Button
                      type='button'
                      className={touchButton}
                      disabled={busy}
                      variant='outline'
                      onClick={() =>
                        remove === e.id
                          ? void perform(
                              () => api.remove(id, e.id, e.version),
                              changed,
                              () => {
                                setRemove('');
                                setOpenEntry(undefined);
                                archive.retry();
                              },
                            )
                          : setRemove(e.id)
                      }
                    >
                      {e.mode === 'share'
                        ? fileText[remove === e.id ? 'confirmRevoke' : 'revoke']
                        : officeText(
                            remove === e.id ? 'confirmRemoval' : 'removeText',
                          )}
                    </Button>
                  </>
                )}
              </CollapsibleContent>
            </Collapsible>
          );
        })}
      </div>
      {matches && matches.length > entryLimit && (
        <Button
          type='button'
          className={touchButton}
          variant='outline'
          onClick={() => {
            addedEntry.current = entryLimit;
            setEntryLimit((n) => n + 20);
          }}
        >
          {officeText('archiveMore')}
        </Button>
      )}
      <TransferSelect
        label={officeText('historyTarget')}
        options={targetOptions}
        value={destination?.id ?? ''}
        onChange={(v) => {
          setTarget(v);
          invalidatePreview();
        }}
        placeholder={officeText('historyTarget')}
      />
      {readError(history.failed, history.retry, officeText('history'))}
      {history.data?.map((r) => (
        <div
          key={JSON.stringify([r.account, r.id, r.revision])}
          className='grid min-w-0 gap-2 rounded-lg border p-3 wrap-anywhere'
        >
          <strong>{r.subject}</strong>
          <p>
            {r.address} ·{' '}
            <time dateTime={r.received}>{received(r.received)}</time>
          </p>
          {r.roleId && (
            <p>{selected.labels.find((l) => l.id === r.roleId)?.name}</p>
          )}
          {r.operationId && (
            <div className='flex flex-wrap gap-2'>
              {r.hasRule && (
                <Button
                  type='button'
                  className={touchButton}
                  variant='outline'
                  disabled={busy}
                  onClick={() =>
                    remove === 'rule' + r.operationId
                      ? void perform(
                          () => api.revokeRule(r.operationId!),
                          changed,
                        )
                      : setRemove('rule' + r.operationId)
                  }
                >
                  {officeText(
                    remove === 'rule' + r.operationId
                      ? 'confirmUndo'
                      : 'revokeRule',
                  )}
                </Button>
              )}
              <Button
                type='button'
                className={touchButton}
                variant='outline'
                disabled={busy}
                onClick={() =>
                  remove === r.operationId
                    ? void perform(
                        () => api.undo(r.operationId!, 'history'),
                        changed,
                      )
                    : setRemove(r.operationId!)
                }
              >
                {remove === r.operationId
                  ? officeText('confirmUndo')
                  : officeText('undoGroup') + ' ' + r.groupSize}
              </Button>
            </div>
          )}
          {destination && r.operationId && (
            <div className='flex flex-wrap gap-2'>
              {(['copy', 'share'] as const).map((mode) => (
                <Button
                  type='button'
                  className={touchButton}
                  variant='outline'
                  key={mode}
                  disabled={busy}
                  onClick={(event) => {
                    previewOpener.current = event.currentTarget;
                    inspect(r, mode);
                  }}
                >
                  {officeText(mode === 'copy' ? 'copyText' : 'shareText')}
                </Button>
              ))}
            </div>
          )}
          {currentPreview &&
            destination &&
            currentPreview.request.messageId === r.id &&
            currentPreview.request.revision === r.revision &&
            (!api.attachment ||
              currentPreview.request.account === r.account) && (
              <div
                className='grid min-w-0 gap-2'
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !busy) {
                    event.stopPropagation();
                    closePreview();
                  }
                }}
              >
                <strong ref={previewHeading} tabIndex={-1}>
                  {destination.name} ·{' '}
                  {officeText(
                    currentPreview.request.mode === 'copy'
                      ? 'copyText'
                      : 'shareText',
                  )}
                </strong>
                <p>{officeText('historyEffect')}</p>
                {Boolean(currentPreview.attachments?.length) && (
                  <fieldset className='grid min-w-0 gap-2'>
                    <legend>{fileText.files}</legend>
                    <p>
                      {fileText[currentPreview.request.mode]}{' '}
                      {fileText.guidance}
                    </p>
                    {currentPreview.attachments?.map((file) => {
                      const ids = currentPreview.request.attachmentIds ?? [];
                      return (
                        <label
                          key={file.id}
                          className='flex items-center gap-2 py-1'
                        >
                          <Checkbox
                            disabled={busy}
                            checked={ids.includes(file.id)}
                            onCheckedChange={(checked) =>
                              inspectFiles({
                                ...currentPreview.request,
                                attachmentIds: checked
                                  ? [...ids, file.id]
                                  : ids.filter((id) => id !== file.id),
                              })
                            }
                          />
                          <span className='wrap-anywhere'>{file.name}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                )}
                <p className='max-h-60 overflow-auto whitespace-pre-wrap'>
                  {currentPreview.body}
                </p>
                <Button
                  type='button'
                  className={touchButton}
                  disabled={busy}
                  onClick={() =>
                    void perform(
                      () =>
                        api.transfer(
                          currentPreview.request,
                          currentPreview.token,
                        ),
                      changed,
                      closePreview,
                    )
                  }
                >
                  {currentPreview.request.attachmentIds?.length
                    ? fileText.confirm
                    : officeText('confirmText')}
                </Button>
                <Button
                  type='button'
                  className={touchButton}
                  variant='outline'
                  disabled={busy}
                  onClick={closePreview}
                >
                  {officeText('cancel')}
                </Button>
              </div>
            )}
        </div>
      ))}
      {failed && <p role='alert'>{officeText('loadError')}</p>}
    </div>
  );
}

function accessFailure(error: unknown) {
  return (
    error instanceof ApiClientError &&
    [401, 403, 404, 409].includes(error.status)
  );
}

function PdfReview({
  name,
  read,
}: {
  name: string;
  read: () => ReturnType<NonNullable<AttachmentArchiveClient['previewPdf']>>;
}) {
  const { locale } = useLocale();
  const copy = archiveAttachmentText(locale);
  const [sheets, setSheets] =
    useState<Awaited<ReturnType<typeof read>>['sheets']>();
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  async function review() {
    setBusy(true);
    setUnavailable(false);
    try {
      setSheets((await read()).sheets);
    } catch {
      setUnavailable(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        type='button'
        variant='outline'
        className={touchButton}
        aria-label={(sheets ? copy.close : copy.previewPdf) + ' · ' + name}
        aria-expanded={!!sheets}
        disabled={busy}
        onClick={() => (sheets ? setSheets(undefined) : void review())}
      >
        {sheets ? copy.close : copy.previewPdf}
        {busy ? ' …' : ''}
      </Button>
      {unavailable && (
        <p data-office-cluster='error' role='alert'>
          {copy.unavailable}
        </p>
      )}
      {sheets && (
        <section
          aria-label={name}
          data-office-cluster='panel'
          className='max-h-80 overflow-auto rounded-lg border p-3'
        >
          <p role='status'>{sheets.length ? copy.notice : copy.empty}</p>
          {sheets.map((sheet) => (
            <div data-office-cluster='panel' key={sheet.page}>
              <strong>
                {copy.page} {sheet.page}
                {sheet.method === 'ocr' ? ' · OCR' : ''}
              </strong>
              <p dir='auto' className='whitespace-pre-wrap wrap-anywhere'>
                {sheet.text || copy.empty}
              </p>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
