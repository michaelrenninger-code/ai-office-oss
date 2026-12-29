import { ApiClientError } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { MailQuestion, Sparkles } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  Link,
  NavigationType,
  useLocation,
  useNavigationType,
} from 'react-router';
import { Button, buttonVariants } from '#components/ui/button';
import { cn } from 'cn';
import { useDataChange } from '../../hooks/use-data-changes.js';
import { todayActionsText } from '../../locales/today-actions.js';
import { useRouteAccess } from '../../routing/route-context.js';
import { useCrmAccessRevision, useCrmApi, useCrmText } from './api.js';

const decisionsGrant = {
  resource: { type: 'page', id: 'crm-decisions' },
  action: 'access',
} as const;
// The assignment desk's route is protected by the same page grant as Home.
const assignmentGrant = {
  resource: { type: 'page', id: 'home' },
  action: 'access',
} as const;
const assignmentScope = ['workspace/profileDesk/mails'];
const decisionScope = ['decisions'];
const readOptions = {
  retry: false,
  gcTime: 0,
  staleTime: 0,
  refetchOnWindowFocus: 'always',
} as const;
type Queue = 'decisions' | 'assignment';
const departure = new WeakMap<
  QueryClient,
  { historyKey: string; user: string; queue: Queue }
>();

function positiveCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;
}

export function TodayActions() {
  const api = useCrmApi();
  const queryClient = useQueryClient();
  const { key: historyKey } = useLocation();
  const navigationType = useNavigationType();
  const list = useRef<HTMLElement>(null);
  const unavailable = useRef<HTMLParagraphElement>(null);
  const retryReturn = useRef<HTMLButtonElement>(null);
  const [unavailableVisit, setUnavailableVisit] = useState<{
    visit: string;
    queue: Queue;
  }>();
  const { language } = useCrmText();
  const { loading } = useRouteAccess();
  const decision = useCan(decisionsGrant);
  const assignment = useCan(assignmentGrant);
  const canDecide =
    !loading && decision.can && !decision.isPending && !decision.error;
  const canAssign =
    !loading && assignment.can && !assignment.isPending && !assignment.error;
  const { stamp, user, error, refetch } = useCrmAccessRevision(
    canDecide || canAssign,
  );
  const scope = user && !error ? stamp?.scope : undefined;
  const readDecisions = canDecide && !!scope;
  const readAssignment = canAssign && !!scope;
  const prefix = ['crm', user, language];
  const decisionKey = [
    ...prefix,
    readDecisions ? scope : undefined,
    'today-decisions',
  ];
  const assignmentKey = [
    ...prefix,
    readAssignment ? scope : undefined,
    'today-assignment',
  ];
  const decisions = useQuery({
    ...readOptions,
    queryKey: decisionKey,
    enabled: readDecisions,
    refetchInterval: 30000,
    queryFn: async ({ signal }) => {
      const { data } = await api<{ data: { count: number } }>(
        'decisions/count',
        'GET',
        undefined,
        undefined,
        signal,
      );
      return positiveCount(data?.count) ?? null;
    },
  });
  const mail = useQuery({
    ...readOptions,
    queryKey: assignmentKey,
    enabled: readAssignment,
    queryFn: async ({ signal }) => {
      const { data } = await api<{
        data: { count?: number; complete: boolean };
      }>(
        'workspace/profileDesk',
        'POST',
        { action: 'list', filter: 'open', countOnly: true },
        undefined,
        signal,
      );
      return data?.complete === true
        ? (positiveCount(data.count) ?? null)
        : null;
    },
  });
  useDataChange(readDecisions ? decisionScope : undefined, () => {
    void queryClient.invalidateQueries({ queryKey: decisionKey, exact: true });
  });
  useDataChange(readAssignment ? assignmentScope : undefined, () => {
    void queryClient.invalidateQueries({
      queryKey: assignmentKey,
      exact: true,
    });
  });

  const groups = [
    {
      key: 'decisions',
      enabled: readDecisions,
      query: decisions,
      destination: '/inbox?view=todo',
      Icon: Sparkles,
    },
    {
      key: 'assignment',
      enabled: readAssignment,
      query: mail,
      destination: '/noch-zuordnen',
      Icon: MailQuestion,
    },
  ] as const;
  const visible = groups.flatMap(({ query, enabled, ...group }) =>
    enabled &&
    query.isSuccess &&
    !query.isFetching &&
    !query.isPaused &&
    query.data
      ? [{ ...group, count: query.data }]
      : [],
  );
  const returning = departure.get(queryClient);
  const returnQueue =
    navigationType === NavigationType.Pop &&
    historyKey === returning?.historyKey &&
    user === returning.user
      ? returning.queue
      : undefined;
  const queueVisible = visible.some(({ key }) => key === returnQueue);
  const returnGrant = returnQueue === 'decisions' ? decision : assignment;
  const returnQuery = returnQueue === 'decisions' ? decisions : mail;
  const returnError = error ?? returnQuery.error;
  const returnInterrupted =
    Boolean(returnQueue) &&
    !loading &&
    returnGrant.can &&
    !returnGrant.isPending &&
    !returnGrant.error &&
    !returnQuery.isFetching &&
    (returnError instanceof TypeError ||
      (returnError instanceof ApiClientError &&
        (returnError.status === 0 || returnError.status >= 500)));
  const returnUnavailable =
    Boolean(returnQueue) &&
    !loading &&
    !returnGrant.isPending &&
    !returnInterrupted &&
    (!returnGrant.can ||
      Boolean(returnGrant.error || error) ||
      (returnQuery.isFetchedAfterMount && !returnQuery.isFetching));
  const visit = JSON.stringify([user, historyKey]);
  const foundAgain =
    unavailableVisit?.visit === visit &&
    visible.some(({ key }) => key === unavailableVisit.queue);
  const showUnavailable = unavailableVisit?.visit === visit && !foundAgain;
  if (foundAgain) setUnavailableVisit(undefined);
  else if (
    returnQueue &&
    returnUnavailable &&
    !queueVisible &&
    !showUnavailable
  )
    setUnavailableVisit({ visit, queue: returnQueue });
  useLayoutEffect(() => {
    if (!returnQueue || (!queueVisible && !returnUnavailable)) return;
    const frame = requestAnimationFrame(() => {
      if (departure.get(queryClient) !== returning) return;
      departure.delete(queryClient);
      if (document.activeElement !== document.body) return;
      const target = queueVisible
        ? list.current?.querySelector<HTMLAnchorElement>(
            `[data-today-queue="${returnQueue}"]`,
          )
        : unavailable.current;
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [returnQueue, queueVisible, returnUnavailable, queryClient, returning]);
  useLayoutEffect(() => {
    if (!returnInterrupted) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        retryReturn.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [returnInterrupted]);
  if (!visible.length && !showUnavailable && !returnInterrupted) return null;
  const t = todayActionsText(language);
  const number = new Intl.NumberFormat(language);
  return (
    <>
      {returnInterrupted && (
        <div
          data-office-cluster='toolbar'
          className='flex flex-wrap items-center gap-2'
        >
          <p role='status' className='text-sm text-muted-foreground'>
            {t('returnInterrupted')}
          </p>
          <Button
            ref={retryReturn}
            type='button'
            variant='outline'
            className='min-h-11'
            onClick={() => void (error ? refetch() : returnQuery.refetch())}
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
      {visible.length > 0 && (
        <nav ref={list} aria-label={t('title')} className='min-w-0'>
          <ul className='flex min-w-0 flex-wrap gap-2'>
            {visible.map(({ key, destination, Icon, count }) => (
              <li key={key} className='min-w-0 max-w-full'>
                <Link
                  to={destination}
                  data-today-queue={key}
                  aria-label={`${t(key)} ${number.format(count)}`}
                  onClick={(event) => {
                    if (
                      user &&
                      !event.defaultPrevented &&
                      event.button === 0 &&
                      !event.altKey &&
                      !event.ctrlKey &&
                      !event.metaKey &&
                      !event.shiftKey
                    )
                      departure.set(queryClient, {
                        historyKey,
                        user,
                        queue: key,
                      });
                  }}
                  className={cn(
                    buttonVariants({ variant: 'outline' }),
                    'h-auto min-h-11 max-w-full whitespace-normal text-start',
                  )}
                >
                  <Icon
                    aria-hidden
                    data-office-cluster='navigation'
                    className='size-4 shrink-0'
                  />
                  <span className='min-w-0 wrap-anywhere'>{t(key)}</span>
                  <span className='min-w-0 font-semibold tabular-nums wrap-anywhere'>
                    {number.format(count)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </>
  );
}
