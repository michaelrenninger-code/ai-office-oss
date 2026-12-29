import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { ChevronDown } from 'lucide-react';
import { Button } from '#components/ui/button';
import { ApiClientError, useSubmission } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useCrmApi } from '../../components/crm/api.js';
import { developmentText } from '../../locales/office-development.js';
import { flowProposalText } from '../../locales/office-flow-proposal.js';
import type {
  Definition,
  FlowProposalInput,
  FlowProposalResult,
  Version,
} from './office-draft.js';
import { flowDifferences, type FlowDifference } from './office-flow-changes.js';
type Result = {
  ok: boolean;
  reason: string;
  foreign: boolean;
  ambiguous: boolean;
  duplicate: boolean;
  channels: string[];
};
export function PreviewCheck({
  draft,
  blocked,
  plan,
  proposal,
  basis,
  latest,
  reopen,
  onSaved,
  refresh,
}: {
  draft: Definition;
  blocked: boolean;
  plan: Version;
  proposal?: FlowProposalInput;
  basis?: Definition;
  latest?: Version;
  reopen?: () => void;
  onSaved: (v: Version) => void;
  refresh: () => Promise<unknown>;
}) {
  const api = useCrmApi();
  const { i18n } = useTranslation();
  const copy = flowProposalText(i18n?.language);
  const { text } = copy;
  const submission = useSubmission();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{
    draft: Definition;
    result?: Result;
    proposal?: FlowProposalInput;
    proof?: string;
    definition?: Definition;
    sources?: FlowProposalResult['sources'];
  }>();
  const current =
    report?.draft === draft && report.proposal === proposal
      ? report
      : undefined;
  const result = current?.result;
  const [confirm, setConfirm] = useState<typeof report>();
  const outcome = useRef<HTMLDivElement>(null);
  const reviewFailure = useRef<HTMLDivElement>(null);
  const runButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const confirmTitle = useId();
  const focusOutcome = useRef(false);
  const [error, setError] = useState<'conflict' | 'request'>();
  const original = basis ?? proposal?.definition;
  const differences = original ? flowDifferences(original, draft) : [];
  const mismatch = current?.definition
    ? flowDifferences(draft, current.definition)
    : [];
  const currentChanged =
    !!latest && (latest.archived || latest.revision > plan.revision);
  const conflict = error === 'conflict' || currentChanged;
  const ready =
    result?.ok &&
    !conflict &&
    (!proposal ||
      (!!current?.proof && !!current.definition && !mismatch.length));
  const confirming = Boolean(
    confirm && confirm === current && ready && !blocked,
  );
  useLayoutEffect(() => {
    if (confirming) cancelButton.current?.focus();
  }, [confirming]);
  useLayoutEffect(() => {
    if (busy || !focusOutcome.current) return;
    focusOutcome.current = false;
    const active = document.activeElement;
    if (
      active === runButton.current ||
      active === saveButton.current ||
      active === document.body
    )
      (reviewFailure.current ?? outcome.current)?.focus();
  }, [busy, current, error]);
  function cancelSave() {
    setConfirm(undefined);
    saveButton.current?.focus();
  }
  async function save() {
    if (busy || blocked || confirm !== current || !ready) return;
    focusOutcome.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const proof = current?.proof;
      if (proposal && !proof) return;
      const snapshot =
        proposal && proof
          ? { ...proposal, proof, confirm: true }
          : {
              flowId: plan.flowId,
              expectedRevision: plan.revision,
              definition: draft,
            };
      const saved = await submission.run(snapshot, (key, signal, input) =>
        api<{ data: Version }>(
          proposal
            ? 'systemSettings/officeFlows/proposal/save'
            : 'systemSettings/officeFlows',
          'POST',
          input,
          key,
          signal,
        ),
      );
      if (!saved) return;
      onSaved(saved.data);
      await refresh();
    } catch (fault) {
      if (fault instanceof ApiClientError && fault.status === 409) {
        setReport(undefined);
        setError('conflict');
        await refresh().catch(() => undefined);
      } else {
        if (fault instanceof ApiClientError && fault.status === 403)
          setReport(undefined);
        setError('request');
      }
    } finally {
      setConfirm(undefined);
      setBusy(false);
    }
  }
  async function run() {
    if (busy || blocked || conflict) return;
    focusOutcome.current = true;
    setReport(undefined);
    setConfirm(undefined);
    setError(undefined);
    setBusy(true);
    try {
      if (proposal) {
        const { data } = await api<{ data: FlowProposalResult }>(
          'systemSettings/officeFlows/proposal',
          'POST',
          proposal,
        );
        setReport({
          draft,
          proposal,
          result: data.preview,
          proof: data.proof ?? undefined,
          definition: data.definition,
          sources: data.sources,
        });
      } else {
        const { data } = await api<{ data: Result }>(
          'systemSettings/officeFlows/preview',
          'POST',
          draft,
        );
        setReport({ draft, result: data });
      }
    } catch (fault) {
      if (fault instanceof ApiClientError && fault.status === 409) {
        setError('conflict');
        await refresh().catch(() => undefined);
      } else setReport({ draft, proposal });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      data-preview-check=''
      className='grid w-full min-w-0 grid-cols-1 gap-4 text-start wrap-anywhere'
    >
      {proposal && (
        <Differences
          label={text('changes')}
          differences={differences}
          copy={copy}
          sources={current?.sources}
          labels={['before', 'after']}
        />
      )}
      {mismatch.length > 0 && (
        <div
          ref={reviewFailure}
          tabIndex={-1}
          role='alert'
          className='grid min-w-0 gap-3 rounded-lg border border-border bg-muted/40 p-3 focus-visible:outline-2 focus-visible:outline-ring'
        >
          <p>{text('mismatch')}</p>
          <Differences
            label={text('differences')}
            differences={mismatch}
            copy={copy}
            sources={current?.sources}
            labels={['expected', 'actual']}
          />
        </div>
      )}
      <Button
        variant='ghost'
        type='button'
        data-office-action=''
        ref={runButton}
        className='r-violet h-auto min-h-11 max-w-full justify-self-start whitespace-normal'
        data-dev='test'
        data-r9-control='Dev12.test'
        disabled={busy || blocked || conflict}
        onClick={() => void run()}
      >
        {busy ? 'Probe läuft …' : 'Mit Musterdaten testen'}
      </Button>
      {current && (
        <div
          ref={outcome}
          tabIndex={-1}
          className='grid min-w-0 gap-3 rounded-lg border border-border bg-card p-4 focus-visible:outline-2 focus-visible:outline-ring'
          role='status'
        >
          {result && (!proposal || current.definition) ? (
            <>
              <h3 className='font-semibold'>
                {result.ok && !mismatch.length
                  ? 'Probe bestanden'
                  : 'Probe angehalten'}
              </h3>
              <p>{result.reason}</p>
              {result.channels.length > 0 && (
                <p>{result.channels.join(' · ')}</p>
              )}
              <ul className='grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2'>
                {[
                  ['Fremdes Profil', result.foreign],
                  ['Doppelstart', result.duplicate],
                  ['Mehrdeutige Zuordnung', result.ambiguous],
                ].map(([label, pass]) => (
                  <li
                    key={String(label)}
                    className='rounded-md bg-muted px-3 py-2'
                  >
                    {label} · {pass ? 'gesperrt' : 'prüfen'}
                  </li>
                ))}
              </ul>
              <small className='border-t border-border pt-3 text-muted-foreground'>
                Simulierte Eingabe und Modellantwort. Keine Speicherung,
                Aktivierung oder Zustellung.
              </small>
            </>
          ) : (
            <p>{text('recheck')}</p>
          )}
        </div>
      )}
      {ready && !blocked && (
        <Button
          variant='ghost'
          type='button'
          data-office-action=''
          ref={saveButton}
          className='h-auto min-h-11 max-w-full justify-self-start whitespace-normal'
          disabled={busy}
          data-dev='save'
          data-r9-control='Dev12.save'
          onClick={() => setConfirm(current)}
        >
          Geprüfte Version speichern
        </Button>
      )}
      {confirming && (
        <section
          aria-labelledby={confirmTitle}
          className='grid min-w-0 gap-3 rounded-lg border border-border bg-card p-4'
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !busy) {
              event.stopPropagation();
              cancelSave();
            }
          }}
        >
          <h3 id={confirmTitle} className='font-semibold'>
            Geprüfte Version speichern
          </h3>
          <p>
            {draft.profileName} · {draft.name} als V{plan.revision + 1}{' '}
            speichern? Die neue Version ist zunächst inaktiv.
          </p>
          <div className='flex flex-wrap' data-office-region='actions'>
            <Button
              ref={cancelButton}
              variant='outline'
              type='button'
              disabled={busy}
              onClick={cancelSave}
            >
              Abbrechen
            </Button>
            <Button
              type='button'
              data-confirm-save=''
              disabled={busy}
              onClick={() => void save()}
            >
              Speichern bestätigen
            </Button>
          </div>
        </section>
      )}
      {(error || conflict) && (
        <div
          ref={mismatch.length ? undefined : reviewFailure}
          tabIndex={-1}
          role='alert'
          className='rounded-lg border border-border bg-muted/40 p-3 focus-visible:outline-2 focus-visible:outline-ring'
        >
          {conflict
            ? text('conflict').replace('{revision}', String(plan.revision))
            : 'Speicherung nicht bestätigt. Prüfe den bisherigen Versionsstand.'}
        </div>
      )}
      {currentChanged && latest && original && (
        <Differences
          label={text('newer').replace('{revision}', String(latest.revision))}
          differences={flowDifferences(original, latest.definition)}
          copy={copy}
          labels={['before', 'current']}
        />
      )}
      {conflict && reopen && (
        <Button
          type='button'
          variant='outline'
          className='h-auto min-h-11 min-w-0 max-w-full justify-self-start whitespace-normal wrap-anywhere'
          onClick={reopen}
        >
          {text('editSaved')}
        </Button>
      )}
    </section>
  );
}

export function Differences({
  label,
  differences,
  copy,
  sources,
  labels,
}: {
  label: string;
  differences: FlowDifference[];
  copy: ReturnType<typeof flowProposalText>;
  sources?: FlowProposalResult['sources'];
  labels: ['before', 'after' | 'current'] | ['expected', 'actual'];
}) {
  const { i18n } = useTranslation();
  const officeText = developmentText(i18n.language);
  const { text, field } = copy;
  const sourceNames = new Map(sources?.map(({ id, label }) => [id, label]));
  const display = (value: unknown) => {
    if (value === undefined) return text('unset');
    if (value === '' || (Array.isArray(value) && !value.length))
      return text('empty');
    if (typeof value === 'boolean') return text(value ? 'yes' : 'no');
    return typeof value === 'string' ? value : JSON.stringify(value);
  };
  function sourceList(path: string[], value: unknown, raw = false) {
    if (
      path[0] !== 'sourceSettings' ||
      path[1] !== 'readTables' ||
      !Array.isArray(value) ||
      !value.length
    )
      return display(value);
    return value
      .map((id: string) => (raw ? id : sourceNames.get(id) || id))
      .join(' · ');
  }
  return (
    <div
      className='grid min-w-0 grid-cols-1 gap-3 rounded-lg bg-card p-3 text-start wrap-anywhere sm:p-4'
      aria-label={label}
      role='group'
    >
      <h3 className='min-w-0 font-semibold'>{label}</h3>
      {differences.length ? (
        <dl className='grid min-w-0 gap-3'>
          {differences.map(({ path, before, after }) => {
            const releaseDate =
              path.length === 2 &&
              path[0] === 'businessCheck' &&
              path[1] === 'requireReleaseDate';
            const ruleValue = (value: unknown) =>
              officeText(
                value === true ? 'releaseDateRequired' : 'releaseDateOptional',
              );
            const oldValue = releaseDate
              ? ruleValue(before)
              : sourceList(path, before);
            const newValue = releaseDate
              ? ruleValue(after)
              : sourceList(path, after);
            const beforeIds = sourceList(path, before, true);
            const afterIds = sourceList(path, after, true);
            const stepId =
              path[0] === 'steps' && path.length > 1 ? path[1] : '';
            const rowPath =
              path[0] === 'mapping' && /^\d+$/u.test(path[1] ?? '')
                ? [
                    field('mapping') + ' ' + (Number(path[1]) + 1),
                    ...path.slice(2).map(field),
                  ]
                : stepId
                  ? [field('steps'), ...path.slice(2).map(field)]
                  : path.map(field);
            return (
              <div
                className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2 border-t border-border pt-3'
                key={JSON.stringify(path)}
              >
                <dt className='col-span-full min-w-0 font-medium'>
                  {releaseDate
                    ? officeText('requireReleaseDate')
                    : rowPath.join(' · ')}
                </dt>
                <dd className='min-w-0 whitespace-pre-wrap rounded-md bg-muted/45 p-3'>
                  {text(labels[0])} · {oldValue}
                </dd>
                <dd className='min-w-0 whitespace-pre-wrap rounded-md bg-muted p-3 font-medium'>
                  {text(labels[1])} · {newValue}
                </dd>
                {releaseDate && (
                  <dd className='col-span-full grid min-w-0 gap-1 text-sm text-muted-foreground'>
                    <p>
                      {officeText(
                        after === true
                          ? 'releaseDateRequiredEffect'
                          : 'releaseDateOptionalEffect',
                      )}
                    </p>
                    <p>{officeText('projectReviewBoundary')}</p>
                  </dd>
                )}
                {(stepId ||
                  (!releaseDate &&
                    (beforeIds !== oldValue || afterIds !== newValue))) && (
                  <dd className='col-span-full min-w-0'>
                    <ReviewDisclosure
                      data-office-cluster='panel'
                      label={text('technicalDetails')}
                    >
                      {stepId && <p>{stepId}</p>}
                      {!releaseDate && beforeIds !== oldValue && (
                        <p>
                          {text(labels[0])} · {beforeIds}
                        </p>
                      )}
                      {!releaseDate && afterIds !== newValue && (
                        <p>
                          {text(labels[1])} · {afterIds}
                        </p>
                      )}
                    </ReviewDisclosure>
                  </dd>
                )}
              </div>
            );
          })}
        </dl>
      ) : (
        <p>{text('none')}</p>
      )}
    </div>
  );
}

export function ReviewDisclosure({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Disclosure
      data-office-cluster='panel'
      open={open}
      onOpenChange={setOpen}
      className='rounded-md border border-border px-3'
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <CollapsibleTrigger
        ref={trigger}
        className='flex min-h-11 w-full items-center justify-between gap-2 rounded-md text-start focus-visible:outline-2 focus-visible:outline-ring'
      >
        {label}
        <ChevronDown className='size-4 shrink-0' aria-hidden='true' />
      </CollapsibleTrigger>
      <CollapsibleContent className='grid min-w-0 gap-2 pb-3 text-sm text-muted-foreground'>
        {children}
      </CollapsibleContent>
    </Disclosure>
  );
}
