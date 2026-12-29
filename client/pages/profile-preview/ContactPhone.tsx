import { Phone, Check, Search as SearchIcon } from 'lucide-react';
import { Card, CardContent } from '#components/ui/card';
import { createUuid } from '@nocobase/app-client';
import { useLocale } from '@nocobase/i18n/client';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#components/ui/alert-dialog';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import type { ContactPhoneClient, Profile } from '../../c-contract.js';
import { contactPhoneText } from '../../locales/contact-phone.js';
import { useTrialAccess } from '../settings/office-trial-access.js';

type Props = { api: ContactPhoneClient; profile: Profile; contactId?: string };
type Results = Awaited<ReturnType<ContactPhoneClient['findPhone']>>;
type Candidate = Results['rows'][number];
type Details = Awaited<ReturnType<ContactPhoneClient['reviewPhone']>>;
type Preview = { current: string; next: string; value: string; proof: string };
type Search = { operation: string; search: string; page: number };
type Pending = 'search' | 'details' | 'review' | 'save';
type Copy = ReturnType<typeof contactPhoneText>['label'];
const pageSize = 20;

function validPhone(value: string) {
  const digits = value.replace(/\D/gu, '').length;
  return (
    value.length >= 5 &&
    value.length <= 40 &&
    digits >= 5 &&
    digits <= 15 &&
    /^\+?[0-9 ().-]+$/u.test(value)
  );
}

function errorStatus(error: unknown) {
  return typeof error === 'object' && error && 'status' in error
    ? error.status
    : undefined;
}

export function ContactPhone({ api, profile, contactId }: Props) {
  const [binding, setBinding] = useState({ api, generation: 0 });
  if (binding.api !== api)
    setBinding({ api, generation: binding.generation + 1 });
  return (
    <PhoneEditor
      data-office-cluster='panel'
      key={JSON.stringify([
        profile.id,
        profile.revision,
        profile.scope,
        contactId,
        binding.generation,
      ])}
      api={api}
      profile={profile}
      contactId={contactId}
    />
  );
}

function PhoneEditor({ api, profile, contactId }: Props) {
  const { locale } = useLocale();
  const copy = contactPhoneText(locale);
  const t = copy.label;
  const title = useId();
  const searchId = useId();
  const inputId = useId();
  const hintId = useId();
  const [search, setSearch] = useState('');
  const [result, setResult] = useState<Search & Results>();
  const [selected, setSelected] = useState<{
    row: Candidate;
    operation: string;
    details?: Details;
  }>();
  const [value, setValue] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [receipt, setReceipt] = useState<string>();
  const [notice, setNotice] = useState<
    'conflict' | 'denied' | 'failed' | 'unchanged'
  >();
  const [pending, setPending] = useState<Pending>();
  const [confirming, setConfirming] = useState(false);
  const latest = useRef(0);
  const saveLock = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const confirmOpener = useRef<HTMLButtonElement>(null);
  const numberField = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const resultList = useRef<HTMLDivElement>(null);
  const receiptMessage = useRef<HTMLParagraphElement>(null);
  const pendingFocus = useRef<{
    target: 'number' | 'review' | 'results' | 'receipt';
    origin: Element | null;
  }>(null);
  useLayoutEffect(
    () => () => {
      latest.current += 1;
    },
    [],
  );
  const context = { profileId: profile.id, profileRevision: profile.revision };
  const direct = contactId !== undefined;
  const saving = pending === 'save';
  const entered = value.trim();
  const pages = Math.ceil((result?.total ?? 0) / pageSize);
  const details = selected?.details;

  useLayoutEffect(() => {
    const request = pendingFocus.current;
    if (!request) return;
    const target = {
      number: numberField.current,
      review: reviewHeading.current,
      results: resultList.current,
      receipt: receiptMessage.current,
    }[request.target];
    if (!target) return;
    pendingFocus.current = null;
    const { activeElement, body } = target.ownerDocument;
    if (activeElement !== body && activeElement !== request.origin) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });

  function moveFocus(
    target: NonNullable<typeof pendingFocus.current>['target'],
    origin: Element | null,
  ) {
    pendingFocus.current = { target, origin };
  }

  const clearSelection = useCallback(() => {
    setSelected(undefined);
    setValue('');
    setPreview(undefined);
    setConfirming(false);
  }, [setSelected, setValue, setPreview, setConfirming]);

  const editSearch = useCallback(
    (next: string) => {
      latest.current += 1;
      pendingFocus.current = null;
      setSearch(next);
      setResult(undefined);
      setPending(undefined);
      setReceipt(undefined);
      setNotice(undefined);
      clearSelection();
    },
    [clearSelection, setNotice, setPending, setReceipt, setResult, setSearch],
  );
  const invalidate = useCallback(() => editSearch(''), [editSearch]);
  useTrialAccess(profile.id, invalidate);

  async function perform<Result>(
    kind: Pending,
    run: (current: () => boolean) => Promise<Result>,
    receive: (result: Result) => void,
  ) {
    const request = ++latest.current;
    setPending(kind);
    setNotice(undefined);
    try {
      const response = await run(() => request === latest.current);
      if (request === latest.current) receive(response);
    } catch (error) {
      if (request !== latest.current) return;
      const status = errorStatus(error);
      if (status === 401 || status === 403 || status === 404) {
        editSearch('');
        setNotice('denied');
      } else if (status === 409) {
        setSelected(
          (previous) => previous && { ...previous, details: undefined },
        );
        setPreview(undefined);
        setConfirming(false);
        setNotice('conflict');
      } else {
        setNotice('failed');
      }
    } finally {
      if (request === latest.current) setPending(undefined);
    }
  }

  function find(query: Search) {
    const origin = document.activeElement;
    setResult(undefined);
    setReceipt(undefined);
    clearSelection();
    void perform(
      'search',
      () => api.findPhone({ ...context, ...query }),
      (found) => {
        moveFocus('results', origin);
        setResult({ ...query, ...found });
      },
    );
  }

  function choose(row: Candidate, operation: string, refresh = false) {
    if (saveLock.current) return;
    const origin = document.activeElement;
    setSelected({ row, operation });
    setPreview(undefined);
    setConfirming(false);
    if (!refresh) setValue('');
    void perform(
      'details',
      () => api.reviewPhone({ ...context, ref: row.ref, operation }),
      (details) => {
        moveFocus('number', origin);
        setSelected({ row, operation, details });
      },
    );
  }

  function loadContact(id: string) {
    if (saveLock.current) return;
    const operation = createUuid();
    setSelected(undefined);
    setPreview(undefined);
    setConfirming(false);
    void perform(
      'details',
      async (current) => {
        const found = await api.findPhone({
          ...context,
          contactId: id,
          operation,
        });
        if (!current()) return undefined;
        const [row] = found.rows;
        if (!row?.ref || found.rows.length !== 1 || found.total !== 1)
          throw Object.assign(Error(), { status: 403 });
        const details = await api.reviewPhone({
          ...context,
          ref: row.ref,
          operation,
        });
        return { row, operation, details };
      },
      setSelected,
    );
  }

  const openBoundContact = useEffectEvent(loadContact);
  useEffect(() => {
    if (contactId !== undefined) openBoundContact(contactId);
  }, [contactId]);

  function prepare() {
    if (!selected || !details || !validPhone(entered) || pending) return;
    const { row, operation } = selected;
    const origin = document.activeElement;
    setPreview(undefined);
    void perform(
      'review',
      () =>
        api.reviewPhone({
          ...context,
          operation,
          ref: row.ref,
          value: entered,
        }),
      (checked) => {
        setSelected({ row, operation, details: checked });
        if (checked.next && !checked.proof) {
          setNotice('unchanged');
        } else if (checked.next && checked.proof) {
          moveFocus('review', origin);
          setPreview({
            current: checked.current,
            next: checked.next,
            proof: checked.proof,
            value: entered,
          });
        } else {
          setNotice('failed');
        }
      },
    );
  }

  async function save() {
    if (!confirming || !selected || !preview || saveLock.current) return;
    saveLock.current = true;
    try {
      await perform(
        'save',
        async () => {
          const saved = await api.savePhone({
            ...context,
            operation: selected.operation,
            ref: selected.row.ref,
            value: preview.value,
            proof: preview.proof,
          });
          if (!saved?.id) throw Error();
          return saved.id;
        },
        (id) => {
          moveFocus('receipt', document.activeElement);
          setReceipt(id);
          setResult(undefined);
          setSearch('');
          clearSelection();
        },
      );
    } finally {
      saveLock.current = false;
    }
  }

  return (
    <section
      aria-labelledby={title}
      className='office-phone-work @container min-w-0 wrap-anywhere'
      data-office-cluster='panel'
    >
      <Card>
        <CardContent className='office-phone-work-content grid min-w-0 gap-4'>
          <header className='office-phone-work-heading flex items-start gap-3'>
            <span className='grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary'>
              <Phone className='size-5' aria-hidden='true' />
            </span>
            <div>
              <h2 className='text-base font-semibold' id={title}>
                {t(direct ? 'directTitle' : 'title')}
              </h2>
              {!direct && (
                <p className='text-sm text-muted-foreground'>{t('hint')}</p>
              )}
            </div>
          </header>
          <div
            className={
              !direct && selected && details
                ? 'grid min-w-0 items-start gap-4 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'
                : 'grid min-w-0 max-w-xl'
            }
          >
            <div className='grid min-w-0 gap-3'>
              {!direct && (
                <form
                  className='office-phone-search grid min-w-0 items-end gap-2'
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (search.trim() && !saveLock.current)
                      find({
                        search: search.trim(),
                        page: 1,
                        operation: createUuid(),
                      });
                  }}
                >
                  <div className='grid min-w-0 gap-2'>
                    <Label htmlFor={searchId}>{t('nameSearch')}</Label>
                    <Input
                      id={searchId}
                      className='min-h-(--office-touch-target)'
                      value={search}
                      disabled={saving}
                      maxLength={140}
                      onChange={(event) => editSearch(event.target.value)}
                    />
                  </div>
                  <Button
                    className='min-h-(--office-touch-target)'
                    type='submit'
                    disabled={!search.trim() || saving}
                  >
                    <SearchIcon
                      aria-hidden='true'
                      className='hidden @md:block'
                    />
                    {t('search')}
                  </Button>
                </form>
              )}
              {receipt && (
                <p role='status' ref={receiptMessage} tabIndex={-1}>
                  {t('saved')} · {t('receipt')} {receipt}
                </p>
              )}
              {notice && !confirming && (
                <p role={notice === 'unchanged' ? 'status' : 'alert'}>
                  {t(notice)}
                </p>
              )}
              {pending && !confirming && <p role='status'>{t('loading')}</p>}
              {result && (
                <div
                  ref={resultList}
                  tabIndex={-1}
                  role='group'
                  aria-label={t('results')}
                  className='grid min-w-0 gap-2'
                >
                  {result.rows.length ? (
                    <ul
                      aria-label={t('results')}
                      className='grid min-w-0 gap-2'
                    >
                      {result.rows.map((row) => (
                        <li className='min-w-0' key={row.ref}>
                          <Button
                            type='button'
                            variant={
                              selected?.row.ref === row.ref
                                ? 'secondary'
                                : 'outline'
                            }
                            aria-pressed={selected?.row.ref === row.ref}
                            disabled={saving}
                            className='h-auto min-h-(--office-touch-target) w-full min-w-0 justify-start whitespace-normal text-start wrap-anywhere aria-pressed:border-primary aria-pressed:bg-primary/10'
                            onClick={() => choose(row, result.operation)}
                          >
                            {selected?.row.ref === row.ref && (
                              <Check
                                aria-hidden='true'
                                className='size-4 shrink-0 text-primary'
                              />
                            )}
                            <span className='min-w-0'>
                              <strong className='block font-semibold'>
                                {row.name}
                              </strong>
                              <span className='text-xs font-normal text-muted-foreground'>
                                {row.company || t('noCompany')} ·{' '}
                                {t('reference')} …{row.ref.slice(-6)}
                              </span>
                            </span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p role='status'>{t('emptySearch')}</p>
                  )}
                  {pages > 0 && (
                    <p className='text-xs text-muted-foreground'>
                      {copy.page(result.page, pages, result.total)}
                    </p>
                  )}
                  {pages > 1 && (
                    <div className='flex min-w-0 flex-wrap gap-2'>
                      <Button
                        type='button'
                        variant='outline'
                        disabled={result.page === 1 || saving}
                        onClick={() =>
                          find({
                            search: result.search,
                            operation: result.operation,
                            page: result.page - 1,
                          })
                        }
                      >
                        {t('previous')}
                      </Button>
                      <Button
                        type='button'
                        variant='outline'
                        disabled={result.page >= pages || saving}
                        onClick={() =>
                          find({
                            search: result.search,
                            operation: result.operation,
                            page: result.page + 1,
                          })
                        }
                      >
                        {t('nextPage')}
                      </Button>
                    </div>
                  )}
                </div>
              )}
              {!direct && selected && !details && !pending && (
                <Button
                  type='button'
                  variant='outline'
                  className='h-auto min-h-(--office-touch-target) justify-self-start whitespace-normal'
                  onClick={() => choose(selected.row, selected.operation, true)}
                >
                  {t('reload')}
                </Button>
              )}
              {contactId !== undefined &&
                !pending &&
                !confirming &&
                !details &&
                !receipt &&
                notice !== 'denied' && (
                  <Button
                    type='button'
                    variant='outline'
                    className='h-auto min-h-(--office-touch-target) justify-self-start whitespace-normal'
                    onClick={() => loadContact(contactId)}
                  >
                    {t('reload')}
                  </Button>
                )}
            </div>
            {selected && details && (
              <div className='office-phone-detail grid min-w-0 gap-3 rounded-xl border bg-muted/40 p-4'>
                <PhoneTarget
                  data-office-cluster='panel'
                  details={details}
                  reference={contactId ?? selected.row.ref}
                  t={t}
                />
                {!preview ? (
                  <>
                    <p className='text-sm text-muted-foreground'>
                      {t('compareCurrent')}
                    </p>
                    <form
                      className='grid min-w-0 gap-2'
                      onSubmit={(event) => {
                        event.preventDefault();
                        prepare();
                      }}
                    >
                      <Label htmlFor={inputId}>{t('newNumber')}</Label>
                      <Input
                        type='tel'
                        ref={numberField}
                        className='min-h-(--office-touch-target) scroll-mt-24 scroll-mb-28 bg-card'
                        id={inputId}
                        value={value}
                        maxLength={40}
                        aria-describedby={hintId}
                        aria-invalid={!!entered && !validPhone(entered)}
                        onChange={(event) => {
                          if (pending === 'review') {
                            latest.current += 1;
                            setPending(undefined);
                          }
                          setValue(event.target.value);
                          setNotice(undefined);
                        }}
                      />
                      <p id={hintId} className='text-sm text-muted-foreground'>
                        {t('format')}
                      </p>
                      <Button
                        type='submit'
                        disabled={!validPhone(entered) || !!pending}
                        className='h-auto min-h-(--office-touch-target) justify-self-start whitespace-normal'
                      >
                        {t('preview')}
                      </Button>
                    </form>
                  </>
                ) : (
                  <>
                    <h3
                      className='font-semibold'
                      ref={reviewHeading}
                      tabIndex={-1}
                    >
                      {t('reviewTitle')}
                    </h3>
                    <dl>
                      <dt>{t('newNumber')}</dt>
                      <dd>{preview.next}</dd>
                    </dl>
                    <div className='flex min-w-0 flex-wrap gap-2'>
                      <Button
                        type='button'
                        variant='outline'
                        onClick={(event) => {
                          moveFocus('number', event.currentTarget);
                          setPreview(undefined);
                        }}
                      >
                        {t('edit')}
                      </Button>
                      <Button
                        type='button'
                        ref={confirmOpener}
                        onClick={() => {
                          setNotice(undefined);
                          setConfirming(true);
                        }}
                      >
                        {t('confirmTitle')}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
      {selected && details && preview && (
        <AlertDialog
          open={confirming}
          onOpenChange={(open) => {
            if (!open && !saveLock.current) {
              setConfirming(false);
              setNotice(undefined);
            }
          }}
        >
          <AlertDialogContent
            className='office-phone-confirm wrap-anywhere'
            data-office-cluster='dialog'
            initialFocus={cancel}
            finalFocus={confirmOpener}
          >
            <AlertDialogHeader className='office-contact-dialog-heading'>
              <AlertDialogTitle>{t('confirmTitle')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t('confirmHint')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className='office-contact-dialog-reading'>
              <PhoneTarget
                data-office-cluster='panel'
                details={{ ...details, current: preview.current }}
                reference={contactId ?? selected.row.ref}
                t={t}
              />
              <dl>
                <dt>{t('newNumber')}</dt>
                <dd>{preview.next}</dd>
              </dl>
              {notice && <p role='alert'>{t(notice)}</p>}
              {saving && <p role='status'>{t('saving')}</p>}
            </div>
            <AlertDialogFooter className='office-contact-dialog-actions'>
              <AlertDialogCancel ref={cancel} disabled={saving}>
                {t('cancel')}
              </AlertDialogCancel>
              <Button
                type='button'
                onClick={() => void save()}
                disabled={saving}
              >
                {t('confirm')}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </section>
  );
}

function PhoneTarget({
  details,
  reference,
  t,
}: {
  details: Details;
  reference: string;
  t: Copy;
}) {
  return (
    <dl className='office-phone-target grid min-w-0 gap-3 text-sm font-medium'>
      <div>
        <dt className='text-xs font-medium text-muted-foreground'>
          {t('target')}
        </dt>
        <dd>
          {details.name} · {t('reference')} …{reference.slice(-6)}
        </dd>
      </div>
      <div>
        <dt className='text-xs font-medium text-muted-foreground'>
          {t('company')}
        </dt>
        <dd>{details.company || t('noCompany')}</dd>
      </div>
      <div>
        <dt className='text-xs font-medium text-muted-foreground'>
          {t('field')}
        </dt>
        <dd>{t('phone')}</dd>
      </div>
      <div>
        <dt className='text-xs font-medium text-muted-foreground'>
          {t('current')}
        </dt>
        <dd>{details.current || t('noPhone')}</dd>
      </div>
    </dl>
  );
}
