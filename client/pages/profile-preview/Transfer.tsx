import { ArrowRight, ArrowLeft, ChevronRight } from 'lucide-react';
import { profileDialogText } from './profile-dialog-text.js';
import { PageControls } from '../settings/office-record-pages.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { ProfileTile } from './EditorDesign.js';
import { editorText } from '../../locales/c-editor.js';
import { createUuid } from '@nocobase/app-client';
import { useLocale } from '@nocobase/i18n/client';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useImperativeHandle,
  type Ref,
} from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '#components/ui/alert-dialog';
import { StatusBadge } from '#components/status-badge';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { Progress, ProgressLabel } from '#components/ui/progress';
import type {
  Catalog,
  Label,
  OfficeClient,
  Profile,
  Origin,
} from '../../c-contract.js';
import {
  exampleProfile,
  examples,
  type Example,
} from '../../c-transfer-examples.js';
import {
  blankProfile,
  compareTemplate,
  prepareCopy,
  replaceLabelDependency,
  unresolvedLabelDependencies,
  type ConflictChoice,
  type Selection,
} from '../../c-transfer.js';
import type { TransferPlanClient } from '../../c-transfer-connections.js';
import { ShellDraft } from '../../routing/shell-draft.js';
import { connectionText } from '../../locales/c-transfer-connections.js';
import {
  TransferConnections,
  type ConnectionState,
} from './TransferConnections.js';
import { transferText, type TransferText } from '../../locales/c-transfer.js';
import {
  TransferCheck,
  TransferChoices,
  TransferSelect,
} from './TransferFields.js';

const steps = ['target', 'contents', 'dependencies', 'review'] as const;
const fieldNames = {
  name: 'fieldName',
  icon: 'fieldIcon',
  color: 'fieldColor',
  kind: 'fieldKind',
  active: 'fieldActive',
  related: 'fieldRelated',
  presence: 'fieldPresence',
} as const;
const statuses = {
  added: 'added',
  removed: 'removed',
  changed: 'modified',
  local: 'localOnly',
} as const;
const emptySelection: Selection = { labels: [], companies: [], contacts: [] };

type Message = Parameters<TransferText>[0];
type Mode = 'blank' | 'existing' | 'example';

export type TransferExit = (leave: () => void) => void;

type TransferProps = {
  exitRef?: Ref<TransferExit>;
  api: OfficeClient & Partial<TransferPlanClient>;
  source?: Profile;
  initialMode?: Mode;
  independentCopy?: boolean;
  target?: Profile;
  onDone: () => void;
};

export default function Transfer(props: TransferProps) {
  const { source, target } = props;
  return (
    <TransferWizard
      data-office-cluster='panel'
      key={JSON.stringify([
        source?.id,
        source?.revision,
        target?.id,
        target?.revision,
        props.initialMode,
        props.independentCopy,
      ])}
      {...props}
    />
  );
}

function TransferWizard({
  exitRef,
  api,
  source,
  initialMode,
  independentCopy = false,
  target,
  onDone,
}: TransferProps) {
  const { locale } = useLocale();
  const text = transferText(locale);
  const dialogText = profileDialogText(locale);
  const titleId = useId();
  const nameId = useId();
  const stationId = useId();
  const [catalogResult, setCatalogResult] = useState<{
    api: OfficeClient;
    data?: Catalog;
  }>();
  const catalog = catalogResult?.api === api ? catalogResult.data : undefined;
  const [catalogVersion, setCatalogVersion] = useState(0);
  const loadError = catalogResult?.api === api && !catalogResult.data;
  const [mode, setMode] = useState<Mode>(
    initialMode ?? (source ? 'existing' : 'blank'),
  );
  const [sourceId, setSourceId] = useState(source?.id ?? '');
  const [example, setExample] = useState<Example>('representative');
  const [sourceSearch, setSourceSearch] = useState('');
  const [sourcePage, setSourcePage] = useState<number>();
  const firstTile = useRef<HTMLButtonElement>(null);
  const focusTile = useRef(false);
  const [destination, setDestination] = useState<Profile>(
    target ?? blankProfile,
  );
  const [step, setStep] = useState(0);
  const station = useRef<HTMLDivElement>(null);
  const focusStation = useRef(false);
  const initialized = useRef(false);
  const currentApi = useRef<OfficeClient>(null);
  useLayoutEffect(() => {
    currentApi.current = api;
    return () => {
      currentApi.current = null;
    };
  }, [api]);
  useLayoutEffect(() => {
    if (!focusStation.current) return;
    focusStation.current = false;
    station.current?.focus();
  }, [step]);

  function goTo(next: number) {
    if (next === step) return;
    focusStation.current = true;
    setStep(next);
  }
  const [design, setDesign] = useState(true);
  const [subscribe, setSubscribe] = useState(false);
  const [selection, setSelection] = useState<Selection>(emptySelection);
  const [previous, setPrevious] = useState<Selection>();
  const [ids, setIds] = useState<Record<string, string>>({});
  const [conflicts, setConflicts] = useState(new Map<string, ConflictChoice>());
  const [replacements, setReplacements] = useState(new Map<string, string>());
  const [message, setMessage] = useState<Message>();
  const [connection, setConnection] = useState<ConnectionState>('clean');
  const unsettled = connection !== 'clean';
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  // Step changes and searches are navigation. Only choices which affect the
  // transfer should require confirmation, including changes after a draft save.
  const snapshot = (profile: Profile) =>
    JSON.stringify([
      profile,
      mode,
      sourceId,
      example,
      design,
      subscribe,
      selection,
      [...conflicts],
      [...replacements],
    ]);
  const [baseline, setBaseline] = useState(() => snapshot(destination));
  const [pendingExit, setPendingExit] = useState<() => void>();
  const exitOpener = useRef<HTMLElement>(null);
  const continueTransfer = useRef<HTMLButtonElement>(null);
  const approved = useRef<((proceed: () => void) => void) | null>(null);
  const dirty = unsettled || snapshot(destination) !== baseline;
  const proceed = (action: () => void) => {
    if (approved.current) approved.current(action);
    else action();
  };
  const requestExit: TransferExit = (leave) => {
    if (busyRef.current || connection === 'saving') return;
    if (!dirty) proceed(leave);
    else {
      const focused = document.activeElement;
      exitOpener.current = focused instanceof HTMLElement ? focused : null;
      setPendingExit(() => leave);
    }
  };
  useImperativeHandle(exitRef, () => requestExit);
  const editor = editorText(locale);
  const operation = useRef<{ body: string; key: string }>(null);

  useEffect(() => {
    let current = true;
    void api.catalog().then(
      (next) => {
        if (current) setCatalogResult({ api, data: next });
      },
      () => {
        if (current) setCatalogResult({ api });
      },
    );
    return () => {
      current = false;
    };
  }, [api, catalogVersion]);

  function isTransferSource(profile: Profile) {
    return (
      !profile.personalOnly &&
      (!profile.draft || (independentCopy && profile.id === source?.id))
    );
  }

  const link = target && catalog?.templateLinks?.[target.id];
  const usableSources = (catalog?.profiles ?? []).filter(
    (profile) => isTransferSource(profile) && profile.id !== destination.id,
  );
  // The destination owns its origin once saved. A second source needs a
  // separate transfer, even when both belong to the same workspace.
  const sourceLocked = Boolean(destination.id && !target);
  const scopeNames = new Map(catalog?.scopes.map((s) => [s.id, s.name]));
  const query = sourceSearch.normalize('NFKC').trim().toLocaleLowerCase(locale);
  const matches = usableSources.filter((item) =>
    sourceLocked
      ? item.id === sourceId
      : [item.name, scopeNames.get(item.scope), item.id].some((value) =>
          value?.normalize('NFKC').toLocaleLowerCase(locale).includes(query),
        ),
  );
  const size = 6;
  const lastPage = Math.max(0, Math.ceil(matches.length / size) - 1);
  const page = Math.min(
    lastPage,
    sourcePage ??
      Math.max(
        0,
        Math.floor(matches.findIndex((item) => item.id === sourceId) / size),
      ),
  );
  const gallery = matches.slice(page * size, (page + 1) * size);
  const selectedSource = usableSources.find((item) => item.id === sourceId);
  const sourceOptions =
    selectedSource && !gallery.includes(selectedSource)
      ? [selectedSource, ...gallery]
      : gallery;
  useLayoutEffect(() => {
    if (focusTile.current) {
      focusTile.current = false;
      firstTile.current?.focus();
    }
  }, [page]);
  const pageText = officeBusinessRecordText(locale);
  const template = link && usableSources.find(({ id }) => id === link.sourceId);
  const original = target
    ? template
    : mode === 'example'
      ? exampleProfile(example, text)
      : mode === 'existing'
        ? usableSources.find(({ id }) => id === sourceId)
        : undefined;
  const sourceSelected = !!target || mode !== 'blank';
  const needSource = sourceSelected && !original;
  const allIds = { ...ids, ...link?.labelMap };
  const comparison =
    link && template
      ? compareTemplate(
          link.base,
          destination.labels,
          template.labels,
          allIds,
          conflicts,
        )
      : undefined;
  let comparedLabels = comparison?.labels ?? [];
  if (link) {
    for (const { id, relatedId } of comparison?.open ?? []) {
      const replacement = replacements.get(JSON.stringify([id, relatedId]));
      if (replacement)
        comparedLabels = replaceLabelDependency(
          comparedLabels,
          link.base,
          allIds,
          id,
          relatedId,
          replacement,
        );
    }
  }

  const prepared =
    catalog &&
    prepareCopy(destination, original, selection, catalog, allIds, design);
  const open = comparison
    ? unresolvedLabelDependencies(comparedLabels)
    : (prepared?.open ?? []);
  const planApi = api.transferPlan
    ? (api as OfficeClient & TransferPlanClient)
    : undefined;
  const ready = comparison
    ? comparedLabels.length
    : (prepared?.profile.labels.length ?? 0);
  const openCount = open.length + (comparison?.conflicts.length ?? 0);
  const sourceScope = catalog?.scopes.find(({ id }) => id === original?.scope);
  const scopes = catalog?.scopes.filter(({ id }) =>
    destination.id
      ? id === destination.scope
      : !original?.scope || id === original.scope,
  );
  const targetScope = scopes?.find(({ id }) => id === destination.scope);
  const staleTarget = Boolean(
    destination.id &&
    catalog &&
    !catalog.profiles.some(
      ({ id, revision, scope }) =>
        id === destination.id &&
        revision === destination.revision &&
        scope === destination.scope,
    ),
  );
  const companyOptions =
    catalog?.companies.filter(
      ({ id, scope }) =>
        scope === destination.scope && original?.companies.includes(id),
    ) ?? [];
  const contactOptions =
    catalog?.contacts.filter(
      ({ id, scope }) =>
        scope === destination.scope && original?.contacts.includes(id),
    ) ?? [];
  const sameName =
    independentCopy &&
    original &&
    destination.name.trim().toLocaleLowerCase() ===
      original.name.trim().toLocaleLowerCase();
  const invalid =
    Boolean(sameName) ||
    staleTarget ||
    !targetScope ||
    (independentCopy && step === 0) ||
    needSource ||
    (target ? !comparison : !prepared || prepared.invalid);

  function chooseSource(profile: Profile | undefined) {
    initialized.current = true;
    setSelection(
      profile
        ? { ...emptySelection, labels: profile.labels.map(({ id }) => id) }
        : emptySelection,
    );
    setPrevious(undefined);
    setSubscribe(false);
    setMessage(undefined);
    if (profile) {
      setDestination({
        ...destination,
        name: destination.name.trim() ? destination.name : profile.name,
        scope:
          destination.id ||
          !profile.scope ||
          destination.scope === profile.scope
            ? destination.scope
            : '',
      });
    }
  }

  function changeSelection(value: Selection) {
    setPrevious(selection);
    setSelection(value);
  }

  function enterContents() {
    // Allocate each independent label ID once per wizard. This also keeps draft
    // and retry references stable after navigation between stations.
    const all = { ...ids };
    for (const label of original?.labels ?? []) {
      all[label.id] ??= link?.labelMap[label.id] ?? createUuid();
    }
    setIds(all);
    if (!initialized.current && !target && original) {
      initialized.current = true;
      setSelection({
        ...emptySelection,
        labels: original.labels.map(({ id }) => id),
      });
    }
    setMessage(undefined);
    goTo(1);
  }

  async function submit(draft: boolean) {
    if (unsettled || busyRef.current || invalid || !prepared || openCount > 0)
      return;
    if (target && draft) return;
    let profile: Profile = { ...prepared.profile, draft };
    if (target) profile = { ...destination, labels: comparedLabels };
    const origin: Origin | undefined =
      original && (target || mode === 'existing')
        ? {
            sourceId: original.id,
            sourceRevision: original.revision,
            ...(target && comparison
              ? { template: { labelMap: comparison.labelMap } }
              : subscribe && !draft
                ? {
                    template: {
                      labelMap: Object.fromEntries(
                        selection.labels.map((id) => [id, allIds[id]]),
                      ),
                    },
                  }
                : {}),
          }
        : undefined;
    busyRef.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      const latest = await api.catalog();
      if (currentApi.current !== api) return;
      setCatalogResult({ api, data: latest });
      if (
        destination.id &&
        !latest.profiles.some(
          ({ id, revision, scope }) =>
            id === destination.id &&
            revision === destination.revision &&
            scope === destination.scope,
        )
      )
        return;
      const latestSource = latest.profiles.find(
        (profile) =>
          profile.id === origin?.sourceId && isTransferSource(profile),
      );
      if (origin && !latestSource) {
        setMessage('sourceLost');
        goTo(0);
        return;
      }
      if (latestSource && latestSource.scope !== destination.scope) {
        setMessage('changed');
        goTo(0);
        return;
      }
      if (origin && latestSource?.revision !== origin.sourceRevision) {
        setIds((old) => ({
          ...old,
          ...Object.fromEntries(
            (latestSource?.labels ?? [])
              .filter(({ id }) => !allIds[id])
              .map(({ id }) => [id, createUuid()]),
          ),
        }));
        setConflicts(new Map());
        setReplacements(new Map());
        setPrevious(undefined);
        setSubscribe(false);
        setSelection((old) => ({
          ...old,
          labels: old.labels.filter((id) =>
            latestSource?.labels.some((label) => label.id === id),
          ),
        }));
        setMessage('changed');
        goTo(1);
        return;
      }
      if (
        target &&
        JSON.stringify(latest.templateLinks?.[target.id]) !==
          JSON.stringify(link)
      ) {
        setConflicts(new Map());
        setReplacements(new Map());
        setMessage('changed');
        goTo(0);
        return;
      }
      if (!latest.scopes.some(({ id }) => id === destination.scope)) {
        setMessage('changed');
        goTo(0);
        return;
      }
      const rechecked = prepareCopy(
        destination,
        original,
        selection,
        latest,
        allIds,
        design,
      );
      if (!target && rechecked.invalid) {
        setPrevious(undefined);
        setSelection({
          labels: selection.labels,
          companies: rechecked.profile.companies,
          contacts: rechecked.profile.contacts,
        });
        setMessage('changed');
        goTo(1);
        return;
      }
      const body = JSON.stringify([profile, origin]);
      if (operation.current?.body !== body) {
        operation.current = { body, key: newOperationKey() };
      }
      const saved = await api.save(profile, operation.current.key, origin);
      if (currentApi.current !== api) return;
      if (
        !saved.id ||
        saved.id === original?.id ||
        (profile.id && saved.id !== profile.id) ||
        saved.name !== profile.name ||
        saved.scope !== profile.scope ||
        saved.revision !== profile.revision + 1 ||
        saved.draft !== profile.draft
      ) {
        throw new Error('Unconfirmed profile transfer');
      }
      if (draft) {
        setBaseline(snapshot(saved));
        setDestination(saved);
        setCatalogResult({
          api,
          data: {
            ...latest,
            profiles: [
              ...latest.profiles.filter(({ id }) => id !== saved.id),
              saved,
            ],
          },
        });
        setMessage('draftSaved');
      } else {
        proceed(onDone);
      }
    } catch {
      if (currentApi.current === api) setMessage('failure');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (!catalog) {
    return loadError ? (
      <Alert variant='destructive'>
        <AlertDescription>
          {text('loadError')}
          <Button
            variant='outline'
            onClick={() => {
              setCatalogResult(undefined);
              setCatalogVersion((value) => value + 1);
            }}
          >
            {text('retry')}
          </Button>
        </AlertDescription>
      </Alert>
    ) : (
      <p role='status'>{text('loading')}</p>
    );
  }

  if (staleTarget || (target && !link)) {
    return (
      <Alert variant='destructive'>
        <AlertDescription>
          {text(staleTarget ? 'targetChanged' : 'sourceLost')}
          <Button variant='outline' onClick={onDone}>
            {text('cancel')}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  const safeSelection = !needSource;
  const labelOptions = original?.labels ?? [];
  const changeChoices = (key: keyof Selection, values: string[]) => {
    if (key === 'labels' && subscribe && values.length !== labelOptions.length)
      setSubscribe(false);
    changeSelection({ ...selection, [key]: values });
  };

  return (
    <Card aria-labelledby={titleId} className='office-profile-transfer min-w-0'>
      <ShellDraft.Consumer data-office-cluster='dialog'>
        {(Guard) =>
          Guard && (
            <Guard
              data-office-cluster='dialog'
              dirty={dirty}
              busy={busy || connection === 'saving' || !!pendingExit}
              approved={approved}
            />
          )
        }
      </ShellDraft.Consumer>
      <CardHeader className='office-profile-editor-heading'>
        <CardTitle
          id={titleId}
          ref={station}
          tabIndex={-1}
          aria-describedby={stationId}
          className='wrap-anywhere'
          role='heading'
          aria-level={2}
        >
          {text(target ? 'update' : 'title')}
          {destination.name && ' · ' + destination.name}
        </CardTitle>
        <ol className='hidden gap-2 pt-2 text-sm sm:grid sm:grid-cols-4'>
          {steps.map((key, index) => (
            <li
              key={key}
              aria-current={index === step ? 'step' : undefined}
              className={
                index === step ? 'font-medium' : 'text-muted-foreground'
              }
            >
              {text(key)}
              {index < steps.length - 1 && (
                <ChevronRight
                  className='ms-2 inline size-4 text-primary'
                  aria-hidden='true'
                />
              )}
            </li>
          ))}
        </ol>
        <Progress className='sm:hidden' value={(step + 1) * 25}>
          <ProgressLabel>{text(steps[step])}</ProgressLabel>
        </Progress>
        <span id={stationId} className='sr-only'>
          {text(steps[step])}
        </span>
      </CardHeader>
      <CardContent className='min-w-0 space-y-4' inert={busy}>
        {message && (
          <Alert variant={message === 'draftSaved' ? 'default' : 'destructive'}>
            <AlertDescription>{text(message)}</AlertDescription>
          </Alert>
        )}
        {step === 0 && (
          <div
            className={
              !target && mode === 'existing'
                ? 'desk-transfer-start'
                : 'grid gap-3'
            }
          >
            {independentCopy && <p className='text-sm'>{dialogText('copy')}</p>}
            {!target && !independentCopy && (
              <div className='flex flex-wrap gap-2'>
                {(['blank', 'existing', 'example'] as const).map((value) => (
                  <Button
                    key={value}
                    variant='outline'
                    disabled={sourceLocked && mode !== value}
                    aria-pressed={mode === value}
                    onClick={() => {
                      if (value === mode) return;
                      setMode(value);
                      setSourceSearch('');
                      setSourcePage(undefined);
                      setSourceId('');
                      chooseSource(
                        value === 'example'
                          ? exampleProfile(example, text)
                          : undefined,
                      );
                    }}
                  >
                    {text(value)}
                  </Button>
                ))}
              </div>
            )}
            {!target && !independentCopy && mode === 'existing' && (
              <>
                <div className='desk-transfer-gallery grid min-w-0 content-start gap-2'>
                  {sourceLocked ? (
                    <p className='text-sm text-muted-foreground'>
                      {text('lockedSource')}
                    </p>
                  ) : (
                    <Input
                      aria-label={text('search')}
                      placeholder={text('search')}
                      value={sourceSearch}
                      onChange={(event) => {
                        setSourceSearch(event.target.value);
                        setSourcePage(0);
                      }}
                    />
                  )}
                  {matches.length === 0 && (
                    <p role='status' className='text-sm'>
                      {text(sourceLocked ? 'sourceLockedLost' : 'noSources')}
                    </p>
                  )}
                  {lastPage > 0 && (
                    <PageControls
                      compact
                      data-office-cluster='navigation'
                      current={page}
                      last={lastPage}
                      size={size}
                      count={matches.length}
                      onPage={(next) => {
                        focusTile.current = true;
                        setSourcePage(next);
                      }}
                      text={(key) =>
                        key === 'mappingPrevious'
                          ? text('priorSources')
                          : key === 'mappingNext'
                            ? text('moreSources')
                            : pageText(key)
                      }
                    />
                  )}
                  <div className='grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3'>
                    {gallery.map((item, index) => (
                      <Button
                        variant='ghost'
                        type='button'
                        key={item.id}
                        ref={index === 0 ? firstTile : undefined}
                        aria-label={[
                          item.name,
                          scopeNames.get(item.scope),
                          item.id.slice(-8),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        className='h-auto min-w-0 p-0 whitespace-normal aria-pressed:ring-2 aria-pressed:ring-primary'
                        aria-pressed={sourceId === item.id}
                        onClick={() => {
                          if (item.id === sourceId) return;
                          setSourceId(item.id);
                          chooseSource(item);
                        }}
                      >
                        <ProfileTile
                          profile={item}
                          t={editorText(locale)}
                          scope={
                            catalog.scopes.find(
                              (scope) => scope.id === item.scope,
                            )?.name ?? item.scope
                          }
                        />
                      </Button>
                    ))}
                  </div>
                </div>
                <TransferSelect
                  label={text('source')}
                  value={sourceId}
                  placeholder={text('choose')}
                  disabled={sourceLocked}
                  clearable={!sourceLocked}
                  options={sourceOptions.map((item) => ({
                    id: item.id,
                    name: [
                      item.name,
                      catalog.scopes.find(({ id }) => id === item.scope)?.name,
                      item.id.slice(-8),
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  }))}
                  onChange={(id) => {
                    if (sourceLocked || id === sourceId) return;
                    setSourceId(id);
                    chooseSource(usableSources.find((item) => item.id === id));
                  }}
                />
              </>
            )}
            {!target && mode === 'example' && (
              <>
                <TransferSelect
                  label={text('example')}
                  value={example}
                  placeholder={text('choose')}
                  options={(Object.keys(examples) as Example[]).map((key) => ({
                    id: key,
                    name: text(key),
                  }))}
                  onChange={(value) => {
                    if (value === example || !Object.hasOwn(examples, value))
                      return;
                    const key = value as Example;
                    setExample(key);
                    chooseSource(exampleProfile(key, text));
                  }}
                />
                <p className='text-sm text-muted-foreground'>
                  {text('fictional')} · {text(examples[example].description)}
                </p>
              </>
            )}
            {!target && (
              <>
                <Field>
                  <FieldLabel htmlFor={nameId}>{text('name')}</FieldLabel>
                  <Input
                    id={nameId}
                    aria-required
                    maxLength={140}
                    aria-invalid={Boolean(sameName)}
                    value={destination.name}
                    onChange={(event) =>
                      setDestination({
                        ...destination,
                        name: event.target.value,
                      })
                    }
                  />
                  {sameName && <p role='alert'>{dialogText('newName')}</p>}
                </Field>
                <TransferSelect
                  label={text('scope')}
                  value={destination.scope}
                  placeholder={text('choose')}
                  options={scopes ?? []}
                  clearable={!destination.id}
                  onChange={(scope) => {
                    setDestination({ ...destination, scope });
                    changeSelection({
                      ...selection,
                      companies: [],
                      contacts: [],
                    });
                  }}
                />
              </>
            )}
            {original && (
              <p className='text-sm text-muted-foreground wrap-anywhere'>
                {original.name} · {sourceScope?.name ?? text('fictional')} · v
                {original.revision}
              </p>
            )}
            {needSource && (
              <p className='text-sm text-muted-foreground'>
                {text(
                  independentCopy && source?.personalOnly
                    ? 'privateSource'
                    : sourceId || target
                      ? 'sourceLost'
                      : 'noSource',
                )}
              </p>
            )}
          </div>
        )}
        {step === 1 && safeSelection && (
          <>
            {comparison && (
              <div className='space-y-2'>
                <p>
                  {text('base')} v{link?.sourceRevision} · {text('incoming')} v
                  {template?.revision}
                </p>
                {comparison.changes.length === 0 && (
                  <p className='text-sm text-muted-foreground'>
                    {text('noChanges')}
                  </p>
                )}
                <ul className='space-y-1'>
                  {comparison.changes.map(({ sourceId: id, label, kind }) => (
                    <li
                      key={id}
                      className='flex flex-wrap items-center gap-2 wrap-anywhere'
                    >
                      <StatusBadge tone='neutral'>
                        {text(statuses[kind])}
                      </StatusBadge>
                      {label?.name}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!target && original && (
              <>
                <TransferCheck
                  label={text('design')}
                  checked={design}
                  onChange={setDesign}
                />
                <TransferChoices
                  label={text('labels')}
                  choices={labelOptions}
                  selected={selection.labels}
                  onChange={(value) => changeChoices('labels', value)}
                  text={text}
                />
                {!independentCopy &&
                  mode === 'existing' &&
                  selection.labels.length === labelOptions.length && (
                    <TransferCheck
                      label={text('subscribe')}
                      checked={subscribe}
                      onChange={setSubscribe}
                    />
                  )}
              </>
            )}
            {!target && !independentCopy && original && mode === 'existing' && (
              <>
                <p className='text-sm text-muted-foreground'>
                  {text('readOnly')}
                </p>
                <TransferChoices
                  label={text('companies')}
                  choices={companyOptions}
                  selected={selection.companies}
                  onChange={(value) => changeChoices('companies', value)}
                  text={text}
                />
                <TransferChoices
                  label={text('contacts')}
                  choices={contactOptions}
                  selected={selection.contacts}
                  onChange={(value) => changeChoices('contacts', value)}
                  text={text}
                />
              </>
            )}
            {previous && !target && (
              <Button
                variant='outline'
                onClick={() => {
                  setSelection(previous);
                  setPrevious(undefined);
                }}
              >
                {text('undo')}
              </Button>
            )}
            <p className='text-sm text-muted-foreground'>
              {text('unsupported')}
            </p>
          </>
        )}
        {(step === 2 || step === 3) && safeSelection && (
          <div role='status' className='flex flex-wrap gap-2'>
            <StatusBadge tone='success'>
              {ready} {text('available')}
            </StatusBadge>
            <StatusBadge tone={openCount ? 'warning' : 'neutral'}>
              {openCount} {text('open')}
            </StatusBadge>
            <StatusBadge tone='neutral'>{text('disabled')}</StatusBadge>
            {step === 3 && openCount > 0 && (
              <Button variant='outline' size='sm' onClick={() => goTo(2)}>
                {text('openOnly')}
              </Button>
            )}
          </div>
        )}
        {step === 2 && safeSelection && (
          <div className='space-y-3'>
            {comparison && (conflicts.size > 0 || replacements.size > 0) && (
              <Button
                variant='outline'
                onClick={() => {
                  setConflicts(new Map());
                  setReplacements(new Map());
                }}
              >
                {text('undo')}
              </Button>
            )}
            {comparison?.conflicts.map((item) => (
              <div className='space-y-2 rounded-lg border p-3' key={item.id}>
                <p className='font-medium wrap-anywhere'>
                  {original?.labels.find(({ id }) => id === item.sourceId)
                    ?.name ??
                    link?.base.find(({ id }) => id === item.sourceId)
                      ?.name}{' '}
                  · {text(fieldNames[item.field])}
                </p>
                <dl className='grid gap-2 sm:grid-cols-3'>
                  {(['base', 'local', 'offered'] as const).map((side) => (
                    <div className='min-w-0' key={side}>
                      <dt className='text-sm text-muted-foreground'>
                        {text(
                          side === 'local'
                            ? 'current'
                            : side === 'offered'
                              ? 'incoming'
                              : 'base',
                        )}
                      </dt>
                      <dd className='wrap-anywhere'>
                        {showValue(
                          item[side],
                          [...destination.labels, ...comparedLabels],
                          text,
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className='flex flex-wrap gap-2'>
                  {(['local', 'offered'] as const).map((value) => (
                    <Button
                      key={value}
                      variant='outline'
                      aria-pressed={conflicts.get(item.id) === value}
                      onClick={() =>
                        setConflicts(new Map(conflicts).set(item.id, value))
                      }
                    >
                      {text(value)}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
            {open.map(({ id, relatedId }, index) => {
              const labels = comparison ? comparedLabels : labelOptions;
              const owner = labels.find((label) => label.id === id);
              const dependency =
                labels.find((label) => label.id === relatedId) ??
                link?.base.find((label) => allIds[label.id] === relatedId);
              return (
                <div
                  key={JSON.stringify([id, relatedId, index])}
                  className='space-y-2 rounded-lg border p-3'
                >
                  <p className='font-medium wrap-anywhere'>
                    {owner?.name} · {dependency?.name ?? text('absence')}
                  </p>
                  <p className='text-sm text-muted-foreground'>
                    {text('required')}
                  </p>
                  {comparison ? (
                    <TransferSelect
                      label={text('replace')}
                      value=''
                      placeholder={text('choose')}
                      options={labels.filter(
                        (label) =>
                          label.active &&
                          label.id !== id &&
                          label.kind === dependency?.kind,
                      )}
                      onChange={(value) =>
                        setReplacements(
                          new Map(replacements).set(
                            JSON.stringify([id, relatedId]),
                            value,
                          ),
                        )
                      }
                    />
                  ) : (
                    <div className='flex flex-wrap gap-2'>
                      {dependency &&
                        !selection.labels.includes(dependency.id) && (
                          <Button
                            variant='outline'
                            onClick={() =>
                              changeChoices('labels', [
                                ...selection.labels,
                                dependency.id,
                              ])
                            }
                          >
                            {text('offered')}
                          </Button>
                        )}
                      <Button
                        variant='outline'
                        onClick={() =>
                          changeChoices(
                            'labels',
                            selection.labels.filter((item) => item !== id),
                          )
                        }
                      >
                        {text('omitted')}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {!independentCopy &&
          planApi &&
          original &&
          (target || mode === 'existing') && (
            <div hidden={step < 2}>
              {destination.id ? (
                <TransferConnections
                  api={planApi}
                  onState={setConnection}
                  profileId={destination.id}
                  profileRevision={destination.revision}
                  sourceId={original.id}
                  sourceRevision={original.revision}
                />
              ) : original.accounts.length > 0 ? (
                <p className='text-sm text-muted-foreground'>
                  {connectionText(locale)('start')}
                </p>
              ) : null}
            </div>
          )}
        {step === 3 && safeSelection && (
          <>
            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='min-w-0 rounded-lg border p-3'>
                <h3 className='text-sm font-medium'>{text('source')}</h3>
                <p className='wrap-anywhere'>
                  {original
                    ? original.name + ' · v' + original.revision
                    : text('blank')}
                </p>
                <p className='text-sm text-muted-foreground'>
                  {sourceScope?.name}
                </p>
              </div>
              <div className='min-w-0 rounded-lg border p-3'>
                <h3 className='text-sm font-medium'>{text('target')}</h3>
                <p className='wrap-anywhere'>{destination.name}</p>
                <p className='text-sm text-muted-foreground wrap-anywhere'>
                  {targetScope?.name}
                </p>
              </div>
            </div>
            <div className='space-y-1 text-sm'>
              <p>
                {text('structure')} · {ready}
              </p>
              <p>
                {text('shared')} ·{' '}
                {target
                  ? destination.companies.length + destination.contacts.length
                  : selection.companies.length + selection.contacts.length}
              </p>
              <p>
                {text('omitted')} · {text('unsupported')}
              </p>
              <p>{text('rollback')}</p>
            </div>
          </>
        )}
      </CardContent>
      <CardFooter className='office-profile-editor-actions flex min-w-0 flex-wrap gap-2'>
        {unsettled && (
          <p role='status' className='w-full text-sm wrap-anywhere'>
            {editor('connectionPending')}
          </p>
        )}
        <Button
          variant='outline'
          disabled={busy || connection === 'saving'}
          onClick={() => requestExit(onDone)}
        >
          {text('cancel')}
        </Button>
        {step > 0 && (
          <Button
            variant='outline'
            disabled={busy || (step === 2 && unsettled)}
            onClick={() => goTo(step - 1)}
          >
            <ArrowLeft aria-hidden='true' />
            {text('back')}
          </Button>
        )}
        {!target && (
          <Button
            variant='outline'
            disabled={busy || unsettled || invalid || Boolean(openCount)}
            onClick={() => void submit(true)}
          >
            {text('draft')}
          </Button>
        )}
        {step < 3 ? (
          <Button
            disabled={
              busy ||
              needSource ||
              (step === 0 &&
                (Boolean(sameName) || !destination.name.trim() || !targetScope))
            }
            onClick={() => (step === 0 ? enterContents() : goTo(step + 1))}
          >
            {text('next')}
            <ArrowRight aria-hidden='true' />
          </Button>
        ) : (
          <Button
            disabled={busy || unsettled || invalid || Boolean(openCount)}
            aria-busy={busy}
            onClick={() => void submit(false)}
          >
            {text('finish')}
          </Button>
        )}
      </CardFooter>
      <AlertDialog
        open={!!pendingExit}
        onOpenChange={(open) => {
          if (!open) setPendingExit(undefined);
        }}
      >
        <AlertDialogContent
          className='office-transfer-confirm wrap-anywhere'
          initialFocus={continueTransfer}
          finalFocus={() =>
            exitOpener.current?.isConnected
              ? exitOpener.current
              : station.current
          }
        >
          <AlertDialogTitle>{editor('discardQuestion')}</AlertDialogTitle>
          <AlertDialogFooter className='office-profile-editor-actions'>
            <AlertDialogCancel ref={continueTransfer}>
              {editor('remain')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant='outline'
              type='button'
              onClick={() => {
                if (!pendingExit) return;
                setPendingExit(undefined);
                proceed(pendingExit);
              }}
            >
              {editor('discard')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function showValue(
  value: unknown,
  labels: Label[],
  text: TransferText,
): string {
  if (typeof value === 'string') return value || text('absence');
  if (typeof value === 'boolean') return text(value ? 'yes' : 'no');
  if (Array.isArray(value)) {
    return (
      value
        .map(
          (id) =>
            labels.find((label) => label.id === id)?.name ?? text('absence'),
        )
        .join(', ') || text('absence')
    );
  }
  if (
    value &&
    typeof value === 'object' &&
    'name' in value &&
    typeof value.name === 'string'
  )
    return value.name;
  return text('absence');
}

function newOperationKey() {
  return Date.now() + '.' + createUuid();
}
