import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useLocation, useNavigate, useHref } from 'react-router';
import { ChevronDown, Check } from 'lucide-react';
import {
  CrmReadAccess,
  useLiveSessionUserId,
  useCrmAccessRevision,
  useCrmApi,
  useCrmText,
} from '#components/crm/api';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#components/ui/dropdown-menu';
import { Button } from '#components/ui/button';
import { useSidebar } from '#components/ui/sidebar';
import { switchText } from '../../locales/office-switch.js';
import { availableSection } from '../../c-modules.js';
import { useProfileSwitchNavigation } from '../../routing/route-leave-boundary.js';

type Choice = {
  id: string;
  name: string;
  revision: number;
  personalOnly?: true;
  mandate?: string;
};
const path = 'workspace/profileDesk';
function useChoiceKey(user?: string) {
  return 'ai-office:' + useHref('/') + ':' + user + ':work';
}

// Resolve a stored preference once, on a fresh home entry. Never replace a
// bookmark, an explicit Home click or the user's in-app navigation history.
export function OfficeEntry({ children }: { children: ReactNode }) {
  const user = useLiveSessionUserId();
  return (
    <InitialChoice key={user} user={user}>
      {children}
    </InitialChoice>
  );
}
function InitialChoice({
  children,
  user,
}: {
  children: ReactNode;
  user?: string;
}) {
  const key = useChoiceKey(user);
  const { pathname, search, hash, key: entry } = useLocation();
  const api = useCrmApi();
  const { language } = useCrmText();
  const [initial, setInitial] = useState(() => {
    if (user && pathname === '/' && !search && !hash) {
      try {
        const id = localStorage.getItem(key);
        if (id) return { id, entry };
      } catch {
        /* Local storage is optional. */
      }
    }
    return null;
  });
  const pending = !!initial && initial.entry === entry;
  const choice = useQuery({
    queryKey: ['office-entry', user, initial?.id, entry],
    enabled: pending,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const { data } = await api<{ data: Choice[] }>(
        path,
        'POST',
        { action: 'workProfiles' },
        undefined,
        signal,
      );
      return data.find((p) => p.id === initial?.id) ?? null;
    },
  });
  if (initial && (!pending || choice.isError || choice.data === null))
    setInitial(null);
  if (!pending || choice.isError || choice.data === null) return children;
  if (!choice.data || choice.isFetching)
    return <p role='status'>{switchText(language)('loading')}</p>;
  const target = new URLSearchParams({
    work: choice.data.id,
    revision: String(choice.data.revision),
  });
  return (
    <Navigate
      replace
      to={{ pathname: '/arbeitsprofile', search: target.toString() }}
    />
  );
}
export function OfficeSwitch(props: { compact: boolean; children: ReactNode }) {
  const { key } = useLocation();
  const user = useLiveSessionUserId();
  return <BoundSwitch {...props} key={JSON.stringify([key, user])} />;
}
function BoundSwitch({
  compact,
  children,
}: {
  compact: boolean;
  children: ReactNode;
}) {
  const { language } = useCrmText();
  const t = switchText(language);
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const crm = useContext(CrmReadAccess);
  const desk = location.pathname === '/arbeitsprofile' && params.has('work');
  const active = desk ? params.get('work') : crm?.workProfile;
  const revision = desk ? params.get('revision') : null;
  const navigate = useNavigate();
  const switchProfile = useProfileSwitchNavigation();
  const { setOpenMobile } = useSidebar();
  const api = useCrmApi();
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'verify' | 'confirm'>('idle');
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const access = useCrmAccessRevision(open || !!active || phase !== 'idle');
  const scope = access.stamp?.scope;
  const key = useChoiceKey(access.user);
  const list = useQuery({
    queryKey: ['office-switch', scope, access.user, active, revision],
    enabled: !!scope && (open || !!active),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      (
        await api<{ data: Choice[] }>(
          path,
          'POST',
          { action: 'workProfiles' },
          undefined,
          signal,
        )
      ).data,
  });
  const options = list.isSuccess && !list.isFetching && scope ? list.data : [];
  const current = options.find(
    (p) => p.id === active && (!desk || String(p.revision) === revision),
  );
  useLayoutEffect(() => {
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [location.key, access.user]);
  // An access revision can change on the same page while confirmation is in flight.
  useLayoutEffect(() => {
    if (!request.current) return;
    request.current.abort();
    request.current = null;
    setPhase('idle');
    setFailed(false);
  }, [scope]);
  useLayoutEffect(() => {
    if (!current) return;
    try {
      localStorage.setItem(key, current.id);
    } catch {
      /* Navigation stays usable without storage. */
    }
  }, [key, current]);
  async function choose(p: Choice) {
    if (request.current || !scope) return;
    const controller = new AbortController();
    request.current = controller;
    setPhase('verify');
    setFailed(false);
    try {
      const { data } = await api<{ data: Choice[] }>(
        path,
        'POST',
        { action: 'workProfiles', select: { id: p.id, revision: p.revision } },
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const target = data[0];
      if (
        data.length !== 1 ||
        target.id !== p.id ||
        target.revision !== p.revision
      )
        throw Error();
      const search = new URLSearchParams({
        work: p.id,
        revision: String(p.revision),
      });
      const section = params.get('section');
      const keep = availableSection(section, target.personalOnly);
      if (desk && active && keep) search.set('section', keep);
      if (desk && p.id === active && String(p.revision) === revision) return;
      setPhase('confirm');
      const destination = {
        pathname: '/arbeitsprofile',
        search: '?' + search.toString(),
      };
      if (desk && p.id === active) {
        setOpenMobile(false);
        void navigate(destination);
      } else {
        const approved = await switchProfile(
          destination,
          controller.signal,
          () => setOpenMobile(false),
        );
        if (!approved && !controller.signal.aborted) {
          requestAnimationFrame(() => {
            const button = trigger.current;
            if (button && !button.closest('[inert], [hidden]'))
              button.focus({ preventScroll: true });
          });
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        setFailed(true);
        setOpen(true);
        void list.refetch();
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPhase('idle');
      }
    }
  }
  const unavailable = !!access.error || list.isError;
  return (
    <>
      <DropdownMenu
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next && active && scope) void list.refetch();
        }}
      >
        <DropdownMenuTrigger
          render={
            <Button
              type='button'
              variant='ghost'
              ref={trigger}
              data-office-switch=''
              aria-label={t('switch') + (current ? ' · ' + current.name : '')}
              className={
                compact
                  ? 'h-auto min-h-[var(--office-touch-target,44px)] min-w-0 gap-0.5 px-0'
                  : 'h-auto min-h-[var(--office-touch-target,44px)] min-w-0 flex-1 justify-between gap-2 px-1 py-1'
              }
            />
          }
        >
          <span className='flex min-w-0 flex-col items-start gap-1 text-start'>
            {children}
            {!compact && (
              <span
                className='block w-full truncate text-xs leading-tight'
                title={current?.name}
              >
                {current?.name ?? t('choose')}
              </span>
            )}
          </span>
          <ChevronDown
            aria-hidden='true'
            className={compact ? 'size-2.5 shrink-0' : 'size-3.5 shrink-0'}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent className='office-profile-switch-menu w-max min-w-48 max-w-[calc(100vw-2rem)]'>
          {failed && (
            <p role='alert' className='p-2 text-sm'>
              {t('failed')}
            </p>
          )}
          {unavailable ? (
            <DropdownMenuItem
              closeOnClick={false}
              onClick={() => void (scope ? list.refetch() : access.refetch())}
            >
              {t('retry')}
            </DropdownMenuItem>
          ) : options.length ? (
            options.map((p) => (
              <DropdownMenuItem
                key={p.id}
                data-profile-choice={p.id}
                aria-current={current?.id === p.id || undefined}
                disabled={phase !== 'idle'}
                className='items-start px-2 py-2'
                style={{ minBlockSize: 'var(--office-touch-target, 44px)' }}
                onClick={() => void choose(p)}
              >
                <span aria-hidden='true' className='mt-0.5 size-4 shrink-0'>
                  {current?.id === p.id && <Check className='size-4' />}
                </span>
                <span className='min-w-0 wrap-anywhere'>
                  {p.name}
                  {p.mandate ? ' · ' + p.mandate : ''}
                </span>
              </DropdownMenuItem>
            ))
          ) : (
            <p role='status' className='p-2 text-sm'>
              {t(list.isPending || list.isFetching ? 'loading' : 'empty')}
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {phase === 'verify' &&
        createPortal(
          <div
            role='status'
            className='office-profile-switch-pending fixed inset-0 z-[100] grid place-items-center bg-background text-foreground'
          >
            {t('loading')}
          </div>,
          document.body,
        )}
    </>
  );
}
