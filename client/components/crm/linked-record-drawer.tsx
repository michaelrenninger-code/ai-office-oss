import { connectedParents, nextParents } from './record-journey.js';
import { createUuid } from '@nocobase/app-client';
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react';
import { Link, useLocation, useNavigate, type Path } from 'react-router';
import {
  drawerEntry,
  linkedDrawerSelection,
  drawerPath,
  permittedTab,
  drawerTrail,
  maximumParents,
  type DrawerEntry,
} from './mail-record-trail.js';
import { useCrmText } from './api.js';
import { useRecordDrawerState, type RecordDrawerApi } from './record-drawer.js';
import { crmMailRecordText } from '../../locales/crm-mail-record.js';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';

const keyOf = (entry: DrawerEntry) =>
  JSON.stringify([entry.target, entry.tab, entry.event]);
const RecordDrawer = lazy(() =>
  import('../../pages/crm-detail.js').then(({ RecordDrawer }) => ({
    default: RecordDrawer,
  })),
);

type RecordSource = {
  trigger: WeakRef<HTMLAnchorElement>;
  message?: WeakRef<Element>;
  href: string;
};

// A source points into the mounted workspace. Only its opaque identifier
// belongs in history. Bookmarked paths have no live source to restore.
const sources = new Map<string, RecordSource>();

function splitState(state: unknown) {
  const { mailRecordTrail, mailRecordSource, ...workspace } =
    state && typeof state === 'object'
      ? (state as Record<string, unknown>)
      : {};
  return {
    trail: drawerTrail.safeParse(mailRecordTrail).data,
    sourceKey:
      typeof mailRecordSource === 'string' ? mailRecordSource : undefined,
    workspace,
  };
}

function drawerLocation({ pathname, search, hash }: Path, entry?: DrawerEntry) {
  const params = new URLSearchParams(search);
  params.delete('open');
  params.delete('openTab');
  params.delete('event');
  if (entry) {
    params.set('open', entry.target);
    if (entry.tab) params.set('openTab', entry.tab);
    if (entry.event) params.set('event', entry.event);
  }
  const query = params.toString();
  return { pathname, search: query ? `?${query}` : '', hash };
}

export function LinkedRecordLink({
  entity,
  id,
  tab,
  event,
  children,
  className,
  label,
  directHref = false,
}: {
  directHref?: boolean;
  entity: 'companies' | 'contacts' | 'opportunities' | 'tasks' | 'approvals';
  id: string;
  tab?: 'tasks' | 'attachments';
  event?: string;
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const routes = useRouteTree();
  const access = useRouteAccess();
  const parsed = drawerEntry.safeParse({
    target: entity + '/' + id,
    tab,
    event,
  });
  if (
    !parsed.success ||
    !permittedTab(parsed.data) ||
    !navigationDestination(drawerPath(parsed.data), routes, access)
  )
    return null;
  const state: unknown = location.state;
  const to = drawerLocation(location, parsed.data);
  return (
    <Link
      className={className}
      aria-label={label}
      title={label}
      preventScrollReset
      to={directHref ? drawerPath(parsed.data) : to}
      state={splitState(state).workspace}
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        )
          return;
        event.preventDefault();
        const trigger = event.currentTarget;
        const source = createUuid();
        const message = trigger.closest(
          '[data-mail-record-anchor], [data-office-record-anchor], article',
        );
        sources.set(source, {
          trigger: new WeakRef(trigger),
          message: message ? new WeakRef(message) : undefined,
          href: trigger.href,
        });
        if (sources.size > 2 * maximumParents) {
          const oldest = sources.keys().next().value;
          if (oldest) sources.delete(oldest);
        }
        void navigate(to, {
          preventScrollReset: true,
          state: { ...splitState(state).workspace, mailRecordSource: source },
        });
      }}
    >
      {children}
    </Link>
  );
}

// Keep the installed workspace mounted on phones too. Its active mailbox,
// search, selected message and conversation never have to be reconstructed.
export function LinkedRecordDrawer({
  requireSource = false,
}: { requireSource?: boolean } = {}) {
  const { opened } = useRecordDrawerState({ host: !requireSource });
  const routes = useRouteTree();
  const access = useRouteAccess();
  const location = useLocation();
  const navigate = useNavigate();
  const { language } = useCrmText();
  const words = crmMailRecordText(language);
  const pushedTokens = useRef(new Set<string>());
  const params = new URLSearchParams(location.search);
  const entry = linkedDrawerSelection(params, opened);
  const allowed = (item: DrawerEntry) =>
    permittedTab(item) &&
    Boolean(navigationDestination(drawerPath(item), routes, access));
  const permitted = Boolean(entry && allowed(entry));
  const state: unknown = location.state;
  const { trail, sourceKey, workspace } = splitState(state);
  const source = sourceKey ? sources.get(sourceKey) : undefined;
  const sourceState = sourceKey
    ? { ...workspace, mailRecordSource: sourceKey }
    : workspace;
  const liveSource =
    (!sourceKey && !requireSource) ||
    Boolean(source && (!source.message || source.message.deref()?.isConnected));
  const recorded = trail?.target === opened && entry ? trail.parents : [];
  const ancestors = connectedParents(recorded, allowed);
  const allowedPrevious = ancestors.at(-1);
  const shortened = ancestors !== recorded;
  // A replaced history step cannot use the old browser-back token.
  const recover = useEffectEvent(() => {
    const next = liveSource ? (permitted ? entry : allowedPrevious) : undefined;
    const parents = permitted ? ancestors : ancestors.slice(0, -1);
    void navigate(drawerLocation(location, next), {
      replace: true,
      preventScrollReset: true,
      state:
        next && parents.length
          ? {
              ...sourceState,
              mailRecordTrail: { target: next.target, parents },
            }
          : next
            ? sourceState
            : workspace,
    });
  });
  const hasOpen = params.has('open');
  useEffect(() => {
    if (
      hasOpen &&
      (!liveSource || (!access.loading && (!permitted || shortened)))
    )
      recover();
  }, [location, hasOpen, access.loading, permitted, shortened, liveSource]);

  const closeLostSource = useEffectEvent(() => {
    void navigate(drawerLocation(location), {
      replace: true,
      preventScrollReset: true,
      state: workspace,
    });
  });
  useLayoutEffect(() => {
    const message = source?.message?.deref();
    if (!hasOpen || !message?.isConnected) return;
    const observer = new MutationObserver(() => {
      if (!message.isConnected) closeLostSource();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [hasOpen, source]);

  const lastTrigger = useRef<RecordSource | undefined>(undefined);
  useLayoutEffect(() => {
    if (hasOpen) {
      lastTrigger.current = source;
      return;
    }
    const returned = lastTrigger.current;
    lastTrigger.current = undefined;
    if (!returned) return;
    const frame = requestAnimationFrame(() => {
      const trigger = returned.trigger.deref();
      if (trigger?.isConnected && trigger.href === returned.href)
        trigger.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [hasOpen, source]);

  if (!entry || !permitted || !liveSource) return null;

  function show(
    next: DrawerEntry,
    parents: DrawerEntry[],
    options: { replace: boolean; token?: string },
  ) {
    void navigate(drawerLocation(location, next), {
      replace: options.replace,
      preventScrollReset: true,
      state: {
        ...sourceState,
        mailRecordTrail: { target: next.target, token: options.token, parents },
      },
    });
  }
  const onTabChange = (tab: string) => {
    const parsed = drawerEntry.safeParse({ ...entry, tab });
    if (
      !parsed.success ||
      entry.tab === tab ||
      !permittedTab(parsed.data) ||
      !navigationDestination(drawerPath(parsed.data), routes, access)
    )
      return;
    show(parsed.data, ancestors, { replace: true, token: trail?.token });
  };
  const open: RecordDrawerApi['open'] = (entity, id, tab) => {
    const target = entity + '/' + id;
    if (target === entry.target) {
      if (tab) onTabChange(tab);
      return;
    }
    const parsed = drawerEntry.safeParse({ target, tab });
    if (
      !parsed.success ||
      !permittedTab(parsed.data) ||
      !navigationDestination(drawerPath(parsed.data), routes, access)
    )
      return;
    const parents = nextParents(ancestors, entry, parsed.data, keyOf);
    if (parents.length < ancestors.length) {
      show(parsed.data, parents, { replace: true });
      return;
    }
    const token = createUuid();
    pushedTokens.current.add(token);
    if (pushedTokens.current.size > maximumParents) {
      const oldest = pushedTokens.current.values().next().value;
      if (oldest) pushedTokens.current.delete(oldest);
    }
    show(parsed.data, parents, {
      replace: false,
      token,
    });
  };
  const close = () =>
    void navigate(drawerLocation(location), {
      replace: true,
      preventScrollReset: true,
      state: workspace,
    });
  const back = allowedPrevious && {
    label: words(
      allowedPrevious.target.startsWith('companies/')
        ? 'backCompany'
        : 'backRecord',
    ),
    onClick: () => {
      if (trail?.token && pushedTokens.current.has(trail.token)) {
        void navigate(-1);
      } else {
        show(allowedPrevious, ancestors.slice(0, -1), { replace: true });
      }
    },
  };
  return (
    <Suspense fallback={null}>
      <RecordDrawer
        target={opened}
        open={open}
        close={close}
        back={back}
        onTabChange={onTabChange}
        initialTab={
          entry.tab ??
          (/^(companies|contacts)\//u.test(opened) ? 'history' : undefined)
        }
      />
    </Suspense>
  );
}
