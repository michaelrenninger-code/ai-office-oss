import { useImportLifetime } from './use-import-lifetime.js';
import { useLayoutEffect, useRef, useState } from 'react';
import { restoreChoices, sealChoices } from './acquisition-recovery.js';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { ChevronDown, Download, X, FileCheck2 } from 'lucide-react';
import {
  ApiClientError,
  PendingSubmissionError,
  useApiClient,
  useSubmission,
} from '@nocobase/app-client';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { useCrmText } from '#components/crm/api';
import type { Bundle } from '../../../server/providers/crm/acquisition-model.js';
import type { ImportPreview } from '../../../server/providers/crm/acquisition.js';

import { Textarea } from '#components/ui/textarea';
import {
  checked,
  importIssue,
  limit,
  parseText,
  readWorkbook,
  InvalidRows,
} from './acquisition-sources.js';
import { Review } from './acquisition-review.js';
const path = 'workspace/acquisition/import';
type SourceRows = { original: Bundle; kept: number[]; choices: string };

// The workspace can temporarily unmount the panel when access is refreshed.
// Keep only the input in this tab, scoped to the current account and mandate.
let rememberedDraft:
  | { scope: string; bundle: Bundle; sourceRows: SourceRows | undefined }
  | undefined;

type Props = {
  user: string;
  mandate: string;
  programIndustries: string[];
  onClose: () => void;
  refresh: () => void;
};
export function ImportPanel({
  user,
  mandate,
  programIndustries,
  onClose,
  refresh,
}: Props) {
  const { text } = useCrmText();
  const api = useApiClient();
  const scope = JSON.stringify([
    user,
    mandate,
    'officeAcquisition.import',
    'registers',
  ]);
  const lifetime = useImportLifetime(scope);
  const submission = useSubmission({ scope });
  const storageKey = 'office:confirmation:' + scope;
  const remembered =
    rememberedDraft?.scope === scope ? rememberedDraft : undefined;
  const sourceRows = useRef(remembered?.sourceRows);
  useLayoutEffect(() => {
    if (rememberedDraft?.scope !== scope) rememberedDraft = undefined;
  }, [scope]);
  const active = useRef(false);
  const recovery = useRef<string | null>(null);
  const [recoveryUnavailable, setRecoveryUnavailable] = useState(false);
  const [preview, setPreview] = useState<ImportPreview>();
  const [changedRows, setChangedRows] = useState<number[]>([]);
  const [bundle, setBundle] = useState(remembered?.bundle);
  const context = { mandate, programIndustries };
  const [paste, setPaste] = useState('');
  const [dirty, setDirty] = useState(false);
  const [invalid, setInvalid] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const busy = reading || submission.submitting;
  const uncertain = submission.pending && !submission.submitting;
  const allowed =
    !dirty &&
    preview?.enabled &&
    !preview.committed &&
    !preview.conflicts.length;
  const retryPreview = !uncertain && !preview ? bundle : undefined;
  function rememberDraft(value?: Bundle) {
    if (value) {
      rememberedDraft = {
        scope,
        bundle: value,
        sourceRows: sourceRows.current,
      };
    } else if (rememberedDraft?.scope === scope) {
      rememberedDraft = undefined;
    }
  }
  function readRecovery() {
    if (recovery.current) return recovery.current;
    try {
      return sessionStorage.getItem(storageKey);
    } catch {
      return null;
    }
  }
  function saveRecovery(value: string | null) {
    try {
      if (value) sessionStorage.setItem(storageKey, value);
      else sessionStorage.removeItem(storageKey);
      setRecoveryUnavailable(false);
    } catch (reason) {
      // Full storage can be freed before dispatch. A blocked store may
      // still use the submission controller in this mounted panel.
      if (
        value &&
        reason instanceof DOMException &&
        reason.name === 'QuotaExceededError'
      )
        throw reason;
      setRecoveryUnavailable(value !== null);
    }
    recovery.current = value;
  }
  async function review(
    value: Bundle,
    signal: AbortSignal,
    previousRows?: ImportPreview['rows'],
    stale = false,
  ) {
    setError('');
    setPreview(undefined);
    try {
      const response = await api.request<{ data: ImportPreview }>({
        path,
        method: 'POST',
        signal,
        json: { action: 'preview', bundle: value, details: true },
      });
      if (signal.aborted) return;
      const rows = response.data.rows;
      // The server still validates the entire bundle. Focus the display only
      // when the new authorized projection shows which rows changed.
      const changed: number[] = [];
      if (rows && previousRows?.length === rows.length) {
        rows.forEach((row, index) => {
          if (JSON.stringify(row) !== JSON.stringify(previousRows[index]))
            changed.push(index);
        });
      }
      setDirty(false);
      setChangedRows(changed);
      setPreview(response.data);
      setError(stale ? 'importChanged' : '');
    } catch (reason) {
      if (!signal.aborted)
        setError(
          reason instanceof ApiClientError && [401, 403].includes(reason.status)
            ? 'errors.forbidden'
            : 'importFailed',
        );
    }
  }
  async function read(work: (signal: AbortSignal) => Promise<void>) {
    const signal = lifetime.current;
    if (active.current || submission.submitting || !signal || signal.aborted)
      return;
    active.current = true;
    setReading(true);
    try {
      await work(signal);
    } finally {
      active.current = false;
      if (!signal.aborted) setReading(false);
    }
  }
  function load(
    source: File | string | Bundle,
    excluded?: ReadonlySet<number>,
  ) {
    return read(async (signal) => {
      setError('');
      setInvalid('');
      rememberDraft();
      setBundle(undefined);
      setPreview(undefined);
      try {
        let value: Bundle;
        if (typeof source === 'string') value = parseText(source, context);
        else if ('size' in source) {
          if (source.size > limit) throw Error();
          value = /[.]xlsx$/i.test(source.name)
            ? await readWorkbook(source, context)
            : parseText(await source.text(), context);
        } else value = checked(source, context);
        if (signal.aborted) return;
        if (submission.pending) {
          const choices = readRecovery()?.split(':')[1];
          if (choices) value = await restoreChoices(value, scope, choices);
        } else if (excluded && sourceRows.current) {
          const { original, kept } = sourceRows.current;
          const remaining = kept.filter((_, index) => !excluded.has(index));
          // The reviewed bundle is usable even if this origin cannot encrypt
          // recovery choices. The downloaded review package can still be retried.
          const choices = await sealChoices(
            original,
            remaining,
            value,
            scope,
          ).catch(() => '');
          if (signal.aborted) return;
          sourceRows.current = { original, kept: remaining, choices };
        } else {
          sourceRows.current = {
            original: value,
            kept: value.companies.map((_, i) => i),
            choices: '',
          };
        }
        if (signal.aborted) return;
        setBundle(value);
        if (!submission.pending) {
          rememberDraft(value);
          await review(value, signal);
        }
      } catch (reason) {
        if (signal.aborted) return;
        if (reason instanceof InvalidRows) setInvalid(reason.message);
        else setError('importInvalid');
      }
    });
  }
  function download(value: Bundle) {
    const href = URL.createObjectURL(
      new Blob([JSON.stringify(value)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = href;
    a.download = 'import.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  async function confirm() {
    const lifetimeSignal = lifetime.current;
    if (
      !bundle ||
      active.current ||
      busy ||
      (!uncertain && !allowed) ||
      !lifetimeSignal ||
      lifetimeSignal.aborted
    )
      return;
    active.current = true;
    setError('');
    try {
      // A retry still needs the file and must match the controller's original digest.
      const confirmation = preview?.token ?? readRecovery()?.split(':')[0];
      if (!confirmation) {
        setError('importOriginal');
        return;
      }
      if (!uncertain) {
        const choices = sourceRows.current?.choices;
        saveRecovery(choices ? confirmation + ':' + choices : confirmation);
        // From dispatch onward, an unknown result uses receipt recovery.
        rememberDraft();
      }
      const result = await submission.run(
        { action: 'commit', bundle, confirmation },
        async (key, signal, json) => {
          lifetimeSignal.throwIfAborted();
          const receipt = await api.request<{ data: ImportPreview }>({
            path,
            method: 'POST',
            json,
            signal: AbortSignal.any([signal, lifetimeSignal]),
            headers: { 'Idempotency-Key': key },
          });
          if (receipt.data?.committed !== true)
            throw new Error('Unconfirmed import response');
          return receipt;
        },
      );
      if (!result || lifetimeSignal.aborted) return;
      sourceRows.current = undefined;
      setPreview(result.data);
      setBundle(undefined);
      saveRecovery(null);
      refresh();
    } catch (reason) {
      if (lifetimeSignal.aborted) return;
      if (reason instanceof PendingSubmissionError) setError('importOriginal');
      else if (
        reason instanceof DOMException &&
        reason.name === 'QuotaExceededError'
      )
        setError('importStorage');
      else if (reason instanceof ApiClientError) {
        if ([401, 403].includes(reason.status)) {
          // A denial on retry cannot tell us whether the original request committed.
          setPreview(undefined);
          setError('errors.forbidden');
          if (!uncertain) {
            rememberDraft(bundle);
            saveRecovery(null);
          }
        } else if (
          !uncertain &&
          reason.status === 409 &&
          ((!reason.domain && !reason.reason) ||
            (reason.domain === 'crm' && reason.reason === 'CONFLICT'))
        ) {
          rememberDraft(bundle);
          saveRecovery(null);
          setReading(true);
          try {
            await review(bundle, lifetimeSignal, preview?.rows, true);
          } finally {
            if (!lifetimeSignal.aborted) setReading(false);
          }
        } else setError('importFailed');
      }
    } finally {
      active.current = false;
    }
  }
  return (
    <form
      className='acq-panel space-y-4 text-sm [overflow-wrap:anywhere]'
      aria-label={text('deskImport')}
      onSubmit={(event) => {
        event.preventDefault();
        void confirm();
      }}
    >
      <header className='flex items-center justify-between'>
        <h2 className='flex items-center gap-2 font-semibold'>
          <FileCheck2 className='size-5 text-primary' aria-hidden='true' />
          {text('deskImport')}
        </h2>
        <Button
          variant='ghost'
          type='button'
          disabled={submission.submitting}
          onClick={() => {
            rememberDraft();
            onClose();
          }}
          aria-label={text('importClose')}
        >
          <X size={16} />
        </Button>
      </header>
      <div className='grid gap-3 md:grid-cols-2'>
        <label className='flex min-w-0 flex-col gap-2 text-muted-foreground'>
          {text('importFile')}
          <Input
            className='h-auto min-h-10 bg-background px-2 py-2 text-foreground'
            type='file'
            accept='.json,.xlsx,.csv,.tsv,application/json'
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) {
                setPaste('');
                void load(file);
              }
            }}
          />
        </label>
        <div className='min-w-0 space-y-2'>
          <label className='flex flex-col gap-2 text-muted-foreground'>
            {text('importPaste')}
            <Textarea
              className='bg-background text-foreground'
              disabled={busy}
              value={paste}
              onChange={(e) => {
                setPaste(e.target.value);
                setInvalid('');
                setError('');
                rememberDraft();
                setBundle(undefined);
                setPreview(undefined);
              }}
            />
          </label>
          <Button
            type='button'
            variant='outline'
            disabled={busy || (!retryPreview && !paste.trim())}
            onClick={() => {
              if (retryPreview)
                void read((signal) => review(retryPreview, signal));
              else void load(paste);
            }}
          >
            {text(retryPreview ? 'importReviewAgain' : 'importCheck')}
          </Button>
        </div>
      </div>
      {invalid && <p role='alert'>{text('importRows', { rows: invalid })}</p>}
      {busy && <p role='status'>{text('importBusy')}</p>}
      {uncertain && <p role='alert'>{text('importUnknown')}</p>}
      {uncertain && recoveryUnavailable && (
        <p role='alert'>{text('importStorage')}</p>
      )}
      {error && (
        <p role='alert' className='text-destructive'>
          {text(error)}
        </p>
      )}
      {preview && (
        <div className='space-y-2 text-sm'>
          {preview.conflicts.length > 0 && (
            <Disclosure
              key={preview.token}
              className='space-y-1'
              defaultOpen={!preview.rows?.some((row) => row.issues.length)}
            >
              <CollapsibleTrigger
                type='button'
                className='group flex min-h-11 w-full items-center justify-between gap-2 text-start font-semibold text-destructive'
              >
                {text('importBlocked', { count: preview.conflicts.length })}
                <ChevronDown
                  aria-hidden='true'
                  className='size-4 shrink-0 group-aria-expanded:rotate-180'
                />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ul className='max-h-48 divide-y overflow-auto'>
                  {Array.from(new Set(preview.conflicts)).map((c) => (
                    <li key={c} className='py-2'>
                      {importIssue(c, text)}
                    </li>
                  ))}
                </ul>
              </CollapsibleContent>
            </Disclosure>
          )}
          <Disclosure className='rounded-lg bg-muted/60 px-3 tabular-nums'>
            <CollapsibleTrigger
              type='button'
              className='group flex min-h-11 w-full items-center justify-between gap-2 py-2 text-start font-medium'
            >
              <span>{text('importCounts', { ...preview })}</span>
              <ChevronDown
                aria-hidden='true'
                className='size-4 shrink-0 group-aria-expanded:rotate-180'
              />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <p className='pb-3 text-xs text-muted-foreground'>
                {text('importLinks', { ...preview })}
              </p>
            </CollapsibleContent>
          </Disclosure>
          {preview.rows && bundle && !uncertain && (
            <Review
              key={preview.token}
              changedRows={changedRows}
              dirty={dirty}
              rows={preview.rows}
              bundle={bundle}
              disabled={busy}
              change={(next, excluded) => void load(next, excluded)}
              invalidate={() => setDirty(true)}
            />
          )}
          {preview.committed && <p role='status'>{text('importSuccess')}</p>}
        </div>
      )}
      {bundle && (allowed || uncertain) && (
        <div className='flex flex-wrap justify-end gap-2 border-t pt-3'>
          {bundle && allowed && (
            <Button
              type='button'
              variant='outline'
              disabled={busy}
              className='h-auto min-h-10 max-w-full whitespace-normal py-2'
              onClick={() => download(bundle)}
            >
              <Download aria-hidden='true' />
              {text('importDownload')}
            </Button>
          )}
          {bundle && (allowed || uncertain) && (
            <Button
              className='h-auto min-h-10 max-w-full whitespace-normal py-2'
              type='submit'
              disabled={busy}
            >
              {text(uncertain ? 'importRetry' : 'importConfirm')}
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
