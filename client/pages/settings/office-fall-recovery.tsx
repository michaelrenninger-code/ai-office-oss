import { useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { useCrmApi, useCrmText } from '../../components/crm/api.js';
import { casePauseText } from '../../locales/office-fall-recovery.js';
import { evidenceText } from '../../locales/office-evidence.js';
import type { recoverCaseReviews } from '../../../server/providers/crm/office-fall-recovery.js';

type Recovery = NonNullable<Awaited<ReturnType<typeof recoverCaseReviews>>>;
type Review = Recovery['reviews'][number];

export function CaseRecovery({ value }: { value: Recovery }) {
  const { language = 'de-DE' } = useCrmText();
  const labels = evidenceText(language).recovery;
  const pauses = casePauseText(language);
  return (
    <section aria-label={labels.runs}>
      <h3>{labels.runs}</h3>
      {value.pauses?.map((pause) => (
        <p key={JSON.stringify([pause.id, pause.reason])} role='status'>
          {labels.run} <code>{pause.id}</code> · {pauses[pause.reason]}
        </p>
      ))}
      {value.reviews.map((run) => (
        <RecoveredRun
          key={JSON.stringify([run.id, run.revision, run.status])}
          run={run}
          scope={value}
          labels={labels}
        />
      ))}
    </section>
  );
}

function RecoveredRun({
  run,
  scope,
  labels,
}: {
  run: Review;
  scope: Pick<Recovery, 'profileId' | 'relationshipId'>;
  labels: ReturnType<typeof evidenceText>['recovery'];
}) {
  const api = useCrmApi();
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [receipt, setReceipt] = useState(run.lastReceipt);
  async function resume() {
    if (sending.current || run.status !== 'confirmed' || receipt || blocked)
      return;
    sending.current = true;
    setPending(true);
    try {
      const { data } = await api<{
        data: {
          id: string;
          revision: number;
          status: string;
          receipts: string[];
        };
      }>('systemSettings/officeEvidence', 'POST', {
        action: 'review',
        profileId: scope.profileId,
        relationshipId: scope.relationshipId,
        command: { id: run.id, revision: run.revision, action: 'execute' },
      });
      const last = data.receipts.at(-1);
      if (
        data.id !== run.id ||
        data.revision !== run.revision + 1 ||
        data.status !== 'completed' ||
        !last
      ) {
        setBlocked(true);
        return;
      }
      setReceipt(last);
    } catch {
      setBlocked(true);
    } finally {
      sending.current = false;
      setPending(false);
    }
  }
  return (
    <article className='space-y-1 break-words py-2'>
      <p>
        {labels.run} <code>{run.id}</code>
      </p>
      <p>
        {labels.definition} <code>{run.flowId}</code> · V
        {run.definitionRevision} · #{run.sequence}
      </p>
      <p>
        {labels.sourceVersion} {run.sourceVersions.join(', ')} ·{' '}
        {labels.ruleVersion} {run.ruleVersions.join(', ')}
      </p>
      <p role='status'>{receipt ? labels.completed : labels[run.status]}</p>
      <p>
        {labels.lastReceipt} ·{' '}
        {receipt ? <code>{receipt}</code> : labels.noReceipt}
      </p>
      {blocked && <p role='alert'>{labels.unresolved}</p>}
      {run.status === 'confirmed' && !receipt && !blocked && (
        <Button
          type='button'
          variant='outline'
          disabled={pending}
          onClick={() => void resume()}
        >
          {labels.continueRun}
        </Button>
      )}
    </article>
  );
}
