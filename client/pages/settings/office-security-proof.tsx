import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import { ApiClientError, useSubmission } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useEffect, useId, useRef, useState } from 'react';
import type { z } from 'zod';
import type { securityProof } from '../../../server/providers/crm/office-security-proof.js';
import { useCrmApi } from '../../components/crm/api.js';
import { officeSecurityProofText } from '../../locales/office-security-proof.js';

type Proof = z.infer<typeof securityProof>;
type Response = { data: Proof | null };
type ReadState = 'loading' | 'ready' | 'unavailable' | 'denied';
type Message = 'missing' | 'expired' | 'unsupported';
type Evidence = { result: Proof | null; message: Message };
type Text = ReturnType<typeof officeSecurityProofText>;
type Outcome = Proof['memorySession']['expiry'];
const endpoint = 'systemSettings/officeSecurityProof';
const supportedVersion: Proof['probeVersion'] = 1;
const tones = {
  passed: 'success',
  failed: 'warning',
  unavailable: 'neutral',
} as const;

function readEvidence(data: Proof | null, empty: Message): Evidence {
  if (
    data &&
    (data.scope !== 'isolated' || data.probeVersion !== supportedVersion)
  )
    return { result: null, message: 'unsupported' };
  if (data && Date.parse(data.validUntil) <= Date.now())
    return { result: null, message: 'expired' };
  return { result: data, message: empty };
}

function denied(error: unknown) {
  return error instanceof ApiClientError && [401, 403].includes(error.status);
}

function ProbeOutcome({
  label,
  value,
  correction,
  text,
}: {
  label: string;
  value: Outcome;
  correction: keyof Omit<Text['corrections'], 'unavailable'>;
  text: Text;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <StatusBadge tone={tones[value]}>{text.outcomes[value]}</StatusBadge>
        {value === 'failed' && <p>{text.corrections[correction]}</p>}
      </dd>
    </div>
  );
}

export function SecurityProofPanel({ userId }: { userId: string }) {
  const titleId = useId();
  const api = useCrmApi();
  const { i18n } = useTranslation();
  const text = officeSecurityProofText(i18n.language);
  const submission = useSubmission({
    scope: `${userId}:office-security-proof`,
  });
  const readController = useRef<AbortController | null>(null);
  const posting = useRef(false);
  const [read, setRead] = useState<ReadState>('loading');
  const [evidence, setEvidence] = useState<Evidence>({
    result: null,
    message: 'missing',
  });
  const [failed, setFailed] = useState(false);
  const { result, message } = evidence;

  useEffect(() => {
    const reload = () => {
      if (posting.current) return;
      readController.current?.abort();
      const controller = new AbortController();
      readController.current = controller;
      setRead('loading');
      void api<Response>(
        endpoint,
        'GET',
        undefined,
        undefined,
        controller.signal,
      ).then(
        ({ data }) => {
          if (controller.signal.aborted) return;
          setEvidence(readEvidence(data, 'missing'));
          setRead('ready');
        },
        (error) => {
          if (controller.signal.aborted) return;
          setEvidence({ result: null, message: 'missing' });
          setFailed(false);
          setRead(denied(error) ? 'denied' : 'unavailable');
        },
      );
    };
    reload();
    window.addEventListener('focus', reload);
    return () => {
      window.removeEventListener('focus', reload);
      readController.current?.abort();
    };
  }, [api]);

  useEffect(() => {
    if (!result) return;
    const timeout = window.setTimeout(
      () => {
        setEvidence((current) =>
          current.result === result
            ? { result: null, message: 'expired' }
            : current,
        );
      },
      Math.max(0, Date.parse(result.validUntil) - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [result]);

  async function run() {
    if (posting.current) return;
    posting.current = true;
    try {
      const response = await submission.run(
        { confirm: true },
        (key, signal, input) => {
          readController.current?.abort();
          setFailed(false);
          setEvidence({ result: null, message: 'missing' });
          return api<Response>(endpoint, 'POST', input, key, signal);
        },
      );
      if (response) {
        setEvidence(readEvidence(response.data, 'missing'));
        setRead('ready');
      }
    } catch (error) {
      if (denied(error)) {
        setEvidence({ result: null, message: 'missing' });
        setRead('denied');
      } else {
        setRead('ready');
        setFailed(true);
      }
    } finally {
      posting.current = false;
    }
  }

  const formatter = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
  const visible = read === 'ready' && !submission.submitting ? result : null;
  const logGroups = visible && [
    { label: text.technical, data: visible.technicalJournal },
    { label: text.audit, data: visible.auditFile },
  ];
  const hasUnavailable =
    visible?.memorySession.expiry === 'unavailable' ||
    logGroups?.some(({ data }) =>
      [data.retention, data.writeFailureAndRecovery, data.redaction].includes(
        'unavailable',
      ),
    );
  const status = submission.submitting
    ? text.running
    : read === 'ready'
      ? text[message]
      : text[read];
  const unit = (value: number, unit: 'minute' | 'day') =>
    new Intl.NumberFormat(i18n.language, {
      style: 'unit',
      unit,
      unitDisplay: 'long',
    }).format(value);
  return (
    <section
      aria-labelledby={titleId}
      className='space-y-3 rounded-lg border p-3'
    >
      <h3 id={titleId} className='font-semibold'>
        {text.title}
      </h3>
      <p>{text.description}</p>
      {read === 'ready' && (
        <Button
          type='button'
          variant='outline'
          disabled={submission.submitting}
          onClick={() => void run()}
        >
          {submission.pending && !submission.submitting ? text.retry : text.run}
        </Button>
      )}
      <div role='status'>
        {!visible && (!failed || read !== 'ready') && <p>{status}</p>}
        {visible && logGroups && (
          <div className='space-y-3'>
            <dl className='grid gap-2 sm:grid-cols-2'>
              <div>
                <dt>{text.version}</dt>
                <dd>{visible.probeVersion}</dd>
              </div>
              {[
                [text.started, visible.startedAt],
                [text.completed, visible.completedAt],
                [text.validUntil, visible.validUntil],
              ].map(([label, at]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    <time dateTime={at}>{formatter.format(new Date(at))}</time>
                  </dd>
                </div>
              ))}
            </dl>
            <dl>
              <ProbeOutcome
                text={text}
                label={`${text.expiry} (${unit(visible.memorySession.absoluteMs / 60_000, 'minute')})`}
                value={visible.memorySession.expiry}
                correction='expiry'
              />
            </dl>
            <div className='grid gap-3 sm:grid-cols-2'>
              {logGroups.map(({ label, data }) => (
                <div key={label} className='min-w-0'>
                  <h4 className='font-semibold'>{label}</h4>
                  <dl className='space-y-2'>
                    <ProbeOutcome
                      text={text}
                      label={`${text.retention} (${unit(data.retentionDays, 'day')})`}
                      value={data.retention}
                      correction='retention'
                    />
                    <ProbeOutcome
                      text={text}
                      label={text.recovery}
                      value={data.writeFailureAndRecovery}
                      correction='recovery'
                    />
                    <ProbeOutcome
                      text={text}
                      label={text.redaction}
                      value={data.redaction}
                      correction='redaction'
                    />
                  </dl>
                </div>
              ))}
            </div>
            {hasUnavailable && <p>{text.corrections.unavailable}</p>}
          </div>
        )}
      </div>
      {failed && read === 'ready' && <p role='alert'>{text.runFailed}</p>}
    </section>
  );
}
