import { useSubmission } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#components/ui/alert-dialog';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { announceDataChange } from '../../hooks/use-data-changes.js';
import { localMailText } from '../../locales/crm/local-mail-decisions.js';
import { useCrmApi, useRefresh } from './api.js';

import type { ReviewResult } from '../../../server/providers/crm/mail-review.js';

type LocalMailReview = NonNullable<ReviewResult['local']>;

type Action =
  | { decision: 'approve' | 'apply' }
  | { decision: 'restore'; messageId: string };
const pageSize = 25;

export function LocalMailDecisions({
  review,
  accountId,
  owner,
  profile,
  busy,
  dirty,
  onStart,
  onSettled,
}: {
  review: LocalMailReview;
  accountId: string;
  owner: string;
  profile?: { id: string; revision: number };
  busy: boolean;
  dirty: boolean;
  onStart: () => void;
  onSettled: (success: boolean) => Promise<void>;
}) {
  const { i18n } = useTranslation();
  const t = localMailText(i18n.language);
  const api = useCrmApi();
  const refresh = useRefresh();
  const submission = useSubmission({
    scope: JSON.stringify([
      'local-mail-review',
      owner,
      accountId,
      profile?.id,
      profile?.revision,
      review.revision,
    ]),
  });
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [prompt, setPrompt] = useState<{
    action: Action;
    proof: string;
    revision: number;
  }>();
  const lock = useRef(false);
  const section = useRef<HTMLButtonElement>(null);
  const disabled = busy || dirty || submission.submitting;
  const matches = review.hidden.filter(({ address, subject }) =>
    `${subject} ${address}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const end = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
  const currentPage = Math.min(page, end);
  const selection =
    prompt?.proof === review.proof && prompt.revision === review.revision
      ? prompt.action
      : undefined;
  const decision = selection?.decision;
  const message =
    selection?.decision === 'restore'
      ? review.hidden.find(({ id }) => id === selection.messageId)
      : undefined;
  const pending =
    !!selection &&
    !disabled &&
    (decision === 'approve'
      ? review.eligible > 0 && !review.approved
      : decision === 'apply'
        ? review.approved > 0
        : !!message);
  function ask(action: Action) {
    if (!disabled)
      setPrompt({ action, proof: review.proof, revision: review.revision });
  }
  async function commit() {
    if (!selection || !pending || lock.current) return;
    lock.current = true;
    setPrompt(undefined);
    onStart();
    let success = false;
    try {
      const accepted = await submission.run(
        {
          action: 'localMailDecision',
          accountId,
          revision: review.revision,
          proof: review.proof,
          ...(profile && { profile }),
          ...selection,
          confirm: true,
        },
        async (key, signal, input) => {
          const { data } = await api<{ data: { revision: number } }>(
            'workspace/profileDesk',
            'POST',
            input,
            key,
            signal,
          );
          if (signal.aborted) return;
          if (
            !Number.isSafeInteger(data.revision) ||
            data.revision <= input.revision
          )
            throw Error('Local review changed');
          return data;
        },
      );
      success = !!accepted;
    } catch {
      // A stale or uncertain result is replaced by a fresh review below.
    } finally {
      if (success) {
        announceDataChange({ scopes: ['workspace/profileDesk/mails'] });
        void refresh().catch(() => undefined);
      }
      try {
        if (section.current) {
          await onSettled(success);
          if (selection.decision === 'restore') section.current?.focus();
        }
      } finally {
        lock.current = false;
      }
    }
  }

  return (
    <section
      aria-label={t('title')}
      className='grid min-w-0 gap-2 border-t px-4 py-3 sm:px-6'
      data-office-cluster='panel'
    >
      <h3 className='font-semibold'>{t('title')}</h3>
      <p className='text-sm text-muted-foreground'>{t('scope')}</p>
      <p className='text-sm text-muted-foreground'>{t('keep')}</p>
      <p role='status' className='text-sm'>
        {t('eligible')} · {review.eligible} · {t('approved')} ·{' '}
        {review.approved}
      </p>
      {dirty && (
        <p role='status' className='text-sm'>
          {t('dirty')}
        </p>
      )}
      <div className='flex flex-wrap gap-2'>
        <Button
          type='button'
          variant='outline'
          disabled={disabled || !review.eligible || !!review.approved}
          onClick={() => ask({ decision: 'approve' })}
        >
          {t('approve')}
        </Button>
        <Button
          type='button'
          variant='outline'
          disabled={disabled || !review.approved}
          onClick={() => ask({ decision: 'apply' })}
        >
          {t('apply')}
        </Button>
      </div>
      <Collapsible>
        <CollapsibleTrigger
          ref={section}
          className='rounded-md py-2 text-start font-semibold'
        >
          {t('hidden')} · {review.hidden.length}
        </CollapsibleTrigger>
        <CollapsibleContent className='grid min-w-0 gap-2'>
          {review.hidden.length > 0 && (
            <Input
              type='search'
              aria-label={t('search')}
              placeholder={t('search')}
              value={query}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setPage(0);
              }}
            />
          )}
          {matches.length ? (
            <ul aria-label={t('hiddenHint')} className='grid min-w-0 gap-2'>
              {matches
                .slice(currentPage * pageSize, (currentPage + 1) * pageSize)
                .map((row) => (
                  <li
                    key={row.id}
                    className='flex min-w-0 flex-wrap items-start justify-between gap-2 rounded-md border p-2'
                  >
                    <div className='min-w-0 wrap-anywhere'>
                      <p className='font-medium'>
                        {row.subject || t('subject')}
                      </p>
                      <p className='text-sm text-muted-foreground'>
                        {row.address} ·{' '}
                        {t(
                          row.reason === 'advertising' ? 'advertising' : 'spam',
                        )}
                      </p>
                    </div>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      disabled={disabled}
                      aria-label={`${t('restore')} · ${row.subject || row.address}`}
                      onClick={() =>
                        ask({ decision: 'restore', messageId: row.id })
                      }
                    >
                      {t('restore')}
                    </Button>
                  </li>
                ))}
            </ul>
          ) : (
            <p role='status' className='text-sm text-muted-foreground'>
              {t('empty')}
            </p>
          )}
          {end > 0 && (
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={currentPage === 0}
                onClick={() => setPage(currentPage - 1)}
              >
                {t('previous')}
              </Button>
              <p role='status'>
                {currentPage + 1} / {end + 1}
              </p>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={currentPage === end}
                onClick={() => setPage(currentPage + 1)}
              >
                {t('next')}
              </Button>
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>
      <AlertDialog
        open={pending}
        onOpenChange={(open) => {
          if (!open) setPrompt(undefined);
        }}
      >
        <AlertDialogContent className='min-w-0'>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t(
                decision === 'approve'
                  ? 'approveTitle'
                  : decision === 'apply'
                    ? 'applyTitle'
                    : 'restoreTitle',
              )}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                decision === 'approve'
                  ? 'approveDetail'
                  : decision === 'apply'
                    ? 'applyDetail'
                    : 'restoreDetail',
                decision === 'approve' ? review.eligible : review.approved,
              )}
            </AlertDialogDescription>
            {message && (
              <p className='wrap-anywhere'>
                {message.subject || t('subject')} · {message.address}
              </p>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <Button type='button' onClick={() => void commit()}>
              {t('confirm')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
