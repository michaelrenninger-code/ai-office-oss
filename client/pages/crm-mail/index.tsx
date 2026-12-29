import { MailLinksContext } from './mail-links-context.js';
import { MailRecordLink, MailRecordDrawer } from './mail-record-link.js';
import { AcquisitionMailStep } from '#components/crm/acquisition-mail-step';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '#components/ui/dialog';
import { Workplace } from '../settings/office-workplace.js';
import { MailReview } from '#components/crm/mail-review';
import { useDirectory } from '#components/crm/directory-data';
import { mailIdentities } from '#components/crm/mail-identities';
import { CompanyName, MailCompanyStyles } from '#components/crm/company-mark';
import { MailWorkspacePage } from '@nocobase/app-plugin-mail/client';
import { AtSign, ListChecks, Paperclip } from 'lucide-react';
import { AcquisitionChronology } from '../settings/acquisition-timeline.js';
import {
  Fragment,
  lazy,
  Suspense,
  useState,
  useMemo,
  useRef,
  type ReactElement,
} from 'react';
import { useNativeWorkspaceToolbar } from '../../layouts/components/workspace-toolbar.js';
import { Link, useLocation } from 'react-router';
import {
  validatedAcquisitionReturn,
  useAcquisitionSelection,
} from '#components/crm/acquisition-navigation';
import { Button } from '../../components/ui/button.js';
import {
  useMetadata,
  useEvidenceQuery,
  toText,
  useCrmText,
} from '../../components/crm/api.js';
import { crmMailRecordText } from '../../locales/crm-mail-record.js';
import { MailSession } from './mail-session.js';
import {
  MailboxAccountsJourney,
  MailboxAccountsLink,
} from './mailbox-accounts-journey.js';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';

const MailOrigin = lazy(() => import('./mail-origin.js'));

function MailRecordShortcuts({
  entity,
  id,
  name,
  event,
}: {
  entity: 'companies' | 'contacts';
  id: string;
  name: string;
  event?: string;
}) {
  const { language } = useCrmText();
  const words = crmMailRecordText(language);
  const className =
    'inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:min-h-7';
  return (
    <>
      {entity === 'companies' && (
        <MailRecordLink
          entity={entity}
          id={id}
          event={event}
          tab='tasks'
          className={className}
          label={words('taskLink').replace('{name}', () => name)}
        >
          <ListChecks aria-hidden='true' className='size-3.5 shrink-0' />
          {words('tasks')}
        </MailRecordLink>
      )}
      <MailRecordLink
        entity={entity}
        id={id}
        event={event}
        tab='attachments'
        className={className}
        label={words('attachmentLink').replace('{name}', () => name)}
      >
        <Paperclip aria-hidden='true' className='size-3.5 shrink-0' />
        {words('attachments')}
      </MailRecordLink>
    </>
  );
}
export default function CrmMailPage(): ReactElement {
  const location = useLocation();
  const state: unknown = location.state;
  const search = location.search;
  const scope = useAcquisitionSelection();
  const back = validatedAcquisitionReturn(search);
  const event = new URLSearchParams(search).get('acquisitionEvent');
  const { text } = useCrmText();
  // Never mount an unrestricted inbox underneath a selected project.
  // Native mailbox filters can be reset and are not an authorization boundary.
  if (scope.projectId && back)
    return (
      <MailSession quarantine>
        <section key={back} className='mx-auto grid w-full max-w-6xl gap-5 p-6'>
          <header className='flex flex-wrap items-center justify-between gap-3'>
            <h1 className='text-lg font-semibold'>
              {text('navigation.mailbox')} · {text('historyTab')}
            </h1>
            <Button
              nativeButton={false}
              variant='outline'
              render={<Link to={back} />}
            >
              ← {text('deskProspecting')}
            </Button>
          </header>
          <AcquisitionChronology mailOnly original={event===null?undefined:{id:event,gmailId:''}} />
        </section>
      </MailSession>
    );
  const fromRecord =
    state && typeof state === 'object' && 'crmMailOrigin' in state;
  return (
    <MailSession quarantine>
      {fromRecord ? (
        <Suspense fallback={null}>
          <MailOrigin />
        </Suspense>
      ) : (
        <CrmMailWorkspace />
      )}
    </MailSession>
  );
}

// Use the installed Mail plugin's native headerActions slot, rather than
// injecting a portal into its rendered DOM. The plugin owns all mailbox
// state, queries, access checks, message content and actions.
function CrmMailWorkspace(): ReactElement {
  const { text } = useCrmText();
  const { pathname, search, hash } = useLocation();
  const routes = useRouteTree();
  const access = useRouteAccess();
  const accountsDestination = navigationDestination(
    '/mail/accounts',
    routes,
    access,
  );
  const [history, setHistory] = useState<
    true | { id: string; gmailId: string }
  >();
  const { data: meta } = useMetadata();
  const directoryQuery = useDirectory();
  const directory = directoryQuery.data;
  const resolve = useMemo(() => mailIdentities(directory), [directory]);
  type Match = {
    contacts?: { id: string; name: string }[];
    gmailId: string;
    originalAvailable: boolean;
    step: 'review' | 'stop' | 'bounce' | 'away' | 'inquiry' | 'answered';
    bounce: boolean;
    away: boolean;
    companyId?: string;
    companyName: string;
    id: string;
  };
  const links = useEvidenceQuery<Match[]>(
    'workspace/acquisition?timeline=mail',
    Boolean(meta?.acquisitionAccess || meta?.demometalDirectory),
  );
  const index = useMemo(() => {
    const map = new Map<string, Match | null>();
    if (
      !links.accessScope ||
      links.isError ||
      links.isPaused ||
      links.isPlaceholderData
    )
      return map;
    for (const item of links.data ?? [])
      map.set(
        item.gmailId,
        !item.originalAvailable || map.has(item.gmailId) ? null : item,
      );
    return map;
  }, [
    links.accessScope,
    links.data,
    links.isError,
    links.isPaused,
    links.isPlaceholderData,
  ]);
  const campaign = text('deskProspecting');
  const bounce = text('mailBounce', { defaultValue: 'Bounced' });
  const away = text('mailAway', { defaultValue: 'Out of office' });
  const campaigns = useMemo(() => {
    if (!index.size) return undefined;
    const matches = Array.from(index.values()).filter((e): e is Match =>
      Boolean(e),
    );
    if (!matches.length) return undefined;
    return [
      {
        key: 'campaign',
        label: campaign,
        ids: new Set(matches.map((e) => e.gmailId)),
      },
      {
        key: 'bounce',
        label: bounce,
        ids: new Set(matches.filter((e) => e.bounce).map((e) => e.gmailId)),
      },
      {
        key: 'away',
        label: away,
        ids: new Set(matches.filter((e) => e.away).map((e) => e.gmailId)),
      },
    ];
  }, [index, campaign, bounce, away]);
  const root = useRef<HTMLDivElement>(null);
  useNativeWorkspaceToolbar(root);
  const renderLinks = (
    id: string | undefined,
    detail: boolean,
    addresses: readonly string[],
  ) => {
    const match = id === undefined ? undefined : index.get(id);
    if (match === null) return null;
    const firms = new Map<string, string>();
    const people = new Map<string, string>();
    if (match) {
      if (match.companyId) firms.set(match.companyId, match.companyName);
      for (const p of match.contacts ?? []) if (p.id) people.set(p.id, p.name);
    } else {
      for (const hit of resolve(addresses)) {
        const { companyId, contactId } = hit;
        if (companyId && directory?.companies[companyId]?.name)
          firms.set(companyId, directory.companies[companyId].name);
        if (contactId && directory?.contacts[contactId]?.name)
          people.set(contactId, directory.contacts[contactId].name);
      }
    }
    if (!match && (detail ? !firms.size && !people.size : firms.size !== 1))
      return null;
    const source = match ? links : directoryQuery;
    if (
      !source.accessScope ||
      source.isPaused ||
      source.isError ||
      source.isPlaceholderData
    )
      return null;
    return (
      <span
        className='office-campaign'
        key={JSON.stringify([source.accessScope, id])}
        data-mail-record-anchor={detail ? '' : undefined}
      >
        <span className='office-mail-links'>
          {Array.from(firms, ([key, name]) =>
            detail ? (
              <Fragment key={key}>
                <MailRecordLink
                  className='inline-flex min-h-11 max-w-full items-center md:min-h-0'
                  entity='companies'
                  id={key}
                  event={match?.id}
                >
                  <CompanyName
                    id={key}
                    name={name + ' · ' + text('historyTab') + ' →'}
                  />
                </MailRecordLink>
                <MailRecordShortcuts
                  entity='companies'
                  id={key}
                  name={name}
                  event={match?.id}
                />
              </Fragment>
            ) : (
              <CompanyName key={key} id={key} name={name} />
            ),
          )}
          {detail &&
            Array.from(people, ([key, name]) => (
              <Fragment key={key}>
                <MailRecordLink
                  className='office-mail-person inline-flex min-h-11 max-w-full items-center md:min-h-0'
                  entity='contacts'
                  id={key}
                  event={match?.id}
                >
                  {name} →
                </MailRecordLink>
                <MailRecordShortcuts
                  entity='contacts'
                  id={key}
                  name={name}
                  event={match?.id}
                />
              </Fragment>
            ))}
        </span>
        {match && (
          <AcquisitionMailStep
            data-office-cluster='info'
            detail={detail}
            status={match.step}
            onOpen={() => setHistory({ id: match.id, gmailId: match.gmailId })}
          />
        )}
      </span>
    );
  };
  return (
    <MailboxAccountsJourney allowed={Boolean(accountsDestination)}>
      <div ref={root} className='ai-office-mail-workspace contents'>
        <MailCompanyStyles />
        <MailRecordDrawer />
        {history &&
          (meta?.acquisitionAccess || meta?.demometalDirectory) &&
          (history === true ||
            index.get(history.gmailId)?.id === history.id) && (
            <Dialog
              open
              onOpenChange={(open) => {
                if (!open) setHistory(undefined);
              }}
            >
              <DialogContent className='max-h-[85dvh] overflow-auto sm:max-w-4xl'>
                <DialogTitle>{campaign}</DialogTitle>
                <DialogDescription>{text('historyTab')}</DialogDescription>
                <AcquisitionChronology
                  mailOnly
                  original={history === true ? undefined : history}
                />
              </DialogContent>
            </Dialog>
          )}
        <MailLinksContext.Provider value={renderLinks}>
          <MailWorkspacePage
            title={toText(text('navigation.mailbox'))}
            campaigns={campaigns}
            messageBadge={renderLinks}
            headerActions={
              <>
                <MailReview />
                {meta?.settingsAccess && <Workplace place='mail' />}
                {(meta?.demometalDirectory || campaigns?.length) && (
                  <Button variant='outline' onClick={() => setHistory(true)}>
                    {text('deskProspecting')}
                  </Button>
                )}
                {accountsDestination && (
                  <Button
                    variant='outline'
                    render={
                      <MailboxAccountsLink
                        to={accountsDestination}
                        state={{
                          officeMailboxReturn: { pathname, search, hash },
                        }}
                      />
                    }
                    nativeButton={false}
                  >
                    <AtSign data-icon='inline-start' />
                    {toText(text('mailManageAccounts'))}
                  </Button>
                )}
              </>
            }
          />
        </MailLinksContext.Provider>
      </div>
    </MailboxAccountsJourney>
  );
}
