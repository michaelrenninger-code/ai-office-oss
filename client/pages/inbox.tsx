import {
  InboxLayout,
  InboxList,
  InboxRail,
  InboxWorkspace,
  InboxWorkspaceDetail,
  InboxWorkspaceHeader,
} from '@nocobase/app-plugin-notification-in-app/client';
import { useTranslation } from '@nocobase/i18n/client';
import { ArrowLeft } from 'lucide-react';
import { Button } from '../components/ui/button.js';
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  type ReactElement,
} from 'react';
import { useNativeWorkspaceToolbar } from '../layouts/components/workspace-toolbar.js';
import { Navigate, useSearchParams } from 'react-router';

import {
  CrmReadAccess,
  useCrmAccessRevision,
  useCrmText,
  useMetadata,
} from '../components/crm/api.js';
import { useCrmInboxRegistry } from '../components/crm/inbox-decisions.js';
import { CrmInboxTabs } from '../components/crm/inbox-tabs.js';
import {
  DECISIONS_CATEGORY,
  DECISION_ORDER_PARAM,
  DECISION_PARAM,
  DECISION_TYPE_PARAM,
} from '../components/crm/inbox-decisions-data.js';
import { LinkedRecordDrawer } from '../components/crm/linked-record-drawer.js';
import { NoticeOpenButton } from '../components/crm/inbox-notice-detail.js';
import { crmInboxSource } from '../components/crm/inbox-notices.js';
import { Workplace } from './settings/office-workplace.js';
import { refocus } from '../components/crm/flash.js';
import {
  RecordDrawerContext,
  useRecordDrawerState,
} from '../components/crm/record-drawer.js';

// The records the detail pane links to open in the detail page's drawer over
// the inbox; its code loads only when a record is first opened.
const OfficeBStartCatalog = lazy(() =>
  import('./settings/office-b-start.js').then(({ OfficeBStartCatalog }) => ({
    default: OfficeBStartCatalog,
  })),
);

function InboxCampaignWorkflow() {
  const metadata = useMetadata();
  return metadata.data?.settingsAccess && !metadata.error ? (
    <Workplace place='inbox' check='akquise-ruecklauf' />
  ) : null;
}

/**
 * Route `/inbox`: the in-app notification plugin's inbox page (since template 2.0.0-beta.7; the UI Library's inbox
 * block copied into the application before), right under the overview in the menu. Application change: the CRM's
 * registry adds the AI's suggestions waiting on the reader to the To do view, as a collection category read from the
 * CRM's API (`client/components/crm/inbox-decisions.tsx`); the CRM's own notifications are known to the CRM
 * (`inbox-notices.ts`), and picking one shows the record it is about under
 * the detail pane's header, at the comment it concerns, as an AI suggestion's pane does. Records the pane links to
 * open in the drawer over the inbox.
 */
export default function InboxPage(): ReactElement {
  const { registry, key, suggestions, suggestionsPending } =
    useCrmInboxRegistry();
  const { text } = useCrmText();
  const access = useCrmAccessRevision();
  const scope = access.stamp?.scope;
  const source = useMemo(
    () => ({
      ...crmInboxSource,
      id: `crm:${scope ?? 'unverified'}`,
      notices: scope ? crmInboxSource.notices : undefined,
    }),
    [scope],
  );
  const drawer = useRecordDrawerState({ host: false });
  const [params] = useSearchParams();
  const root = useRef<HTMLDivElement>(null);
  const selectedDecision = params.get(DECISION_PARAM);
  const selectedNotice = params.get('item');
  const view = params.get('view');
  const previous = useRef({ view, selectedDecision, selectedNotice });
  useNativeWorkspaceToolbar(root);

  useEffect(() => {
    const before = previous.current;
    previous.current = { view, selectedDecision, selectedNotice };
    if (window.matchMedia?.('(min-width: 64rem)').matches) return;
    if (selectedDecision || selectedNotice || before.view !== view) return;
    const id = before.selectedDecision ?? before.selectedNotice;
    if (!id) return;
    const attribute = before.selectedDecision
      ? 'data-decision-item'
      : 'data-inbox-item';
    const rows = root.current?.querySelectorAll<HTMLElement>(`[${attribute}]`);
    const match = Array.from(rows ?? []).find(
      (row) => row.getAttribute(attribute) === id,
    );
    const trigger = before.selectedDecision
      ? match
      : match?.querySelector('button');
    (
      trigger ??
      root.current?.querySelector<HTMLElement>(
        '[role="tab"][aria-selected="true"]',
      )
    )?.focus({ preventScroll: true });
  }, [selectedDecision, selectedNotice, view]);
  if (
    (view === 'all' ||
      view === 'unread' ||
      (!suggestions && !suggestionsPending)) &&
    (params.has(DECISION_PARAM) ||
      params.has(DECISION_TYPE_PARAM) ||
      params.has(DECISION_ORDER_PARAM) ||
      params.get('kind') === DECISIONS_CATEGORY)
  ) {
    const next = new URLSearchParams(params);
    for (const name of [
      DECISION_PARAM,
      DECISION_TYPE_PARAM,
      DECISION_ORDER_PARAM,
    ])
      next.delete(name);
    if (next.get('kind') === DECISIONS_CATEGORY) next.delete('kind');
    if (!suggestions && view === 'todo') next.set('view', 'all');
    return <Navigate replace to={{ search: `?${next.toString()}` }} />;
  }
  // Opened without a view, from the menu, on the AI's suggestions for
  // whoever sees them (the plugin's default is All, the Notifications tab,
  // which its tab names as `view=all`); an address picking a notification
  // (`item`) stays on it.
  if (suggestions && !params.has('view') && !params.has('item')) {
    const next = new URLSearchParams(params);
    next.set('view', 'todo');
    return <Navigate replace to={{ search: `?${next.toString()}` }} />;
  }
  return (
    <CrmReadAccess.Provider value={{ ...access, nativeRoute: true }}>
      <RecordDrawerContext.Provider
        value={{ open: drawer.open, close: drawer.close, inDrawer: false }}
      >
        {/* The views are the CRM's two tabs over the list (CrmInboxTabs, the
          list's footer, which the plugin draws in the bar at the list's
          top), so the plugin's rail (its views and categories) and the
          list's kind filter, everything in that bar but the tabs, are
          hidden, the bar losing its padding and rule to the tabs' own;
          without the suggestions there are no tabs, and the bar, the list
          column's first child, is hidden whole. Application change: the
          plugin's InboxPage (2.0.0-beta.11) has no option for either, so
          this rests on its rail's test id and on the footer sharing the
          filter's bar; recheck after a plugin update. Over a CRM
          notification's record the detail's header stays at the top as the
          pane scrolls (the record's tabs, in a pane that grows with it,
          stick to nothing there), its one kind line as tall and as white as the list's
          tabs beside it so their rules meet, and its title, under the kind
          line that says it, with who and when, in its place
          (crmNoticeRenderer), is hidden: the
          record's heading below is the pane's, its full page opened from
          the header's tools (NoticeOpenButton). The list's scrolling column
          is given 1px more on its sides than the plugin's `px-3`: its cards
          (and the suggestions' alike) are pulled out by their padding and
          border, `-mx-[calc(--spacing(3)+1px)]`, which the column's own
          overflow clipped by that pixel, cutting the bar marking the
          selected or unread one and the card's rounded edge. With the list
          beside the detail (lg), the two are one card under the heading,
          its sides the heading's, the heading's rule dropped, as WhatsApp's
          list and conversation are, so a screen wider than the layout's
          1440px shows its edges rounded rather than cut off (the plugin's
          panel is full bleed, the heading's block its sibling). A card picked in
          either list, even the one already shown: the pane's timeline
          lights its entry up anew (refocus). */}
        {/* ui-component-exception: the plugin's inbox list lines up with the CRM's cards by one pixel more than a spacing step */}
        <div
          ref={root}
          data-ai-office-suggestions-view={
            suggestions && params.get('view') === 'todo' ? 'true' : undefined
          }
          className='ai-office-actions-workspace contents [&_[data-testid=nocobase-inbox-rail]]:hidden [&_div:has(>[data-crm-inbox-tabs])>:not([data-crm-inbox-tabs])]:hidden [&_div:has(>[data-crm-inbox-tabs])]:border-b-0 [&_div:has(>[data-crm-inbox-tabs])]:p-0 [&_div:has(>[data-testid=nocobase-inbox-rail])+div>div:first-child:has(>[data-slot=select-trigger]):not(:has(>[data-crm-inbox-tabs]))]:hidden [&_article:has([data-crm-notice-pane])>header>div:has(>h2)]:hidden [&_article:has([data-crm-notice-pane])>header]:h-11 [&_article:has([data-crm-notice-pane])>header]:justify-center [&_article:has([data-crm-notice-pane])>header]:bg-card [&_article:has([data-crm-notice-pane])>header]:py-0 [&_.overflow-y-auto:has([data-inbox-item],[data-decision-item])]:px-[calc(--spacing(3)+1px)] lg:[&_div:has(>header_h1)]:border-b-0 lg:[&_div:has(>header_h1)+div]:mx-4 lg:[&_div:has(>header_h1)+div]:mb-4 lg:[&_div:has(>header_h1)+div]:overflow-hidden lg:[&_div:has(>header_h1)+div]:rounded-xl lg:[&_div:has(>header_h1)+div]:border lg:[&_div:has(>header_h1)+div]:bg-card'
          onClickCapture={(event) => {
            const target = event.target as Element;
            if (
              target.closest('[data-inbox-item], [data-decision-item]') &&
              !target.closest('[aria-haspopup]')
            )
              refocus();
          }}
        >
          {/* Headed as its menu entry is (the plugin's own title differs in
            some languages), with no line under the heading, as the CRM's list
            pages have none. */}
          <Suspense fallback={null}>
            <div className='max-h-[55dvh] shrink-0 overflow-y-auto px-4 py-1'>
              <OfficeBStartCatalog key={key} />
              {scope && <InboxCampaignWorkflow data-office-cluster='toolbar' key={scope} />}
            </div>
          </Suspense>
          <InboxWorkspace
            key={`${key}:${access.user ?? 'anonymous'}:${scope ?? 'unverified'}`}
            registry={registry}
            source={source}
            title={text('navigation.inbox')}
            description=''
            detailToolbar={(input) => <NoticeOpenButton {...input} />}
            listFooter={
              suggestions ? <CrmInboxTabs registry={registry} /> : undefined
            }
            render={(workspace) => {
              const missing = Boolean(
                selectedNotice &&
                workspace.detail.selected?.item.id !== selectedNotice,
              );
              return (
                <InboxLayout
                  showsDetail={workspace.showsDetail}
                  header={<InboxWorkspaceHeader {...workspace.header} />}
                  rail={<InboxRail {...workspace.rail} />}
                  list={
                    <InboxList
                      {...workspace.list}
                      selectedId={missing ? null : workspace.list.selectedId}
                    />
                  }
                  detail={
                    missing ? (
                      <UnavailableNotice
                        loaded={workspace.list.loaded}
                        onBack={() => workspace.detail.setParam('item', null)}
                      />
                    ) : (
                      <>
                        {selectedNotice && (
                          <NoticeDetailFocus key={selectedNotice} />
                        )}
                        <InboxWorkspaceDetail {...workspace.detail} />
                      </>
                    )
                  }
                />
              );
            }}
          />
        </div>
        <LinkedRecordDrawer />
      </RecordDrawerContext.Provider>
    </CrmReadAccess.Provider>
  );
}

function NoticeDetailFocus() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!window.matchMedia?.('(min-width: 64rem)').matches)
      marker.current?.parentElement
        ?.querySelector<HTMLButtonElement>(
          '[data-testid="nocobase-inbox-detail"] header button',
        )
        ?.focus({ preventScroll: true });
  }, []);
  return <span ref={marker} hidden />;
}

function UnavailableNotice({
  loaded,
  onBack,
}: {
  loaded: boolean;
  onBack: () => void;
}): ReactElement {
  const { t: appText } = useTranslation('crm');
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!window.matchMedia?.('(min-width: 64rem)').matches)
      back.current?.focus({ preventScroll: true });
  }, []);
  // The installed inbox can use Enter on the document body to open its default
  // item. An explicit but unavailable selection must never open that item.
  useEffect(() => {
    const guard = (event: KeyboardEvent) => {
      if (
        event.key === 'Enter' &&
        (event.target === document.body ||
          event.target === document.documentElement)
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener('keydown', guard, true);
    return () => document.removeEventListener('keydown', guard, true);
  }, []);
  return (
    <div className='space-y-3 p-4'>
      <Button type='button' variant='outline' onClick={onBack} ref={back}>
        <ArrowLeft aria-hidden />
        {appText('navigation.back')}
      </Button>
      <p role='status' className='text-sm text-muted-foreground'>
        {loaded ? appText('listFeedback.noResults') : appText('crm.loading')}
      </p>
    </div>
  );
}
