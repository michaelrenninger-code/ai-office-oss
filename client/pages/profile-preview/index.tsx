import { ContactPhone } from './ContactPhone.js';
import { PrivateContacts } from './PrivateContacts.js';
import { privateText } from '../../locales/private-contacts.js';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams, useLocation } from 'react-router';
import { developmentText } from '../../locales/office-development.js';
import { moduleText } from '../../locales/c-modules.js';
import { useProfileStart } from './use-profile-start.js';
import { ArrowLeft, Phone, Star } from 'lucide-react';
import { useWorkHistory } from './use-work-history.js';
import { ModuleResults } from './Modules.js';
import { useMemo, useRef, useLayoutEffect, lazy, Suspense } from 'react';
import { usePageBreadcrumb } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { Button } from '#components/ui/button';
import { useProfileDesk } from '#components/crm/profile-desk';
// Loading a workplace must not fetch the profile design and transfer tools.
export const ProfileEditor = lazy(() => import('./ProfileEditor.js'));
const LocalProfile = lazy(async () => ({
  default: (await import('./SettingsProfiles.js')).LocalProfile,
}));
// A bookmark selects an exact saved revision. Never fall through to a
// different profile when access changes, the revision expires or a draft is opened.
function ProfileWork({
  api,
  scope,
  id,
  revision,
}: {
  api: ReturnType<typeof useProfileDesk>['client'];
  scope: string;
  id: string;
  revision: string | null;
}) {
  const { i18n } = useTranslation();
  // The access scope keys ProfileWork. Its filters never leave this tab.

  const [query, setQuery] = useSearchParams();
  const catalog = useQuery({
    queryKey: ['office-work', scope, id, revision],
    queryFn: () => api.catalog(),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
  });
  const selected =
    catalog.isSuccess && !catalog.isPaused
      ? catalog.data.profiles.find(
          (p) => p.id === id && !p.draft && String(p.revision) === revision,
        )
      : undefined;
  const name = selected?.name;
  const personal =
    selected?.personalOnly &&
    catalog.data?.canCreatePersonal &&
    catalog.data.writeScopes?.includes(selected.scope);
  const contactsOpen = personal && query.get('panel') === 'contacts';
  const personText = privateText(i18n.language);
  const labels = developmentText(i18n.language);
  const start = useProfileStart(selected, query.get('section'));
  const { section } = start;
  const filterKey = JSON.stringify([id, revision, section]);
  const history = useWorkHistory(filterKey, id);
  const phone = selected && catalog.data?.phoneProfiles?.includes(selected.id);
  const direct = history.filters.phoneId;
  const phoneOpen = phone && (!!direct || query.get('panel') === 'phone');
  const panel = phoneOpen ? 'phone' : contactsOpen ? 'contacts' : null;
  const locationState: unknown = useLocation().state;
  const navigate = useNavigate();
  const toolbar = useRef<HTMLElement>(null);
  const previous = useRef<typeof panel>(null);
  useLayoutEffect(() => {
    if (!selected || catalog.isFetching) return;
    const target = panel ? 'back' : previous.current;
    if (target && panel !== previous.current)
      toolbar.current
        ?.querySelector<HTMLButtonElement>(
          '[data-work-action="' + target + '"]',
        )
        ?.focus();
    previous.current = panel;
  }, [panel, selected, catalog.isFetching]);
  function openPanel(action: string) {
    const params = new URLSearchParams(query);
    params.set('panel', action);
    params.set('section', section);
    setQuery(params, {
      state: { officePanel: JSON.stringify([id, revision, action]) },
    });
  }
  function closePanel() {
    if (direct) {
      history.change({ ...history.filters, phoneId: undefined });
      return;
    }
    if (
      locationState &&
      typeof locationState === 'object' &&
      'officePanel' in locationState &&
      locationState.officePanel === JSON.stringify([id, revision, panel])
    ) {
      void navigate(-1);
      return;
    }
    const params = new URLSearchParams(query);
    params.delete('panel');
    setQuery(params, { replace: true });
  }
  useWorkBreadcrumb(
    i18n.language,
    name
      ? phoneOpen
        ? labels('changePhone')
        : contactsOpen
          ? personText('open')
          : moduleText(i18n.language)(section)
      : undefined,
  );
  return (
    <section
      className='office-profile-work min-w-0 overflow-auto'
      data-office-cluster='panel'
    >
      {selected && catalog.data ? (
        <div
          hidden={catalog.isFetching}
          className='office-profile-work-content'
        >
          <header className='office-profile-work-heading' ref={toolbar}>
            <h1 className='min-w-0 text-2xl font-semibold tracking-tight wrap-anywhere'>
              {selected.name}
            </h1>
            <div className='office-profile-work-actions'>
              {panel ? (
                <Button
                  type='button'
                  data-work-action='back'
                  className='min-h-(--office-touch-target)'
                  variant='outline'
                  onClick={closePanel}
                >
                  <ArrowLeft aria-hidden />
                  {personText('back')}
                </Button>
              ) : (
                <>
                  {start.enabled && (
                    <Button
                      type='button'
                      variant='ghost'
                      data-work-action='start'
                      className='min-h-(--office-touch-target) min-w-(--office-touch-target)'
                      aria-label={labels(
                        start.active ? 'clearStart' : 'setStart',
                      )}
                      title={
                        labels(start.active ? 'clearStart' : 'setStart') +
                        ' · ' +
                        labels('localStart')
                      }
                      aria-pressed={start.active}
                      onClick={() => {
                        if (!query.has('section')) {
                          const params = new URLSearchParams(query);
                          params.set('section', section);
                          setQuery(params, {
                            replace: true,
                            state: locationState,
                            preventScrollReset: true,
                          });
                        }
                        start.toggle();
                      }}
                    >
                      <Star
                        aria-hidden
                        className={
                          start.active ? 'fill-primary text-primary' : undefined
                        }
                      />
                      <span className='hidden sm:inline'>
                        {labels(start.active ? 'clearStart' : 'setStart')}
                      </span>
                    </Button>
                  )}
                  {personal && (
                    <Button
                      type='button'
                      data-work-action='contacts'
                      className='min-h-(--office-touch-target)'
                      variant='outline'
                      onClick={() => openPanel('contacts')}
                    >
                      {personText('open')}
                    </Button>
                  )}
                  {phone &&
                    !history.filters.entryId &&
                    !history.filters.taskId && (
                      <Button
                        type='button'
                        data-work-action='phone'
                        className='min-h-(--office-touch-target)'
                        variant='outline'
                        onClick={() => openPanel('phone')}
                      >
                        <Phone aria-hidden />
                        {labels('changePhone')}
                      </Button>
                    )}
                </>
              )}
            </div>
          </header>
          {start.failed && <p role='alert'>{labels('startFailed')}</p>}
          {phoneOpen ? (
            <ContactPhone
              contactId={direct}
              data-office-cluster='panel'
              key={JSON.stringify([selected.id, selected.revision])}
              api={api}
              profile={selected}
            />
          ) : contactsOpen ? (
            <PrivateContacts
              key={filterKey}
              profile={selected}
              catalog={catalog.data}
              api={api}
              done={(next) => {
                const params = new URLSearchParams(query);
                params.set('revision', String(next));
                setQuery(params, { replace: true });
              }}
            />
          ) : (
            <ModuleResults
              onPhone={
                phone
                  ? (phoneId) => history.change({ ...history.filters, phoneId })
                  : undefined
              }
              api={api}
              profile={selected}
              section={section}
              onSection={(section) =>
                setQuery({
                  work: selected.id,
                  revision: String(selected.revision),
                  section,
                })
              }
              filters={history.filters}
              onFilters={history.change}
              key={JSON.stringify([id, revision])}
            />
          )}
        </div>
      ) : (
        <WorkRecovery
          data-office-cluster='panel'
          loading={catalog.isFetching}
          retry={() => void catalog.refetch()}
        />
      )}
    </section>
  );
}
export default function Profiles() {
  const [params] = useSearchParams();
  const { client, stamp, error, refetch } = useProfileDesk();
  if (!stamp)
    return (
      <WorkRecovery
        data-office-cluster='panel'
        loading={!error && typeof navigator !== 'undefined' && navigator.onLine}
        retry={() => void refetch()}
      />
    );
  const local = params.get('local');
  const work = params.get('work');
  if (work !== null && local === null)
    return (
      <ProfileWork
        data-office-cluster='panel'
        key={stamp.scope}
        api={client}
        scope={stamp.scope}
        id={work}
        revision={params.get('revision')}
      />
    );
  return (
    <Suspense
      data-office-cluster='page'
      fallback={
        <WorkRecovery
          data-office-cluster='panel'
          loading
          retry={() => void refetch()}
        />
      }
    >
      {local !== null ? (
        <LocalProfile api={client} key={stamp.scope + local} id={local} />
      ) : (
        <ProfileEditor key={stamp.scope} api={client} />
      )}
    </Suspense>
  );
}

function WorkRecovery({
  loading,
  retry,
}: {
  loading: boolean;
  retry: () => void;
}) {
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const label = moduleText(i18n.language);
  return (
    <div className='office-profile-recovery' data-office-cluster='panel'>
      {loading ? (
        <p role='status'>{label('profile')} …</p>
      ) : (
        <p role='alert'>{developmentText(i18n.language)('loadFailed')}</p>
      )}
      <div className='office-profile-recovery-actions'>
        {!loading && (
          <Button type='button' onClick={retry}>
            {label('refresh')}
          </Button>
        )}
        <Button
          type='button'
          variant='outline'
          onClick={() => void navigate('/', { replace: true })}
        >
          {label('today')}
        </Button>
        <Button
          type='button'
          variant='outline'
          onClick={() => void navigate('/me', { replace: true })}
        >
          {label('ownAccount')}
        </Button>
      </div>
    </div>
  );
}

function useWorkBreadcrumb(lang: string, name: string | undefined) {
  const levels = useMemo(() => {
    const labels = developmentText(lang);
    return [
      { label: labels('profileOverview'), to: '/arbeitsprofile' },
      { label: name ?? labels('profileWork') },
    ];
  }, [lang, name]);
  usePageBreadcrumb(levels);
}
