import { ApiClientError } from '@nocobase/app-client';
import type { CaseContext } from './CaseRehearsal.js';
import { useState, useRef, useLayoutEffect } from 'react';
import { downloadArchiveAttachment } from '../../c-attachments.js';
import type { ArchiveDownload } from '../../c-contract.js';
import type { ModuleQuery } from '../../c-modules.js';
import { Button } from '#components/ui/button';
import { caseQuestionsText } from '../../locales/office-case-questions.js';
import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';
import { CaseUsage } from './CaseUsage.js';

export function CaseSource({
  context,
  row,
  language,
  read,
}: {
  context?: CaseContext;
  row: CaseRow;
  language: string;
  read?: ReadOriginal;
}) {
  return (
    <div
      key={JSON.stringify([
        row.profile,
        row.account,
        row.subject,
        row.purpose,
        row.id,
        row.source,
        row.version,
        row.copyDigest,
        row.expires,
        row.proof?.name,
      ])}
      className='flex min-w-0 flex-wrap items-center gap-1'
    >
      <CaseUsage context={context} row={row} language={language} />
      {read && <OriginalCopy read={read} row={row} language={language} />}
    </div>
  );
}
export type ReadOriginal = (
  input: NonNullable<ModuleQuery['caseOriginal']>,
  signal?: AbortSignal,
) => Promise<ArchiveDownload>;
function OriginalCopy({
  read,
  row,
  language,
}: {
  read: ReadOriginal;
  row: CaseRow;
  language: string;
}) {
  const officeText = caseQuestionsText(language);
  const [state, setState] = useState<
    'ready' | 'busy' | 'interrupted' | 'failed'
  >('ready');
  const request = useRef<AbortController | null>(null);
  const control = useRef<HTMLButtonElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const unavailable = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    if (state === 'busy') stop.current?.focus();
  }, [state]);
  function returnFocus() {
    requestAnimationFrame(() => control.current?.focus());
  }
  function cancel() {
    request.current?.abort();
    request.current = null;
    setState('ready');
    returnFocus();
  }
  const digest = row.copyDigest;
  if (!digest || !row.proof || !row.source.startsWith('archive:')) return null;
  async function open() {
    if (request.current || state === 'failed') return;
    const pending = new AbortController();
    request.current = pending;
    const current = () =>
      request.current === pending && !pending.signal.aborted;
    setState('busy');
    let received = false;
    try {
      if (!digest || row.expires <= Date.now()) throw Error('Expired copy');
      const data = await read(
        {
          digest,
          rowId: row.id,
          fileId: row.source.slice('archive:'.length),
          version: row.version,
        },
        pending.signal,
      );
      received = true;
      if (!current()) return;
      if (row.expires <= Date.now() || data.name !== row.proof?.name)
        throw Error('Changed copy');
      const bytes = Uint8Array.from(atob(data.base64), (char) =>
        char.charCodeAt(0),
      );
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      if (!current()) return;
      const receivedDigest = Array.from(new Uint8Array(hash), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      if (row.expires <= Date.now() || receivedDigest !== digest)
        throw Error('Changed copy');
      downloadArchiveAttachment(data);
      setState('ready');
      if (document.activeElement === stop.current) returnFocus();
    } catch (reason) {
      if (current()) {
        const interrupted =
          !received &&
          (reason instanceof TypeError ||
            (reason instanceof ApiClientError &&
              (reason.status === 0 || reason.status >= 500)));
        const focused =
          document.activeElement === stop.current ||
          document.activeElement === control.current;
        setState(interrupted ? 'interrupted' : 'failed');
        if (focused && interrupted) returnFocus();
        else if (focused)
          requestAnimationFrame(() => unavailable.current?.focus());
      }
    } finally {
      if (request.current === pending) request.current = null;
    }
  }
  return (
    <div className='min-w-0'>
      <Button
        ref={control}
        type='button'
        className='max-w-full min-h-11'
        variant='link'
        focusableWhenDisabled
        disabled={state === 'busy' || state === 'failed'}
        aria-busy={state === 'busy'}
        onClick={() => void open()}
      >
        <span className='truncate'>
          {officeText('original')} · {row.proof.name} · {row.section}
        </span>
      </Button>
      {state === 'busy' && (
        <Button
          ref={stop}
          type='button'
          className='min-h-11'
          variant='outline'
          onClick={cancel}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              cancel();
            }
          }}
        >
          {officeText('cancelOriginal')}
        </Button>
      )}
      {state === 'interrupted' && (
        <p role='alert'>{officeText('originalInterrupted')}</p>
      )}
      {state === 'failed' && (
        <p role='alert' tabIndex={-1} ref={unavailable}>
          {officeText('originalFailed')}
        </p>
      )}
    </div>
  );
}
