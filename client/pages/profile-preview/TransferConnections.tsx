import { ReviewValues } from '../settings/office-source-list.js';
import { createUuid } from '@nocobase/app-client';
import { useLocale } from '@nocobase/i18n/client';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StatusBadge } from '#components/status-badge';
import { Input } from '#components/ui/input';
import { Button } from '#components/ui/button';
import {
  connectionConsumers,
  planIdentity as identity,
  type Consumer,
  type ConsumerChoice,
  type PlanChoices,
  type Resource,
  type ResourceRef,
  type TransferPlanClient,
  type TransferPlanInput,
  type TransferPlanView,
} from '../../c-transfer-connections.js';
import { connectionText } from '../../locales/c-transfer-connections.js';
import { TransferCheck, TransferSelect } from './TransferFields.js';

// Only references survive a permission refresh. Never retain account labels.
function boundary(view: TransferPlanView) {
  return JSON.stringify([
    view.profileId,
    view.sourceId,
    view.profileRevision,
    view.sourceRevision,
    view.requiresField,
    view.accounts.map((a) => [
      a.id,
      a.revision,
      a.consumers,
      a.aliases.map((r) => [r.id, r.revision]),
      a.folders.map((r) => [r.id, r.revision]),
    ]),
    view.fields.map((r) => [r.id, r.revision]),
    view.sources.map((r) => r.id),
  ]);
}
function combined(live: PlanChoices, past: PlanChoices, selected?: Consumer[]) {
  if (!selected) return past;
  const merged = { ...live };
  for (const key of selected) merged[key] = past[key];
  return merged;
}
type Draft = {
  choices: PlanChoices;
  restoreRevision?: number;
  restoreConsumers?: Consumer[];
};
function newOperationKey() {
  return Date.now() + '.' + createUuid();
}
export type ConnectionState = 'clean' | 'editing' | 'saving';
export function TransferConnections({
  onState,
  api,
  profileId,
  profileRevision,
  sourceId,
  sourceRevision,
}: {
  onState?: (state: ConnectionState) => void;
  api: TransferPlanClient;
  profileId: string;
  profileRevision?: number;
  sourceId?: string;
  sourceRevision?: number;
}) {
  const { locale } = useLocale();
  const text = connectionText(locale);
  const [version, setVersion] = useState(0);
  const scope = useMemo(
    () => ({
      api,
      profileId,
      profileRevision,
      sourceId,
      sourceRevision,
      version,
    }),
    [api, profileId, profileRevision, sourceId, sourceRevision, version],
  );
  const [result, setResult] = useState<{
    scope: typeof scope;
    view?: TransferPlanView | null;
    message?:
      'failed' | 'saved' | 'restoring' | 'matched' | 'changed' | 'editing';
    resume?: Draft;
    restoreRevision?: number;
    restoreConsumers?: Consumer[];
  }>();
  const [lookup, setLookup] = useState('');
  const [reading, setReading] = useState<typeof scope>();
  const lookupRequest = useRef<AbortController>(null);
  const cancelLookup = useRef<HTMLButtonElement>(null);
  const readingHistory = reading === scope;
  useLayoutEffect(() => {
    if (readingHistory) cancelLookup.current?.focus();
  }, [readingHistory]);
  const [choices, setChoices] = useState<PlanChoices>();
  const [heldDraft, setHeldDraft] = useState(false);
  const [saving, setSaving] = useState<typeof scope>();
  const retry = useRef<
    | (Draft & {
        api: TransferPlanClient;
        boundary: string;
        revision: number;
        baseline: string;
        checkpoint?: string;
      })
    | null
  >(null);
  const current = useRef<typeof scope>(null);
  const pending = useRef<typeof scope>(null);
  const operation = useRef<{ body: string; key: string }>(null);
  const view = result?.scope === scope ? result.view : undefined;
  const message = result?.scope === scope ? result.message : undefined;
  const busy = saving === scope;
  const unsaved =
    heldDraft ||
    !!(view && (result?.resume || (choices && choices !== view.choices)));
  const state = busy ? 'saving' : unsaved ? 'editing' : 'clean';
  useLayoutEffect(() => {
    onState?.(state);
  }, [onState, state]);
  useLayoutEffect(() => () => onState?.('clean'), [onState]);
  const versionTrigger = useRef<HTMLButtonElement>(null);
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const resumeTrigger = useRef<HTMLButtonElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const focus = useRef<'review' | 'resume' | 'version' | undefined>(undefined);
  useLayoutEffect(() => {
    if (readingHistory || !focus.current) return;
    if (focus.current === 'resume' && result?.scope !== scope) return;
    if (focus.current === 'resume')
      (resumeTrigger.current ?? notice.current)?.focus();
    if (focus.current === 'review')
      (reviewTrigger.current ?? notice.current)?.focus();
    if (focus.current === 'version') versionTrigger.current?.focus();
    focus.current = undefined;
  }, [choices, readingHistory, result, scope]);

  useLayoutEffect(
    () => () => {
      lookupRequest.current?.abort();
      lookupRequest.current = null;
      retry.current = null;
      operation.current = null;
    },
    [api, profileId, profileRevision, sourceId, sourceRevision],
  );
  useLayoutEffect(() => {
    current.current = scope;
    return () => {
      current.current = null;
    };
  }, [scope]);

  useEffect(() => {
    const { api, profileId } = scope;
    const historyAt = retry.current?.restoreRevision;
    void api
      .transferPlan({
        action: 'transferPlanLoad',
        profileId,
        ...(historyAt !== undefined && { historyAt }),
      })
      .then(
        (next) => {
          if (current.current !== scope) return;
          setHeldDraft(false);
          if (
            next &&
            (next.profileId !== scope.profileId ||
              (scope.profileRevision !== undefined &&
                next.profileRevision !== scope.profileRevision) ||
              (scope.sourceId !== undefined &&
                next.sourceId !== scope.sourceId) ||
              (scope.sourceRevision !== undefined &&
                next.sourceRevision !== scope.sourceRevision))
          ) {
            retry.current = null;
            setResult({ scope, message: 'failed' });
            return;
          }
          setChoices(next?.choices);
          const held = retry.current;
          retry.current = null;
          if (!held || !next) return setResult({ scope, view: next });
          if (held.api === api && held.boundary === boundary(next)) {
            if (
              next.revision === held.revision + 1 &&
              identity(next.choices) === identity(held.choices)
            )
              return setResult({ scope, view: next, message: 'matched' });
            if (
              next.revision === held.revision &&
              identity(next.choices) === held.baseline &&
              (held.restoreRevision === undefined ||
                next.history?.some(
                  (h) =>
                    h.revision === held.restoreRevision &&
                    identity(h.choices) === held.checkpoint &&
                    identity(
                      combined(next.choices, h.choices, held.restoreConsumers),
                    ) === identity(held.choices),
                ))
            )
              return setResult({
                scope,
                view: next,
                resume: {
                  choices: held.choices,
                  restoreRevision: held.restoreRevision,
                  restoreConsumers: held.restoreConsumers,
                },
              });
          }
          setResult({ scope, view: next, message: 'changed' });
        },
        () => {
          if (current.current === scope)
            setResult({ scope, message: 'failed' });
        },
      );
  }, [scope]);

  function hold() {
    if (view && choices && (choices !== view.choices || result?.resume)) {
      setHeldDraft(true);
      const restoreRevision =
        result?.resume?.restoreRevision ?? result?.restoreRevision;
      const checkpoint = view.history?.find(
        (h) => h.revision === restoreRevision,
      );
      retry.current = {
        api,
        choices: result?.resume?.choices ?? choices,
        boundary: boundary(view),
        revision: view.revision,
        baseline: identity(view.choices),
        checkpoint: checkpoint && identity(checkpoint.choices),
        restoreConsumers:
          result?.resume?.restoreConsumers ?? result?.restoreConsumers,
        restoreRevision,
      };
    }
  }
  function refresh() {
    if (pending.current === scope) return;
    hold();
    setVersion((previous) => previous + 1);
  }

  async function save() {
    if (
      pending.current === scope ||
      current.current !== scope ||
      !view ||
      !choices ||
      result?.restoreConsumers?.length === 0
    )
      return;
    const input: TransferPlanInput = {
      action: 'transferPlanSave',
      profileId,
      sourceId: view.sourceId,
      profileRevision: view.profileRevision,
      sourceRevision: view.sourceRevision,
      revision: view.revision,
      ...(result?.restoreRevision !== undefined
        ? {
            restoreRevision: result.restoreRevision,
            restoreConsumers: result.restoreConsumers,
          }
        : {}),
      choices,
    };
    const body = JSON.stringify(input);
    if (operation.current?.body !== body)
      operation.current = { body, key: newOperationKey() };
    pending.current = scope;
    setSaving(scope);
    try {
      const updated = await api.transferPlan(input, operation.current.key);
      if (current.current !== scope) return;
      if (
        !updated ||
        updated.profileId !== profileId ||
        updated.profileRevision !== input.profileRevision ||
        updated.sourceId !== input.sourceId ||
        updated.sourceRevision !== input.sourceRevision ||
        updated.revision !== input.revision + 1
      )
        throw Error();
      setChoices(updated.choices);
      setResult({
        scope,
        view: updated,
        message:
          identity(updated.choices) === identity(choices) ? 'saved' : 'changed',
      });
    } catch {
      if (current.current === scope) {
        hold();
        setChoices(undefined);
        setResult({ scope, message: 'failed' });
      }
    } finally {
      if (pending.current === scope) pending.current = null;
      if (current.current === scope) setSaving(undefined);
    }
  }

  async function reviewPage(historyAt: number) {
    if (
      !view ||
      lookupRequest.current ||
      busy ||
      historyAt < 0 ||
      historyAt >= view.revision
    )
      return;
    const token = new AbortController();
    lookupRequest.current = token;
    setReading(scope);
    setLookup('');
    try {
      const next = await api.transferPlan(
        {
          action: 'transferPlanLoad',
          profileId,
          historyAt,
        },
        undefined,
        token.signal,
      );
      if (current.current !== scope || lookupRequest.current !== token) return;
      if (
        !next ||
        next.profileId !== profileId ||
        next.sourceId !== view.sourceId ||
        next.profileRevision !== view.profileRevision ||
        next.sourceRevision !== view.sourceRevision
      )
        throw Error();
      const checkpoint = next.history?.find((h) => h.revision === historyAt);
      if (
        !checkpoint ||
        next.revision !== view.revision ||
        boundary(next) !== boundary(view) ||
        identity(next.choices) !== identity(view.choices)
      ) {
        setChoices(next.choices);
        setResult({ scope, view: next, message: 'changed' });
        focus.current = 'review';
        return;
      }
      focus.current = 'version';
      setChoices(checkpoint.choices);
      setResult({
        scope,
        view: next,
        restoreRevision: historyAt,
        message: 'restoring',
      });
    } catch {
      if (current.current !== scope || lookupRequest.current !== token) return;
      focus.current = 'resume';
      setChoices(undefined);
      setResult({ scope, message: 'failed' });
    } finally {
      if (lookupRequest.current === token) {
        lookupRequest.current = null;
        setReading(undefined);
      }
    }
  }
  if (readingHistory) {
    const stop = () => {
      lookupRequest.current?.abort();
      lookupRequest.current = null;
      setReading(undefined);
      hold();
      focus.current = 'resume';
      setVersion((n) => n + 1);
    };
    return (
      <div className='flex flex-wrap gap-2'>
        <p role='status'>{text('loading')}</p>
        <Button
          ref={cancelLookup}
          type='button'
          variant='outline'
          className='min-h-(--office-touch-target)'
          onClick={stop}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              stop();
            }
          }}
        >
          {text('stop')}
        </Button>
      </div>
    );
  }
  if (view === null) return null;
  if (!view || !choices)
    return (
      <div ref={notice} tabIndex={-1} role='status' className='wrap-anywhere'>
        {text(message ?? 'loading')}{' '}
        {message === 'failed' && heldDraft && (
          <Button
            type='button'
            variant='outline'
            onClick={() => {
              retry.current = null;
              setHeldDraft(false);
              operation.current = null;
              refresh();
            }}
          >
            {text('cancel')}
          </Button>
        )}
        {message === 'failed' && (
          <Button type='button' variant='outline' onClick={refresh}>
            {text('refresh')}
          </Button>
        )}
      </div>
    );
  function stage(draft: Draft) {
    setLookup('');
    setChoices(draft.choices);
    setResult({
      scope,
      view,
      restoreRevision: draft.restoreRevision,
      restoreConsumers: draft.restoreConsumers,
      message: draft.restoreRevision === undefined ? 'editing' : 'restoring',
    });
  }
  const target = view.history?.find(
    (h) => h.revision === result?.restoreRevision,
  );
  const last = view.history?.at(-1)?.revision;
  const first = view.history?.[1]?.revision;
  const paged = first !== undefined && first < view.revision - 2;
  const requested = /^(0|[1-9]\d*)$/.test(lookup) ? Number(lookup) : -1;
  const canLookup =
    requested >= 0 &&
    requested < view.revision &&
    requested !== target?.revision;
  const changed = target
    ? connectionConsumers.filter(
        (key) =>
          identity(combined(view.choices, target.choices, [key])) !==
          identity(view.choices),
      )
    : [];
  const selected = result?.restoreConsumers ?? changed;
  const ready = connectionConsumers.filter(
    (key) => view.states[key] === 'ready',
  ).length;
  const disabled = connectionConsumers.filter(
    (key) => view.states[key] === 'off',
  ).length;
  return (
    <fieldset
      className='min-w-0 space-y-3 rounded-lg border p-3'
      disabled={busy}
    >
      <legend className='max-w-full px-1 text-sm font-medium'>
        {text('title')}
      </legend>
      <p className='text-sm text-muted-foreground'>{text('inactive')}</p>
      {view.sources.length > 2 ? (
        <ReviewValues
          data-office-cluster='panel'
          title={text('sources')}
          values={view.sources.map((s) => s.name)}
          language={locale}
        />
      ) : (
        view.sources.length > 0 && (
          <p className='text-sm wrap-anywhere'>
            {text('sources')} ·{' '}
            {view.sources.map(({ name }) => name).join(', ')}
          </p>
        )
      )}
      <div
        ref={notice}
        tabIndex={-1}
        role='status'
        className='flex flex-wrap gap-2'
      >
        <StatusBadge tone='success'>
          {ready} {text('ready')}
        </StatusBadge>
        <StatusBadge tone='warning'>
          {connectionConsumers.length - ready - disabled} {text('open')}
        </StatusBadge>
        <StatusBadge tone='neutral'>
          {disabled} {text('disabled')}
        </StatusBadge>
        {message && <span className='text-sm'>{text(message)}</span>}
      </div>
      {result?.resume && (
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            variant='outline'
            ref={resumeTrigger}
            onClick={() => result.resume && stage(result.resume)}
          >
            {text('resume')}
          </Button>
          <Button
            type='button'
            variant='outline'
            onClick={() => {
              operation.current = null;
              setResult({ scope, view });
            }}
          >
            {text('cancel')}
          </Button>
        </div>
      )}
      {result?.restoreRevision !== undefined && view.history && (
        <TransferSelect
          clearable={false}
          triggerRef={versionTrigger}
          label={text('version')}
          value={String(result.restoreRevision)}
          placeholder={text('choose')}
          options={view.history.map((item) => ({
            id: String(item.revision),
            name:
              item.revision === 0
                ? text('initial')
                : text('version') + ' ' + item.revision,
          }))}
          onChange={(id) => {
            const item = view.history?.find((h) => String(h.revision) === id);
            if (item)
              stage({ choices: item.choices, restoreRevision: item.revision });
          }}
        />
      )}
      {target && (view.earlier || paged) && (
        <div className='grid min-w-0 gap-2'>
          <p className='text-sm text-muted-foreground'>
            {text('availableRange')} {last}–{paged ? first : view.revision - 1}
            {paged && ' · ' + text('pinned') + ' ' + (view.revision - 1)}
          </p>
          <div className='flex flex-wrap gap-2'>
            {view.earlier && last !== undefined && last > 0 && (
              <Button
                type='button'
                variant='outline'
                className='min-h-(--office-touch-target)'
                onClick={() => void reviewPage(last - 1)}
              >
                {text('older')}
              </Button>
            )}
            {paged && first !== undefined && (
              <Button
                type='button'
                variant='outline'
                className='min-h-(--office-touch-target)'
                onClick={() => void reviewPage(first + 1)}
              >
                {text('newer')}
              </Button>
            )}
          </div>
          <div className='flex flex-wrap items-end gap-2'>
            <label className='grid min-w-0 flex-1 gap-1 text-sm'>
              {text('number')} (0–{view.revision - 1})
              <Input
                inputMode='numeric'
                maxLength={String(view.revision - 1).length}
                value={lookup}
                aria-invalid={!!lookup && !canLookup}
                onChange={(event) => setLookup(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    if (canLookup) void reviewPage(requested);
                  }
                }}
              />
            </label>
            <Button
              type='button'
              variant='outline'
              className='min-h-(--office-touch-target)'
              disabled={!canLookup}
              onClick={() => void reviewPage(requested)}
            >
              {text('review')}
            </Button>
          </div>
        </div>
      )}
      {target && changed.length > 0 && (
        <fieldset className='min-w-0 space-y-2'>
          <legend className='text-sm font-medium'>{text('pick')}</legend>
          {changed.length > 1 && (
            <p className='text-sm text-muted-foreground'>{text('keep')}</p>
          )}
          {changed.map((key) => (
            <div
              key={key}
              className='min-w-0 rounded-lg border p-3 text-sm wrap-anywhere [&_label]:min-h-(--office-touch-target)'
            >
              {changed.length === 1 ? (
                <strong>{text(key)}</strong>
              ) : (
                <TransferCheck
                  label={text(key)}
                  checked={selected.includes(key)}
                  onChange={(checked) => {
                    const next = changed.filter((k) =>
                      k === key ? checked : selected.includes(k),
                    );
                    stage({
                      choices: combined(view.choices, target.choices, next),
                      restoreRevision: target.revision,
                      restoreConsumers:
                        next.length === changed.length ? undefined : next,
                    });
                  }}
                />
              )}
              <dl className='mt-2 grid gap-2 sm:grid-cols-2'>
                {(['currentChoice', 'pastChoice'] as const).map((side) => (
                  <div key={side} className='min-w-0'>
                    <dt className='text-muted-foreground'>{text(side)}</dt>
                    <dd
                      className={
                        (side === 'pastChoice') === selected.includes(key)
                          ? 'font-semibold'
                          : undefined
                      }
                    >
                      <ChoiceDetails
                        data-office-cluster='info'
                        value={
                          side === 'pastChoice'
                            ? target.choices[key]
                            : view.choices[key]
                        }
                        consumer={key}
                        view={view}
                        text={text}
                      />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </fieldset>
      )}
      {target && changed.length === 0 && <p role='status'>{text('same')}</p>}
      {!result?.resume && !target && (
        <fieldset className='min-w-0 space-y-3'>
          {connectionConsumers.map((consumer) => (
            <ConsumerFields
              key={consumer}
              type={consumer}
              view={view}
              value={choices[consumer]}
              onChange={(choice) =>
                stage({ choices: { ...choices, [consumer]: choice } })
              }
              text={text}
            />
          ))}
        </fieldset>
      )}
      <div className='flex flex-wrap gap-2 [&_button]:min-h-(--office-touch-target) [&_button]:h-auto [&_button]:whitespace-normal'>
        <Button
          type='button'
          variant='outline'
          disabled={!!result?.resume || (!!target && !selected.length)}
          onClick={() => void save()}
          aria-busy={busy}
        >
          {text('save')}
        </Button>
        {view.previous && (
          <Button
            type='button'
            variant='outline'
            className='h-auto min-h-(--office-touch-target) max-w-full whitespace-normal'
            ref={reviewTrigger}
            disabled={!!result?.resume || choices !== view.choices}
            onClick={() => {
              if (view.previous) {
                setLookup('');
                if (view.history?.length) focus.current = 'version';
                setChoices(view.previous);
                setResult({
                  scope,
                  view,
                  message: 'restoring',
                  restoreRevision: view.history?.[0]?.revision,
                });
              }
            }}
          >
            {text('previous')}
          </Button>
        )}
        {choices !== view.choices && (
          <Button
            type='button'
            variant='outline'
            onClick={() => {
              focus.current = 'review';
              setChoices(view.choices);
              setResult({ scope, view });
            }}
          >
            {text('cancel')}
          </Button>
        )}
        <Button type='button' variant='outline' onClick={refresh}>
          {text('refresh')}
        </Button>
      </div>
    </fieldset>
  );
}

function ChoiceDetails({
  value,
  view,
  consumer,
  text,
}: {
  value: ConsumerChoice;
  view: TransferPlanView;
  consumer: Consumer;
  text: ReturnType<typeof connectionText>;
}) {
  if (value.mode !== 'replace') return text(value.mode);
  const match = <T extends Resource>(items: T[], ref?: ResourceRef) =>
    items.find((item) => item.id === ref?.id && item.revision === ref.revision);
  const account = match(
    view.accounts.filter((a) => a.consumers.includes(consumer)),
    value.account,
  );
  const destination =
    consumer === 'drafts'
      ? match(account?.aliases ?? [], value.alias)?.name
      : match(account?.folders ?? [], value.folder)?.name;
  const field = consumer === 'inbox' && match(view.fields, value.field)?.name;
  return (
    <ul>
      <li>{account?.name ?? text('open')}</li>
      {destination && <li>{destination}</li>}
      {field && <li>{field}</li>}
      {consumer === 'inbox' && value.omitHistory && <li>{text('omit')}</li>}
    </ul>
  );
}

function ConsumerFields({
  type,
  view,
  value,
  onChange,
  text,
}: {
  type: Consumer;
  view: TransferPlanView;
  value: ConsumerChoice;
  onChange: (choice: ConsumerChoice) => void;
  text: ReturnType<typeof connectionText>;
}) {
  const accounts = view.accounts.filter(({ consumers }) =>
    consumers.includes(type),
  );
  const selected = accounts.find(({ id }) => id === value.account?.id);
  function reference(items: Resource[], id: string): ResourceRef | undefined {
    const item = items.find((option) => option.id === id);
    return item && { id: item.id, revision: item.revision };
  }

  return (
    <fieldset className='min-w-0 space-y-3 rounded-lg border p-3'>
      <legend className='max-w-full px-1 text-sm font-medium'>
        {text(type)}
      </legend>
      <TransferSelect
        clearable={false}
        label={text('mode')}
        value={value.mode}
        placeholder={text('choose')}
        options={(['later', 'replace', 'off'] as const).map((id) => ({
          id,
          name: text(id),
        }))}
        onChange={(mode) =>
          onChange({
            mode: mode === 'replace' || mode === 'off' ? mode : 'later',
          })
        }
      />
      {value.mode === 'replace' && (
        <>
          <TransferSelect
            label={text('account')}
            value={value.account?.id ?? ''}
            placeholder={text('choose')}
            options={accounts}
            onChange={(id) =>
              onChange({
                mode: 'replace',
                field: value.field,
                omitHistory: value.omitHistory,
                account: reference(accounts, id),
              })
            }
          />
          {selected && type !== 'drafts' && (
            <TransferSelect
              label={text('folder')}
              value={value.folder?.id ?? ''}
              placeholder={text('choose')}
              options={selected.folders}
              onChange={(id) =>
                onChange({ ...value, folder: reference(selected.folders, id) })
              }
            />
          )}
          {selected && type === 'drafts' && (
            <TransferSelect
              label={text('alias')}
              value={value.alias?.id ?? ''}
              placeholder={text('choose')}
              options={selected.aliases}
              onChange={(id) =>
                onChange({ ...value, alias: reference(selected.aliases, id) })
              }
            />
          )}
          {type === 'inbox' && view.requiresField && (
            <TransferSelect
              label={text('field')}
              value={value.field?.id ?? ''}
              placeholder={text('choose')}
              options={view.fields}
              onChange={(id) =>
                onChange({ ...value, field: reference(view.fields, id) })
              }
            />
          )}
          {type === 'inbox' && (
            <TransferCheck
              label={text('omit')}
              checked={value.omitHistory ?? false}
              onChange={(checked) =>
                onChange({ ...value, omitHistory: checked || undefined })
              }
            />
          )}
        </>
      )}
    </fieldset>
  );
}
