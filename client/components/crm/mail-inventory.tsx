import {
  useAuthorizationRevision,
  useCan,
} from '@nocobase/app-plugin-authorization/client';
import { useLocale } from '@nocobase/i18n/client';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { ChevronDown } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Dialog, DialogClose, DialogTrigger } from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { MailChoiceDialog, mailChoiceTrigger } from './mail-choice-dialog.js';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { mailInventoryText } from '../../locales/crm/mail-inventory.js';
import { useCrmApi, useLiveSessionUserId } from './api.js';
import { useMailboxSessionKey } from './mail-session-client.js';

const path = 'officeMail/historyInventory';
const permission = {
  resource: { type: 'page', id: 'mail.workspace' },
  action: 'access',
} as const;
const sourceValue = z.strictObject({
  accountId: z.string().min(1),
  address: z.string().min(1),
  folderId: z.string().min(1),
  folder: z.string().min(1),
  direction: z.enum(['inbound', 'sent']),
  binding: z.string().min(1),
});
type Source = z.infer<typeof sourceValue>;
const sourceKey = ({ accountId, folderId, direction }: Source) =>
  JSON.stringify([accountId, folderId, direction]);
const sourceList = z.strictObject({
  sources: z
    .array(sourceValue)
    .refine(
      (sources) => new Set(sources.map(sourceKey)).size === sources.length,
    ),
});
const count = z.int().nonnegative();
const inventory = z
  .strictObject({
    count,
    overlaps: count,
    bytes: count.nullable(),
    unknownDate: count,
    coverage: z.literal('unverified'),
  })
  .refine((result) => result.overlaps <= result.count);
type Inventory = z.infer<typeof inventory>;

function yearOf(value: string) {
  const year = Number(value);
  return /^\d{4}$/u.test(value) && year >= 1900 && year <= 2100
    ? year
    : undefined;
}

export function MailInventory() {
  const owner = useLiveSessionUserId();
  const session = useMailboxSessionKey();
  const revision = useAuthorizationRevision();
  const { can, isPending, error } = useCan(permission);
  return owner && session && can && !isPending && !error ? (
    <InventoryEntry
      data-office-cluster='dialog'
      key={JSON.stringify([owner, session, revision])}
      owner={owner}
    />
  ) : null;
}

function InventoryEntry({ owner }: { owner: string }) {
  const [open, setOpen] = useState(false);
  const { locale } = useLocale();
  const t = mailInventoryText(locale);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            type='button'
            variant='outline'
            className='h-auto min-h-(--office-touch-target) max-w-full whitespace-normal'
          />
        }
      >
        {t('title')}
      </DialogTrigger>
      {open && (
        <InventoryForm
          data-office-cluster='dialog'
          owner={owner}
          locale={locale}
        />
      )}
    </Dialog>
  );
}

function InventoryForm({ owner, locale }: { owner: string; locale: string }) {
  const api = useCrmApi();
  const t = mailInventoryText(locale);
  const id = useId();
  const [sources, setSources] = useState<Source[]>();
  const [selection, setSelection] = useState('');
  const [enteredYear, setEnteredYear] = useState('');
  const [approved, setApproved] = useState(false);
  const [result, setResult] = useState<Inventory>();
  const [busy, setBusy] = useState<'sources' | 'inventory'>();
  const [error, setError] = useState<'failed' | 'stale'>();
  const active = useRef<AbortController | null>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (result) resultHeading.current?.focus();
  }, [result]);
  const sourceInput = useRef<HTMLButtonElement>(null);
  const retrySources = useRef<HTMLButtonElement>(null);
  const sourceRequested = useRef(false);
  useLayoutEffect(() => () => active.current?.abort(), []);
  useLayoutEffect(() => {
    if (!sourceRequested.current || busy) return;
    if (sources?.length) sourceInput.current?.focus();
    else retrySources.current?.focus();
    sourceRequested.current = false;
  }, [busy, sources]);
  const selected = sources?.find((source) => sourceKey(source) === selection);
  const year = yearOf(enteredYear);
  const number = new Intl.NumberFormat(locale);
  const bytes = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'byte',
    unitDisplay: 'short',
  });

  function clearReview() {
    active.current?.abort();
    active.current = null;
    setBusy(undefined);
    setError(undefined);
    setResult(undefined);
    setApproved(false);
  }

  async function request<T extends z.ZodType>(
    kind: 'sources' | 'inventory',
    input: object,
    validator: T,
    receive: (result: z.output<T>) => void,
  ) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(kind);
    setError(undefined);
    try {
      const { data } = await api<{ data: unknown }>(
        path,
        'POST',
        { ...input, action: kind, expectedUserId: owner },
        undefined,
        controller.signal,
      );
      if (!controller.signal.aborted) receive(validator.parse(data));
    } catch (reason) {
      if (controller.signal.aborted) return;
      const status =
        typeof reason === 'object' && reason && 'status' in reason
          ? reason.status
          : undefined;
      const stale =
        status === 401 || status === 403 || status === 404 || status === 409;
      if (stale) {
        setSources(undefined);
        setSelection('');
        setEnteredYear('');
      }
      setResult(undefined);
      setError(stale ? 'stale' : 'failed');
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(undefined);
      }
    }
  }

  function loadSources() {
    if (active.current) return;
    clearReview();
    setSources(undefined);
    setSelection('');
    setEnteredYear('');
    sourceRequested.current = true;
    void request('sources', {}, sourceList, ({ sources }) =>
      setSources(sources),
    );
  }

  function inspect() {
    if (!selected || year === undefined || !approved || active.current) return;
    setResult(undefined);
    setApproved(false);
    const { binding, accountId, folderId, direction } = selected;
    void request(
      'inventory',
      {
        binding,
        accountId,
        folderId,
        direction,
        year,
        purpose: 'inventory',
        confirm: true,
      },
      inventory,
      setResult,
    );
  }

  return (
    <MailChoiceDialog
      title={t('title')}
      description={t('scope')}
      context={
        !result && <p className='text-muted-foreground'>{t('coverage')}</p>
      }
      actions={
        <>
          {!!sources?.length && (
            <Button
              type='button'
              variant='outline'
              disabled={!!busy}
              onClick={loadSources}
            >
              {t('refreshSources')}
            </Button>
          )}
          <DialogClose render={<Button type='button' variant='outline' />}>
            {t('cancel')}
          </DialogClose>
        </>
      }
    >
      {error && <p role='alert'>{t(error)}</p>}
      {busy && (
        <p role='status'>{t(busy === 'sources' ? 'loading' : 'checking')}</p>
      )}
      {!sources?.length ? (
        <>
          {sources && <p role='status'>{t('noSources')}</p>}
          <Button
            ref={retrySources}
            type='button'
            className='h-auto min-h-(--office-touch-target) w-full whitespace-normal sm:w-fit'
            disabled={!!busy}
            onClick={loadSources}
          >
            {t(sources ? 'refreshSources' : 'choose')}
          </Button>
        </>
      ) : (
        <div className='grid min-w-0 gap-3'>
          <div className='grid min-w-0 gap-1'>
            <OfficeSelect
              triggerClassName={mailChoiceTrigger}
              label={t('source')}
              placeholder={t('pick')}
              options={sources.map((source) => ({
                id: sourceKey(source),
                name: [source.address, source.folder, t(source.direction)].join(
                  ' · ',
                ),
              }))}
              triggerRef={sourceInput}
              id={`${id}-source`}

              value={selection}
              onChange={(next) => {
                clearReview();
                setSelection(next);
              }}
            />
          </div>
          <div className='grid min-w-0 gap-1'>
            <Label htmlFor={`${id}-year`}>{t('year')}</Label>
            <Input
              id={`${id}-year`}
              inputMode='numeric'
              aria-invalid={!!enteredYear && year === undefined}
              value={enteredYear}
              aria-describedby={`${id}-year-hint`}
              onChange={(event) => {
                clearReview();
                setEnteredYear(event.currentTarget.value);
              }}
            />
            <p id={`${id}-year-hint`} className='text-muted-foreground'>
              {t('yearHint')}
            </p>
          </div>
          <Collapsible>
            <CollapsibleTrigger className='group flex w-full min-h-(--office-touch-target) items-center justify-between gap-2 text-start font-medium'>
              {t('method')}
              <ChevronDown
                aria-hidden
                className='size-4 group-aria-expanded:rotate-180'
              />
            </CollapsibleTrigger>
            <CollapsibleContent keepMounted>
              <p
                id={`${id}-scope`}
                className='rounded-lg bg-muted/50 p-3 text-sm'
              >
                {t('details')}
              </p>
            </CollapsibleContent>
          </Collapsible>
          <div className='flex min-w-0 items-start gap-2'>
            <Checkbox
              id={`${id}-ack`}
              checked={approved}
              disabled={!selected || !year || !!busy}
              aria-describedby={`${id}-scope`}
              onCheckedChange={setApproved}
            />
            <Label htmlFor={`${id}-ack`} className='min-w-0 leading-snug'>
              {t('acknowledge')}
            </Label>
          </div>
          <Button
            type='button'
            className='h-auto min-h-(--office-touch-target) w-full whitespace-normal sm:w-fit'
            disabled={!selected || !year || !approved || !!busy}
            onClick={inspect}
          >
            {t('start')}
          </Button>
          {result && (
            <section
              aria-labelledby={`${id}-results`}
              className='grid min-w-0 gap-3 rounded-lg bg-muted/50 p-3'
            >
              <h3
                id={`${id}-results`}
                ref={resultHeading}
                tabIndex={-1}
                className='text-base font-semibold leading-snug'
              >
                {t('results')}
              </h3>
              <p role='status'>{t('coverage')}</p>
              <dl className='grid min-w-0 gap-3 sm:grid-cols-2 [&>div]:flex [&>div]:items-baseline [&>div]:justify-between [&>div]:gap-3 [&_dt]:text-muted-foreground [&_dd]:font-semibold [&_dd]:tabular-nums'>
                <div>
                  <dt>{t('count')}</dt>
                  <dd>{number.format(result.count)}</dd>
                </div>
                <div>
                  <dt>{t('overlaps')}</dt>
                  <dd>{number.format(result.overlaps)}</dd>
                </div>
                <div>
                  <dt>{t('bytes')}</dt>
                  <dd>
                    {result.bytes === null
                      ? t('unknown')
                      : bytes.format(result.bytes)}
                  </dd>
                </div>
                <div>
                  <dt>{t('unknownDate')}</dt>
                  <dd>{number.format(result.unknownDate)}</dd>
                </div>
              </dl>
            </section>
          )}
        </div>
      )}
    </MailChoiceDialog>
  );
}
