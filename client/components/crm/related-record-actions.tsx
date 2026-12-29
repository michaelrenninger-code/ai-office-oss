import { crmMailRecordText } from '../../locales/crm-mail-record.js';
import { Building2, ListChecks, Mail, Paperclip } from 'lucide-react';
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import { Button } from '../ui/button.js';
import { useCrmText, type Entity } from './api.js';
import { useMailWorkspaceAccess } from './mail.js';
import {
  drawerEntry,
  drawerPath,
  maximumParents,
  permittedTab,
} from './mail-record-trail.js';
import { useRecordDrawer } from './record-drawer.js';

const RecordDrawer = lazy(() =>
  import('../../pages/crm-detail.js').then(({ RecordDrawer }) => ({
    default: RecordDrawer,
  })),
);
type Parent = 'companies' | 'opportunities' | 'leads';
type Tab = 'mail' | 'attachments' | 'tasks';
const recordTabs = ['mail', 'attachments'] as const;
const archiveTabs = ['mail', 'tasks', 'attachments', undefined] as const;
type RelatedProps = {
  entity: Parent;
  id: string;
  name: string;
  fromArchive?: boolean;
  returnFocus?: () => void;
};
type Destination = {
  entity: Entity;
  id: string;
  tab?: string;
  returnLink?: string;
};

// The parent card owns the permission-filtered lookup. Never build targets
// from task names, email addresses, or placeholder titles.
export function RelatedRecordActions(props: RelatedProps) {
  const { entity, id, name, fromArchive } = props;
  const routes = useRouteTree();
  const access = useRouteAccess();
  if (
    !name ||
    !/^[a-zA-Z0-9_-]+$/u.test(id) ||
    (!fromArchive &&
      !recordTabs.some((tab) =>
        navigationDestination(
          '/' + entity + '/' + id + '/' + tab,
          routes,
          access,
        ),
      )) ||
    !navigationDestination('/' + entity + '/' + id, routes, access)
  )
    return null;
  return <RelatedActions key={entity + '/' + id} {...props} />;
}

function RelatedActions({
  entity,
  id,
  name,
  fromArchive,
  returnFocus,
}: RelatedProps) {
  const { text, language } = useCrmText();
  const words = crmMailRecordText(language);
  const routes = useRouteTree();
  const access = useRouteAccess();
  const mailbox = useMailWorkspaceAccess();
  const drawer = useRecordDrawer();
  // Local readers stay over the expanded document. Keep only routing keys,
  // so visiting a task never snapshots private record or attachment data.
  const [trail, setTrail] = useState<Destination[]>([]);
  const committed = useRef<Destination[]>([]);
  const actions = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const reader = useRef<HTMLElement | null>(null);

  const mail =
    mailbox.can &&
    !mailbox.loading &&
    Boolean(navigationDestination('/mail', routes, access));
  const available = (to: Destination) => {
    const entry = drawerEntry.safeParse({
      target: to.entity + '/' + to.id,
      tab: to.tab,
    });
    return (
      /^[a-zA-Z0-9_-]+$/u.test(to.id) &&
      entry.success &&
      permittedTab(entry.data) &&
      (to.tab !== 'mail' || mail) &&
      Boolean(navigationDestination(drawerPath(entry.data), routes, access))
    );
  };
  const denied = trail.findIndex((entry) => !available(entry));
  const visible = denied === -1 ? trail : trail.slice(0, denied);
  const selected = visible.at(-1);
  const previous = visible.at(-2);
  if (visible !== trail) setTrail(visible);

  const restoreFocus = useEffectEvent(
    (removed: Destination, toParent: boolean) => {
      if (!toParent) {
        const source = opener.current;
        const next =
          source && actions.current?.contains(source)
            ? source
            : actions.current?.querySelector<HTMLButtonElement>(
                'button:not(:disabled)',
              );
        if (next) next.focus();
        else returnFocus?.();
        return;
      }
      const panel = reader.current;
      const link = removed.returnLink;
      const target =
        link && available(removed)
          ? Array.from(
              panel?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [],
            ).find((anchor) => anchor.getAttribute('href') === link)
          : undefined;
      (
        target ??
        panel?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')
      )?.focus();
    },
  );
  useLayoutEffect(() => {
    const before = committed.current;
    const removed = before[trail.length];
    committed.current = trail;
    const entered = trail.length > before.length && before.length > 0;
    if (!removed && !entered) return;
    // Let the sheet update its focus trap after the record changes.
    const frame = requestAnimationFrame(() => {
      if (removed) restoreFocus(removed, trail.length > 0);
      else if (!reader.current?.contains(document.activeElement))
        reader.current
          ?.querySelector<HTMLButtonElement>('button:not(:disabled)')
          ?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [trail]);
  useEffect(() => {
    return () => {
      if (returnFocus && committed.current.length) {
        // Revocation can remove this entire reader together with its opener.
        requestAnimationFrame(returnFocus);
      }
    };
  }, [returnFocus]);

  const open = (tab: Tab | undefined, button: HTMLButtonElement) => {
    if (!fromArchive && drawer?.onTabChange) drawer.open(entity, id, tab);
    else {
      opener.current = button;
      reader.current = null;
      setTrail([{ entity, id, tab }]);
    }
  };
  return (
    <>
      <div ref={actions} className='flex min-w-0 flex-wrap gap-1'>
        {(fromArchive ? archiveTabs : recordTabs).map((tab) => {
          if (!available({ entity, id, tab })) return null;
          const label = text(
            tab === 'mail'
              ? 'mail.tab'
              : tab === 'tasks'
                ? 'entities.tasks'
                : 'fields.attachments',
          );
          const Icon = !tab
            ? Building2
            : tab === 'mail'
              ? Mail
              : tab === 'tasks'
                ? ListChecks
                : Paperclip;
          return (
            <Button
              key={tab ?? 'overview'}
              type='button'
              variant='ghost'
              className='h-auto min-h-11 max-w-full py-2 text-start whitespace-normal'
              aria-label={tab ? label + ' · ' + name : name}
              aria-haspopup={
                fromArchive || !drawer?.onTabChange ? 'dialog' : undefined
              }
              onClick={(event) => open(tab, event.currentTarget)}
            >
              <Icon aria-hidden='true' />
              <span className='min-w-0 wrap-anywhere'>
                {tab ? label : name}
              </span>
            </Button>
          );
        })}
      </div>
      {selected && (
        <Suspense fallback={null}>
          <RecordDrawer
            target={selected.entity + '/' + selected.id}
            initialTab={selected.tab}
            open={(entity, id, tab) => {
              const next = { entity, id, tab };
              if (!available(next)) return;
              const active = document.activeElement;
              reader.current =
                active?.closest<HTMLElement>('.crm-record-drawer') ??
                reader.current;
              const link = active?.closest<HTMLAnchorElement>('a[href]');
              const returnLink = link?.pathname.endsWith(
                '/' + entity + '/' + id,
              )
                ? (link.getAttribute('href') ?? undefined)
                : undefined;
              setTrail((current) => {
                if (current.at(-1) !== selected) return current;
                const match = current.findIndex(
                  (entry) => entry.entity === entity && entry.id === id,
                );
                if (match === -1)
                  return current.length <= maximumParents
                    ? [...current, { ...next, returnLink }]
                    : current;
                const entry = current[match];
                const chosenTab = tab ?? entry.tab;
                if (!available({ ...entry, tab: chosenTab })) return current;
                return match === current.length - 1 && chosenTab === entry.tab
                  ? current
                  : [...current.slice(0, match), { ...entry, tab: chosenTab }];
              });
            }}
            onTabChange={(tab) => {
              const next = { ...selected, tab };
              if (available(next))
                setTrail((current) =>
                  current.at(-1) === selected && selected.tab !== tab
                    ? [...current.slice(0, -1), next]
                    : current,
                );
            }}
            back={
              previous && {
                label: words(
                  previous.entity === 'companies'
                    ? 'backCompany'
                    : 'backRecord',
                ),
                onClick: () =>
                  setTrail((current) =>
                    current.at(-1) === selected
                      ? current.slice(0, -1)
                      : current,
                  ),
              }
            }
            close={() =>
              setTrail((current) =>
                current.at(-1) === selected ? [] : current,
              )
            }
          />
        </Suspense>
      )}
    </>
  );
}
