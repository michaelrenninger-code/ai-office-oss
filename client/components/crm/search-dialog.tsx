import { CrmProfileSelect } from './crm-profile-select.js';
import { useDirectory } from '#components/crm/directory-data';
import { ContactReach, CompanyInfo } from './demometal-directory.js';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useQuery } from '@tanstack/react-query';
import { Command as CommandPrimitive } from 'cmdk';
import { RotateCw, Search, Sigma, Sparkles } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../ui/button.js';
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '../ui/command.js';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog.js';
import { OfficeSelect } from '#components/office/OfficeSelect';
import {
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '../ui/sidebar.js';
import { Spinner } from '../ui/spinner.js';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip.js';
import {
  toText,
  useCrmApi,
  useCrmScopeKey,
  useCrmText,
  useEvidenceQuery,
  useMetadata,
  type CrmRecord,
  type Entity,
  type Metadata,
} from './api.js';
import {
  useAgentReadiness,
  useAssistantSwitchedOff,
  useSearchAnswer,
} from './agent-chat/ask.js';
import { SearchAnswer } from './agent-chat/search-answer.js';
import {
  SEARCH_SHORTCUT,
  searchWords,
  useGlobalSearch,
  type GlobalSearch,
} from './global-search-state.js';
import { ENTITY_ICONS } from './entity-icons.js';
import { useDebounced } from './record-search.js';
import { SearchRow } from './search-results.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { officeFormulaText } from '../../locales/office-formula.js';
import type { Entry } from '../../pages/settings/office-directory.js';
import { useTrialAccess } from '../../pages/settings/office-trial-access.js';
import type { FormulaResult } from '../../../server/providers/crm/office-formula.js';

// The global search's dialog and its menu entry (global-search.tsx holds
// the state): a command palette over the page, finding records by keyword,
// or asking the assistant, which opens its panel on the question.

interface SearchGroup {
  entity: Entity;
  total: number;
  rows: CrmRecord[];
  titles: Record<string, string>;
}

type FormulaProfile = Pick<Entry, 'profileId' | 'name' | 'inactive'>;

interface FormulaSearchRow {
  recordId?: string;
  recordName?: string;
  tableId: string;
  tableName: string;
  fieldId: string;
  fieldName: string;
  result: FormulaResult;
}

interface FormulaSearchResponse {
  revision: number;
  profileId: string;
  rows: FormulaSearchRow[];
  count: number;
}

function useProfileFormulaSearch(typed: string, q: string, enabled: boolean) {
  const [selection, setSelection] = useState<{
    id: string;
    scope: string;
    tableId?: string;
  }>();
  const reports = useCan(
    { resource: { type: 'page', id: 'crm-reports' }, action: 'access' },
    { enabled },
  );
  const workspace = useEvidenceQuery<Pick<Metadata, 'settingsAccess'>>(
    'workspace',
    reports.can && !reports.isPending && !reports.error,
  );
  const allowed =
    workspace.data?.settingsAccess === true &&
    !workspace.isFetching &&
    !workspace.isError &&
    !workspace.isPaused &&
    !workspace.isPlaceholderData;
  const directory = useEvidenceQuery<FormulaProfile[]>(
    'systemSettings/officeDirectory',
    allowed,
  );
  const { refetch: refreshProfiles } = directory;
  const selectedId = selection?.id ?? '';
  const withdrawSelection = useCallback(() => {
    if (!selectedId) return;
    setSelection(undefined);
    if (allowed && !document.hidden) void refreshProfiles();
  }, [selectedId, allowed, refreshProfiles]);
  useTrialAccess(selectedId, withdrawSelection);
  const profiles =
    allowed &&
    !directory.isFetching &&
    !directory.isError &&
    !directory.isPaused &&
    !directory.isPlaceholderData
      ? (directory.data?.filter((entry) => !entry.inactive) ?? [])
      : [];
  const profileId =
    selection?.scope === directory.accessScope &&
    profiles.some((entry) => entry.profileId === selection?.id)
      ? selection?.id
      : undefined;
  const catalog = useEvidenceQuery<{
    profileId: string;
    schemaRevision: number;
    tables: { id: string; name: string }[];
  }>(
    `systemSettings/officeProfile/businessRecords?profileId=${encodeURIComponent(profileId ?? '')}`,
    Boolean(profileId),
    profileId,
  );
  const tables =
    profileId &&
    !catalog.isFetching &&
    !catalog.isError &&
    !catalog.isPaused &&
    !catalog.isPlaceholderData &&
    catalog.data?.profileId === profileId
      ? catalog.data.tables
      : [];
  const tableId = selection?.tableId;
  const acrossTables = tableId === 'all';
  const eligible = acrossTables
    ? tables.length > 0
    : !tableId || tables.some((t) => t.id === tableId);
  const params = new URLSearchParams({
    profileId: profileId ?? '',
    search: q,
    view: acrossTables
      ? 'allRecordSearch'
      : tableId
        ? 'recordSearch'
        : 'search',
    ...(tableId && !acrossTables && { tableId }),
  });
  const ready = Boolean(profileId && eligible && q && typed === q);
  const query = useEvidenceQuery<FormulaSearchResponse>(
    `systemSettings/officeProfile/formulaResults?${params}`,
    ready,
    profileId,
  );
  const report = query.data;
  return {
    profiles,
    profileId,
    tables,
    tableId,
    selectTable: (id: string) =>
      setSelection(
        (current) => current && { ...current, tableId: id || undefined },
      ),
    select: (id: string) => {
      const scope = directory.accessScope;
      setSelection(id && scope ? { id, scope } : undefined);
    },
    report:
      ready &&
      !query.isFetching &&
      !query.isError &&
      !query.isPaused &&
      !query.isPlaceholderData &&
      report &&
      report.profileId === profileId &&
      (!tableId || report.revision === catalog.data?.schemaRevision) &&
      report.rows.every(
        (row) =>
          row.result.ok &&
          (tableId
            ? (acrossTables
                ? tables.some((t) => t.id === row.tableId)
                : row.tableId === tableId) &&
              row.recordId &&
              row.recordName
            : !row.recordId),
      )
        ? report
        : undefined,
    failed:
      (ready && query.isError && !query.isFetching) ||
      Boolean(profileId && !eligible && !catalog.isFetching),
    pending: ready && !query.isError && (query.isPending || query.isFetching),
  };
}

function formulaReportHref(profileId: string, filters: Record<string, string>) {
  const params = new URLSearchParams({
    scope: 'mine',
    section: 'reports.formulas',
    formulaProfile: profileId,
    ...filters,
  });
  return `/reports?${params}`;
}

function formulaValue(
  result: FormulaResult,
  language: string | undefined,
  text: ReturnType<typeof officeFormulaText>,
) {
  if (!result.ok) return '';
  const decimal = result.value.replace(/(\.\d*?[1-9])0+$|\.0+$/u, '$1');
  const value = language?.startsWith('de')
    ? decimal.replace('.', ',')
    : decimal;
  if (result.unit === 'scalar') return `${result.rounded ? '≈ ' : ''}${value}`;
  const unit = result.unit === 'piece' ? text('piece') : result.unit;
  return `${result.rounded ? '≈ ' : ''}${value} ${unit}`;
}

function formulaItemKey(profileId: string, row: FormulaSearchRow) {
  return `formula:${profileId}:${row.tableId}:${row.fieldId}:${row.recordId ?? ''}`;
}

export function GlobalSearchDialog(): ReactElement | null {
  const search = useGlobalSearch();
  const { text } = useCrmText();
  const inputRef = useRef<HTMLInputElement>(null);
  if (!search) return null;
  return (
    <>
      {/* Where the dialog is: ⌘K acts only here (global-search.tsx). */}
      <span data-crm-search-host hidden />
      <Dialog open={search.open} onOpenChange={search.setOpen}>
        <DialogContent
          // Told apart from other dialogs by ⌘K (global-search.tsx).
          data-crm-search
          showCloseButton={false}
          initialFocus={inputRef}
          // A palette sits high and narrow, its results growing downward.
          className='top-[8svh] max-h-[calc(100dvh-8svh-1rem)] translate-y-0 grid-rows-[minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:top-[12svh] sm:max-h-[calc(100dvh-12svh-1rem)] sm:max-w-2xl'
        >
          <DialogTitle className='sr-only'>
            {text('globalSearch.dialogTitle')}
          </DialogTitle>
          {search.open && <SearchPanel search={search} inputRef={inputRef} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function SearchPanel({
  search,
  inputRef,
}: {
  search: GlobalSearch;
  inputRef: RefObject<HTMLInputElement | null>;
}): ReactElement {
  const { text, language } = useCrmText();
  const { data: meta } = useMetadata();
  const directory = useDirectory().data;
  const readiness = useAgentReadiness();
  const answers = useSearchAnswer();
  // A question asked here, answered in the dialog: kept as a conversation
  // only when the person goes on asking, discarded when they leave it (back
  // to the results, or the dialog closed).
  const [answer, setAnswer] = useState<{
    question: string;
    id: string | null;
    error?: unknown;
  } | null>(null);
  const pendingRef = useRef<{ id: string | null } | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const restoreInput = useRef(false);
  const showingAnswer = answer !== null;
  useLayoutEffect(() => {
    if (showingAnswer) backRef.current?.focus();
    else if (restoreInput.current) {
      restoreInput.current = false;
      inputRef.current?.focus();
    }
  }, [inputRef, showingAnswer]);
  // The latest hook value, read when the dialog closes; only an unmount
  // discards, never a change of the hook's identity.
  const answersRef = useRef(answers);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  useEffect(
    () => () => {
      // The dialog closed on an answer not kept.
      const id = pendingRef.current?.id;
      pendingRef.current = null;
      if (id) answersRef.current.discard(id, true);
    },
    [],
  );
  const navigate = useNavigate();
  const api = useCrmApi();
  const scopeKey = useCrmScopeKey();
  // Not while the assistant is switched off (useAssistantSwitchedOff).
  const switchedOff = useAssistantSwitchedOff();
  const assistantOn = Boolean(meta?.assistant) && !switchedOff;
  const aiReady = assistantOn && readiness.state === 'ready';
  const aiReason =
    readiness.state === 'unavailable'
      ? readiness.reason
      : toText(text('assistantLoading'));
  const typed = search.value.trim();
  const q = useDebounced(typed, 200);
  const formulas = useProfileFormulaSearch(typed, q, !answer);
  const businessText = officeBusinessRecordText(language);
  const formulaText = officeFormulaText(language);
  const formulaProfile = formulas.profileId;
  const formulaReport = formulas.report;
  const results = useQuery({
    queryKey: [...scopeKey, 'global-search', q],
    queryFn: () =>
      api<{ data: SearchGroup[] }>(`search?q=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
    staleTime: 30000,
    // A refusal (an over-long text) answers the same however often asked.
    retry: false,
  });
  const currentQuery = Boolean(q && q === typed);
  const groups =
    currentQuery && !results.isError ? (results.data?.data ?? []) : [];
  const words = searchWords(q);
  const go = (path: string): void => {
    search.setOpen(false);
    void navigate(path);
  };
  // Asking the assistant: answered here, in a conversation of its own that
  // stays only if the person goes on asking.
  const ask = (): void => {
    if (!aiReady || !readiness.agent || !typed) return;
    const question = typed;
    const request: { id: string | null } = { id: null };
    pendingRef.current = request;
    setAnswer({ question, id: null });
    answers
      .start(question)
      .then((id) => {
        if (pendingRef.current !== request) {
          answersRef.current.discard(id, true);
          return;
        }
        request.id = id;
        setAnswer({ question, id });
      })
      .catch((error: unknown) => {
        if (pendingRef.current === request)
          setAnswer({ question, id: null, error });
      });
  };
  // The active option must belong to the currently visible result list.
  const formulaAll = `formula:${formulaProfile}:${formulas.tableId ?? ''}:all`;
  const optionKeys = [
    ...groups.flatMap((group) => [
      ...group.rows.map((row) => `${group.entity}:${toText(row.id)}`),
      ...(group.total > group.rows.length ? [`${group.entity}:all`] : []),
    ]),
    ...(formulaProfile && formulaReport
      ? [
          ...formulaReport.rows.map((row) =>
            formulaItemKey(formulaProfile, row),
          ),
          ...(formulaReport.rows.length &&
          formulaReport.count > formulaReport.rows.length
            ? [formulaAll]
            : []),
        ]
      : []),
    ...(aiReady && typed ? ['ask'] : []),
  ];
  const [selected, setSelected] = useState('');
  const currentSelection = optionKeys.includes(selected)
    ? selected
    : (optionKeys[0] ?? '');

  const placeholder = toText(text('globalSearch.placeholder'));

  const resultsPanel = (
    <Command
      hidden={showingAnswer}
      // cmdk names its input by this label.
      label={placeholder}
      shouldFilter={false}
      loop
      value={currentSelection}
      onValueChange={setSelected}
      className='min-h-0 min-w-0 rounded-none! bg-popover p-0'
    >
      <div className='flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3'>
        {results.isFetching ? (
          <Spinner
            aria-hidden='true'
            className='size-4 shrink-0 text-muted-foreground'
          />
        ) : (
          <Search className='size-4 shrink-0 text-muted-foreground' />
        )}
        <CrmProfileSelect profiles={meta?.recordProfiles} />
        <CommandPrimitive.Input
          ref={inputRef}
          value={search.value}
          onValueChange={(value) => {
            setSelected('');
            search.setValue(value);
          }}
          placeholder={
            formulaProfile ? formulaText('quantitySearchHint') : placeholder
          }
          aria-label={placeholder}
          // The server takes up to 100 characters.
          maxLength={100}
          className='h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm'
        />
      </div>
      {formulas.profiles.length > 0 && (
        <div
          className='flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5'
          onKeyDown={(event) => {
            // Profile keys reach this wrapper from the trigger and the portalled list.
            if (
              event.key !== 'Escape' &&
              !(
                event.key.toLowerCase() === 'k' &&
                (event.ctrlKey || event.metaKey)
              )
            )
              event.stopPropagation();
          }}
        >
          <Sigma
            aria-hidden='true'
            className='size-4 shrink-0 text-muted-foreground'
          />
          <div className='flex min-w-0 flex-1 flex-wrap gap-2'>
            <OfficeSelect
              label={formulaText('profile')}
              hideLabel
              className='min-w-0 flex-[1_1_12rem]'
              value={formulaProfile ?? ''}
              placeholder={formulaText('chooseProfile')}
              onChange={formulas.select}
              options={formulas.profiles.map(({ profileId: id, name }) => ({
                id,
                name,
              }))}
            />
            {formulaProfile &&
              (formulas.tables.length > 0 || formulas.tableId) && (
                <OfficeSelect
                  label={businessText('table')}
                  hideLabel
                  className='min-w-0 flex-[1_1_12rem]'
                  value={formulas.tableId ?? ''}
                  placeholder={businessText('profile')}
                  onChange={formulas.selectTable}
                  options={[
                    ...formulas.tables,
                    { id: 'all', name: businessText('allTables') },
                  ]}
                />
              )}
          </div>
        </div>
      )}
      <CommandList className='min-h-0 max-h-[min(60svh,34rem)] p-1'>
        {!typed ? (
          <div className='flex flex-col gap-1 px-3 py-6 text-center text-sm text-muted-foreground'>
            <p>{text('globalSearch.hint')}</p>
            {aiReady && <p>{text('globalSearch.hintAsk')}</p>}
          </div>
        ) : currentQuery && results.isError ? (
          <div
            role='alert'
            className='flex flex-col items-center gap-2 px-3 py-6 text-sm text-muted-foreground'
          >
            {text('globalSearch.failed')}
            <Button
              variant='outline'
              size='sm'
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.stopPropagation();
              }}
              onClick={() => void results.refetch()}
            >
              <RotateCw />
              {text('globalSearch.retry')}
            </Button>
          </div>
        ) : !currentQuery || !results.data ? (
          <p
            role='status'
            className='flex items-center justify-center gap-2 px-3 py-6 text-sm text-muted-foreground'
          >
            <Spinner className='size-3.5' />
            {text('globalSearch.searching')}
          </p>
        ) : (
          !groups.length &&
          !formulaProfile && (
            <p className='px-3 py-6 text-center text-sm text-muted-foreground'>
              {text('globalSearch.noResults')}
            </p>
          )
        )}
        {groups.map((group) => {
          // Each kind's menu icon, beside its group of results.
          const Icon = ENTITY_ICONS[group.entity];
          const list = toText(text(`entities.${group.entity}`));
          return (
            <CommandGroup
              key={group.entity}
              heading={
                <span className='inline-flex items-center gap-1.5'>
                  <Icon className='size-3.5' />
                  {`${list} · ${String(group.total)}`}
                </span>
              }
            >
              {group.rows.map((row) => (
                <CommandItem
                  key={toText(row.id)}
                  value={`${group.entity}:${toText(row.id)}`}
                  onSelect={() => go(`/${group.entity}/${toText(row.id)}`)}
                >
                  <span className='grid min-w-0 flex-1 gap-1'>
                    <SearchRow
                      entity={group.entity}
                      record={row}
                      titles={group.titles}
                      words={words}
                    />
                    {group.entity === 'contacts' && (
                      <ContactReach
                        person={directory?.contacts[toText(row.id)]}
                        phone
                      />
                    )}
                    {group.entity === 'companies' && (
                      <CompanyInfo
                        company={directory?.companies[toText(row.id)]}
                        compact
                      />
                    )}
                  </span>
                </CommandItem>
              ))}
              {group.total > group.rows.length && (
                <CommandItem
                  value={`${group.entity}:all`}
                  onSelect={() =>
                    go(
                      `/${group.entity}?${new URLSearchParams({ search: q }).toString()}`,
                    )
                  }
                  className='text-muted-foreground'
                >
                  <span className='pl-6'>
                    {text('globalSearch.showAllIn', {
                      list,
                      count: group.total,
                    })}
                  </span>
                </CommandItem>
              )}
            </CommandGroup>
          );
        })}
        {formulaProfile && formulaReport && formulaReport.rows.length > 0 && (
          <CommandGroup
            heading={
              <span className='inline-flex items-center gap-1.5'>
                <Sigma aria-hidden='true' className='size-3.5' />
                {`${formulaText('searchResults')} · ${String(formulaReport.count)}`}
              </span>
            }
          >
            {formulaReport.rows.map((row) => (
              <CommandItem
                key={formulaItemKey(formulaProfile, row)}
                value={formulaItemKey(formulaProfile, row)}
                onSelect={() =>
                  go(
                    formulaReportHref(
                      formulaProfile,
                      row.recordId
                        ? {
                            formulaView:
                              formulas.tableId === 'all'
                                ? 'allRecords'
                                : 'records',
                            formulaBusinessTable: row.tableId,
                            formulaRecord: row.recordId,
                            formulaField: row.fieldId,
                          }
                        : {
                            formulaTable: row.tableId,
                            formulaField: row.fieldId,
                          },
                    ),
                  )
                }
              >
                <span className='grid min-w-0 flex-1'>
                  <span
                    className='truncate'
                    title={row.recordName ?? row.fieldName}
                  >
                    {row.recordName ?? row.fieldName}
                  </span>
                  <span
                    className='truncate text-xs text-muted-foreground'
                    title={
                      row.recordId
                        ? (formulas.tableId === 'all'
                            ? row.tableName + ' · '
                            : '') + row.fieldName
                        : row.tableName
                    }
                  >
                    {row.recordId
                      ? (formulas.tableId === 'all'
                          ? row.tableName + ' · '
                          : '') + row.fieldName
                      : row.tableName}
                  </span>
                </span>
                <CommandShortcut className='max-w-[40%] shrink truncate'>
                  {formulaValue(row.result, language, formulaText)}
                </CommandShortcut>
              </CommandItem>
            ))}
            {formulaReport.count > formulaReport.rows.length && (
              <CommandItem
                value={formulaAll}
                onSelect={() =>
                  go(
                    formulaReportHref(formulaProfile, {
                      formulaSearch: q,
                      ...(formulas.tableId && {
                        formulaView:
                          formulas.tableId === 'all' ? 'allRecords' : 'records',
                        ...(formulas.tableId !== 'all' && {
                          formulaBusinessTable: formulas.tableId,
                        }),
                      }),
                    }),
                  )
                }
                className='text-muted-foreground'
              >
                <span className='pl-6'>
                  {text('globalSearch.showAllIn', {
                    list: formulaText('searchResults'),
                    count: formulaReport.count,
                  })}
                </span>
              </CommandItem>
            )}
          </CommandGroup>
        )}
        {formulas.pending && (
          <p
            role='status'
            className='flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground'
          >
            <Spinner className='size-3.5' />
            {formulaText('reportLoading')}
          </p>
        )}
        {(formulas.failed || formulaReport?.rows.length === 0) && (
          <p role='status' className='px-3 py-2 text-sm text-muted-foreground'>
            {formulaText(formulas.failed ? 'reportLoadFailed' : 'reportEmpty')}
          </p>
        )}
        {/* Asking the AI stays in view at the list's foot however many
          results scroll above it. */}
        {assistantOn && typed && (
          <CommandGroup className='sticky -bottom-1 -mx-1 -mb-1 border-t border-border bg-popover p-1'>
            <CommandItem value='ask' disabled={!aiReady} onSelect={ask}>
              <Sparkles className='text-primary' />
              <span className='truncate'>
                {text('globalSearch.askAbout', { text: typed })}
              </span>
            </CommandItem>
            {/* Why it cannot be asked, in the open: a disabled row takes no
                pointer, so a tooltip would never show (I7). */}
            {!aiReady && (
              <p className='px-2 pb-1.5 pl-8 text-xs text-muted-foreground'>
                {aiReason}
              </p>
            )}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  );

  return (
    <>
      {resultsPanel}
      {answer && (
        <SearchAnswer
          conversationId={answer.id}
          question={answer.question}
          error={answer.error}
          backRef={backRef}
          onBack={(running) => {
            pendingRef.current = null;
            if (answer.id) answers.discard(answer.id, running);
            restoreInput.current = true;
            setAnswer(null);
          }}
          onContinue={() => {
            if (!answer.id) return;
            const id = answer.id;
            pendingRef.current = null;
            search.setOpen(false);
            search.setValue('');
            void answers.keep(id).catch(() => undefined);
          }}
        />
      )}
    </>
  );
}

// The search's button at the right of the sidebar's brand (AppSidebar's
// `action`), with its shortcut on hover; in the phone's sheet it closes the
// sheet first.
export function SearchHeaderButton(): ReactElement | null {
  const search = useGlobalSearch();
  const { text } = useCrmText();
  const { isMobile, setOpenMobile } = useSidebar();
  if (!search) return null;
  const label = toText(text('globalSearch.label'));
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={label}
            // The menu's own actions' colour (SidebarGroupAction), the icon
            // where theirs sits: a larger box for the hover's ground, pulled
            // back by its margin so the icon keeps its place.
            className='-m-1 size-7 rounded-md p-0 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              search.setOpen(true);
            }}
            size='icon-sm'
            variant='ghost'
          />
        }
      >
        <Search />
      </TooltipTrigger>
      <TooltipContent side='bottom'>
        {isMobile ? label : `${label} · ${SEARCH_SHORTCUT}`}
      </TooltipContent>
    </Tooltip>
  );
}

// The collapsed sidebar has no room beside its mark, so there the search is
// the menu's item under the overview (NavigationMenu's `after`).
export function SearchNavButton(): ReactElement | null {
  const search = useGlobalSearch();
  const { text } = useCrmText();
  const { isMobile, state } = useSidebar();
  if (!search || isMobile || state !== 'collapsed') return null;
  const label = toText(text('globalSearch.label'));
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        onClick={() => search.setOpen(true)}
        tooltip={{
          children: `${label} · ${SEARCH_SHORTCUT}`,
          role: 'tooltip',
          sideOffset: 8,
        }}
      >
        <Search />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
