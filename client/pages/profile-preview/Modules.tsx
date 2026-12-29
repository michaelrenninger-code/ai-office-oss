import { developmentText } from '../../locales/office-development.js';
import { useTrialAccess } from '../settings/office-trial-access.js';
import { ModuleMail } from './ModuleMail.js';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Building2,
  CircleCheck,
  UserRound,
  Mail,
  Phone,
  RefreshCw,
  Search,
} from 'lucide-react';
import { CaseModule } from './CaseModule.js';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { resolveListState } from '@nocobase/app-client';
import type {
  ColumnDef,
  PaginationState,
  Updater,
} from '@tanstack/react-table';
import { useCrmText } from '#components/crm/api';
import { DataTable } from '#components/data-table';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import { Input } from '#components/ui/input';
import { Empty, EmptyDescription } from '#components/ui/empty';
import type {
  AssignedMailSource,
  OfficeClient,
  Profile,
} from '../../c-contract.js';
import {
  modules,
  hasModulePages,
  matchesModuleAnchor,
  type ModuleAnchor,
  type ModuleLink,
  type ModuleClient,
  type ModuleName,
  type ModuleRow,
  type ModuleRecord,
  type ModuleView,
} from '../../c-modules.js';
import { moduleMailText } from '../../locales/c-module-mail.js';
import { moduleText } from '../../locales/c-modules.js';
import { TransferSelect } from './TransferFields.js';

const labels = {
  tasks: { empty: 'tasksEmpty', name: 'taskName' },
  calendar: { empty: 'calendarEmpty', name: 'taskName' },
  acquisition: { empty: 'acquisitionEmpty', name: 'contacts' },
  mail: { empty: 'mailEmpty', name: 'mailSubject' },
  chatSources: { empty: 'chatSourcesEmpty', name: 'sourceName' },
  notifications: { empty: 'notificationsEmpty', name: 'notificationName' },
} as const;

const hints = {
  calendar: 'calendarHint',
  acquisition: 'acquisitionHint',
  chatSources: 'chatSourcesHint',
} as const;

type Client = OfficeClient & ModuleClient;
const firstPage: PaginationState = { pageIndex: 0, pageSize: 10 };
const sourceKinds = ['companies', 'contacts', 'tasks'] as const;
const emptyFilters = { company: '', search: '' };

function paginationKey(value: PaginationState | undefined) {
  return JSON.stringify([
    value?.pageIndex ?? 0,
    value?.pageSize ?? firstPage.pageSize,
  ]);
}

function originalSource(row: ModuleRow, profile: Profile) {
  const source = row.mailSource;
  if (
    !profile.draft &&
    source?.revision &&
    source.id === row.id &&
    source.profileId === profile.id &&
    profile.accounts.includes(source.account)
  )
    return source;
}

export type WorkFilters = {
  company: string;
  search: string;
  sourceKind?: ModuleRecord['kind'];
  pagination?: PaginationState;
  listAnchor?: ModuleAnchor;
  taskId?: string;
  entryId?: string;
  mailSource?: AssignedMailSource;
  kind?: ModuleRecord['kind'];
  trail?: (ModuleLink & { parentPage?: number; parentMailPage?: number })[];
  mailPage?: number;
  relatedPage?: number;
  phoneId?: string;
  phoneReturnId?: string;
};
type WorkLink = NonNullable<WorkFilters['trail']>[number];
function linkKey(item: WorkLink) {
  return JSON.stringify([
    item.kind,
    item.id,
    item.kind === 'mail' ? item.account : null,
    item.kind === 'mail' ? item.revision : null,
  ]);
}

export function ModuleResults({
  api,
  profile,
  section,
  onSection,
  onPhone,
  filters,
  onFilters,
}: {
  onPhone?: (contactId: string) => void;
  filters?: WorkFilters;
  onFilters?: (value: WorkFilters) => void;
  api: Client;
  profile: Profile;
  section?: ModuleName;
  onSection?: (section: ModuleName) => void;
}) {
  const { language } = useCrmText();
  const officeText = moduleText(language);
  const connectionsTitle = useId();
  const [localSection, setLocalSection] = useState<ModuleName>('tasks');
  const requestedModule = onSection ? (section ?? 'tasks') : localSection;
  const module =
    profile.personalOnly && requestedModule === 'acquisition'
      ? 'tasks'
      : requestedModule;
  const setModule = onSection ?? setLocalSection;
  const [localFilters, setLocalFilters] = useState<WorkFilters>(emptyFilters);
  const [localLists, setLocalLists] = useState<
    Partial<Record<ModuleName, WorkFilters>>
  >({});
  const selection = filters ?? localFilters;
  const {
    company,
    search,
    sourceKind,
    taskId,
    entryId,
    mailSource,
    kind,
    trail = [],
  } = selection;
  const target = trail.at(-1);
  const relatedPage = selection.relatedPage;
  const taskModule = module === 'tasks' || module === 'calendar';
  const rootId = taskModule ? taskId : entryId;
  const selectedId = target?.id ?? rootId;
  const mailPage = selection.mailPage;
  const rootMail =
    module === 'mail' &&
    mailSource?.id === rootId &&
    mailSource?.profileId === profile.id
      ? mailSource
      : undefined;
  const mailOrigin =
    target?.kind === 'mail' ? target : target ? undefined : rootMail;
  const originalAccount = mailOrigin?.account;
  const originalRevision = mailOrigin?.revision;
  const requestModule = target
    ? target.kind === 'mail'
      ? 'mail'
      : 'chatSources'
    : module;
  const mailJourney =
    module === 'mail' || trail.some((link) => link.kind === 'mail');
  const unavailableMail =
    requestModule === 'mail' &&
    Boolean(selectedId) &&
    (profile.draft ||
      !originalAccount ||
      !originalRevision ||
      !profile.accounts.includes(originalAccount));
  const requestKind = target
    ? target.kind === 'mail'
      ? undefined
      : target.kind
    : module === 'chatSources'
      ? selectedId
        ? kind
        : sourceKind
      : undefined;
  const companyFilter = module === 'acquisition' ? company : '';
  const searchTerm = search.trim();
  const serverSearch = module === 'cases' ? '' : searchTerm;
  const changeFilters =
    onFilters ??
    ((next: WorkFilters) => {
      setLocalFilters(next);
      if (!next.taskId && !next.entryId)
        setLocalLists((prior) => ({ ...prior, [module]: next }));
    });
  const sectionScope = JSON.stringify([
    profile.id,
    profile.revision,
    profile.draft,
    profile.personalOnly,
    [...profile.accounts].sort(),
    module,
  ]);
  const listScope = JSON.stringify([
    sectionScope,
    companyFilter,
    serverSearch,
    sourceKind,
  ]);
  const listFilters = {
    company,
    search,
    ...(sourceKind && { sourceKind }),
    ...(selection.pagination && { pagination: selection.pagination }),
  };
  const anchorKey = JSON.stringify(selection.listAnchor);
  const pageKey = paginationKey(selection.pagination);
  const [detailVisit, setDetailVisit] = useState<{
    scope: string;
    anchorKey?: string;
    anchor?: ModuleAnchor;
    returnTo?: { anchor: ModuleAnchor; pageKey: string };
  }>({ scope: listScope, anchorKey, anchor: selection.listAnchor });
  if (detailVisit.scope !== listScope || detailVisit.anchorKey !== anchorKey) {
    setDetailVisit({
      scope: listScope,
      anchorKey,
      anchor: selection.listAnchor,
      returnTo:
        detailVisit.scope === listScope && !selectedId && detailVisit.anchor
          ? { anchor: detailVisit.anchor, pageKey }
          : undefined,
    });
  }
  const returnTo =
    detailVisit.scope === listScope &&
    !selectedId &&
    detailVisit.returnTo?.pageKey === pageKey
      ? detailVisit.returnTo
      : undefined;
  const pageIndex = selection.pagination?.pageIndex ?? firstPage.pageIndex;
  const pageSize = selection.pagination?.pageSize ?? firstPage.pageSize;
  const requestedPagination = useMemo(
    () => ({ pageIndex, pageSize }),
    [pageIndex, pageSize],
  );
  const resetPage = selection.pagination && {
    ...selection.pagination,
    pageIndex: 0,
  };
  const useServerPages = !selectedId && hasModulePages(module);
  const listRequest = useMemo(
    () =>
      useServerPages
        ? {
            ...requestedPagination,
            ...(returnTo && { anchor: returnTo.anchor }),
          }
        : undefined,
    [useServerPages, requestedPagination, returnTo],
  );
  const restored = useRef<typeof returnTo>(undefined);
  const mailToggle = useRef<HTMLButtonElement>(null);
  const phoneAction = useRef<HTMLButtonElement>(null);
  const restoredPhone = useRef<string | undefined>(undefined);
  const linksHeading = useRef<HTMLHeadingElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const detailPanel = useRef<HTMLDivElement>(null);
  // The return anchor lives only in this work context. A freshly authorized
  // link can mount later than its parent (especially inside an original mail).
  const path = JSON.stringify([
    listScope,
    rootId,
    kind,
    rootMail,
    trail.map(linkKey),
  ]);
  const parentPath = JSON.stringify([
    listScope,
    rootId,
    kind,
    rootMail,
    trail.slice(0, -1).map(linkKey),
  ]);
  const previousPage = useRef({ path, mailPage, relatedPage });
  const previousLink = useRef<{ parent: string; child: WorkLink } | undefined>(
    undefined,
  );
  const [returnedLink, setReturnedLink] =
    useState<typeof previousLink.current>();
  const pendingLink = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const from = previousLink.current;
    const back = from?.parent === path ? from : undefined;
    pendingLink.current = back && linkKey(back.child);
    setReturnedLink(back);
    previousLink.current = target
      ? { parent: parentPath, child: target }
      : undefined;
  }, [path, parentPath, target]);
  const linkedReturn =
    returnedLink?.parent === path ? returnedLink.child : undefined;
  const linkAnchor = useMemo((): ModuleLink | undefined => {
    if (!linkedReturn || requestModule === 'mail') return;
    const { id, kind } = linkedReturn;
    if (kind === 'mail') {
      if (mailPage !== linkedReturn.parentMailPage || !mailPage) return;
      return {
        id,
        kind,
        account: linkedReturn.account,
        revision: linkedReturn.revision,
      };
    }
    if (relatedPage === linkedReturn.parentPage) return { id, kind };
  }, [linkedReturn, requestModule, mailPage, relatedPage]);
  const returnRow = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const listSection = useRef<HTMLElement>(null);
  const pendingPagination = useRef<{ scope: string; pageKey: string }>(
    undefined,
  );
  const [sectionDetails, setSectionDetails] = useState<{
    scope: string;
    api: Client;
    companies?: ModuleView['companies'];
    reviewCopy?: string;
  }>({ scope: sectionScope, api });
  const sameSection =
    sectionDetails.scope === sectionScope && sectionDetails.api === api;
  const { companies, reviewCopy } = sameSection ? sectionDetails : {};
  function setReviewCopy(reviewCopy?: string) {
    setSectionDetails((previous) => ({ ...previous, reviewCopy }));
  }
  const [refresh, setRefresh] = useState(0);
  const [visible, setVisible] = useState(
    () => typeof document !== 'undefined' && !document.hidden,
  );
  const [response, setResponse] = useState<{
    key: string;
    api: Client;
    view?: ModuleView;
    error?: unknown;
  }>();
  if (!sameSection) {
    setSectionDetails({ scope: sectionScope, api });
    setResponse(undefined);
  }
  const invalidate = useCallback(() => {
    const panel = detailPanel.current;
    if (mailJourney && panel?.contains(panel.ownerDocument.activeElement))
      backButton.current?.focus({ preventScroll: true });
    setResponse(undefined);
    setSectionDetails(({ scope, api }) => ({ scope, api }));
    setRefresh((previous) => previous + 1);
  }, [mailJourney, setResponse, setSectionDetails, setRefresh]);
  const access = useTrialAccess(profile.id, invalidate);
  useEffect(() => {
    const hide = () => {
      setVisible(false);
      setResponse(undefined);
      setSectionDetails(({ scope, api }) => ({ scope, api }));
    };
    const recheck = () => {
      setResponse(undefined);
      setSectionDetails(({ scope, api }) => ({ scope, api }));
      setRefresh((old) => old + 1);
      setVisible(!document.hidden);
    };
    const visibility = () => (document.hidden ? hide() : recheck());
    window.addEventListener('blur', hide);
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('blur', hide);
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  const key = JSON.stringify([
    requestModule,
    mailPage,
    originalAccount,
    originalRevision,
    relatedPage,
    linkAnchor,
    requestKind,
    sectionScope,
    companyFilter,
    serverSearch,
    selectedId,
    reviewCopy,
    listRequest,
    refresh,
  ]);
  useEffect(() => {
    if (!visible || unavailableMail) return;
    let active = true;
    const generation = access.current;
    const timer = window.setTimeout(() => {
      void api
        .modules({
          profileId: profile.id,
          profileRevision: profile.revision,
          module: requestModule,
          ...(relatedPage && { relatedPage }),
          ...(mailPage && { mailPage }),
          ...(linkAnchor && { linkAnchor }),
          ...(originalAccount &&
            originalRevision && {
              mailOrigin: {
                account: originalAccount,
                revision: originalRevision,
              },
            }),
          ...(requestKind && { kind: requestKind }),
          ...(listRequest && { list: listRequest }),
          companyId: (!target && companyFilter) || undefined,
          search: (!selectedId && serverSearch) || undefined,
          ...(selectedId && { id: selectedId }),
          ...(module === 'cases' && reviewCopy && { reviewCopy }),
        })
        .then(
          (view) => {
            if (!active || access.current !== generation) return;
            setResponse({ key, api, view });
            setSectionDetails((previous) => ({
              ...previous,
              companies: view.companies,
            }));
          },
          (error) => {
            if (!active || access.current !== generation) return;
            setResponse({ key, api, error });
            setSectionDetails((previous) => ({
              ...previous,
              companies: undefined,
            }));
          },
        );
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    access,
    api,
    key,
    companyFilter,
    module,
    profile.id,
    profile.revision,
    serverSearch,
    selectedId,
    target,
    mailPage,
    relatedPage,
    linkAnchor,
    requestKind,
    requestModule,
    originalAccount,
    originalRevision,
    listRequest,
    reviewCopy,
    visible,
    unavailableMail,
  ]);
  const current =
    visible && response?.key === key && response.api === api
      ? response
      : undefined;
  useLayoutEffect(() => {
    backButton.current?.focus();
  }, [path]);
  useLayoutEffect(() => {
    if (!current) return;
    const previous = previousPage.current;
    previousPage.current = { path, mailPage, relatedPage };
    if (previous.path !== path) return;
    const back = backButton.current;
    if (!back) return;
    const active = back.ownerDocument.activeElement;
    if (active !== back && active !== back.ownerDocument.body) return;
    if (previous.mailPage !== mailPage) (mailToggle.current ?? back).focus();
    else if (previous.relatedPage !== relatedPage)
      (linksHeading.current ?? back).focus();
  }, [current, path, mailPage, relatedPage]);
  useLayoutEffect(() => {
    if (!returnTo || restored.current === returnTo || !current) return;
    const target =
      returnRow.current && !returnRow.current.disabled
        ? returnRow.current
        : searchField.current;
    if (!target || target.closest('[inert], [hidden]')) return;
    const active = target.ownerDocument.activeElement;
    if (active && active !== target.ownerDocument.body && active !== target) {
      restored.current = returnTo;
      return;
    }
    target.focus({ preventScroll: true });
    if (target.ownerDocument.activeElement === target) {
      target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      restored.current = returnTo;
    }
  });
  useLayoutEffect(() => {
    const pending = pendingPagination.current;
    if (!pending) return;
    if (
      pending.scope !== listScope ||
      pending.pageKey !== pageKey ||
      selectedId
    ) {
      pendingPagination.current = undefined;
      return;
    }
    if (!current) return;
    pendingPagination.current = undefined;
    const list = listSection.current;
    if (!list || list.ownerDocument.activeElement !== list.ownerDocument.body)
      return;
    const row = list.querySelector<HTMLButtonElement>(
      '[data-office-record]:not(:disabled)',
    );
    (row ?? list).focus();
  }, [current, listScope, pageKey, selectedId]);
  function closeDetail() {
    if (trail.length)
      changeFilters({
        ...selection,
        relatedPage: target?.parentPage,
        mailPage: target?.parentMailPage,
        trail: trail.slice(0, -1),
      });
    else changeFilters(listFilters);
  }
  const rows = current?.view?.rows ?? [];
  const [data, error] = [current?.view, current?.error];
  const localAnchor =
    returnTo && !data?.list
      ? rows.findIndex((row) => matchesModuleAnchor(row, returnTo.anchor))
      : -1;
  const lastLocalPage = Math.max(
    0,
    Math.ceil(rows.length / requestedPagination.pageSize) - 1,
  );
  const pagination = {
    ...requestedPagination,
    pageIndex:
      data?.list?.pageIndex ??
      (localAnchor < 0
        ? Math.min(lastLocalPage, requestedPagination.pageIndex)
        : Math.floor(localAnchor / requestedPagination.pageSize)),
  };
  const filtered = Boolean(searchTerm || companyFilter || sourceKind);
  const listState = resolveListState(
    { data, error, isPending: !current },
    rows.length,
    filtered,
  );
  const noMatches = officeText('noMatches').replace('{section}', () =>
    officeText(module),
  );
  const label = module === 'cases' ? undefined : labels[module];
  function selectModule(value: string) {
    const next = modules.find((id) => id === value);
    if (
      !next ||
      next === module ||
      (profile.personalOnly && next === 'acquisition')
    )
      return;
    setResponse(undefined);
    if (!onSection) setLocalFilters(localLists[next] ?? emptyFilters);
    setModule(next);
  }
  function reload() {
    if (selectedId) backButton.current?.focus({ preventScroll: true });
    setRefresh((old) => old + 1);
  }
  function resetFilters() {
    if (reviewCopy) setReviewCopy(undefined);
    searchField.current?.focus({ preventScroll: true });
    changeFilters({
      ...emptyFilters,
      ...(resetPage && { pagination: resetPage }),
    });
  }
  const date = (row: ModuleRow) => {
    if (!row.instant || !Number.isFinite(Date.parse(row.instant))) return '';
    try {
      return new Intl.DateTimeFormat(language, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        ...(!row.allDay && {
          hour: 'numeric',
          minute: '2-digit',
          timeZoneName: row.zone ? 'shortOffset' : undefined,
        }),
        timeZone: row.zone,
      }).format(new Date(row.instant));
    } catch (error) {
      // A stale or unsupported zone must not make the entire section unusable.
      if (!(error instanceof RangeError)) throw error;
      return '';
    }
  };
  const info = (row: ModuleRow) =>
    [
      row.sender,
      row.alias,
      row.account,
      row.unread === undefined
        ? undefined
        : officeText(row.unread ? 'unread' : 'read'),
    ]
      .filter(Boolean)
      .join(' · ');
  function distinguish(
    entry: { name: string; id: string },
    items: readonly { name: string; id: string }[],
  ) {
    const sameName = items.filter(
      (item) => item.name === entry.name && item.id !== entry.id,
    );
    if (!sameName.length) return entry.name;
    let length = 6;
    while (
      length < entry.id.length &&
      sameName.some(
        (item) => item.id.slice(-length) === entry.id.slice(-length),
      )
    )
      length++;
    return entry.name + ' · ' + entry.id.slice(-length);
  }
  const recordButton = (row: ModuleRow) => {
    const source = module === 'mail' ? originalSource(row, profile) : undefined;
    const isReturn = returnTo && matchesModuleAnchor(row, returnTo.anchor);
    return (
      <Button
        type='button'
        variant='link'
        data-office-record=''
        ref={isReturn ? returnRow : undefined}
        data-return-anchor={isReturn || undefined}
        className='h-auto min-h-(--office-touch-target) max-w-full justify-start whitespace-normal wrap-anywhere px-0 text-left scroll-mt-24 data-[return-anchor=true]:bg-muted'
        disabled={module === 'mail' && !source}
        onClick={() =>
          changeFilters({
            ...listFilters,
            listAnchor: {
              id: row.id,
              kind: row.category,
              account: source?.account,
            },
            ...(taskModule
              ? { taskId: row.id }
              : {
                  entryId: row.id,
                  ...(source && { mailSource: source }),
                  ...(module === 'chatSources' && { kind: row.category }),
                }),
          })
        }
      >
        {distinguish(row, rows)}
        <ArrowUpRight aria-hidden className='size-3.5 opacity-70' />
      </Button>
    );
  };
  const detail = rows.length === 1 ? rows[0] : undefined;
  const source = data?.source;
  const needsTaskSource = taskModule && !target;
  const record =
    selectedId &&
    detail?.id === selectedId &&
    (!requestKind || detail.category === requestKind) &&
    (!source ||
      (source.kind === detail.category &&
        (requestModule === 'notifications' || source.id === detail.id))) &&
    (!needsTaskSource ||
      (detail.category === 'tasks' && source?.kind === 'tasks')) &&
    (requestModule !== 'mail' ||
      (!unavailableMail &&
        originalSource(detail, profile)?.account === originalAccount &&
        detail.mailSource?.revision === originalRevision))
      ? detail
      : undefined;
  useLayoutEffect(() => {
    const id = selection.phoneReturnId;
    if (!id || id !== data?.source?.id || restoredPhone.current === id) return;
    const button = phoneAction.current;
    if (!button || !data.canEditPhone) return;
    restoredPhone.current = id;
    const active = button.ownerDocument.activeElement;
    if (active !== backButton.current && active !== button.ownerDocument.body)
      return;
    button.focus({ preventScroll: true });
    button.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });
  const linkedRows = data?.linkedMail?.rows ?? [];
  const linkedSources = linkedRows.flatMap((item) => {
    const source = originalSource(item, profile);
    return source ? [{ item, source }] : [];
  });
  useLayoutEffect(() => {
    if (!current || !linkedReturn || !pendingLink.current) return;
    if (
      requestModule === 'mail' &&
      record &&
      data?.related?.some(
        ({ id, kind }) => id === linkedReturn.id && kind === linkedReturn.kind,
      )
    )
      return;
    pendingLink.current = undefined;
    const back = backButton.current;
    if (!back || back.ownerDocument.activeElement !== back) return;
    if (linkedReturn.kind === 'mail') mailToggle.current?.focus();
    else linksHeading.current?.focus();
  });
  function pager(
    pages: { current: number; total: number },
    field: 'relatedPage' | 'mailPage',
  ) {
    const related = field === 'relatedPage' && !mailJourney;
    return (
      <div
        className={
          related
            ? 'office-profile-related-pages'
            : 'flex flex-wrap items-center justify-between gap-2'
        }
        role={related ? 'group' : undefined}
        aria-labelledby={related ? connectionsTitle : undefined}
      >
        <Button
          type='button'
          variant='outline'
          className='min-h-(--office-touch-target)'
          disabled={pages.current === 1}
          onClick={() =>
            changeFilters({
              ...selection,
              [field]: pages.current - 1,
            })
          }
        >
          {related && <ArrowLeft aria-hidden />}
          {officeText('priorLinks')}
        </Button>
        <span role='status'>
          {pages.current} / {pages.total}
        </span>
        <Button
          type='button'
          variant='outline'
          className='min-h-(--office-touch-target)'
          disabled={pages.current === pages.total}
          onClick={() =>
            changeFilters({
              ...selection,
              [field]: pages.current + 1,
            })
          }
        >
          {officeText('nextLinks')}
          {related && <ArrowRight aria-hidden />}
        </Button>
      </div>
    );
  }
  function connection(item: WorkLink, title: string, description: string) {
    const Icon =
      item.kind === 'mail'
        ? Mail
        : item.kind === 'companies'
          ? Building2
          : item.kind === 'contacts'
            ? UserRound
            : CircleCheck;
    return (
      <Button
        key={linkKey(item)}
        ref={(node) => {
          if (!node || pendingLink.current !== linkKey(item)) return;
          pendingLink.current = undefined;
          const active = node.ownerDocument.activeElement;
          if (
            active !== node.ownerDocument.body &&
            active !== backButton.current &&
            active !== mailToggle.current
          )
            return;
          node.focus({ preventScroll: true });
          node.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        }}
        type='button'
        variant='outline'
        className='h-auto min-h-(--office-touch-target) min-w-0 justify-start gap-3 py-2 text-start whitespace-normal data-[return-anchor=true]:bg-muted'
        data-return-anchor={
          linkedReturn && linkKey(linkedReturn) === linkKey(item)
            ? true
            : undefined
        }
        onClick={() =>
          changeFilters({
            ...selection,
            relatedPage: undefined,
            mailPage: undefined,
            trail: [
              ...trail,
              { ...item, parentPage: relatedPage, parentMailPage: mailPage },
            ],
          })
        }
      >
        <Icon aria-hidden className='text-primary' />
        <span className='grid min-w-0 flex-1 wrap-anywhere'>
          <span className='text-xs font-normal text-muted-foreground'>
            {description}
          </span>
          <span dir='auto' className='text-start'>
            {title}
          </span>
        </span>
        <ArrowUpRight aria-hidden />
      </Button>
    );
  }
  const connections = !!data?.related?.length && (
    <section
      aria-labelledby={connectionsTitle}
      className={
        requestModule === 'mail'
          ? 'grid min-w-0 gap-3 border-t pt-4'
          : 'office-profile-connections mt-2 space-y-2 border-t pt-3'
      }
    >
      <h3
        id={connectionsTitle}
        ref={linksHeading}
        tabIndex={-1}
        className={
          mailJourney
            ? 'w-fit max-w-full scroll-mt-24 rounded-sm text-sm font-medium wrap-anywhere focus:outline-2 focus:outline-offset-2 focus:outline-ring'
            : 'text-sm font-medium'
        }
      >
        {officeText('connected')}
      </h3>
      <div
        className={
          requestModule === 'mail'
            ? 'grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3'
            : 'office-profile-connection-grid grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-3'
        }
      >
        {data.related.map(({ id, kind, name }) =>
          connection(
            { id, kind },
            distinguish({ id, name }, data.related ?? []),
            officeText(kind),
          ),
        )}
      </div>
      {data.relatedPages && pager(data.relatedPages, 'relatedPage')}
    </section>
  );
  const columns: ColumnDef<ModuleRow>[] = [
    {
      id: 'name',
      header: officeText(label?.name ?? 'name'),
      cell: ({ row }) => recordButton(row.original),
    },
  ];
  if (module === 'chatSources' || module === 'notifications')
    columns.push({
      id: 'type',
      header: officeText('type'),
      cell: ({ row }) =>
        row.original.category ? officeText(row.original.category) : '',
    });
  if (module !== 'chatSources' && module !== 'acquisition')
    columns.push({
      id: 'date',
      header: officeText(taskModule ? 'due' : 'date'),
      cell: ({ row }) => date(row.original) || '—',
    });
  if (module === 'mail' || module === 'notifications')
    columns.push({
      id: 'info',
      header: officeText(module === 'mail' ? 'mailInfo' : 'info'),
      cell: ({ row }) => (
        <div className='max-w-60 truncate' title={info(row.original)}>
          {info(row.original) || '—'}
        </div>
      ),
    });
  const hint =
    module in hints ? hints[module as keyof typeof hints] : undefined;
  return (
    <div
      className={
        mailJourney
          ? 'min-w-0 space-y-4 pb-3'
          : 'office-profile-modules space-y-3'
      }
    >
      <div
        role='group'
        aria-label={officeText('controls')}
        className='office-profile-controls flex min-w-0 flex-wrap items-end gap-2 rounded-lg border bg-card p-3'
      >
        <div
          className={
            selectedId
              ? 'min-w-0 flex-1'
              : 'min-w-0 basis-full sm:flex-1 sm:basis-40'
          }
        >
          <TransferSelect
            required
            label={officeText('section')}
            value={module}
            placeholder={officeText('section')}
            options={modules
              .filter((id) => !profile.personalOnly || id !== 'acquisition')
              .map((id) => ({ id, name: officeText(id) }))}
            onChange={selectModule}
          />
        </div>
        {module === 'acquisition' && !selectedId && (
          <div className='min-w-0 basis-full sm:flex-1 sm:basis-48'>
            <TransferSelect
              label={officeText('company')}
              value={companyFilter}
              placeholder={officeText('allCompanies')}
              options={
                visible
                  ? (companies ?? []).map(({ id, name }) => ({
                      id,
                      name: companies?.some(
                        (c) => c.id !== id && c.name === name,
                      )
                        ? `${name} · ${id.slice(0, 8)}`
                        : name,
                    }))
                  : []
              }
              onChange={(company) =>
                changeFilters({
                  ...listFilters,
                  company,
                  pagination: resetPage,
                })
              }
            />
          </div>
        )}
        {module === 'chatSources' && !selectedId && (
          <div className='min-w-0 basis-full sm:flex-1 sm:basis-40'>
            <TransferSelect
              label={officeText('type')}
              value={sourceKind ?? ''}
              placeholder={officeText('allTypes')}
              options={sourceKinds.map((id) => ({ id, name: officeText(id) }))}
              onChange={(value) => {
                const next = sourceKinds.find((kind) => kind === value);
                changeFilters({
                  ...listFilters,
                  sourceKind: next,
                  pagination: resetPage,
                });
              }}
            />
          </div>
        )}
        {!selectedId && (
          <div className='relative min-w-0 flex-1 basis-32'>
            <Search
              aria-hidden
              className='pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground'
            />
            <Input
              ref={searchField}
              className='min-h-(--office-touch-target) min-w-0 w-full ps-9 scroll-mt-24'
              value={search}
              aria-label={officeText('find')}
              maxLength={140}
              placeholder={officeText('find')}
              onChange={(event) => {
                if (reviewCopy) setReviewCopy(undefined);
                changeFilters({
                  ...listFilters,
                  search: event.target.value,
                  pagination: resetPage,
                });
              }}
            />
          </div>
        )}
        <Button
          type='button'
          variant='outline'
          className='min-h-(--office-touch-target) min-w-(--office-touch-target)'
          title={officeText('refresh')}
          onClick={reload}
        >
          <RefreshCw aria-hidden />
          <span
            className={
              selectedId && mailJourney ? '' : 'sr-only sm:not-sr-only'
            }
          >
            {officeText('refresh')}
          </span>
        </Button>
        {filtered &&
          !selectedId &&
          listState !== 'forbidden' &&
          listState !== 'unauthenticated' && (
            <Button
              type='button'
              variant='outline'
              className='min-h-(--office-touch-target)'
              onClick={resetFilters}
            >
              {officeText('clear')}
            </Button>
          )}
      </div>
      {hint && !selectedId && (
        <p className='text-sm text-muted-foreground'>{officeText(hint)}</p>
      )}
      {data?.rules?.length ? (
        <div>
          <h3 className='text-sm font-medium'>{officeText('rules')}</h3>
          <dl className='mt-1 grid gap-2 sm:grid-cols-2'>
            {data.rules.map(({ id, key, value }) => (
              <div className='min-w-0 wrap-anywhere' key={id}>
                <dt className='text-sm text-muted-foreground'>{key}</dt>
                <dd className='text-sm'>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
      {selectedId ? (
        <Card
          ref={detailPanel}
          className={
            mailJourney
              ? 'gap-(--office-region-gap) px-4 py-4 min-[62rem]:px-7'
              : undefined
          }
          data-profile-task={taskModule && !target ? '' : undefined}
          data-profile-detail=''
          onKeyDown={(event) => {
            if (
              event.key !== 'Escape' ||
              event.defaultPrevented ||
              !(event.target instanceof Element) ||
              !event.currentTarget.contains(event.target) ||
              event.target.closest('[role="dialog"], [role="alertdialog"]') !==
                event.currentTarget.closest(
                  '[role="dialog"], [role="alertdialog"]',
                )
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            closeDetail();
          }}
        >
          <CardHeader
            className={
              mailJourney ? 'px-0' : 'office-profile-detail-navigation'
            }
          >
            <Button
              className={
                mailJourney
                  ? 'h-auto min-h-(--office-touch-target) max-w-full justify-self-start text-start whitespace-normal'
                  : 'min-h-(--office-touch-target) justify-self-start'
              }
              variant='outline'
              type='button'
              ref={backButton}
              onClick={closeDetail}
            >
              <ArrowLeft aria-hidden />
              {target
                ? officeText('previousRecord')
                : taskModule
                  ? officeText(module === 'calendar' ? 'backCalendar' : 'back')
                  : officeText('backList')}
            </Button>
          </CardHeader>
          <CardContent
            className={
              mailJourney
                ? 'grid min-w-0 gap-4 px-0 wrap-anywhere'
                : 'office-profile-detail-content grid gap-2 wrap-anywhere'
            }
          >
            {record ? (
              requestModule === 'mail' ? (
                <ModuleMail
                  key={key}
                  api={api}
                  profile={profile}
                  id={record.id}
                  row={record}
                >
                  {connections}
                </ModuleMail>
              ) : (
                <>
                  <header className='office-profile-record-heading'>
                    <div className='office-profile-record-context flex flex-wrap items-start gap-x-3 gap-y-1 text-sm text-muted-foreground'>
                      {record.category && (
                        <span>{officeText(record.category)}</span>
                      )}
                      <span>{profile.name}</span>
                    </div>
                    <h2 className='text-lg font-semibold'>{record.name}</h2>
                    {source?.email && <p>{source.email}</p>}
                  </header>
                  {onPhone &&
                    data?.canEditPhone &&
                    source?.kind === 'contacts' && (
                      <Button
                        type='button'
                        className='min-h-(--office-touch-target) justify-self-start'
                        variant='outline'
                        ref={phoneAction}
                        onClick={() => onPhone(source.id)}
                      >
                        <Phone aria-hidden />
                        {developmentText(language)('changePhone')}
                      </Button>
                    )}
                  {record.category === 'tasks' && (
                    <p className='office-profile-task-due'>
                      {officeText('due')}{' '}
                      {date(
                        requestModule === 'notifications' ||
                          requestModule === 'chatSources'
                          ? { ...record, instant: source?.dueAt }
                          : record,
                      ) || '—'}
                    </p>
                  )}
                  {requestModule === 'notifications' && (
                    <p>
                      {date(record)} · {info(record)}
                    </p>
                  )}
                  {connections}
                  {data?.source &&
                    data.source.kind !== 'tasks' &&
                    profile.accounts.length > 0 && (
                      <section
                        className={
                          mailJourney
                            ? 'grid min-w-0 gap-3 border-t pt-4'
                            : 'grid min-w-0 gap-2 border-t pt-3'
                        }
                      >
                        <Button
                          type='button'
                          variant='outline'
                          className='min-h-(--office-touch-target) justify-self-start'
                          aria-expanded={!!data.linkedMail}
                          ref={mailToggle}
                          onClick={() =>
                            changeFilters({
                              ...selection,
                              mailPage: mailPage ? undefined : 1,
                            })
                          }
                        >
                          <Mail aria-hidden />
                          {officeText('linkedMail')}
                        </Button>
                        {data.linkedMail && (
                          <>
                            {data.linkedMail.incomplete && (
                              <p role='status'>{officeText('partialMail')}</p>
                            )}
                            {!linkedSources.length &&
                              !data.linkedMail.incomplete && (
                                <p role='status'>
                                  {officeText('noLinkedMail')}
                                </p>
                              )}
                            {linkedSources.map(({ item, source }) =>
                              connection(
                                {
                                  kind: 'mail',
                                  id: source.id,
                                  account: source.account,
                                  revision: source.revision,
                                },
                                distinguish(item, linkedRows) ||
                                  officeText('noSubject'),
                                [date(item), item.sender, item.account]
                                  .filter(Boolean)
                                  .join(' · '),
                              ),
                            )}
                            {data.linkedMail.total > 1 &&
                              pager(data.linkedMail, 'mailPage')}
                          </>
                        )}
                      </section>
                    )}
                </>
              )
            ) : current || unavailableMail ? (
              <p role='alert'>
                {requestModule === 'mail'
                  ? moduleMailText(language)('unavailable')
                  : officeText(
                      taskModule && !target
                        ? 'taskUnavailable'
                        : 'recordUnavailable',
                    )}
              </p>
            ) : (
              <p role='status'>{officeText(module)} …</p>
            )}
          </CardContent>
        </Card>
      ) : module === 'cases' ? (
        <CaseModule
          key={searchTerm}
          profileId={profile.id}
          search={searchTerm}
          noMatches={noMatches}
          reviewCopy={setReviewCopy}
          searchCopies={async (caseSearch, signal) => {
            const result = await api.modules(
              {
                module: 'cases',
                profileId: profile.id,
                profileRevision: profile.revision,
                caseSearch,
              },
              signal,
            );
            if (!result?.caseMatches) throw Error('Missing result');
            return result.caseMatches;
          }}
          readOriginal={async (caseOriginal, signal) => {
            const result = await api.modules(
              {
                module: 'cases',
                profileId: profile.id,
                profileRevision: profile.revision,
                caseOriginal,
              },
              signal,
            );
            if (!result.caseOriginal) throw Error('Missing copy');
            return result.caseOriginal;
          }}
          data={data}
          error={error}
          reload={reload}
          back={() => selectModule('tasks')}
        />
      ) : listState === 'no-results' ? (
        <Empty role='status' className='border'>
          <EmptyDescription>{noMatches}</EmptyDescription>
        </Empty>
      ) : (
        <section
          ref={listSection}
          tabIndex={-1}
          aria-label={officeText(module)}
          className='min-w-0'
        >
          <DataTable
            showSelectedCount={false}
            columns={columns}
            data={rows}
            paginationState={pagination}
            manualPagination={Boolean(data?.list)}
            rowCount={data?.list?.count}
            onPaginationChange={(update: Updater<PaginationState>) => {
              const next =
                typeof update === 'function' ? update(pagination) : update;
              if (
                next.pageIndex === pagination.pageIndex &&
                next.pageSize === pagination.pageSize
              )
                return;
              if (data?.list)
                pendingPagination.current = {
                  scope: listScope,
                  pageKey: paginationKey(next),
                };
              changeFilters({ ...listFilters, pagination: next });
            }}
            listState={listState}
            loading={visible && !current}
            loadingIdentity={key}
            emptyMessage={label && officeText(label.empty)}
            getRowId={({ id, category, mailSource }) =>
              JSON.stringify([category, id, mailSource?.account])
            }
            summary={
              data?.incomplete
                ? officeText('partialMail')
                : data?.truncated
                  ? officeText('limited')
                  : undefined
            }
            renderCard={({ original }) => {
              const metadata = [
                original.category ? officeText(original.category) : '',
                date(original),
                info(original),
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <div className='min-w-0 space-y-1'>
                  {recordButton(original)}
                  {metadata && (
                    <p className='wrap-anywhere text-sm text-muted-foreground'>
                      {metadata}
                    </p>
                  )}
                </div>
              );
            }}
          />
        </section>
      )}
    </div>
  );
}

export default function Modules({
  api,
  profiles,
}: {
  api: Client;
  profiles: Profile[];
}) {
  const { language } = useCrmText();
  const officeText = moduleText(language);
  const selectable = profiles.filter((profile) => !profile.draft);
  const [id, setId] = useState('');
  const profile = selectable.find((item) => item.id === id);
  if (!selectable.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{officeText('title')}</CardTitle>
      </CardHeader>
      <CardContent className='min-w-0 space-y-3'>
        <TransferSelect
          label={officeText('profile')}
          value={id}
          placeholder={officeText('choose')}
          onChange={setId}
          options={selectable.map(({ id, name }) => ({
            id,
            name: selectable.some((c) => c.id !== id && c.name === name)
              ? `${name} · ${id.slice(0, 8)}`
              : name,
          }))}
        />
        {profile && (
          <ModuleResults
            api={api}
            profile={profile}
            key={`${profile.id}:${profile.revision}`}
          />
        )}
      </CardContent>
    </Card>
  );
}
