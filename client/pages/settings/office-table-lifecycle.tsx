import { useCrmApi, useCrmText } from '#components/crm/api';
import { OfficeDialog } from '#components/office/office-dialog';
import { Disclosure } from '#components/office/disclosure';
import { Button } from '#components/ui/button';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '#components/ui/combobox';
import { PendingButton } from '#components/pending-button';
import { Archive, ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { officeTableLifecycleText } from '../../locales/office-table-lifecycle.js';
import {
  allowedField,
  allowedTable,
  currentOriginal,
  lifecycleChange,
  lifecycleError,
  scope,
  statusKey,
  type LifecycleTarget,
  type OpenLifecycle,
  type Profile,
  type Review,
  type ReviewError,
} from './office-table-lifecycle-state.js';

export function ReviewLifecycle({
  profile,
  target,
  original,
  close,
}: {
  profile: Profile;
  target: LifecycleTarget;
  original: NonNullable<ReturnType<typeof currentOriginal>>;
  close: (target?: LifecycleTarget) => void;
}) {
  const api = useCrmApi();
  const { language } = useCrmText();
  const text = officeTableLifecycleText(language);
  const title = text(statusKey(target));
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const committing = useRef(false);
  const busy = profile.busy;
  const profileId = profile.data?.profileId;
  const revision = profile.data?.revision;
  const owner = scope(profile);
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [result, setResult] = useState<{
    key: string;
    review?: Review;
    error?: ReviewError;
  }>();
  const [failedCommit, setFailedCommit] = useState<string>();
  const key = JSON.stringify([owner, revision, attempt]);
  const current = result?.key === key ? result : undefined;
  const review = current?.review;
  const failure =
    current?.error || (failedCommit === key ? 'conflict' : undefined);
  const showReview = review && (!failure || profile.uncertain);
  const pull = profile.reload;

  useEffect(() => {
    if (!profileId || !revision || !owner || refreshing) return;
    const controller = new AbortController();
    const change = lifecycleChange(target);
    void api<{ data: Review }>(
      'systemSettings/officeProfile/lifecyclePreview',
      'POST',
      { profileId, revision, change },
      undefined,
      controller.signal,
    )
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (
          data.profileId !== profileId ||
          data.revision !== revision ||
          JSON.stringify(data.change) !== JSON.stringify(change) ||
          !Number.isSafeInteger(data.retained) ||
          data.retained < 0 ||
          typeof data.writable !== 'boolean' ||
          (target.fieldId
            ? typeof data.mandatory !== 'boolean'
            : !Number.isSafeInteger(data.fields) || (data.fields ?? -1) < 0) ||
          !/^[0-9a-f]{64}$/u.test(data.proof)
        ) {
          setResult({ key, error: 'conflict' });
          return;
        }
        setResult({ key, review: data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setResult({ key, error: lifecycleError(error) });
      });
    return () => controller.abort();
  }, [api, key, owner, profileId, refreshing, revision, target]);

  useEffect(() => {
    if (failure) feedback.current?.focus();
  }, [failure]);

  async function submit() {
    if (!review || !owner || busy || committing.current) return;
    committing.current = true;
    setFailedCommit(undefined);
    try {
      if (await profile.save(review.change, review.revision, review.proof))
        close(target);
      else setFailedCommit(key);
    } finally {
      committing.current = false;
    }
  }

  async function refresh() {
    setRefreshing(true);
    setResult(undefined);
    setFailedCommit(undefined);
    try {
      await pull();
    } finally {
      setAttempt((value) => value + 1);
      setRefreshing(false);
    }
  }

  return (
    <OfficeDialog
      aria-label={title}
      initialFocus={reviewHeading}
      close={() => {
        if (!busy && !profile.uncertain && !committing.current) close();
      }}
      className='grid min-w-0 max-w-[calc(100vw-1rem)] gap-3 wrap-anywhere'
    >
      <h2 tabIndex={-1} ref={reviewHeading}>
        {title}
      </h2>
      <p className='font-medium'>
        {original.field ? original.table.name + ' / ' : ''}
        {original.name}
      </p>
      {(!current || refreshing) && <p role='status'>{text('reviewing')}</p>}
      {showReview && (
        <dl className='grid min-w-0 gap-2'>
          <div className='flex min-w-0 flex-wrap gap-x-2'>
            <dt>
              {text(target.fieldId ? 'retainedValues' : 'retainedRecords')}
            </dt>
            <dd className='font-medium'>
              {new Intl.NumberFormat(language).format(review.retained)}
            </dd>
          </div>
          {review.fields !== undefined && (
            <div className='flex min-w-0 flex-wrap gap-x-2'>
              <dt>{text('archivedFieldCount')}</dt>
              <dd className='font-medium'>
                {new Intl.NumberFormat(language).format(review.fields)}
              </dd>
            </div>
          )}
          {target.fieldId && target.mode === 'restore' && (
            <div className='flex min-w-0 flex-wrap gap-x-2'>
              <dt>{text('restoredAccess')}</dt>
              <dd className='font-medium'>
                {text(review.writable ? 'writable' : 'readOnly')}
              </dd>
            </div>
          )}
        </dl>
      )}
      {showReview && review.mandatory && <p>{text('requiredField')}</p>}
      {showReview && (
        <p className='text-muted-foreground'>
          {text(
            !target.fieldId && target.mode === 'restore'
              ? 'restoreTableFields'
              : 'retainedArchive',
          )}
        </p>
      )}
      {failure && !profile.uncertain && (
        <p role='alert' tabIndex={-1} ref={feedback}>
          {text(failure)}
        </p>
      )}
      {profile.uncertain && <p role='alert'>{text('pending')}</p>}
      <div className='flex min-w-0 flex-wrap gap-2'>
        {showReview && (
          <PendingButton
            busy={busy}
            pendingLabel={text('saving')}
            type='button'
            className='min-h-11 max-w-full whitespace-normal'
            onClick={() => void submit()}
          >
            {profile.uncertain ? text('retrySave') : title}
          </PendingButton>
        )}
        {failure && !profile.uncertain && (
          <Button
            variant='outline'
            type='button'
            className='min-h-11 max-w-full whitespace-normal'
            onClick={() => void refresh().catch(() => undefined)}
          >
            {text('retryPreview')}
          </Button>
        )}
        <Button
          variant='ghost'
          type='button'
          className='min-h-11'
          disabled={busy || profile.uncertain}
          onClick={() => close()}
        >
          {text('cancel')}
        </Button>
      </div>
    </OfficeDialog>
  );
}

type ArchiveOption = { id: string; name: string; target: LifecycleTarget };
export function TableArchive({
  profile,
  open,
  tableId,
}: {
  profile: Profile;
  open: OpenLifecycle;
  tableId?: string;
}) {
  const { language } = useCrmText();
  const text = officeTableLifecycleText(language);
  const [selected, setSelected] = useState<{ id: string; scope: string }>();
  const access = scope(profile);
  const selectionScope = JSON.stringify([access, tableId]);
  if (selected && selected.scope !== selectionScope) setSelected(undefined);
  const options = useMemo(() => {
    if (!access) return [];
    const tables = tableId
      ? []
      : (profile.data?.model.archivedTables ?? []).filter((table) =>
          allowedTable(profile, table, true),
        );
    const fields = profile.tables
      .filter(
        (table) =>
          (!tableId || table.id === tableId) && allowedTable(profile, table),
      )
      .flatMap((table) =>
        table.fields
          .filter((field) => field.archived && allowedField(profile, field))
          .map((field) => ({ table, field })),
      );
    return [
      ...tables.map((table): ArchiveOption => ({
        id: table.id,
        name: table.name,
        target: { tableId: table.id, mode: 'restore' },
      })),
      ...fields.map(({ table, field }): ArchiveOption => ({
        id: field.id,
        name:
          table.name +
          ' / ' +
          (profile.data?.model.fieldAliases?.[field.id] ?? field.name),
        target: { tableId: table.id, fieldId: field.id, mode: 'restore' },
      })),
    ].sort((a, b) => a.name.localeCompare(b.name, language));
  }, [access, language, profile, tableId]);
  const choice =
    selected?.scope === selectionScope
      ? options.find(({ id }) => id === selected.id)
      : undefined;
  if (selected?.scope === selectionScope && !choice) setSelected(undefined);
  if (!options.length) return null;
  const disabled = profile.busy || profile.uncertain;
  return (
    <Disclosure className='grid min-w-0 gap-2'>
      <CollapsibleTrigger
        render={
          <Button
            type='button'
            variant='ghost'
            className='min-h-11 justify-start whitespace-normal'
          />
        }
      >
        <Archive aria-hidden='true' />
        {text(tableId ? 'archivedFields' : 'archiveDirectory')}
        <ChevronDown aria-hidden='true' />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className='flex min-w-0 flex-wrap items-end gap-2'>
          <Combobox
            items={options}
            itemToStringLabel={(item) => item.name}
            isItemEqualToValue={(left, right) => left.id === right.id}
            value={choice ?? null}
            disabled={disabled}
            onValueChange={(item) =>
              setSelected(
                item ? { id: item.id, scope: selectionScope } : undefined,
              )
            }
          >
            <ComboboxInput
              aria-label={text('searchArchive')}
              placeholder={text('searchArchive')}
              className='min-h-11 min-w-0 max-w-full basis-full overflow-hidden sm:basis-auto [&_[data-slot=input-group-addon]]:mr-0!'
              showClear
            />
            <ComboboxContent className='min-w-(--anchor-width) max-w-(--available-width)'>
              <ComboboxEmpty>{text('noResults')}</ComboboxEmpty>
              <ComboboxList>
                {(item: ArchiveOption) => (
                  <ComboboxItem key={item.id} value={item}>
                    <span className='min-w-0 wrap-anywhere'>{item.name}</span>
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
          <Button
            variant='outline'
            type='button'
            className='min-h-11 max-w-full whitespace-normal'
            disabled={!choice || disabled}
            onClick={(event) => {
              if (choice) open(choice.target, event);
            }}
          >
            {text('reviewOriginal')}
          </Button>
        </div>
      </CollapsibleContent>
    </Disclosure>
  );
}
