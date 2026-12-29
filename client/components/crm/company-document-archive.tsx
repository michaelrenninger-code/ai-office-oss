import { RelatedRecordActions } from './related-record-actions.js';
import { Disclosure } from '#components/office/disclosure';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { ChevronDown } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { output } from 'zod';
import type { nativeKey } from '../../../server/providers/crm/office-native-records.js';
import type { archivePage } from '../../../server/providers/crm/office-documents.js';
import { companyDocumentArchiveText } from '../../locales/company-document-archive.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { PageControls } from '../../pages/settings/office-record-pages.js';
import { useTrialAccess } from '../../pages/settings/office-trial-access.js';
import { useCrmText, useEvidenceQuery } from './api.js';

type ArchiveScope = {
  profileId: string;
  companyId: string;
  source?: output<typeof nativeKey>;
  profileName?: string;
};
type ArchivePage = output<typeof archivePage>;
type Archive = ArchivePage['rows'];
const pageSize = 10;
const disclosureTrigger =
  'flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-sm text-start font-medium focus-visible:outline-2 focus-visible:outline-ring';
const archiveEntryKey = ({ category, number }: Archive[number]) =>
  JSON.stringify([category, number]);

export function CompanyDocumentArchive(scope: ArchiveScope) {
  const { profileId, companyId, source } = scope;
  return profileId && companyId ? (
    <CompanyArchive
      key={JSON.stringify([profileId, companyId, source?.entity, source?.id])}
      {...scope}
    />
  ) : null;
}

function CompanyArchive(scope: ArchiveScope) {
  const { language } = useCrmText();
  const text = companyDocumentArchiveText(language);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const focusArchive = useCallback(() => trigger.current?.focus(), []);
  const close = useCallback(() => {
    if (panel.current?.contains(document.activeElement)) focusArchive();
    setOpen(false);
  }, [focusArchive, setOpen]);
  useTrialAccess(scope.profileId, close);

  return (
    <Disclosure
      open={open}
      onOpenChange={setOpen}
      className='min-w-0 rounded-xl border border-border bg-card px-3 shadow-xs'
    >
      <CollapsibleTrigger ref={trigger} className={disclosureTrigger}>
        <span className='min-w-0 wrap-anywhere'>
          {text('title')}
          {scope.profileName && ' · ' + scope.profileName}
        </span>
        <ChevronDown aria-hidden='true' className='size-4 shrink-0' />
      </CollapsibleTrigger>
      <CollapsibleContent ref={panel} className='min-w-0'>
        {open && (
          <CompanyArchiveReader {...scope} focusArchive={focusArchive} />
        )}
      </CollapsibleContent>
    </Disclosure>
  );
}

export function CompanyArchiveReader({
  profileId,
  companyId,
  source,
  focusArchive,
}: ArchiveScope & { focusArchive: () => void }) {
  const { language } = useCrmText();
  const text = companyDocumentArchiveText(language);
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const searchId = useId();
  const list = useRef<HTMLUListElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const focusDocument = useRef<string | null>(null);
  const request = useEvidenceQuery<ArchivePage>(
    `systemSettings/officeFlows/document?${new URLSearchParams({ profileId, companyId, ...(source && { entity: source.entity, id: source.id }), page: String(page + 1), ...(search && { search }) })}`,
    true,
    profileId,
    useId(),
  );
  const { refetch } = request;
  const refresh = useCallback(() => void refetch(), [refetch]);
  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  const unavailable = request.isPaused || request.isError;
  const scope = request.accessScope;
  const loading = request.isFetching || request.isPending;
  const result =
    scope && !unavailable && !loading && !request.isPlaceholderData
      ? request.data
      : undefined;
  const documents = result?.rows;
  const last = Math.max(0, Math.ceil((result?.count ?? 0) / pageSize) - 1);
  // Keep only expansion keys while a fresh authorized read hides positions.
  const [expansion, setExpansion] = useState<{
    scope?: string;
    keys: ReadonlySet<string>;
  }>(() => ({ scope, keys: new Set() }));
  if (expansion.scope !== scope) {
    setExpansion({ scope, keys: new Set() });
    if (expansion.scope) {
      setPage(0);
      setDraft('');
      setSearch('');
    }
  } else if (unavailable && expansion.keys.size) {
    setExpansion({ scope, keys: new Set() });
  } else if (documents && expansion.keys.size) {
    const present = new Set(documents.map(archiveEntryKey));
    const remaining = [...expansion.keys].filter((key) => present.has(key));
    if (remaining.length !== expansion.keys.size)
      setExpansion({ scope, keys: new Set(remaining) });
  }
  if (result && page > last) setPage(last);

  useLayoutEffect(() => {
    if ((!documents && !unavailable) || focusDocument.current === null) return;
    const key = focusDocument.current;
    focusDocument.current = null;
    if (document.activeElement !== document.body) return;
    const triggers = list.current?.querySelectorAll<HTMLButtonElement>(
      'button[data-archive-document]',
    );
    const target =
      key === ''
        ? triggers?.[0]
        : Array.from(triggers ?? []).find(
            (trigger) => trigger.dataset.archiveDocument === key,
          );
    (target ?? refreshButton.current)?.focus();
  }, [documents, unavailable]);
  const date = new Intl.DateTimeFormat(language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const currency = new Intl.NumberFormat(language, {
    style: 'currency',
    currency: 'EUR',
  });
  const number = new Intl.NumberFormat(language);
  return (
    <div className='min-w-0 space-y-3 border-t py-3 text-sm'>
      <Button
        ref={refreshButton}
        type='button'
        variant='outline'
        className='h-auto min-h-11 max-w-full py-2 wrap-anywhere whitespace-normal'
        disabled={loading}
        focusableWhenDisabled
        onClick={refresh}
      >
        {text('refresh')}
      </Button>
      <form
        className='flex min-w-0 flex-wrap items-end gap-2'
        role='search'
        onSubmit={(event) => {
          event.preventDefault();
          const term = draft.trim();
          const folded = term.toLocaleLowerCase(language);
          setPage(0);
          setSearch(
            folded === text('invoice').toLocaleLowerCase(language)
              ? 'Rechnung'
              : folded === text('order').toLocaleLowerCase(language)
                ? 'Bestellung'
                : term,
          );
        }}
      >
        <label htmlFor={searchId} className='min-w-0 grow'>
          {text('searchLabel')}
          <Input
            id={searchId}
            type='search'
            maxLength={40}
            disabled={unavailable}
            className='mt-1 min-h-11'
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <Button
          type='submit'
          variant='outline'
          className='min-h-11'
          disabled={unavailable}
        >
          {text('search')}
        </Button>
      </form>
      {documents && documents.length > 0 && (
        <RelatedRecordActions
          fromArchive
          entity='companies'
          name={text('company')}
          id={companyId}
          returnFocus={focusArchive}
        />
      )}
      {unavailable ? (
        <p role='alert'>{text('unavailable')}</p>
      ) : !documents ? (
        <p role='status'>{text('loading')}</p>
      ) : documents.length === 0 ? (
        <p role='status'>{text(search ? 'searchEmpty' : 'empty')}</p>
      ) : (
        <ul
          ref={list}
          className='divide-y divide-border'
          onFocus={(event) => {
            const trigger = (
              event.target as HTMLElement
            ).closest<HTMLButtonElement>('button[data-archive-document]');
            if (trigger)
              focusDocument.current = trigger.dataset.archiveDocument ?? null;
          }}
          onBlur={(event) => {
            if (
              event.relatedTarget &&
              !event.currentTarget.contains(event.relatedTarget)
            ) {
              focusDocument.current = null;
            }
          }}
        >
          {documents.map((entry) => {
            const { category, number: reference, at, items } = entry;
            const key = archiveEntryKey(entry);
            const title = text(
              category === 'Rechnung'
                ? 'invoice'
                : category === 'Bestellung'
                  ? 'order'
                  : 'document',
            );
            const stamp = new Date(at);
            return (
              <li key={key}>
                <Disclosure
                  open={expansion.keys.has(key)}
                  onOpenChange={(open) =>
                    setExpansion((current) => {
                      const next = new Set(current.keys);
                      if (open) next.add(key);
                      else next.delete(key);
                      return { scope, keys: next };
                    })
                  }
                >
                  <CollapsibleTrigger
                    data-archive-document={key}
                    className={disclosureTrigger}
                  >
                    <span className='min-w-0 wrap-anywhere'>
                      {title} {reference}
                    </span>
                    <ChevronDown
                      aria-hidden='true'
                      className='size-4 shrink-0'
                    />
                  </CollapsibleTrigger>
                  <CollapsibleContent className='min-w-0 space-y-2 pb-3'>
                    {Number.isFinite(stamp.getTime()) && (
                      <time
                        dateTime={at}
                        className='wrap-anywhere text-muted-foreground'
                      >
                        {date.format(stamp)}
                      </time>
                    )}
                    <ul className='divide-y divide-border'>
                      {items.map(({ position, sku, quantity, cents }) => (
                        <li key={position} className='py-2'>
                          <dl className='grid min-w-0 grid-cols-2 gap-2 wrap-anywhere sm:grid-cols-4'>
                            <div>
                              <dt className='text-muted-foreground'>
                                {text('position')}
                              </dt>
                              <dd>{position}</dd>
                            </div>
                            <div>
                              <dt className='text-muted-foreground'>
                                {text('article')}
                              </dt>
                              <dd>{sku}</dd>
                            </div>
                            <div>
                              <dt className='text-muted-foreground'>
                                {text('quantity')}
                              </dt>
                              <dd>{number.format(quantity)}</dd>
                            </div>
                            <div>
                              <dt className='text-muted-foreground'>
                                {text('price')}
                              </dt>
                              <dd>
                                {typeof cents === 'number' &&
                                Number.isSafeInteger(cents)
                                  ? currency.format(cents / 100)
                                  : text('priceHidden')}
                              </dd>
                            </div>
                          </dl>
                        </li>
                      ))}
                    </ul>
                  </CollapsibleContent>
                </Disclosure>
              </li>
            );
          })}
        </ul>
      )}
      {result && result.count > pageSize && page <= last && (
        <PageControls
          current={page}
          last={last}
          size={pageSize}
          count={result.count}
          text={officeBusinessRecordText(language)}
          onPage={(next) => {
            focusDocument.current = '';
            setPage(next);
          }}
        />
      )}
    </div>
  );
}
