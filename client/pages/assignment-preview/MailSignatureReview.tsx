import { useLayoutEffect, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#components/ui/alert-dialog';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import type { MailSignatureResult, OfficeClient } from '../../c-contract.js';
import {
  signatureLabels,
  type InboxLabel,
  type InboxText,
} from '../../locales/c-inbox.js';

type Finding = MailSignatureResult['findings'][number];
type Change = NonNullable<Finding['change']>;
type Apply = (
  proof: string,
) => ReturnType<NonNullable<OfficeClient['applySignatureChange']>>;
export type SignatureNotice = { id: string } | { error: 'conflict' | 'denied' };
const qualities = {
  plausible: { text: 'signPlausible', variant: 'info' },
  uncertain: { text: 'signUncertain', variant: 'warning' },
  conflict: { text: 'signConflict', variant: 'warning' },
  unrated: { text: 'signUnrated', variant: 'neutral' },
} as const;
const changeFields = {
  phone: { label: 'telephone', target: 'contacts' },
  jobTitle: { label: 'function', target: 'contacts' },
  website: { label: 'website', target: 'companies' },
  address: { label: 'address', target: 'companies' },
} as const satisfies Record<
  Change['field'],
  { label: InboxLabel; target: Change['target'] }
>;

function changeFor(finding: Finding, label: InboxLabel): Change | undefined {
  const { change } = finding;
  if (
    change &&
    changeFields[change.field]?.label === label &&
    changeFields[change.field]?.target === change.target &&
    change.name.trim() &&
    change.proof.trim() &&
    change.current !== finding.value
  )
    return change;
}

function signatureFailure(reason: unknown): SignatureNotice | undefined {
  const status =
    typeof reason === 'object' && reason && 'status' in reason
      ? reason.status
      : undefined;
  if (status === 409) return { error: 'conflict' };
  if (status === 401 || status === 403 || status === 404)
    return { error: 'denied' };
}

function Findings({
  findings,
  t,
  review,
}: {
  findings: Finding[];
  t: InboxText;
  review?: (value: string, change: Change) => void;
}) {
  const byField = new Map<
    string,
    { label: InboxLabel; findings: Map<string, Finding> }
  >();
  for (const finding of findings) {
    const label = signatureLabels.get(finding.field);
    const key = label ?? finding.field;
    const findingKey = JSON.stringify([
      finding.line,
      finding.value,
      finding.quality,
    ]);
    const group = byField.get(key);
    if (group) group.findings.set(findingKey, finding);
    else
      byField.set(key, {
        label: label ?? 'signOtherField',
        findings: new Map([[findingKey, finding]]),
      });
  }
  return (
    <>
      <p role='status'>{t(findings.length ? 'signHint' : 'signNone')}</p>
      {byField.size > 0 && (
        <ul aria-label={t('signHint')} className='grid min-w-0 gap-2'>
          {[...byField].map(([key, group]) => (
            <li className='min-w-0 rounded-md border p-2' key={key}>
              <ul aria-label={t(group.label)} className='grid min-w-0 gap-2'>
                {[...group.findings]
                  .sort(([, a], [, b]) => a.line - b.line)
                  .map(([findingKey, finding]) => {
                    const quality =
                      qualities[finding.quality ?? 'unrated'] ??
                      qualities.unrated;
                    const change = review
                      ? changeFor(finding, group.label)
                      : undefined;
                    return (
                      <li className='grid min-w-0 gap-1' key={findingKey}>
                        <p className='wrap-anywhere'>
                          {t(group.label)} · {finding.value} · {t('line')}{' '}
                          {finding.line}
                        </p>
                        <div className='flex min-w-0 flex-wrap items-center gap-2'>
                          <StatusBadge tone={quality.variant}>
                            {t(quality.text)}
                          </StatusBadge>
                          {change && review && (
                            <Button
                              variant='outline'
                              size='sm'
                              aria-label={`${t('signReviewChange')} · ${t(group.label)} · ${t('line')} ${finding.line}`}
                              onClick={() => review(finding.value, change)}
                            >
                              {t('signReviewChange')}
                            </Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function MailSignatureReview({
  run,
  apply,
  onInvalidate,
  t,
}: {
  run: () => Promise<MailSignatureResult>;
  apply?: Apply;
  onInvalidate: (notice: SignatureNotice) => void;
  t: InboxText;
}) {
  const [results, setResults] = useState<MailSignatureResult>();
  const [proposal, setProposal] = useState<{ value: string; change: Change }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<InboxLabel>();
  const busy = useRef(false);
  const active = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  async function perform<Result>(
    action: () => Promise<Result>,
    success: (value: Result) => void,
    failure: InboxLabel,
  ) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      const value = await action();
      if (active.current) success(value);
    } catch (reason) {
      if (!active.current) return;
      const notice = signatureFailure(reason);
      if (notice) onInvalidate(notice);
      else setError(failure);
    } finally {
      busy.current = false;
      if (active.current) setPending(false);
    }
  }

  function confirm() {
    if (!proposal || !apply) return;
    void perform(
      async () => {
        const receipt = await apply(proposal.change.proof);
        if (!receipt?.id) throw Error();
        return receipt;
      },
      onInvalidate,
      'writeError',
    );
  }

  return (
    <section
      aria-label={t('sign')}
      className='grid min-w-0 justify-items-start gap-2'
    >
      <Button
        variant='outline'
        size='sm'
        className='h-auto min-h-11 max-w-full whitespace-normal'
        disabled={pending || !!results}
        onClick={() => void perform(run, setResults, 'signReadError')}
      >
        {t('sign')}
      </Button>
      {!proposal && pending && <p role='status'>{t('loading')}</p>}
      {!proposal && error && <p role='alert'>{t(error)}</p>}
      {results && (
        <div className='grid w-full min-w-0 gap-2'>
          <Findings
            findings={results.findings}
            t={t}
            review={
              apply
                ? (value, change) => setProposal({ value, change })
                : undefined
            }
          />
        </div>
      )}
      {proposal && apply && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open && !busy.current) {
              setProposal(undefined);
              setError(undefined);
            }
          }}
        >
          <AlertDialogContent
            data-office-cluster='dialog'
            initialFocus={cancel}
            className='wrap-anywhere'
          >
            <AlertDialogHeader>
              <AlertDialogTitle>{t('signChangeTitle')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t('signChangeDescription')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <dl className='grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2'>
              <div>
                <dt>{t('signTarget')}</dt>
                <dd>
                  {t(
                    proposal.change.target === 'contacts'
                      ? 'person'
                      : 'company',
                  )}{' '}
                  · {proposal.change.name}
                </dd>
              </div>
              <div>
                <dt>{t('signField')}</dt>
                <dd>{t(changeFields[proposal.change.field].label)}</dd>
              </div>
              <div>
                <dt>{t('signOldValue')}</dt>
                <dd>{proposal.change.current || t('signEmptyValue')}</dd>
              </div>
              <div>
                <dt>{t('signNewValue')}</dt>
                <dd>{proposal.value}</dd>
              </div>
            </dl>
            {pending && <p role='status'>{t('signSaving')}</p>}
            {error && <p role='alert'>{t(error)}</p>}
            <AlertDialogFooter>
              <AlertDialogCancel ref={cancel} disabled={pending}>
                {t('signCancelChange')}
              </AlertDialogCancel>
              <Button disabled={pending} onClick={confirm}>
                {t('signConfirmChange')}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </section>
  );
}
