import {
  OriginalMessageText,
  ReviewValue,
} from '#components/crm/original-message-text';
import { moveLabels } from '../../../shared/office-assignment-move.js';
import {
  historyProfiles,
  historyGroups,
  historyRecipients,
  historyDestinations,
  historyLabelProfile,
} from './history-profiles.js';
import {
  assignmentPlan,
  filedContacts,
  filedContactSelection,
} from './assignment-plan.js';
import { DatePicker } from '#components/date-picker';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { createUuid } from '@nocobase/app-client';
import { useLocale } from '@nocobase/i18n/client';
import {
  ArrowLeft,
  ArrowRight,
  MousePointer2,
  MoveDiagonal,
  Search,
  GripVertical,
  Mail,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ComponentProps,
} from 'react';
import { cn } from 'cn';

import { PageContainer } from '#components/page-container';
import { DeskHeader } from '#components/crm/desk-header';
import { ProfileMailReview } from '#components/crm/mail-review';
import { useDataChange } from '../../hooks/use-data-changes.js';
import { StatusBadge } from '#components/status-badge';
import { Checkbox } from '#components/ui/checkbox';
import { Button } from '#components/ui/button';
import { Alert, AlertDescription } from '#components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';

import type {
  Catalog,
  Decision,
  MailDetail,
  MailPage,
  MailRow,
  OfficeClient,
  Profile,
  Receipt,
  Selection,
} from '../../c-contract.js';
import {
  inboxText,
  signatureLabels,
  type InboxLabel,
  type InboxText,
} from '../../locales/c-inbox.js';
import { ProfileTile } from '../profile-preview/EditorDesign.js';
import { editorText } from '../../locales/c-editor.js';
import { InboxDecision, ProfileTargets } from './InboxDecision.js';
import { useInboxDrag } from './InboxDrag.js';
import { AssignedMailRow } from './AssignedMailRow.js';
import { useTrialAccess } from '../settings/office-trial-access.js';

type Filter = 'open' | 'ambiguous' | 'later';
type ReadDialog = 'read' | 'later' | 'undo' | 'history';
type Reviewed = { value: Decision; operation: string; refreshKey: number };
type Success = {
  receipt: Receipt;
  operation: string;
  account: string;
  subject?: string;
  groupSummary?: string;
};
type PickedProfile = Pick<Profile, 'id' | 'revision'>;
type HistoryReturn = {
  row: MailRow;
  action: 'person' | 'undo' | 'move';
};
type Signature = { field: string; value: string; line: number };
type InboxDetail = MailDetail & { signature?: Signature[] };
const filters: Filter[] = ['open', 'ambiguous', 'later'];
const operationKey = () => `${Date.now()}.${createUuid()}`;
const mergeRows = (first: MailRow[], next: MailRow[]) =>
  Array.from(new Map([...first, ...next].map((row) => [row.id, row])).values());

function HistorySelect({
  t,
  ...props
}: Omit<ComponentProps<typeof OfficeSelect>, 'label'> & {
  t: InboxText;
  label: string;
}) {
  const [query, setQuery] = useState('');
  const { options, disabled, value, label } = props;
  if (options.length <= 12) return <OfficeSelect {...props} />;
  const term = query.trim().toLocaleLowerCase();
  const found = options.filter((o) =>
    o.name.toLocaleLowerCase().includes(term),
  );
  const selected = options.find((o) => o.id === value);
  const visible =
    selected && !found.includes(selected) ? [selected, ...found] : found;
  return (
    <div data-office-cluster='control' className='grid min-w-0 gap-2'>
      <Input
        type='search'
        aria-label={t('moveFilter') + ' · ' + label}
        placeholder={t('moveFilter')}
        disabled={disabled}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {term && (
        <p role='status' className='text-sm text-muted-foreground'>
          {found.length
            ? found.length + ' / ' + options.length
            : t('moveEmpty')}
        </p>
      )}
      <OfficeSelect
        {...props}
        options={visible}
        onChange={(id) => {
          setQuery('');
          props.onChange(id);
        }}
      />
    </div>
  );
}

function focusMore(list: HTMLUListElement | null, index: number) {
  requestAnimationFrame(() => {
    const next = list?.children[index];
    if (next instanceof HTMLElement && next.isConnected) {
      next.tabIndex = -1;
      next.focus();
    }
  });
}
function MoveOriginals({
  automatic = false,
  readOnly = true,
  rows,
  profileId,
  api,
  t,
  date,
}: {
  automatic?: boolean;
  readOnly?: boolean;
  rows: MailRow[];
  profileId: string;
  api: OfficeClient;
  t: InboxText;
  date: (value: string) => string;
}) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(20);
  const items = useRef<HTMLUListElement>(null);
  const term = query.trim().toLocaleLowerCase();
  const found = term
    ? rows.filter((row) =>
        (row.subject || t('noSubject')).toLocaleLowerCase().includes(term),
      )
    : rows;
  return (
    <Collapsible data-office-cluster='control' className='grid min-w-0 gap-2'>
      <CollapsibleTrigger
        render={
          <Button
            type='button'
            className='h-auto min-h-(--office-touch-target) min-w-0 whitespace-normal wrap-anywhere'
            variant='outline'
          />
        }
      >
        {t(automatic ? 'ruleExamples' : 'moveGroupList')} · {rows.length}
      </CollapsibleTrigger>
      <CollapsibleContent className='grid min-w-0 gap-2'>
        {rows.length > 5 && (
          <Input
            type='search'
            aria-label={t(automatic ? 'ruleSearch' : 'moveGroupSearch')}
            placeholder={t(automatic ? 'ruleSearch' : 'moveGroupSearch')}
            value={query}
            onChange={(event) => {
              setLimit(20);
              setQuery(event.target.value);
            }}
          />
        )}
        {term && (
          <p role='status'>
            {found.length ? found.length + ' / ' + rows.length : t('moveEmpty')}
          </p>
        )}
        <ul
          ref={items}
          className='grid max-h-80 min-w-0 gap-2 overflow-y-auto p-1'
        >
          {found.slice(0, limit).map((row) => (
            <AssignedMailRow
              key={row.id}
              readOnly={readOnly}
              row={row}
              profileId={profileId}
              api={api}
              t={t}
              date={date}
            />
          ))}
        </ul>
        {found.length > limit && (
          <Button
            type='button'
            variant='outline'
            onClick={() => {
              setLimit((n) => n + 20);
              focusMore(items.current, limit);
            }}
          >
            {t('loadMore')}
          </Button>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

function ShareRecipients({
  recipients,
  profileId,
  api,
  t,
  date,
}: {
  recipients: NonNullable<ReturnType<typeof historyRecipients>>;
  profileId: string;
  api: OfficeClient;
  t: InboxText;
  date: (value: string) => string;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase();
  const found = recipients.filter((r) =>
    r.profile.name.toLocaleLowerCase().includes(term),
  );
  return (
    <Collapsible data-office-cluster='control' className='grid min-w-0 gap-2'>
      <CollapsibleTrigger
        render={
          <Button
            type='button'
            variant='outline'
            className='h-auto min-h-(--office-touch-target) whitespace-normal'
          />
        }
      >
        {t('shareReach')} · {recipients.length}
      </CollapsibleTrigger>
      <CollapsibleContent className='grid min-w-0 gap-2'>
        {recipients.length > 5 && (
          <Input
            type='search'
            aria-label={t('shareFilter')}
            placeholder={t('shareFilter')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        {term && (
          <p role='status'>
            {found.length
              ? found.length + ' / ' + recipients.length
              : t('moveEmpty')}
          </p>
        )}
        <ul className='grid max-h-80 min-w-0 gap-2 overflow-y-auto p-1'>
          {found.map(({ profile, originals, files }) => (
            <li
              key={profile.id}
              className='grid min-w-0 gap-1 rounded-lg border p-2 wrap-anywhere'
            >
              <strong>{profile.name}</strong>
              {files > 0 && (
                <p className='text-xs text-muted-foreground'>
                  {t('shareFiles')} · {files}
                </p>
              )}
              <MoveOriginals
                data-office-cluster='control'
                rows={originals}
                profileId={profileId}
                api={api}
                t={t}
                date={date}
              />
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
function requestStatus(error: unknown) {
  return typeof error === 'object' && error && 'status' in error
    ? error.status
    : undefined;
}

function visibleEffect(selection: Selection) {
  return [
    selection.afterAssignment,
    selection.moveFrom?.account,
    selection.moveFrom?.profileId,
    selection.moveFrom?.profileRevision,
    selection.moveFrom?.operationId,
    selection.moveFrom?.roleId,
    selection.moveFrom?.companyId,
    selection.moveFrom?.contactId,
    selection.moveFrom?.companyType,
    selection.moveFrom?.contactType,
    selection.moveFrom?.linkVersion,
    selection.moveFrom?.groupVersion,
    selection.moveFrom?.ruleSince,
    selection.transferRule,
    selection.moveFrom?.shareVersion,
    selection.retainShares,
    selection.id,
    selection.revision,
    selection.profileId,
    selection.profileRevision,
    selection.roleId,
    selection.contactId,
    selection.companyId,
    selection.contactType,
    selection.companyType,
    selection.newContact,
    selection.newCompany,
    selection.phone,
    selection.jobTitle,
    selection.website,
    selection.address,
    Boolean(selection.future),
    [...(selection.more ?? [])].sort(),
  ];
}

function sameMail(row: MailRow, detail: MailRow) {
  return (
    detail.id === row.id &&
    detail.account === row.account &&
    detail.revision === row.revision
  );
}

function allowedProfiles(detail?: MailDetail) {
  return (
    detail?.profiles.filter(
      ({ draft, accounts }) => !draft && accounts.includes(detail.account),
    ) ?? []
  );
}

export default function Inbox({
  api,
  refreshKey = 0,
}: {
  api: OfficeClient;
  refreshKey?: number;
}): ReactElement {
  const { locale } = useLocale();
  const officeText = inboxText(locale);
  const design = editorText(locale);
  const format = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
    [locale],
  );
  const date = (value: string) =>
    Number.isFinite(Date.parse(value)) ? format.format(new Date(value)) : '';
  const [catalogSnapshot, setCatalogSnapshot] = useState<{
    value: Catalog;
    api: OfficeClient;
    version: number;
    refreshKey: number;
  }>();
  const catalog = catalogSnapshot?.value;
  const [catalogError, setCatalogError] = useState(false);
  const [account, setAccount] = useState('');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState<Filter>('open');
  const [list, setList] = useState<MailPage>();
  const [listError, setListError] = useState(false);
  const [loading, setLoading] = useState(true);
  const searchPending = search.trim() !== term;
  const visibleList = searchPending ? undefined : list;
  const [openCount, setOpenCount] = useState<number>();
  const [version, setVersion] = useState(0);
  const catalogReady =
    catalogSnapshot?.api === api &&
    catalogSnapshot.version === version &&
    catalogSnapshot.refreshKey === refreshKey;
  const queueLoading =
    loading ||
    searchPending ||
    (visibleList?.rows.length === 0 && !catalogReady && !catalogError);
  const [selected, setSelected] = useState<MailRow>();
  const [detailResponse, setDetailResponse] = useState<{
    row: MailRow;
    value?: InboxDetail;
    error?: InboxLabel;
    picked?: PickedProfile;
    version: number;
    refreshKey: number;
  }>();
  const [dragDetail, setDragDetail] = useState<MailDetail>();
  const [signature, setSignature] = useState<{
    mail: InboxDetail;
    findings: Signature[];
  }>();
  const [advancedRow, setAdvancedRow] = useState<MailRow>();
  const [picked, setPicked] = useState<PickedProfile>();
  const [draft, setDraft] = useState<Selection>();
  const [single, setSingle] = useState<Reviewed & { mail: MailDetail }>();
  const [reviewed, setReviewed] = useState<Reviewed>();
  const [panel, setPanel] = useState(false);
  const [dialog, setDialog] = useState<ReadDialog>();
  const [day, setDay] = useState<Date>();
  const [until, setUntil] = useState('');
  const [error, setError] = useState<InboxLabel>();
  const [notice, setNotice] = useState<InboxLabel>();
  const [pending, setPending] = useState(false);
  const [historyUndo, setHistoryUndo] = useState<{
    id: string;
    operation: string;
    subject: string;
  }>();
  const [success, setSuccess] = useState<Success>();
  const successfulProfile =
    catalogReady && success
      ? catalog?.profiles.find(
          (profile) =>
            profile.id === success.receipt.profileId &&
            !profile.draft &&
            profile.accounts.includes(success.account),
        )
      : undefined;
  const [historyProfile, setHistoryProfile] = useState('');
  const [candidate, setCandidate] = useState<{
    refreshKey: number;
    row: MailRow;
    target: string;
    roleId?: string;
    companyType?: string;
    contactType?: string;
    transferRule?: true;
    retainShares?: true;
    review?: Reviewed;
  }>();
  const [moved, setMoved] = useState(0);
  const [historyResult, setHistoryResult] = useState<{
    refreshKey: number;
    version: number;
    profileId: string;
    rows?: MailRow[];
    denied?: boolean;
  }>();
  const currentHistory =
    catalogReady &&
    catalog?.profiles.some(
      (profile) => profile.id === historyProfile && !profile.draft,
    ) &&
    historyResult?.profileId === historyProfile &&
    historyResult.refreshKey === refreshKey &&
    historyResult.version === version
      ? historyResult
      : undefined;
  const history = currentHistory?.rows;
  const grouped = useMemo(() => historyGroups(history ?? []), [history]);
  const historySearchInput = useRef<HTMLInputElement>(null);
  const [historySearch, setHistorySearch] = useState('');
  const [historyLimit, setHistoryLimit] = useState(25);
  function filterHistory(value: string) {
    setHistoryLimit(25);
    setHistorySearch(value);
  }
  const historyCards = useMemo(() => {
    const text = historySearch.trim().toLocaleLowerCase();
    return history?.flatMap((row) => {
      const members = row.operationId
        ? grouped.get(row.operationId)
        : undefined;
      if (members && members[0] !== row) return [];
      if (!text) return [row];
      // Show the actual hit. A search never changes the reviewed set.
      const hit = (members ?? [row]).find((r) =>
        [r.sender, r.address, r.alias, r.subject].some((v) =>
          v.toLocaleLowerCase().includes(text),
        ),
      );
      return hit ? [hit] : [];
    });
  }, [history, grouped, historySearch]);
  const historyError = Boolean(currentHistory && !history);
  const move =
    candidate?.refreshKey === refreshKey && history?.includes(candidate.row)
      ? candidate
      : undefined;
  const [more, setMore] = useState<{
    rows: MailRow[];
    cursor?: string;
    busy: boolean;
    error?: boolean;
  }>();
  const listRequest = useRef(0);
  const moreRequest = useRef(0);
  const mutation = useRef(false);
  const generation = useRef(0);
  const laterAttempt = useRef<{ key: string; operation: string }>(undefined);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const reviewOrigin = useRef<HTMLButtonElement>(null);
  const cancelTargetReview = useRef<HTMLButtonElement>(null);
  const assignmentAlert = useRef<HTMLDivElement>(null);
  const focusAssignmentFailure = useRef<HTMLElement | null>(null);
  const cancelUndo = useRef<HTMLButtonElement>(null);
  const undoFailure = useRef<HTMLDivElement>(null);
  const undoSubmitted = useRef<HTMLButtonElement>(null);
  const restore = useRef<HTMLElement>(undefined);
  const leavingForPanel = useRef(false);
  const queueOrigin = useRef<HTMLElement>(undefined);
  const profileOrigin = useRef<HTMLButtonElement>(null);
  const moveTarget = useRef<HTMLButtonElement>(null);
  const moveSummary = useRef<HTMLHeadingElement>(null);
  const shareOption = useRef<HTMLSpanElement>(null);
  const ruleOption = useRef<HTMLSpanElement>(null);
  const moveAction = useRef<HTMLButtonElement>(null);
  const moveStatus = useRef<HTMLParagraphElement>(null);
  const historyReturn = useRef<HistoryReturn>(undefined);
  const historyRows = useRef<HTMLUListElement>(null);
  const historyFocus = useRef<HTMLHeadingElement>(null);
  const returnToHistory = useRef(false);
  const searchFocus = useRef<HTMLInputElement>(null);
  const queueFocus = useRef<HTMLElement>(null);
  const listArea = useRef<HTMLUListElement>(null);
  const listScroll = useRef(0);
  const panelFocus = useRef<HTMLDivElement>(null);
  const refresh = useCallback(() => {
    generation.current++;
    listRequest.current++;
    moreRequest.current++;
    setLoading(true);
    setListError(false);
    setVersion((previous) => previous + 1);
  }, []);
  const invalidate = useCallback(() => {
    historyReturn.current = undefined;
    returnToHistory.current = false;
    leavingForPanel.current = false;
    setCatalogSnapshot(undefined);
    setList(undefined);
    setOpenCount(undefined);
    setSelected(undefined);
    setDetailResponse(undefined);
    setDragDetail(undefined);
    setAdvancedRow(undefined);
    setPicked(undefined);
    setDraft(undefined);
    setSingle(undefined);
    setReviewed(undefined);
    setMore(undefined);
    setSuccess(undefined);
    setSignature(undefined);
    setHistoryResult(undefined);
    setHistoryUndo(undefined);
    setCandidate(undefined);
    setMoved(0);
    setNotice(undefined);
    setError(undefined);
    setDialog(undefined);
    setPanel(false);
    refresh();
  }, [refresh]);
  useTrialAccess(null, invalidate);
  useLayoutEffect(() => {
    if (!error || !focusAssignmentFailure.current) return;
    const origin = focusAssignmentFailure.current;
    focusAssignmentFailure.current = null;
    const alert =
      dialog === 'undo' ? undoFailure.current : assignmentAlert.current;
    if (!alert) return;
    const active = alert.ownerDocument.activeElement;
    if (active === alert.ownerDocument.body || active === origin) alert.focus();
  }, [dialog, error]);
  useLayoutEffect(() => {
    const button = cancelUndo.current;
    if (
      dialog === 'undo' &&
      button?.ownerDocument.activeElement === button?.ownerDocument.body
    )
      button?.focus({ preventScroll: true });
  }, [dialog]);
  const priorContext = useRef({ api, refreshKey });
  useLayoutEffect(() => {
    if (
      priorContext.current.api !== api ||
      priorContext.current.refreshKey !== refreshKey
    ) {
      priorContext.current = { api, refreshKey };
      invalidate();
    }
  }, [api, refreshKey, invalidate]);
  useLayoutEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const relevantDetail =
    detailResponse &&
    detailResponse.row === selected &&
    detailResponse.version === version &&
    detailResponse.refreshKey === refreshKey
      ? detailResponse
      : undefined;
  const currentDetail =
    !picked || relevantDetail?.picked === picked ? relevantDetail : undefined;
  const detail = currentDetail?.value;
  const detailError = Boolean(
    (currentDetail && !detail) || (dialog === 'read' && !loading && !selected),
  );
  const detailMessage =
    currentDetail?.error ?? (detailError ? 'detailError' : 'loading');
  const reader = useRef<InboxDetail>(undefined);
  useLayoutEffect(() => {
    reader.current = dialog === 'read' ? detail : undefined;
  }, [dialog, detail]);
  const filtered = Boolean(account || search || filter !== 'open');
  const personalAccounts = (catalogReady ? (catalog?.accounts ?? []) : [])
    .filter(({ id, team }) => !team && (!account || account === id))
    .map(({ id }) => id);
  useDataChange(['workspace/profileDesk/mails'], () => {
    invalidate();
  });
  const query = useMemo(
    () => ({
      account: account || undefined,
      search: term || undefined,
      filter,
    }),
    [account, term, filter],
  );

  function clearDraft() {
    moreRequest.current++;
    setSingle(undefined);
    setPicked(undefined);
    setDraft(undefined);
    setReviewed(undefined);
    setMore(undefined);
    setError(undefined);
  }

  function select(row: MailRow, showPanel = false, focusOrigin?: HTMLElement) {
    if (mutation.current) return;
    if (focusOrigin) queueOrigin.current = focusOrigin;
    if (
      !selected ||
      !sameMail(row, selected) ||
      selected.operationId !== row.operationId
    ) {
      queueOrigin.current = focusOrigin;
      clearDraft();
      setDetailResponse(undefined);
      setSelected(row);
    }
    if (showPanel) {
      listScroll.current = listArea.current?.scrollTop ?? 0;
      setPanel(true);
      requestAnimationFrame(() => panelFocus.current?.focus());
    }
  }

  function backToQueue() {
    if (selected?.operationId && returnToHistory.current) {
      returnToHistory.current = false;
      closeSelection();
      setHistoryResult(undefined);
      leavingForPanel.current = false;
      setDialog('history');
      return;
    }
    if (selected?.operationId) closeSelection();
    else {
      clearDraft();
      setPanel(false);
    }
    requestAnimationFrame(() => {
      if (listArea.current) listArea.current.scrollTop = listScroll.current;
      const row = selected && rowButtons.current.get(selected.id);
      const origin = selected?.operationId
        ? restore.current
        : queueOrigin.current;
      (origin?.isConnected ? origin : (row ?? queueFocus.current))?.focus();
    });
  }

  function backToProfiles() {
    clearDraft();
    requestAnimationFrame(() => {
      (profileOrigin.current?.isConnected
        ? profileOrigin.current
        : panelFocus.current
      )?.focus();
    });
  }

  function choose(profile: Profile, opener?: HTMLButtonElement) {
    if (mutation.current) return;
    profileOrigin.current = opener ?? null;
    clearDraft();
    setPicked({ id: profile.id, revision: profile.revision });
    setPanel(true);
  }

  async function assignOne(
    mail: MailDetail,
    profileId: string,
    mode: 'direct' | 'check' | 'confirm' = 'direct',
    opener?: HTMLButtonElement,
  ) {
    const request = generation.current;
    const checked = mode === 'confirm' ? single : undefined;
    if (
      mode === 'confirm' &&
      (!checked || checked.mail !== detail || checked.refreshKey !== refreshKey)
    )
      return;
    const profile = allowedProfiles(mail).find((p) => p.id === profileId);
    if (!catalogReady || !profile || !begin()) return;
    const selection: Selection = {
      id: mail.id,
      revision: mail.revision,
      profileId,
      profileRevision: profile.revision,
    };
    let submitted = false;
    try {
      const decision = checked?.value ?? (await api.preview(selection));
      if (request !== generation.current) return;
      if (
        Object.keys(decision.selection).some(
          (k) => !Object.hasOwn(selection, k),
        ) ||
        JSON.stringify(visibleEffect(decision.selection)) !==
          JSON.stringify(visibleEffect(selection))
      )
        throw Object.assign(Error(), { status: 409 });
      if (mode === 'check') {
        setSingle({
          mail,
          value: decision,
          operation: operationKey(),
          refreshKey,
        });
        return;
      }
      submitted = true;
      const receipt = await api.confirm(
        decision,
        checked?.operation ?? operationKey(),
      );
      if (request !== generation.current) return;
      if (
        receipt.messageId !== mail.id ||
        receipt.profileId !== profileId ||
        receipt.contactId ||
        receipt.companyId
      )
        throw Object.assign(Error(), { status: 409 });
      setSuccess({
        receipt,
        operation: operationKey(),
        account: mail.account,
        subject: mail.subject || officeText('noSubject'),
      });
      setNotice(undefined);
      setAdvancedRow(undefined);
      finishRow(mail);
    } catch (reason) {
      if (request !== generation.current) return;
      focusAssignmentFailure.current =
        opener ?? (mode === 'direct' ? null : reviewOrigin.current);
      failed(reason);
      if (
        submitted &&
        (!requestStatus(reason) || Number(requestStatus(reason)) >= 500)
      ) {
        setError('uncertainAssignment');
        refresh();
      }
    } finally {
      if (checked) setSingle(undefined);
      end();
    }
  }

  const { drag, start, suppressClick } = useInboxDrag((row, profileId) => {
    if (mutation.current || !catalogReady) return;
    const droppedDetail =
      selected && sameMail(row, selected) ? detail : dragDetail;
    const profile = allowedProfiles(droppedDetail).find(
      ({ id }) => id === profileId,
    );
    if (!droppedDetail || !sameMail(row, droppedDetail) || !profile) {
      setError('conflict');
      return;
    }
    select(row, true);
    if (advancedRow && sameMail(advancedRow, row) && !profile.personalOnly)
      choose(profile);
    else void assignOne(droppedDetail, profileId);
    setDialog(undefined);
  }, version);

  const draggingId = drag?.row.id;
  const draggingOther = Boolean(draggingId && draggingId !== selected?.id);
  const displayedDetail: MailDetail | undefined = draggingOther
    ? dragDetail?.id === draggingId
      ? dragDetail
      : undefined
    : relevantDetail?.value;
  const advanced =
    !!displayedDetail &&
    advancedRow?.id === displayedDetail.id &&
    advancedRow.revision === displayedDetail.revision;
  const profiles = allowedProfiles(displayedDetail).filter(
    (p) => !advanced || !p.personalOnly,
  );
  const profileNames = new Map(
    historyProfiles(profiles, catalog?.scopes ?? []).map(({ id, name }) => [
      id,
      name,
    ]),
  );
  const checkedProfile =
    single && single.mail === detail && single.refreshKey === refreshKey
      ? profiles.find(
          (p) =>
            p.id === single.value.selection.profileId &&
            p.revision === single.value.selection.profileRevision,
        )
      : undefined;
  const checkedProfileLabel =
    checkedProfile &&
    (profileNames.get(checkedProfile.id) ?? checkedProfile.name);
  const target = allowedProfiles(detail).find(
    ({ id, revision }) => id === picked?.id && revision === picked.revision,
  );
  const activeDraft =
    target && detail
      ? draft?.id === detail.id &&
        draft.profileId === target.id &&
        draft.revision === detail.revision &&
        draft.profileRevision === target.revision &&
        draft.afterAssignment === selected?.operationId
        ? draft
        : assignmentPlan(
            detail,
            target,
            !selected?.operationId || catalogReady ? catalog : undefined,
            selected?.operationId,
          )
      : undefined;

  const review =
    reviewed?.refreshKey === refreshKey &&
    reviewed.value.selection.id === activeDraft?.id &&
    reviewed.value.selection.afterAssignment === activeDraft?.afterAssignment &&
    reviewed.value.selection.revision === activeDraft?.revision &&
    reviewed.value.selection.profileRevision === activeDraft?.profileRevision &&
    reviewed.value.selection.profileId === activeDraft?.profileId
      ? reviewed
      : undefined;

  useEffect(() => {
    if (target && (!activeDraft?.afterAssignment || catalogReady))
      panelFocus.current
        ?.querySelector<HTMLElement>('[data-inbox-review]')
        ?.focus();
  }, [target, activeDraft?.afterAssignment, catalogReady]);

  useEffect(() => {
    let current = true;
    api.catalog().then(
      (value) => {
        if (current) {
          setCatalogSnapshot({ value, api, version, refreshKey });
          setCatalogError(false);
        }
      },
      () => {
        if (current) {
          setCatalogSnapshot(undefined);
          setCatalogError(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [api, version, refreshKey]);

  useEffect(() => {
    if (search.trim() === term) return;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setListError(false);
      setList(undefined);
      setTerm(search.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, term]);

  useEffect(() => {
    const request = ++listRequest.current;
    let current = true;
    api.list(query).then(
      (page) => {
        if (!current || request !== listRequest.current) return;
        setList(page);
        setSelected((previous) => {
          if (previous?.operationId) return previous;
          if (!previous)
            return window.matchMedia('(min-width: 1024px)').matches
              ? page.rows[0]
              : undefined;
          const row = page.rows.find(
            ({ id, account }) =>
              id === previous.id && account === previous.account,
          );
          return row && sameMail(previous, row) ? previous : row;
        });
        setLoading(false);
        setOpenCount(page.count);
      },
      () => {
        if (!current || request !== listRequest.current) return;
        setList(undefined);
        setListError(true);
        setOpenCount(undefined);
        setLoading(false);
      },
    );
    return () => {
      current = false;
    };
  }, [api, query, version, refreshKey]);

  useEffect(() => {
    if (!selected) return;
    let current = true;
    const result = {
      row: selected,
      picked,
      refreshKey,
      version,
    };
    const request = selected.operationId
      ? api.detail(selected.id, undefined, selected.operationId)
      : api.detail(selected.id, picked ? selected.revision : undefined);
    request.then(
      (value) => {
        if (!current) return;
        setDetailResponse(
          sameMail(selected, value)
            ? { ...result, value }
            : { ...result, error: 'conflict' },
        );
      },
      (reason: unknown) => {
        if (!current) return;
        const status = Number(requestStatus(reason));
        setDetailResponse({
          ...result,
          error:
            status === 409
              ? 'conflict'
              : [401, 403, 404].includes(status)
                ? 'denied'
                : 'detailError',
        });
      },
    );
    return () => {
      current = false;
    };
  }, [api, selected, refreshKey, picked, version]);

  useEffect(() => {
    if (!draggingId || !draggingOther || !catalogReady) return;
    let current = true;
    api.detail(draggingId).then(
      (value) => {
        if (current) setDragDetail(value);
      },
      () => {
        if (current) setDragDetail(undefined);
      },
    );
    return () => {
      current = false;
      setDragDetail(undefined);
    };
  }, [api, draggingId, draggingOther, catalogReady]);

  const dismissPanel = useEffectEvent(() => {
    if (picked && !selected?.operationId) backToProfiles();
    else backToQueue();
  });
  useEffect(() => {
    if (drag || dialog || !panel) return;
    function escape(event: KeyboardEvent) {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !mutation.current
      )
        dismissPanel();
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [drag, dialog, panel]);

  useEffect(() => {
    if (
      dialog !== 'history' ||
      !catalogReady ||
      !catalog?.profiles.some(
        (profile) => profile.id === historyProfile && !profile.draft,
      )
    )
      return;
    let current = true;
    api.history(historyProfile, true).then(
      (rows) => {
        if (current)
          setHistoryResult({
            refreshKey,
            version,
            profileId: historyProfile,
            rows,
          });
      },
      (reason: unknown) => {
        if (current)
          setHistoryResult({
            refreshKey,
            version,
            profileId: historyProfile,
            denied: [401, 403, 404].includes(Number(requestStatus(reason))),
          });
      },
    );
    return () => {
      current = false;
    };
  }, [api, catalog, catalogReady, dialog, historyProfile, refreshKey, version]);

  useEffect(() => {
    if (move?.review) {
      if (
        move.row.move?.originals ||
        move.row.move?.from.shareVersion ||
        move.row.move?.from.groupVersion ||
        move.row.move?.from.ruleSince
      ) {
        moveSummary.current?.focus({ preventScroll: true });
        moveSummary.current?.scrollIntoView?.({ block: 'start' });
      } else moveAction.current?.focus();
    }
    if (moved) moveStatus.current?.focus();
  }, [
    move?.review,
    move?.row.move?.originals,
    move?.row.move?.from.groupVersion,
    move?.row.move?.from.ruleSince,
    move?.row.move?.from.shareVersion,
    moved,
  ]);

  function closeDialog() {
    if (dialog === 'undo') setError(undefined);
    if (dialog === 'undo' && historyUndo) {
      setHistoryUndo(undefined);
      setHistoryResult(undefined);
      leavingForPanel.current = false;
      setDialog('history');
      return;
    }
    if (dialog === 'history') historyReturn.current = undefined;
    setDialog(undefined);
  }

  function showHistory(profileId: string, opener: HTMLElement) {
    historyReturn.current = undefined;
    leavingForPanel.current = false;
    restore.current = opener;
    setError(undefined);
    setHistoryResult(undefined);
    setCandidate(undefined);
    setMoved(0);
    filterHistory('');
    setHistoryProfile(profileId);
    setDialog('history');
  }

  const choices = useMemo(
    () => historyProfiles(catalog?.profiles ?? [], catalog?.scopes ?? []),
    [catalog],
  );
  const destinations = historyDestinations(
    choices,
    historyProfile,
    move?.row.move,
  );
  const destination = destinations.find((p) => p.id === move?.target);
  const currentProfile = choices.find((p) => p.id === historyProfile);
  const from = move?.row.move?.from;
  const groupRows = from?.groupVersion
    ? grouped.get(from.operationId)
    : undefined;
  const automatic = useMemo(
    () =>
      from?.ruleSince
        ? history?.filter(
            (r) =>
              r.viaRule === from.operationId &&
              !r.operationId &&
              r.account === from.account,
          )
        : undefined,
    [history, from],
  );
  const recipients = useMemo(
    () =>
      move ? historyRecipients(choices, groupRows ?? [move.row]) : undefined,
    [choices, groupRows, move],
  );
  const originals = move?.row.move?.originals;
  const currentModel = catalog?.profiles.find((p) => p.id === historyProfile);
  const targetModel = catalog?.profiles.find((p) => p.id === destination?.id);
  const sourceTypes =
    from &&
    currentModel &&
    moveLabels(historyLabelProfile(currentModel), from, from);
  const targetTypes =
    from &&
    targetModel &&
    moveLabels(historyLabelProfile(targetModel), from, move);
  const sourceRole = sourceTypes?.role;
  const targetRole = targetTypes?.role;
  const oldRoleId = from?.roleId;
  const invalidClassification = !sourceTypes?.valid || !targetTypes?.valid;
  const previous = move?.row.move?.previous;
  const priorTarget =
    previous && destinations.find((p) => p.id === previous.profileId);
  const priorModel = catalog?.profiles.find((p) => p.id === priorTarget?.id);
  const priorTypes =
    from &&
    priorModel &&
    moveLabels(historyLabelProfile(priorModel), from, previous);
  const priorRole = priorTypes?.role;
  useLayoutEffect(() => {
    const origin = historyReturn.current;
    if (dialog !== 'history' || move || !origin) return;
    if (!history && !historyError && (!catalogReady || currentProfile)) return;

    historyReturn.current = undefined;
    const index =
      historyCards?.findIndex((row) => sameMail(row, origin.row)) ?? -1;
    const action = historyRows.current?.children[
      index
    ]?.querySelector<HTMLButtonElement>(
      `[data-inbox-history-action="${origin.action}"]`,
    );
    (action ?? historyFocus.current)?.focus();
  }, [
    catalogReady,
    currentProfile,
    dialog,
    history,
    historyCards,
    historyError,
    move,
  ]);

  async function changeAssignment() {
    if (
      !move?.row.move ||
      !destination ||
      !currentProfile ||
      invalidClassification ||
      (from?.groupVersion && !groupRows) ||
      !recipients ||
      !!from?.shareVersion !== !!move.retainShares ||
      !!from?.ruleSince !== !!move.transferRule ||
      !begin()
    )
      return;
    const request = generation.current;
    const { row, review } = move;
    const selection: Selection = {
      id: row.id,
      revision: row.revision,
      profileId: destination.id,
      profileRevision: destination.revision,
      moveFrom: move.row.move.from,
      ...(move.transferRule && { transferRule: true }),
      ...(move.retainShares && { retainShares: true }),
      ...(groupRows && {
        more: groupRows
          .filter((item) => item.id !== row.id)
          .map((item) => item.id)
          .sort(),
      }),
      ...(targetRole && { roleId: targetRole.id }),
      ...(from?.companyId && { companyId: from.companyId }),
      ...(from?.contactId && { contactId: from.contactId }),
      ...(targetTypes?.person && { contactType: targetTypes.person.id }),
      ...(targetTypes?.firm && { companyType: targetTypes.firm.id }),
    };
    try {
      if (!review) {
        const value = await api.preview(selection);
        if (request !== generation.current) return;
        if (
          JSON.stringify(visibleEffect(value.selection)) !==
          JSON.stringify(visibleEffect(selection))
        )
          throw Object.assign(Error(), { status: 409 });
        setCandidate({
          ...move,
          review: { value, operation: operationKey(), refreshKey },
        });
        return;
      }
      if (
        review.refreshKey !== refreshKey ||
        JSON.stringify(visibleEffect(review.value.selection)) !==
          JSON.stringify(visibleEffect(selection))
      )
        throw Object.assign(Error(), { status: 409 });
      const result = await api.confirm(review.value, review.operation);
      if (request !== generation.current) return;
      if (
        result.shareVersion !== selection.moveFrom?.shareVersion ||
        result.ruleSince !== selection.moveFrom?.ruleSince ||
        result.profileId !== destination.id ||
        result.messageId !== row.id ||
        result.companyId !== selection.companyId ||
        result.contactId !== selection.contactId ||
        JSON.stringify(result.movedIds) !==
          JSON.stringify(
            selection.more ? [row.id, ...selection.more] : undefined,
          )
      )
        throw Object.assign(Error(), { status: 409 });
      setSuccess(undefined);
      setHistoryResult(undefined);
      filterHistory('');
      setHistoryProfile(destination.id);
      setCandidate(undefined);
      setMoved(groupRows?.length ?? 1);
      setNotice(
        move.retainShares
          ? move.transferRule
            ? 'shareAndRuleDone'
            : 'shareDone'
          : move.transferRule
            ? 'moveRuleDone'
            : groupRows
              ? 'moveGroupDone'
              : 'moveDone',
      );
      refresh();
    } catch (reason) {
      if (request !== generation.current) return;
      if ([401, 403, 404, 409].includes(Number(requestStatus(reason)))) {
        setCandidate(undefined);
        setHistoryResult(undefined);
        setHistoryProfile('');
        setSuccess(undefined);
        setMoved(0);
        setNotice(undefined);
      }
      failed(reason);
    } finally {
      end();
    }
  }

  function resetView() {
    closeSelection();
    setSearch('');
    setTerm('');
    setAccount('');
    setFilter('open');
    refresh();
    searchFocus.current?.focus();
  }

  function closeSelection() {
    if (returnToHistory.current) historyReturn.current = undefined;
    returnToHistory.current = false;
    clearDraft();
    setDetailResponse(undefined);
    setAdvancedRow(undefined);
    setSelected(undefined);
    setPanel(false);
    setDialog(undefined);
  }

  function read(row: MailRow, origin?: HTMLElement) {
    if (mutation.current) return;
    leavingForPanel.current = false;
    restore.current = origin;
    select(row, false, panel ? undefined : origin);
    setDialog('read');
  }

  function openProfiles() {
    leavingForPanel.current = true;
    listScroll.current = listArea.current?.scrollTop ?? 0;
    setDialog(undefined);
    setPanel(true);
    requestAnimationFrame(() => panelFocus.current?.focus());
  }

  function reloadSelection() {
    clearDraft();
    setAdvancedRow(undefined);
    setCandidate(undefined);
    refresh();
  }

  function readNext() {
    if (loading || !list?.cursor) return;
    const cursor = list.cursor;
    const request = ++listRequest.current;
    setLoading(true);
    setListError(false);
    api.list({ ...query, cursor }).then(
      (page) => {
        if (request !== listRequest.current) return;
        setList((previous) => ({
          ...page,
          rows: mergeRows(previous?.rows ?? [], page.rows),
          complete: page.complete && Boolean(previous?.complete),
        }));
        setLoading(false);
        setOpenCount(page.count);
      },
      (reason: unknown) => {
        if (request !== listRequest.current) return;
        if (Number(requestStatus(reason)) === 409) {
          reloadSelection();
          return;
        }
        setListError(true);
        setLoading(false);
      },
    );
  }

  function readMore(cursor?: string) {
    if (!detail || more?.busy) return;
    const mail = detail;
    const request = ++moreRequest.current;
    setMore((previous) => ({ rows: previous?.rows ?? [], busy: true }));
    api
      .list({
        account: mail.account,
        search: mail.address,
        filter: 'open',
        cursor,
      })
      .then(
        (page) => {
          if (request !== moreRequest.current) return;
          const eligible = page.rows.filter(
            (row) =>
              row.id !== mail.id &&
              row.address === mail.address &&
              row.alias === mail.alias &&
              row.account === mail.account,
          );
          setMore((previous) => ({
            rows: mergeRows(previous?.rows ?? [], eligible),
            cursor: page.cursor,
            busy: false,
          }));
        },
        (reason: unknown) => {
          if (request !== moreRequest.current) return;
          const status = Number(requestStatus(reason));
          if ([401, 403, 404, 409].includes(status)) {
            failed(reason);
            return;
          }
          setMore((previous) => ({
            rows: previous?.rows ?? [],
            cursor,
            error: true,
            busy: false,
          }));
        },
      );
  }

  function begin() {
    if (mutation.current) return false;
    mutation.current = true;
    setPending(true);
    setError(undefined);
    return true;
  }

  function end() {
    mutation.current = false;
    setPending(false);
  }

  function failed(reason: unknown) {
    const status = Number(requestStatus(reason));
    setError(
      status === 409
        ? 'conflict'
        : status === 401 || status === 403 || status === 404
          ? 'denied'
          : 'writeError',
    );
    if (status === 409 || status === 401 || status === 403 || status === 404) {
      setSuccess(undefined);
      setHistoryUndo(undefined);
      setReviewed(undefined);
      setSingle(undefined);
      setDraft(undefined);
      setPicked(undefined);
      setAdvancedRow(undefined);
      setMore(undefined);
      setDetailResponse(undefined);
      if (status !== 409) {
        setList(undefined);
        setOpenCount(undefined);
        setCatalogSnapshot(undefined);
        setHistoryResult(undefined);
        setSignature(undefined);
        setSelected(undefined);
        historyReturn.current = undefined;
        returnToHistory.current = false;
        setPanel(false);
        if (dialog === 'undo') setDialog(undefined);
      } else if (dialog === 'undo') {
        setDialog(historyUndo ? 'history' : undefined);
      }
      refresh();
    }
  }

  function finishRow(row: MailRow, moreIds: string[] = []) {
    const completed = new Set([row.id, ...moreIds]);
    const remaining = list?.rows.filter(({ id }) => !completed.has(id)) ?? [];
    const index = list?.rows.findIndex(({ id }) => id === row.id) ?? 0;
    setList((value) => value && { ...value, rows: remaining });
    if (returnToHistory.current) {
      returnToHistory.current = false;
      closeSelection();
      refresh();
      leavingForPanel.current = false;
      setDialog('history');
      return;
    }
    closeSelection();
    refresh();
    const next =
      remaining[
        Math.min(Math.max(0, index), Math.max(0, remaining.length - 1))
      ];
    requestAnimationFrame(() => {
      const nextButton = next ? rowButtons.current.get(next.id) : undefined;
      (nextButton ?? queueFocus.current)?.focus();
    });
  }

  function validFiledSelection(
    candidate: Selection,
    mail: MailDetail,
    profile: Profile,
  ) {
    if (
      !catalogReady ||
      !candidate.afterAssignment ||
      candidate.afterAssignment !== selected?.operationId ||
      candidate.id !== mail.id ||
      candidate.revision !== mail.revision ||
      candidate.profileId !== profile.id ||
      candidate.profileRevision !== profile.revision
    )
      return false;
    const choices = filedContacts(mail, profile, catalog);
    if (!candidate.contactId)
      return choices.allowed && !choices.hasMatch && !!candidate.newContact;
    const option = choices.options.find(
      ({ contact }) => contact.id === candidate.contactId,
    );
    const selection = filedContactSelection(candidate, option, choices.types);
    return (
      !!selection &&
      JSON.stringify(visibleEffect(candidate)) ===
        JSON.stringify(visibleEffect(selection))
    );
  }

  async function preview(candidate: Selection) {
    if (!catalogReady || !activeDraft || !detail || !target) return;
    if (
      activeDraft.afterAssignment &&
      !validFiledSelection(candidate, detail, target)
    )
      return;
    if (!begin()) return;
    const request = generation.current;
    try {
      const selection = {
        ...candidate,
        newContact: candidate.newContact?.trim() || undefined,
        newCompany: candidate.newCompany?.trim() || undefined,
      };
      const value = await api.preview(selection);
      if (request !== generation.current) return;
      if (
        JSON.stringify(visibleEffect(value.selection)) !==
        JSON.stringify(visibleEffect(selection))
      ) {
        throw Object.assign(Error(), { status: 409 });
      }
      setReviewed({ value, operation: operationKey(), refreshKey });
    } catch (reason) {
      if (request === generation.current) failed(reason);
    } finally {
      end();
    }
  }

  async function confirm() {
    if (!catalogReady || !review || !target || !detail) return;
    const selection = review.value.selection;
    if (
      selection.afterAssignment &&
      !validFiledSelection(selection, detail, target)
    )
      return;
    if (!begin()) return;
    const request = generation.current;
    try {
      const receipt = await api.confirm(review.value, review.operation);
      if (request !== generation.current) return;
      if (
        receipt.messageId !== selection.id ||
        receipt.profileId !== selection.profileId ||
        (selection.afterAssignment &&
          selection.contactId &&
          (receipt.id !== selection.afterAssignment ||
            receipt.contactId !== selection.contactId ||
            receipt.companyId !== selection.companyId))
      )
        throw Object.assign(Error(), { status: 409 });
      setSuccess({
        receipt,
        operation: operationKey(),
        account: detail.account,
        groupSummary: selection.more?.length
          ? officeText('moveGroupHeading').replace(
              '{count}',
              String(selection.more.length + 1),
            )
          : undefined,
        subject: selection.more?.length
          ? undefined
          : detail.subject || officeText('noSubject'),
      });
      setNotice(undefined);
      finishRow(detail, review.value.selection.more);
    } catch (reason) {
      if (request === generation.current) failed(reason);
    } finally {
      end();
    }
  }

  async function undo() {
    const id = historyUndo?.id ?? success?.receipt.id;
    const operation = historyUndo?.operation ?? success?.operation;
    if (
      !catalogReady ||
      (!historyUndo && !successfulProfile) ||
      !id ||
      !operation ||
      !begin()
    )
      return;
    const request = generation.current;
    try {
      await api.undo(id, operation);
      if (request !== generation.current) return;
      if (success?.receipt.id === id) setSuccess(undefined);
      setHistoryUndo(undefined);
      setNotice('undoDone');
      setDialog(historyUndo ? 'history' : undefined);
      refresh();
    } catch (reason) {
      if (request === generation.current) {
        focusAssignmentFailure.current = undoSubmitted.current;
        failed(reason);
      }
    } finally {
      end();
    }
  }

  async function defer() {
    if (!detail) return;
    if (!day || !until) {
      setError('invalidDate');
      return;
    }
    const [hour, minute] = until.split(':').map(Number);
    const parsed = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate(),
      hour,
      minute,
    );
    if (parsed.getHours() !== hour) {
      setError('invalidDate');
      return;
    }
    if (!Number.isFinite(parsed.valueOf()) || parsed.valueOf() <= Date.now()) {
      setError('invalidDate');
      return;
    }
    if (!begin()) return;
    const request = generation.current;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const instant = parsed.toISOString();
    const key = [detail.id, detail.revision, instant, zone].join('/');
    if (laterAttempt.current?.key !== key)
      laterAttempt.current = { key, operation: operationKey() };
    try {
      await api.later(
        detail.id,
        detail.revision,
        instant,
        zone,
        laterAttempt.current.operation,
      );
      if (request !== generation.current) return;
      setSuccess(undefined);
      setNotice('deferred');
      finishRow(detail);
    } catch (reason) {
      if (request === generation.current) failed(reason);
    } finally {
      end();
    }
  }

  function showLater(opener?: HTMLElement) {
    leavingForPanel.current = false;
    restore.current = opener;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    setDay(tomorrow);
    setUntil('09:00');
    setError(undefined);
    setDialog('later');
  }

  function filtersChanged(change: () => void) {
    closeSelection();
    setLoading(true);
    setListError(false);
    setList(undefined);
    change();
  }

  return (
    <PageContainer
      className='mail-desk'
      onPointerMove={(event) => {
        if (event.pointerType !== 'mouse' || !(event.target instanceof Element))
          return;
        const cell = event.target.closest<HTMLElement>(
          '.desk-row,button:not(.desk-item):not(.desk-grip)',
        );
        if (!cell) return;
        const rect = cell.getBoundingClientRect();
        cell.style.setProperty('--mx', event.clientX - rect.left + 'px');
        cell.style.setProperty('--my', event.clientY - rect.top + 'px');
      }}
    >
      <DeskHeader
        desk='mail-desk'
        title={officeText('title')}
        actions={
          <>
            <div className='min-w-0 flex-auto sm:flex-none [&_[data-slot=field-label]]:sr-only'>
              <OfficeSelect
                label={officeText('account')}
                placeholder={officeText('allAccounts')}
                options={catalogReady ? (catalog?.accounts ?? []) : []}
                value={account}
                onChange={(value) => filtersChanged(() => setAccount(value))}
                disabled={pending || Boolean(drag)}
              />
            </div>
            <Button
              variant='outline'
              className='h-auto min-h-(--office-touch-target) max-w-full whitespace-normal'
              disabled={
                pending ||
                !!drag ||
                !catalogReady ||
                !catalog?.profiles.some((p) => !p.draft)
              }
              onClick={(event) => showHistory('', event.currentTarget)}
            >
              {officeText('assignedHistory')}
            </Button>
            <Button
              variant='outline'
              className='h-auto min-h-(--office-touch-target) max-w-full whitespace-normal'
              onClick={reloadSelection}
              disabled={loading || pending || Boolean(drag)}
            >
              <RefreshCw aria-hidden='true' />
              {officeText('refresh')}
            </Button>
          </>
        }
      />

      {catalogError && (
        <Alert variant='destructive'>
          <AlertDescription>{officeText('catalogError')}</AlertDescription>
        </Alert>
      )}
      {success && successfulProfile && (
        <section className='grid min-w-0 items-center gap-3 rounded-xl border bg-muted/40 p-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:p-4'>
          <div role='status' className='grid min-w-0 gap-1 wrap-anywhere'>
            {success.groupSummary && (
              <span className='font-semibold'>{success.groupSummary}</span>
            )}
            {success.subject && (
              <span dir='auto' className='text-start font-semibold'>
                {success.subject}
              </span>
            )}
            <span className='text-muted-foreground'>
              {successfulProfile.name} {officeText('filed')}
            </span>
          </div>
          <div
            className='flex min-w-0 flex-wrap gap-2'
            data-office-region='actions'
          >
            <Button
              className='h-auto min-h-(--office-touch-target) min-w-(--office-touch-target) max-w-full whitespace-normal'
              variant='outline'
              disabled={pending}
              onClick={(event) =>
                showHistory(success.receipt.profileId, event.currentTarget)
              }
            >
              {officeText('openResult')}
            </Button>
            <Button
              className='h-auto min-h-(--office-touch-target) min-w-(--office-touch-target) max-w-full whitespace-normal'
              variant='ghost'
              disabled={pending}
              onClick={(event) => {
                leavingForPanel.current = false;
                restore.current = event.currentTarget;
                setError(undefined);
                setHistoryUndo(undefined);
                setDialog('undo');
              }}
            >
              {officeText('undo')}
            </Button>
          </div>
        </section>
      )}
      {notice && (
        <p role='status' className='text-sm'>
          {officeText(notice)}
        </p>
      )}
      {error && !dialog && (
        <Alert
          ref={assignmentAlert}
          tabIndex={-1}
          variant='destructive'
          className='focus:outline-2 focus:outline-offset-2 focus:outline-ring'
        >
          <AlertDescription>{officeText(error)}</AlertDescription>
        </Alert>
      )}
      <div className='grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]'>
        <section
          ref={queueFocus}
          tabIndex={-1}
          className={cn(
            'desk-queue min-w-0 space-y-3 rounded-2xl border bg-card p-3 shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:p-4',
            panel && 'hidden lg:block',
          )}
          aria-label={officeText('title')}
        >
          <div
            data-office-assignment-search
            className='flex min-w-0 flex-wrap items-center gap-2'
          >
            <label className='relative grid min-w-0 flex-1 basis-44 gap-1 text-sm'>
              <Search
                aria-hidden='true'
                className='pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground'
              />
              <span className='sr-only'>{officeText('search')}</span>
              <Input
                ref={searchFocus}
                placeholder={officeText('search')}
                className='min-h-(--office-touch-target) min-w-0 ps-9'
                value={search}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  closeSelection();
                  setSearch(value);
                }}
                disabled={pending || Boolean(drag)}
              />
            </label>
            {personalAccounts.length > 0 && (
              <ProfileMailReview
                data-office-cluster='control'
                allowed={personalAccounts}
                spamEntry
                disabled={pending || Boolean(drag)}
              />
            )}
            {filtered && (
              <Button
                variant='ghost'
                className='h-auto min-h-(--office-touch-target) max-w-full whitespace-normal'
                onClick={resetView}
                disabled={pending || Boolean(drag)}
              >
                {officeText('reset')}
              </Button>
            )}
          </div>
          <div className='border-t pt-3'>
            <div
              role='group'
              aria-label={officeText('queueState')}
              className='grid w-full min-w-0 grid-cols-3 gap-1'
            >
              {filters.map((item) => (
                <Button
                  key={item}
                  variant='outline'
                  aria-pressed={filter === item}
                  className='min-h-(--office-touch-target)! min-w-0 flex-wrap border-transparent bg-transparent whitespace-normal wrap-anywhere shadow-none aria-pressed:bg-primary aria-pressed:text-primary-foreground'
                  onClick={() => {
                    if (item !== filter) filtersChanged(() => setFilter(item));
                  }}
                  disabled={pending || Boolean(drag)}
                >
                  {officeText(item)}{' '}
                  {item === 'open' && openCount !== undefined && (
                    <small>{openCount}</small>
                  )}
                  {item === 'later' &&
                    visibleList?.complete &&
                    visibleList.balance && (
                      <small>{visibleList.balance.later}</small>
                    )}
                </Button>
              ))}
            </div>
          </div>
          {visibleList?.rows.length ? (
            <div className='desk-tip flex-wrap'>
              <p className='inline-flex items-center gap-1 text-sm font-semibold text-primary'>
                <GripVertical size={16} aria-hidden='true' />
                {officeText('dragList')}
              </p>
              <ArrowRight className='ms-auto size-4' aria-hidden='true' />
              {!visibleList.complete && (
                <StatusBadge tone='warning'>
                  {officeText('partial')}
                </StatusBadge>
              )}
            </div>
          ) : visibleList && !visibleList.complete ? (
            <StatusBadge tone='warning'>{officeText('partial')}</StatusBadge>
          ) : null}
          {!searchPending && listError && (
            <Alert variant='destructive' className='justify-items-start gap-3'>
              <AlertDescription>{officeText('listError')}</AlertDescription>
              <Button
                variant='outline'
                className='min-h-(--office-touch-target)'
                onClick={() => {
                  queueFocus.current?.focus({ preventScroll: true });
                  if (visibleList?.cursor) readNext();
                  else refresh();
                }}
              >
                {officeText('retry')}
              </Button>
            </Alert>
          )}
          {queueLoading && (
            <Alert role='status'>
              <AlertDescription>{officeText('loading')}</AlertDescription>
            </Alert>
          )}
          {!queueLoading &&
            !listError &&
            visibleList &&
            visibleList.rows.length === 0 && (
              <p
                role='status'
                className='rounded-lg border bg-muted/40 p-3 text-sm wrap-anywhere'
              >
                {officeText(
                  catalogReady && catalog?.accounts.length === 0
                    ? 'noMailbox'
                    : !visibleList.complete
                      ? 'emptyPartial'
                      : filter === 'later'
                        ? 'emptyLater'
                        : filtered
                          ? 'emptyQuery'
                          : 'empty',
                )}
              </p>
            )}
          {!!visibleList?.rows.length && (
            <ul
              ref={listArea}
              className='max-h-[60dvh] min-w-0 divide-y overflow-y-auto scroll-py-3'
              aria-label={officeText('title')}
              aria-busy={queueLoading}
            >
              {visibleList?.rows.map((row) => (
                <li
                  key={row.id}
                  data-selected={selected?.id === row.id}
                  className={cn(
                    'desk-row flex min-w-0 items-center gap-1 border-s-4 border-s-transparent py-2',
                    selected?.id === row.id && 'border-s-primary bg-primary/10',
                  )}
                >
                  <Button
                    variant='ghost'
                    className='desk-grip size-11 shrink-0 touch-none cursor-grab text-primary lg:size-10 active:cursor-grabbing'
                    aria-label={officeText('choose')}
                    aria-description={row.subject || officeText('noSubject')}
                    disabled={pending}
                    onPointerDown={(event) => start(event, row, true)}
                    onClick={(event) => {
                      if (!suppressClick.current)
                        select(row, true, event.currentTarget);
                    }}
                  >
                    <GripVertical aria-hidden='true' />
                  </Button>
                  <Button
                    variant='ghost'
                    ref={(element) => {
                      if (element) rowButtons.current.set(row.id, element);
                      else rowButtons.current.delete(row.id);
                    }}
                    className='desk-item h-auto min-h-11 min-w-0 flex-1 justify-start px-2 py-1 text-start motion-reduce:transition-none'
                    aria-pressed={selected?.id === row.id}
                    disabled={pending}
                    onPointerDown={(event) => start(event, row, false)}
                    onClick={(event) => {
                      if (!suppressClick.current)
                        select(
                          row,
                          window.matchMedia('(max-width: 1023px)').matches,
                          event.currentTarget,
                        );
                    }}
                    onDoubleClick={(event) => read(row, event.currentTarget)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        read(row, event.currentTarget);
                      }
                    }}
                  >
                    <span
                      aria-hidden='true'
                      data-active={selected?.id === row.id}
                      className={cn(
                        'desk-avatar hidden size-10 shrink-0 place-items-center rounded-full text-xs font-bold sm:grid',
                        selected?.id === row.id
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {(row.sender || row.address)
                        .trim()
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((word) => word.charAt(0))
                        .join('')
                        .toLocaleUpperCase()}
                    </span>
                    <span className='grid min-w-0 flex-1 gap-0.5'>
                      <span
                        className='flex min-w-0 flex-wrap items-center justify-between gap-x-2 text-base font-semibold sm:flex-nowrap'
                        title={row.sender || row.address}
                      >
                        <span className='truncate'>
                          {row.sender || row.address}
                        </span>
                        <time
                          className='min-w-0 truncate text-xs font-normal text-muted-foreground sm:shrink-0'
                          title={date(row.received)}
                          dateTime={row.received}
                        >
                          {date(row.received)}
                        </time>
                      </span>
                      <span className='truncate' title={row.subject}>
                        {row.subject || officeText('noSubject')}
                      </span>
                      <span
                        className='truncate text-xs font-normal text-muted-foreground'
                        title={row.alias}
                      >
                        {catalog?.accounts.find(({ id }) => id === row.account)
                          ?.name ?? row.account}
                      </span>
                      {row.later && (
                        <span className='text-xs text-muted-foreground wrap-anywhere whitespace-normal'>
                          {officeText('until')} · {date(row.later)}
                        </span>
                      )}
                      {row.ambiguous && (
                        <StatusBadge
                          tone='warning'
                          className='justify-self-start'
                        >
                          {officeText('ambiguous')}
                        </StatusBadge>
                      )}
                    </span>
                  </Button>
                  <Button
                    variant='ghost'
                    className='size-11 shrink-0'
                    aria-label={officeText('read')}
                    aria-description={row.subject || officeText('noSubject')}
                    onClick={(event) => read(row, event.currentTarget)}
                    disabled={pending}
                  >
                    <MoveDiagonal aria-hidden='true' />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {visibleList?.cursor && (
            <Button
              variant='outline'
              className='h-auto min-h-(--office-touch-target) max-w-full whitespace-normal'
              disabled={queueLoading || pending || Boolean(drag)}
              onClick={readNext}
            >
              {officeText('loadMore')}
            </Button>
          )}
          {!!visibleList?.rows.length && (
            <div className='hidden items-center justify-center gap-2 border-t pt-3 text-xs text-muted-foreground lg:flex'>
              <MousePointer2 aria-hidden='true' className='size-4' />
              {officeText('doubleClick')}
            </div>
          )}
        </section>

        <div
          tabIndex={-1}
          ref={panelFocus}
          data-dragging={!!drag}
          aria-label={officeText('choose')}
          className={cn(
            'desk-side min-w-0 space-y-3 rounded-2xl border bg-card p-3 shadow-sm sm:p-4 outline-none',
            !panel && 'hidden lg:block',
            drag &&
              'fixed inset-x-0 bottom-0 z-40 block max-h-[62dvh] overflow-y-auto rounded-b-none shadow-lg lg:static lg:max-h-none lg:shadow-none',
            drag && 'lg:block',
          )}
        >
          {!drag && panel && (
            <Button
              variant='ghost'
              className={cn(
                (!selected?.operationId || (activeDraft && catalogReady)) &&
                  'lg:hidden',
              )}
              onClick={backToQueue}
              disabled={pending}
            >
              <ArrowLeft aria-hidden='true' />
              {officeText('back')}
            </Button>
          )}
          <h2 className='text-xl font-bold tracking-tight'>
            {target && !drag ? officeText('review') : officeText('choose')}
          </h2>
          {displayedDetail && (!target || drag) && (
            <div className='flex min-w-0 flex-wrap items-start justify-between gap-3 border-b pb-3'>
              <div className='min-w-0 flex-1 basis-52 wrap-anywhere'>
                <h3 className='font-semibold'>
                  {displayedDetail.sender || displayedDetail.address}
                </h3>
                <p className='text-xs text-muted-foreground'>
                  {displayedDetail.address}
                </p>
              </div>
              {!drag && selected && (
                <Button
                  variant='outline'
                  className='h-auto min-h-(--office-touch-target) max-w-full text-start whitespace-normal'
                  onClick={(event) => read(selected, event.currentTarget)}
                  disabled={pending}
                >
                  <Mail aria-hidden='true' />
                  {officeText('toMessage')}
                </Button>
              )}
            </div>
          )}
          {!selected && !drag && (
            <p className='text-sm text-muted-foreground'>
              {officeText('selectMessage')}
            </p>
          )}
          {!selected && !drag && catalog?.profiles.some((p) => !p.draft) && (
            <div className='grid min-w-0 gap-3 sm:grid-cols-2'>
              {catalog.profiles
                .filter((p) => !p.draft)
                .map((p) => (
                  <ProfileTile
                    key={p.id}
                    profile={p}
                    scope={
                      catalog.scopes.find((scope) => scope.id === p.scope)
                        ?.name ?? p.scope
                    }
                    compact
                    t={design}
                  />
                ))}
            </div>
          )}
          {!drag && !selected && catalog && !catalog.profiles.length && (
            <p className='text-muted-foreground'>{design('noProfiles')}</p>
          )}
          {(selected || drag) &&
            (!displayedDetail || (picked && !detail)) &&
            !detailError && (
              <p role='status' className='text-sm text-muted-foreground'>
                {officeText('loading')}
              </p>
            )}
          {!drag && selected && detailError && (
            <p role='alert' className='text-sm text-destructive'>
              {officeText(detailMessage)}{' '}
              <Button variant='outline' onClick={reloadSelection}>
                {officeText('retry')}
              </Button>
            </p>
          )}
          {!drag && picked && detail && !target && (
            <p role='alert' className='text-sm text-destructive'>
              {officeText(
                allowedProfiles(detail).some(({ id }) => id === picked.id)
                  ? 'profileChanged'
                  : 'denied',
              )}
            </p>
          )}
          {displayedDetail && (
            <div
              className={cn(
                !drag && (target || (picked && !detail)) && 'hidden',
              )}
            >
              {!drag && (advanced || profiles.length > 0) && (
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  {!advanced && (
                    <span className='text-xs text-muted-foreground'>
                      {officeText('directHint')}
                    </span>
                  )}
                  {(advanced || profiles.some((p) => !p.personalOnly)) && (
                    <Button
                      variant={advanced ? 'secondary' : 'ghost'}
                      size='sm'
                      className='h-auto whitespace-normal'
                      aria-pressed={advanced}
                      disabled={pending}
                      onClick={() =>
                        setAdvancedRow(advanced ? undefined : displayedDetail)
                      }
                    >
                      {officeText('advancedAssignment')}
                    </Button>
                  )}
                </div>
              )}
              <ProfileTargets
                key={displayedDetail.id}
                profiles={profiles}
                profileNames={profileNames}
                detail={displayedDetail}
                catalog={catalog}
                dropTarget={drag?.target}
                disabled={pending || !catalogReady}
                check={
                  advanced || drag || selected?.operationId
                    ? undefined
                    : (id, opener) => {
                        reviewOrigin.current = opener;
                        void assignOne(displayedDetail, id, 'check');
                      }
                }
                choose={(profile, opener) =>
                  advanced
                    ? choose(profile, opener)
                    : void assignOne(
                        displayedDetail,
                        profile.id,
                        'direct',
                        opener,
                      )
                }
                t={officeText}
              />
              {checkedProfile && detail && !drag && (
                <Dialog
                  open
                  onOpenChange={(open, event) => {
                    if (open) return;
                    if (pending) event.cancel();
                    else setSingle(undefined);
                  }}
                >
                  <DialogContent
                    initialFocus={cancelTargetReview}
                    finalFocus={() =>
                      reviewOrigin.current?.isConnected
                        ? reviewOrigin.current
                        : (queueFocus.current ?? false)
                    }
                    className='grid max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-(--office-region-inset)'
                  >
                    <DialogHeader className='max-h-[28dvh] overflow-y-auto pb-2'>
                      <DialogTitle
                        className='wrap-anywhere'
                        aria-label={officeText('checkTarget').replace(
                          '{name}',
                          () => checkedProfileLabel ?? checkedProfile.name,
                        )}
                      >
                        {officeText('checkTarget').replace(
                          '{name}',
                          () => checkedProfile.name,
                        )}
                      </DialogTitle>
                      <DialogDescription>
                        {officeText('singleEffect')}
                      </DialogDescription>
                    </DialogHeader>
                    <section
                      role='region'
                      aria-label={officeText('reviewMessage')}
                      tabIndex={0}
                      className='min-h-0 min-w-0 overflow-y-auto py-3 scroll-py-3'
                    >
                      <dl className='grid min-w-0 gap-4 rounded-lg border bg-muted/40 p-3 wrap-anywhere sm:grid-cols-2 sm:p-4'>
                        <div className='min-w-0 sm:col-span-2'>
                          <dt className='text-xs text-muted-foreground'>
                            {officeText('reviewSubject')}
                          </dt>
                          <dd
                            dir='auto'
                            className='mt-1 text-start font-semibold'
                          >
                            <ReviewValue
                              key={detail.id}
                              value={detail.subject || officeText('noSubject')}
                            />
                          </dd>
                        </div>
                        <div className='min-w-0'>
                          <dt className='text-xs text-muted-foreground'>
                            {officeText('from')}
                          </dt>
                          <dd dir='auto' className='mt-1 text-start'>
                            {detail.address}
                          </dd>
                        </div>
                        {detail.alias && (
                          <div className='min-w-0'>
                            <dt className='text-xs text-muted-foreground'>
                              {officeText('account')}
                            </dt>
                            <dd dir='auto' className='mt-1 text-start'>
                              {detail.alias}
                            </dd>
                          </div>
                        )}
                        <div className='min-w-0 sm:col-span-2'>
                          <dt className='text-xs text-muted-foreground'>
                            {officeText('reviewScope')}
                          </dt>
                          <dd dir='auto' className='mt-1 text-start'>
                            <ReviewValue
                              key={checkedProfile.id}
                              value={
                                catalog?.scopes.find(
                                  ({ id }) => id === checkedProfile.scope,
                                )?.name ?? checkedProfile.scope
                              }
                            />
                            {checkedProfileLabel !== checkedProfile.name && (
                              <span className='block text-xs text-muted-foreground'>
                                {checkedProfile.id}
                              </span>
                            )}
                          </dd>
                        </div>
                      </dl>
                    </section>
                    <DialogFooter className='mx-0 mb-0 max-h-[35dvh] min-w-0 overflow-y-auto rounded-none bg-transparent px-0 [&_button]:max-w-full [&_button]:whitespace-normal'>
                      <Button
                        ref={cancelTargetReview}
                        disabled={pending}
                        variant='outline'
                        className='min-h-(--office-touch-target)'
                        onClick={() => setSingle(undefined)}
                      >
                        {officeText('cancelSingle')}
                      </Button>
                      <Button
                        disabled={pending}
                        className='h-auto min-h-(--office-touch-target) whitespace-normal'
                        onClick={() =>
                          void assignOne(
                            detail,
                            checkedProfile.id,
                            'confirm',
                            reviewOrigin.current ?? undefined,
                          )
                        }
                      >
                        {officeText('confirmSingle')}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              )}
              {!drag && (
                <Button
                  variant='ghost'
                  disabled={pending}
                  onClick={(event) => showLater(event.currentTarget)}
                >
                  {officeText('later')}
                </Button>
              )}
            </div>
          )}
          {!drag &&
            activeDraft?.afterAssignment &&
            !catalogReady &&
            !catalogError && (
              <p role='status' className='text-sm text-muted-foreground'>
                {officeText('loading')}
              </p>
            )}
          {!drag &&
            detail &&
            target &&
            activeDraft &&
            (!activeDraft.afterAssignment || catalogReady) && (
              <InboxDecision
                key={`${detail.id}/${detail.revision}/${target.id}/${target.revision}/${activeDraft.afterAssignment ?? ''}`}
                profile={target}
                mail={detail}
                catalog={catalog}
                draft={activeDraft}
                change={(patch) => {
                  setReviewed(undefined);
                  setError(undefined);
                  setDraft({ ...activeDraft, ...patch });
                }}
                ready={catalogReady && !catalogError}
                decision={review?.value}
                pending={pending}
                preview={(selection) => {
                  void preview(selection);
                }}
                confirm={() => {
                  void confirm();
                }}
                back={
                  activeDraft.afterAssignment ? backToQueue : backToProfiles
                }
                later={activeDraft.afterAssignment ? backToQueue : showLater}
                more={more}
                onMore={() => readMore(more?.error ? more.cursor : undefined)}
                onNext={() => readMore(more?.cursor)}
                date={date}
                t={officeText}
              />
            )}
        </div>
      </div>
      {visibleList?.asOf && (
        <section className='flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs text-muted-foreground wrap-anywhere'>
          <p>
            {officeText('updated')} ·{' '}
            <time dateTime={visibleList.asOf}>{date(visibleList.asOf)}</time>
          </p>
          {visibleList.complete && visibleList.balance && (
            <dl className='flex min-w-0 flex-wrap gap-x-4 gap-y-2'>
              {(
                [
                  ['visibleCount', visibleList.balance.visible],
                  ['assignedCount', visibleList.balance.assigned],
                  ['open', visibleList.balance.open],
                  ['later', visibleList.balance.later],
                ] as const
              ).map(([label, count]) => (
                <div key={label} className='flex items-baseline gap-1'>
                  <dt>{officeText(label)}</dt>
                  <dd className='font-medium text-foreground tabular-nums'>
                    {count}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}
      {drag && (
        <>
          <svg
            aria-hidden='true'
            className='desk-link pointer-events-none fixed inset-0 z-50 h-dvh w-screen fill-none stroke-primary/55'
            viewBox={`0 0 ${window.innerWidth} ${window.innerHeight}`}
          >
            <path
              strokeWidth={2}
              d={`M${drag.startX} ${drag.startY} C${drag.startX + 80} ${drag.startY}, ${drag.x - 80} ${drag.y}, ${drag.x} ${drag.y}`}
            />
          </svg>
          <span
            aria-hidden='true'
            className='pointer-events-none fixed z-50 max-w-36 truncate rounded-lg border bg-card p-2 text-sm shadow-lg'
            style={{
              left: Math.max(4, Math.min(window.innerWidth - 150, drag.x + 8)),
              top: Math.max(4, drag.y - 48),
            }}
          >
            {drag.target
              ? officeText('dropHere')
              : drag.row.sender || drag.row.subject}
          </span>
        </>
      )}
      <Dialog
        open={Boolean(dialog) && !drag}
        onOpenChange={(open, event) => {
          if (!open && pending) {
            event.cancel();
            return;
          }
          if (!open && !drag) closeDialog();
        }}
      >
        {dialog && (
          <DialogContent
            showCloseButton={false}
            initialFocus={dialog === 'undo' ? cancelUndo : undefined}
            finalFocus={() =>
              drag || leavingForPanel.current
                ? false
                : restore.current?.isConnected &&
                    !restore.current.closest('[inert], [hidden], :disabled')
                  ? restore.current
                  : (queueFocus.current ?? false)
            }
            className={cn(
              'desk-dialog min-w-0 max-h-[90dvh] max-w-[calc(100%-1rem)] sm:max-w-2xl [&_button]:max-w-full',
              dialog === 'undo'
                ? 'grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-(--office-region-inset) sm:max-w-lg'
                : 'overflow-y-auto',
              dialog === 'history' &&
                'grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden',
            )}
          >
            <DialogHeader
              className={
                dialog === 'undo'
                  ? 'max-h-[28dvh] overflow-y-auto pe-11'
                  : 'pr-8'
              }
            >
              <DialogTitle ref={historyFocus} tabIndex={-1}>
                {officeText(
                  dialog === 'read'
                    ? 'read'
                    : dialog === 'undo'
                      ? 'undoTitle'
                      : dialog === 'history'
                        ? 'confirmedHistory'
                        : 'later',
                )}
              </DialogTitle>
              <Button
                variant='ghost'
                className='absolute top-2 right-2 size-11'
                aria-label={officeText('dismissPanel')}
                onClick={closeDialog}
                disabled={pending}
              >
                <X aria-hidden='true' />
              </Button>
              {dialog === 'undo' && (
                <DialogDescription>{officeText('undoHelp')}</DialogDescription>
              )}
            </DialogHeader>
            {dialog === 'read' && (
              <>
                {!detail && (
                  <p role={detailError ? 'alert' : 'status'}>
                    {officeText(detailMessage)}{' '}
                    {detailError && (
                      <Button variant='outline' onClick={reloadSelection}>
                        {officeText('retry')}
                      </Button>
                    )}
                  </p>
                )}
                {detail && (
                  <>
                    <div className='min-w-0 space-y-2 wrap-anywhere'>
                      <h2 className='text-lg font-semibold'>
                        {detail.subject || officeText('noSubject')}
                      </h2>
                      <div className='flex min-w-0 flex-wrap items-center gap-3'>
                        <span
                          className='desk-avatar grid size-10 shrink-0 place-items-center rounded-full text-sm'
                          aria-hidden='true'
                        >
                          {(detail.sender || detail.address)
                            .slice(0, 1)
                            .toLocaleUpperCase()}
                        </span>
                        <strong>{detail.sender || detail.address}</strong>
                        <time className='ms-auto text-xs text-muted-foreground'>
                          {date(detail.received)}
                        </time>
                        <Button
                          variant='outline'
                          className='desk-grip min-h-11 min-w-11 touch-none cursor-grab active:cursor-grabbing'
                          aria-label={officeText('dragHandle')}
                          aria-description={officeText('dragDialog')}
                          onPointerDown={(event) => start(event, detail, true)}
                          onClick={() => {
                            if (!suppressClick.current) openProfiles();
                          }}
                        >
                          <GripVertical aria-hidden='true' />
                        </Button>
                      </div>
                      <p className='text-muted-foreground'>
                        {officeText('from')} · {detail.address}
                      </p>
                      <p className='text-muted-foreground'>
                        {officeText('receivedVia')} ·{' '}
                        {catalog?.accounts.find(
                          ({ id }) => id === detail.account,
                        )?.name ?? detail.account}{' '}
                        · {detail.alias}
                      </p>
                      {detail.replyTo && detail.replyTo !== detail.address && (
                        <p>
                          {officeText('replyTo')} · {detail.replyTo}
                        </p>
                      )}
                      <OriginalMessageText
                        key={detail.revision}
                        body={detail.body}
                        language={locale}
                      />
                    </div>
                    <Collapsible
                      key={detail.revision}
                      className='space-y-2 rounded-xl border p-3'
                      onOpenChange={(open) => {
                        if (!open || signature?.mail === detail) return;
                        const request = generation.current;
                        void api.detail(detail.id, detail.revision).then(
                          (result) => {
                            if (
                              request !== generation.current ||
                              reader.current !== detail
                            )
                              return;
                            if (sameMail(detail, result))
                              setSignature({
                                mail: detail,
                                findings: result.signature ?? [],
                              });
                            else failed({ status: 409 });
                          },
                          (reason: unknown) => {
                            if (
                              request === generation.current &&
                              reader.current === detail
                            )
                              failed(reason);
                          },
                        );
                      }}
                    >
                      <CollapsibleTrigger className='font-medium max-md:min-h-(--office-touch-target)'>
                        {officeText('sign')}
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <p>{officeText('signHint')}</p>
                        {signature?.mail !== detail ? (
                          <p>{officeText('loading')}</p>
                        ) : !signature.findings.length ? (
                          <p className='text-muted-foreground'>
                            {officeText('signNone')}
                          </p>
                        ) : (
                          <ul className='space-y-1'>
                            {signature.findings.map(
                              ({ field, value, line }) => (
                                <li
                                  key={`${field}/${line}/${value}`}
                                  className='break-words'
                                >
                                  {officeText(
                                    signatureLabels.get(field.toLowerCase()) ??
                                      'signHint',
                                  )}{' '}
                                  · {value} · {officeText('line')} {line}
                                </li>
                              ),
                            )}
                          </ul>
                        )}
                      </CollapsibleContent>
                    </Collapsible>
                    <DialogFooter className='sticky -bottom-6 min-w-0 [&_button]:h-auto [&_button]:whitespace-normal'>
                      <Button
                        variant='outline'
                        className='desk-pull min-h-11 touch-none cursor-grab active:cursor-grabbing'
                        onPointerDown={(event) => start(event, detail, true)}
                        onClick={() => {
                          if (!suppressClick.current) openProfiles();
                        }}
                      >
                        <GripVertical aria-hidden='true' />
                        {officeText('dragDialog')}
                        <span aria-hidden='true' />
                        <ArrowRight aria-hidden='true' />
                      </Button>
                      <Button className='min-h-11' onClick={openProfiles}>
                        {officeText('choose')}
                      </Button>
                    </DialogFooter>
                  </>
                )}
              </>
            )}
            {dialog === 'later' && (
              <>
                <DatePicker
                  value={day}
                  onChange={setDay}
                  aria-label={officeText('until')}
                  disabled={pending}
                />
                <label className='grid gap-2'>
                  {officeText('until')}
                  <Input
                    type='time'
                    value={until}
                    onChange={(event) => setUntil(event.currentTarget.value)}
                    disabled={pending}
                  />
                </label>
                <DialogFooter>
                  <Button
                    disabled={pending || !detail}
                    onClick={() => {
                      void defer();
                    }}
                  >
                    {officeText('later')}
                  </Button>
                </DialogFooter>
              </>
            )}
            {dialog === 'undo' && (
              <>
                <div className='grid min-h-0 min-w-0 content-start gap-3 overflow-y-auto py-3 scroll-py-3'>
                  {!historyUndo &&
                    successfulProfile &&
                    success?.groupSummary && (
                      <p className='font-semibold'>{success.groupSummary}</p>
                    )}
                  {(historyUndo?.subject ||
                    (successfulProfile && success?.subject)) && (
                    <dl className='min-w-0 rounded-lg border bg-muted/40 p-3 wrap-anywhere'>
                      <dt className='text-xs text-muted-foreground'>
                        {officeText('reviewSubject')}
                      </dt>
                      <dd dir='auto' className='mt-1 text-start font-semibold'>
                        {historyUndo?.subject ||
                          (successfulProfile && success?.subject)}
                      </dd>
                    </dl>
                  )}
                  {error && (
                    <Alert
                      ref={undoFailure}
                      tabIndex={-1}
                      variant='destructive'
                      className='focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'
                    >
                      <AlertDescription>{officeText(error)}</AlertDescription>
                    </Alert>
                  )}
                </div>
                <DialogFooter className='mx-0 mb-0 max-h-[35dvh] min-w-0 overflow-y-auto rounded-none bg-transparent px-0'>
                  <Button
                    ref={cancelUndo}
                    variant='outline'
                    className='min-h-(--office-touch-target)'
                    onClick={closeDialog}
                    disabled={pending}
                  >
                    <ArrowLeft aria-hidden='true' />
                    {officeText('back')}
                  </Button>
                  <Button
                    ref={undoSubmitted}
                    className='min-h-(--office-touch-target)'
                    disabled={pending}
                    aria-busy={pending}
                    onClick={() => {
                      void undo();
                    }}
                  >
                    {officeText('undo')}
                  </Button>
                </DialogFooter>
              </>
            )}
            {dialog === 'history' && (
              <div className='grid min-h-0 min-w-0 content-start gap-4 overflow-y-auto pe-1 scroll-py-3'>
                {moved > 0 && (
                  <p ref={moveStatus} tabIndex={-1} role='status'>
                    {officeText(
                      notice === 'moveRuleDone' ||
                        notice === 'shareDone' ||
                        notice === 'shareAndRuleDone'
                        ? notice
                        : moved > 1
                          ? 'moveGroupDone'
                          : 'moveDone',
                    )}{' '}
                    · {currentProfile?.name}
                  </p>
                )}
                {!move?.review && (
                  <div className='grid min-w-0 gap-2'>
                    <HistorySelect
                      t={officeText}
                      label={officeText('currentProfile')}
                      placeholder={officeText('choose')}
                      disabled={pending || !catalogReady || !!move}
                      value={historyProfile}
                      options={choices}
                      onChange={(value) => {
                        historyReturn.current = undefined;
                        setHistoryResult(undefined);
                        setError(undefined);
                        setMoved(0);
                        filterHistory('');
                        setHistoryProfile(value);
                      }}
                    />
                  </div>
                )}
                {historyProfile && !history && !error && (
                  <Alert
                    role={
                      historyError || (catalogReady && !currentProfile)
                        ? 'alert'
                        : 'status'
                    }
                  >
                    <AlertDescription>
                      {officeText(
                        currentHistory?.denied ||
                          (catalogReady && !currentProfile)
                          ? 'denied'
                          : historyError
                            ? 'detailError'
                            : 'loading',
                      )}
                    </AlertDescription>
                  </Alert>
                )}
                {historyError && !error && !currentHistory?.denied && (
                  <Button
                    variant='outline'
                    className='h-auto min-h-(--office-touch-target) max-w-full justify-self-start whitespace-normal'
                    disabled={pending}
                    onClick={() => {
                      setCandidate(undefined);
                      setMoved(0);
                      setHistoryResult(undefined);
                      refresh();
                      historyFocus.current?.focus();
                    }}
                  >
                    {officeText('retry')}
                  </Button>
                )}
                {!move && history && (history.length > 5 || historySearch) && (
                  <div className='grid min-w-0 gap-2'>
                    <Input
                      className='min-h-(--office-touch-target)'
                      type='search'
                      ref={historySearchInput}
                      aria-label={officeText('historyFilter')}
                      placeholder={officeText('historyFilter')}
                      value={historySearch}
                      onChange={(event) => filterHistory(event.target.value)}
                    />
                    <div className='flex min-w-0 flex-wrap items-center justify-between gap-2'>
                      <p
                        role='status'
                        className='text-sm text-muted-foreground'
                      >
                        {historyCards?.length
                          ? officeText('historyMatches') +
                            ' · ' +
                            historyCards.length
                          : officeText('emptyQuery')}
                      </p>
                      {historySearch && (
                        <Button
                          type='button'
                          variant='ghost'
                          className='min-h-(--office-touch-target)'
                          onClick={() => {
                            filterHistory('');
                            historySearchInput.current?.focus();
                          }}
                        >
                          {officeText('reset')}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
                {history?.length === 0 && (
                  <p
                    role='status'
                    className='rounded-lg bg-muted/40 p-3 text-sm'
                  >
                    {officeText('emptyHistory')}
                  </p>
                )}
                {move && currentProfile ? (
                  <section className='grid min-w-0 gap-3 wrap-anywhere'>
                    <h3
                      ref={moveSummary}
                      tabIndex={-1}
                      className='scroll-mt-4 font-semibold'
                    >
                      {groupRows
                        ? officeText('moveGroupHeading').replace(
                            '{count}',
                            String(groupRows.length),
                          )
                        : move.row.subject || officeText('noSubject')}
                    </h3>
                    <p>
                      {move.row.address} · {date(move.row.received)}
                    </p>
                    {groupRows && (
                      <MoveOriginals
                        data-office-cluster='control'
                        key={String(!!move.review)}
                        rows={groupRows}
                        profileId={historyProfile}
                        api={api}
                        t={officeText}
                        date={date}
                      />
                    )}
                    {originals && (
                      <div className='grid min-w-0 gap-1 rounded-lg border p-3'>
                        <strong className='text-sm'>
                          {officeText('moveOriginals')}
                        </strong>
                        <p>
                          {officeText('company')} · {originals.company}
                        </p>
                        {originals.contact && (
                          <p>
                            {officeText('moveContact')} · {originals.contact}
                          </p>
                        )}
                      </div>
                    )}
                    {!move.review && (
                      <>
                        {sourceRole && (
                          <p>
                            {officeText('moveSourceRole')} · {sourceRole.name}
                          </p>
                        )}
                        {sourceTypes?.person && (
                          <p>
                            {officeText('personType')} ·{' '}
                            {sourceTypes.person.name}
                          </p>
                        )}
                        {sourceTypes?.firm && (
                          <p>
                            {officeText('companyType')} ·{' '}
                            {sourceTypes.firm.name}
                          </p>
                        )}
                        {priorTarget && priorTypes?.valid && (
                          <Button
                            type='button'
                            variant='outline'
                            className='h-auto min-h-(--office-touch-target) whitespace-normal text-balance'
                            disabled={pending}
                            onClick={() => {
                              setError(undefined);
                              setCandidate({
                                ...move,
                                transferRule: undefined,
                                retainShares: undefined,
                                target: priorTarget.id,
                                roleId: priorRole?.id,
                                contactType: priorTypes.person?.id,
                                companyType: priorTypes.firm?.id,
                              });
                              requestAnimationFrame(() =>
                                (
                                  ruleOption.current ??
                                  shareOption.current ??
                                  moveAction.current
                                )?.focus(),
                              );
                            }}
                          >
                            {officeText('movePrevious')} · {priorTarget.name}
                            {priorRole && ' · ' + priorRole.name}
                          </Button>
                        )}
                        <HistorySelect
                          t={officeText}
                          triggerRef={moveTarget}
                          label={officeText('moveTarget')}
                          placeholder={officeText('choose')}
                          disabled={pending}
                          value={move.target}
                          options={destinations.map((p) => ({
                            id: p.id,
                            name: p.suggested
                              ? p.name + ' · ' + officeText('moveSuggestion')
                              : p.name,
                          }))}
                          onChange={(target) => {
                            setError(undefined);
                            setCandidate({ row: move.row, refreshKey, target });
                          }}
                        />
                        {oldRoleId && destination && (
                          <HistorySelect
                            key={destination.id}
                            t={officeText}
                            label={officeText('moveNewRole')}
                            placeholder={officeText('moveSelectRole')}
                            disabled={pending}
                            value={move.roleId ?? ''}
                            options={targetTypes?.roles ?? []}
                            onChange={(roleId) => {
                              setError(undefined);
                              setCandidate({
                                ...move,
                                roleId,
                                contactType: undefined,
                                companyType: undefined,
                              });
                            }}
                          />
                        )}
                        {from?.contactType && targetTypes?.people.length ? (
                          <HistorySelect
                            key={'contact-' + move.target + (move.roleId ?? '')}
                            t={officeText}
                            label={officeText('moveNewContactType')}
                            placeholder={officeText('moveChooseType')}
                            required
                            disabled={pending}
                            value={move.contactType ?? ''}
                            options={targetTypes.people}
                            onChange={(contactType) => {
                              setError(undefined);
                              setCandidate({
                                ...move,
                                contactType,
                                companyType: undefined,
                              });
                            }}
                          />
                        ) : null}
                        {from?.companyType && targetTypes?.firms.length ? (
                          <HistorySelect
                            key={
                              'company-' +
                              move.target +
                              (move.roleId ?? '') +
                              (move.contactType ?? '')
                            }
                            t={officeText}
                            label={officeText('moveNewCompanyType')}
                            placeholder={officeText('moveChooseType')}
                            required
                            disabled={pending}
                            value={move.companyType ?? ''}
                            options={targetTypes.firms}
                            onChange={(companyType) => {
                              setError(undefined);
                              setCandidate({ ...move, companyType });
                            }}
                          />
                        ) : null}
                      </>
                    )}
                    {move.review &&
                      ((sourceRole && targetRole) || originals || groupRows ? (
                        <dl className='grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-2'>
                          {[
                            {
                              label: officeText('currentProfile'),
                              name: currentProfile.name,
                              types: sourceTypes,
                            },
                            {
                              label: officeText('moveTarget'),
                              name: destination?.name,
                              types: targetTypes,
                            },
                          ].map(({ label, name, types }) => (
                            <div
                              key={label}
                              className='grid min-w-0 content-start gap-1'
                            >
                              <dt className='text-xs text-muted-foreground'>
                                {label}
                              </dt>
                              <dd className='font-medium'>{name}</dd>
                              {types?.role && (
                                <dd className='text-sm text-muted-foreground'>
                                  {types.role.name}
                                </dd>
                              )}
                              {types?.person && (
                                <dd className='text-sm text-muted-foreground'>
                                  {officeText('personType')} ·{' '}
                                  {types.person.name}
                                </dd>
                              )}
                              {types?.firm && (
                                <dd className='text-sm text-muted-foreground'>
                                  {officeText('companyType')} ·{' '}
                                  {types.firm.name}
                                </dd>
                              )}
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <p>
                          {currentProfile.name} → {destination?.name}
                        </p>
                      ))}
                    {recipients?.length ? (
                      <div className='grid min-w-0 gap-2 rounded-lg border p-3 text-sm'>
                        <ShareRecipients
                          data-office-cluster='control'
                          key={String(!!move.review)}
                          recipients={recipients}
                          profileId={historyProfile}
                          api={api}
                          t={officeText}
                          date={date}
                        />
                        <p>{officeText('shareHelp')}</p>
                        {!move.review && (
                          <label className='flex min-h-(--office-touch-target) cursor-pointer items-center gap-2 font-medium'>
                            <Checkbox
                              ref={shareOption}
                              disabled={
                                pending || !destination || invalidClassification
                              }
                              checked={!!move.retainShares}
                              onCheckedChange={(checked) =>
                                setCandidate({
                                  ...move,
                                  retainShares: checked ? true : undefined,
                                })
                              }
                            />
                            {officeText('shareKeep')}
                          </label>
                        )}
                      </div>
                    ) : !recipients ? (
                      <p role='alert'>{officeText('denied')}</p>
                    ) : null}
                    {from?.ruleSince ? (
                      <div className='grid min-w-0 gap-2 rounded-lg border p-3 text-sm'>
                        <p className='font-medium'>
                          {officeText('ruleSince')} · {date(from.ruleSince)}
                        </p>
                        <p>
                          {move.row.address} → {move.row.alias}
                        </p>
                        <p>{officeText('moveRuleEffect')}</p>
                        {automatic?.length ? (
                          <MoveOriginals
                            data-office-cluster='control'
                            automatic
                            key={String(!!move.review)}
                            rows={automatic}
                            profileId={historyProfile}
                            api={api}
                            t={officeText}
                            date={date}
                          />
                        ) : null}
                        {!move.review && (
                          <label className='flex min-h-(--office-touch-target) cursor-pointer items-center gap-2 font-medium'>
                            <Checkbox
                              ref={ruleOption}
                              disabled={
                                pending || !destination || invalidClassification
                              }
                              checked={!!move.transferRule}
                              onCheckedChange={(checked) =>
                                setCandidate({
                                  ...move,
                                  transferRule: checked ? true : undefined,
                                })
                              }
                            />
                            {officeText('moveRule')}
                          </label>
                        )}
                      </div>
                    ) : (
                      <p>
                        {officeText(groupRows ? 'moveGroupHelp' : 'moveHelp')}
                      </p>
                    )}
                    <Button
                      className='h-auto min-h-(--office-touch-target) whitespace-normal'
                      ref={moveAction}
                      disabled={
                        pending ||
                        !destination ||
                        invalidClassification ||
                        !recipients ||
                        !!from?.shareVersion !== !!move.retainShares ||
                        !!from?.ruleSince !== !!move.transferRule ||
                        (!!move.review && move.review.refreshKey !== refreshKey)
                      }
                      onClick={() => void changeAssignment()}
                    >
                      {from?.shareVersion && move.review
                        ? officeText(
                            from.ruleSince
                              ? 'shareAndRuleReview'
                              : 'shareReview',
                          )
                        : from?.ruleSince && move.review
                          ? officeText(
                              groupRows
                                ? 'moveRuleGroupConfirm'
                                : 'moveRuleConfirm',
                            ).replace('{count}', String(groupRows?.length ?? 1))
                          : groupRows && move.review
                            ? officeText('moveGroupConfirm').replace(
                                '{count}',
                                String(groupRows.length),
                              )
                            : officeText(
                                move.review ? 'moveConfirm' : 'moveCheck',
                              )}
                    </Button>
                    {move.review && !error && (
                      <Button
                        variant='outline'
                        className='min-h-(--office-touch-target)'
                        disabled={pending}
                        onClick={() => {
                          setCandidate({
                            ...move,
                            review: undefined,
                            transferRule: undefined,
                            retainShares: undefined,
                          });
                          requestAnimationFrame(() =>
                            moveTarget.current?.focus(),
                          );
                        }}
                      >
                        {officeText('moveAdjust')}
                      </Button>
                    )}
                    <Button
                      variant='outline'
                      className='min-h-(--office-touch-target)'
                      disabled={pending}
                      onClick={() => {
                        setCandidate(undefined);
                        setError(undefined);
                        historyReturn.current = {
                          row: move.row,
                          action: 'move',
                        };
                      }}
                    >
                      {officeText('moveCancel')}
                    </Button>
                  </section>
                ) : (
                  <ul ref={historyRows} className='grid min-w-0 gap-3'>
                    {historyCards?.slice(0, historyLimit).map((row) => {
                      const members = row.operationId
                        ? grouped.get(row.operationId)
                        : undefined;
                      if (members)
                        return (
                          <li
                            key={row.operationId}
                            className='grid min-w-0 gap-2 rounded-lg border p-3 wrap-anywhere'
                          >
                            <strong>
                              {row.subject || officeText('noSubject')}
                            </strong>
                            <p className='text-sm text-muted-foreground'>
                              {row.address} · {date(row.received)}
                            </p>
                            <MoveOriginals
                              data-office-cluster='control'
                              rows={members}
                              readOnly={false}
                              profileId={historyProfile}
                              api={api}
                              t={officeText}
                              date={date}
                            />
                            {row.move?.from.profileId === historyProfile &&
                              row.move.from.profileRevision ===
                                currentProfile?.revision &&
                              row.move.targets.length > 0 && (
                                <Button
                                  variant='outline'
                                  type='button'
                                  className='min-h-(--office-touch-target) h-auto whitespace-normal'
                                  data-inbox-history-action='move'
                                  onClick={() => {
                                    setMoved(0);
                                    setError(undefined);
                                    setCandidate({
                                      row,
                                      target: '',
                                      refreshKey,
                                    });
                                  }}
                                >
                                  {officeText('moveGroup').replace(
                                    '{count}',
                                    String(members.length),
                                  )}
                                </Button>
                              )}
                          </li>
                        );
                      return (
                        <AssignedMailRow
                          key={JSON.stringify([
                            row.account,
                            row.id,
                            row.revision,
                          ])}
                          row={row}
                          profileId={historyProfile}
                          api={api}
                          t={officeText}
                          date={date}
                          undo={
                            row.operationId &&
                            row.groupSize === 1 &&
                            !row.hasRule
                              ? () => {
                                  historyReturn.current = {
                                    row,
                                    action: 'undo',
                                  };
                                  setHistoryUndo({
                                    id: row.operationId!,
                                    operation: operationKey(),
                                    subject: row.subject,
                                  });
                                  setError(undefined);
                                  setDialog('undo');
                                }
                              : undefined
                          }
                          addPerson={
                            row.canAddContact && row.operationId
                              ? () => {
                                  const profile = catalog?.profiles.find(
                                    ({ id }) => id === historyProfile,
                                  );
                                  if (!profile) return;
                                  historyReturn.current = {
                                    row,
                                    action: 'person',
                                  };
                                  returnToHistory.current = true;
                                  leavingForPanel.current = true;
                                  setDialog(undefined);
                                  select(row, true);
                                  choose(profile);
                                }
                              : undefined
                          }
                          changeProfile={
                            !!row.hasRule === !!row.move?.from.ruleSince &&
                            (!row.hasRule ||
                              (!row.manualOnly && !!row.alias)) &&
                            !row.move?.from.groupVersion &&
                            (row.groupSize ?? 1) === 1 &&
                            row.move?.from.profileId === historyProfile &&
                            row.move?.from.profileRevision ===
                              currentProfile?.revision &&
                            row.move?.targets.length
                              ? () => {
                                  setMoved(0);
                                  setError(undefined);
                                  setCandidate({ row, target: '', refreshKey });
                                }
                              : undefined
                          }
                        />
                      );
                    })}
                  </ul>
                )}
                {!move &&
                  historyCards &&
                  historyCards.length > historyLimit && (
                    <Button
                      type='button'
                      variant='outline'
                      onClick={() => {
                        setHistoryLimit((limit) => limit + 25);
                        focusMore(historyRows.current, historyLimit);
                      }}
                    >
                      {officeText('loadMore')}
                    </Button>
                  )}
                {error && (
                  <p role='alert' className='text-destructive'>
                    {officeText(error)}
                  </p>
                )}
              </div>
            )}
            {dialog === 'history' && (
              <DialogFooter>
                <Button
                  variant='outline'
                  className='min-h-(--office-touch-target)'
                  disabled={pending}
                  onClick={closeDialog}
                >
                  {officeText('back')}
                </Button>
              </DialogFooter>
            )}
            {error && dialog !== 'undo' && dialog !== 'history' && (
              <p role='alert' className='text-destructive'>
                {officeText(error)}
              </p>
            )}
          </DialogContent>
        )}
      </Dialog>
    </PageContainer>
  );
}
