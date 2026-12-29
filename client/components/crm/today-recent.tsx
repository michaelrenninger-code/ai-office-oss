import { ApiClientError } from '@nocobase/app-client';
import { Button } from '#components/ui/button';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useLocale } from '@nocobase/i18n/client';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { NavigationType, useLocation, useNavigationType } from 'react-router';
import { useDataChange } from '../../hooks/use-data-changes.js';
import { todayRecentText } from '../../locales/today-recent.js';
import { useRouteAccess } from '../../routing/route-context.js';
import { RecordLink } from '../record-link.js';
import { useEvidenceQuery, useLiveSessionUserId } from './api.js';
import { useRecordLink } from './record-drawer.js';

const homeGrant = {
  resource: { type: 'page', id: 'home' },
  action: 'access',
} as const;

const entities = [
  'companies',
  'contacts',
  'tasks',
  'opportunities',
  'leads',
] as const;
type RecentEntity = (typeof entities)[number];

type RecentRecord = {
  entity: RecentEntity;
  id: string;
  name: string;
  returned?: true;
};
const recentDeparture = new WeakMap<
  QueryClient,
  { historyKey: string; user: string; key: string }
>();

function isRecentRecord(value: unknown): value is RecentRecord {
  if (!value || typeof value !== 'object') return false;
  const { entity, id, name, returned } = value as Partial<RecentRecord>;
  return (
    !!entity &&
    entities.includes(entity) &&
    typeof id === 'string' &&
    /^[a-z0-9._~-]+$/iu.test(id) &&
    id !== '.' &&
    id !== '..' &&
    typeof name === 'string' &&
    name.trim().length > 0 &&
    (returned === undefined || returned === true)
  );
}

function recentRows(data: unknown): RecentRecord[] {
  if (!Array.isArray(data)) return [];
  const records = new Map<string, RecentRecord | null>();
  for (const value of data) {
    if (!isRecentRecord(value)) continue;
    const key = value.entity + '/' + value.id;
    const previous = records.get(key);
    if (previous === undefined) records.set(key, value);
    else if (previous && previous.name !== value.name) records.set(key, null);
  }
  return [...records.values()].filter((row) => row !== null).slice(0, 5);
}

function RecentLink({
  record,
  type,
  returnLabel,
  remember,
}: {
  record: RecentRecord;
  type: string;
  returnLabel?: string;
  remember: (key: string) => void;
}) {
  const link = useRecordLink(record.entity, record.id);
  const key = `${record.entity}/${record.id}`;
  return (
    <RecordLink
      {...link}
      data-recent-record={key}
      aria-label={[record.name, type, returnLabel].filter(Boolean).join(', ')}
      onClick={(event) => {
        if (
          !event.defaultPrevented &&
          event.button === 0 &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey
        )
          remember(key);
        link.onClick?.(event);
      }}
      className='flex min-h-11 w-full min-w-0 flex-wrap items-baseline gap-x-2 py-2 wrap-anywhere'
    >
      <span>{record.name}</span>
      <span className='text-xs font-normal text-muted-foreground'>{type}</span>
      {returnLabel && (
        <span className='text-xs font-normal text-muted-foreground'>
          {returnLabel}
        </span>
      )}
    </RecordLink>
  );
}

export function TodayRecent() {
  const { locale } = useLocale();
  const t = todayRecentText(locale);
  const client = useQueryClient();
  const user = useLiveSessionUserId();
  const historyKey = useLocation().key;
  const navigationType = useNavigationType();
  const heading = useId();
  const list = useRef<HTMLElement>(null);
  const unavailable = useRef<HTMLParagraphElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const [unavailableVisit, setUnavailableVisit] = useState<{
    visit: string;
    key: string;
  }>();
  const { loading } = useRouteAccess();
  const grant = useCan(homeGrant);
  const enabled = !loading && grant.can && !grant.isPending && !grant.error;
  const visit = JSON.stringify([user, historyKey]);
  const [lookup, setLookup] = useState<{ visit: string; key: string }>();
  const departure = recentDeparture.get(client);
  const returnKey =
    navigationType === NavigationType.Pop &&
    departure?.historyKey === historyKey &&
    departure.user === user
      ? departure.key
      : undefined;
  if (returnKey && (lookup?.visit !== visit || lookup.key !== returnKey))
    setLookup({ visit, key: returnKey });
  const retainedKey =
    returnKey ?? (lookup?.visit === visit ? lookup.key : undefined);
  const [entity, id] = retainedKey?.split('/') ?? [];
  const query =
    entity && id
      ? '?' +
        new URLSearchParams({ returnEntity: entity, returnId: id }).toString()
      : '';
  const recent = useEvidenceQuery<unknown>(
    'workspace/recentEdits' + query,
    enabled,
  );
  useDataChange(enabled && recent.accessScope ? entities : undefined, () => {
    void recent.refetch();
  });

  const verified =
    enabled && !recent.isFetching && !recent.isPaused && recent.isSuccess;
  const records = verified ? recentRows(recent.data) : [];
  const returnedRecord = records.some(
    ({ entity, id }) => `${entity}/${id}` === returnKey,
  );
  const interruptedReturn =
    Boolean(returnKey) &&
    enabled &&
    recent.isError &&
    (recent.error instanceof TypeError ||
      (recent.error instanceof ApiClientError &&
        (recent.error.status === 0 || recent.error.status >= 500)));
  const returnUnavailable =
    Boolean(returnKey) &&
    !loading &&
    !grant.isPending &&
    !interruptedReturn &&
    (!enabled || recent.isError || (verified && !returnedRecord));
  const checkingReturn =
    Boolean(returnKey) &&
    (loading || grant.isPending || (enabled && !verified && !recent.isError));
  const foundAgain =
    unavailableVisit?.visit === visit &&
    records.some(
      ({ entity, id }) => `${entity}/${id}` === unavailableVisit.key,
    );
  const showUnavailable = unavailableVisit?.visit === visit && !foundAgain;
  if (foundAgain) setUnavailableVisit(undefined);
  else if (returnKey && returnUnavailable && !showUnavailable)
    setUnavailableVisit({ visit, key: returnKey });
  useLayoutEffect(() => {
    if (!returnKey || (!returnedRecord && !returnUnavailable)) return;
    const frame = requestAnimationFrame(() => {
      if (recentDeparture.get(client) !== departure) return;
      recentDeparture.delete(client);
      if (document.activeElement !== document.body) return;
      const target = returnedRecord
        ? list.current?.querySelector<HTMLAnchorElement>(
            `[data-recent-record="${returnKey}"]`,
          )
        : unavailable.current;
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [client, departure, returnKey, returnedRecord, returnUnavailable]);
  useLayoutEffect(() => {
    if (!interruptedReturn || document.activeElement !== document.body) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) retry.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [interruptedReturn]);
  if (
    !records.length &&
    !showUnavailable &&
    !interruptedReturn &&
    !checkingReturn
  )
    return null;
  return (
    <>
      {checkingReturn && (
        <p role='status' className='text-sm text-muted-foreground'>
          {t('checkingReturn')}
        </p>
      )}
      {interruptedReturn && (
        <div
          data-office-cluster='toolbar'
          className='flex flex-wrap items-center gap-2'
        >
          <p role='status' className='text-sm text-muted-foreground'>
            {t('returnInterrupted')}
          </p>
          <Button
            ref={retry}
            type='button'
            variant='outline'
            className='min-h-11'
            onClick={() => void recent.refetch()}
          >
            {t('retryReturn')}
          </Button>
        </div>
      )}
      {showUnavailable && (
        <p
          role='status'
          ref={unavailable}
          tabIndex={-1}
          className='text-sm text-muted-foreground'
        >
          {t('returnUnavailable')}
        </p>
      )}
      {records.length > 0 && (
        <nav ref={list} aria-labelledby={heading} className='min-w-0 space-y-1'>
          <h2 id={heading} className='text-sm font-semibold tracking-tight'>
            {t('title')}
          </h2>
          <ul className='grid min-w-0 gap-x-4 sm:grid-cols-2'>
            {records.map((record) => (
              <li key={`${record.entity}/${record.id}`} className='min-w-0'>
                <RecentLink
                  record={record}
                  type={t(record.entity)}
                  returnLabel={
                    record.returned &&
                    retainedKey === `${record.entity}/${record.id}`
                      ? t('returnOriginal')
                      : undefined
                  }
                  data-office-cluster='navigation'
                  remember={(key) => {
                    if (user)
                      recentDeparture.set(client, { historyKey, user, key });
                  }}
                />
              </li>
            ))}
          </ul>
        </nav>
      )}
    </>
  );
}
