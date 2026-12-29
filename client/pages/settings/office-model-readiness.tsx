import { StatusBadge } from '#components/status-badge';
import { Button, buttonVariants } from '#components/ui/button';
import { ApiClientError } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import type {
  OfficeModelReadiness,
  OfficeModelReadinessRequest,
} from '../../../server/providers/crm/office-model-readiness.js';
import { useCrmApi, useLiveSessionUserId } from '../../components/crm/api.js';
import { officeModelReadinessText } from '../../locales/office-model-readiness.js';

type Props = {
  userId: string;
  // Pass the same stable command the settings preview uses for its open run.
  command?: OfficeModelReadinessRequest;
};
type ActiveCheck = {
  command: OfficeModelReadinessRequest;
  outcome: OfficeModelReadiness | 'pending' | 'denied' | 'unavailable';
};

export function OfficeModelReadinessPanel(props: Props) {
  const person = useLiveSessionUserId();
  return person && person === props.userId ? (
    <ReadinessCheck key={person} {...props} />
  ) : null;
}

function ReadinessCheck({ command }: Props) {
  const api = useCrmApi();
  const { i18n } = useTranslation();
  const t = officeModelReadinessText(i18n.language);
  const titleId = useId();
  const inflight = useRef<AbortController | null>(null);
  const [check, setCheck] = useState<ActiveCheck>();
  const outcome = check?.command === command ? check?.outcome : undefined;

  useEffect(() => {
    const discard = () => {
      inflight.current?.abort();
      inflight.current = null;
      setCheck(undefined);
    };
    discard();
    window.addEventListener('focus', discard);
    return () => {
      window.removeEventListener('focus', discard);
      inflight.current?.abort();
      inflight.current = null;
    };
  }, [command, api]);

  async function run() {
    if (!command || inflight.current) return;
    const controller = new AbortController();
    inflight.current = controller;
    setCheck({ command, outcome: 'pending' });
    try {
      const { data } = await api<{ data: OfficeModelReadiness }>(
        'systemSettings/officeModelReadiness',
        'POST',
        command,
        undefined,
        controller.signal,
      );
      if (!controller.signal.aborted) setCheck({ command, outcome: data });
    } catch (error) {
      if (!controller.signal.aborted)
        setCheck({
          command,
          outcome:
            error instanceof ApiClientError && [401, 403].includes(error.status)
              ? 'denied'
              : 'unavailable',
        });
    } finally {
      if (inflight.current === controller) inflight.current = null;
    }
  }

  return (
    <section
      aria-labelledby={titleId}
      className='space-y-3 rounded-lg border p-3'
    >
      <h3 id={titleId} className='font-semibold'>
        {t.title}
      </h3>
      <p>{t.description}</p>
      {command && outcome !== 'denied' && (
        <Button
          type='button'
          variant='outline'
          disabled={outcome === 'pending'}
          onClick={() => void run()}
        >
          {t.check}
        </Button>
      )}
      <div role='status' className='space-y-2'>
        {!command && <p>{t.select}</p>}
        {outcome === 'pending' && <p>{t.checking}</p>}
        {outcome === 'denied' && <p>{t.denied}</p>}
        {outcome === 'unavailable' && <p>{t.reasons.unavailable}</p>}
        {outcome && typeof outcome === 'object' && (
          <>
            <StatusBadge
              tone={outcome.status === 'blocked' ? 'warning' : 'neutral'}
            >
              {t[outcome.status]}
            </StatusBadge>
            <p>
              {t.checkedAt}{' '}
              <time dateTime={outcome.checkedAt}>
                {new Intl.DateTimeFormat(i18n.language, {
                  dateStyle: 'medium',
                  timeStyle: 'medium',
                }).format(new Date(outcome.checkedAt))}
              </time>
            </p>
            {outcome.status === 'blocked' ? (
              <>
                {[
                  'modelUnavailable',
                  'connectionUnavailable',
                  'servicesUnavailable',
                ].includes(outcome.reason) && (
                  <>
                    <strong>{t.disconnected}</strong>
                    <p>{t.manual}</p>
                  </>
                )}
                <p>{t.reasons[outcome.reason]}</p>
                {['modelUnavailable', 'connectionUnavailable'].includes(
                  outcome.reason,
                ) && (
                  <Link
                    to='/settings/models'
                    className={buttonVariants({ variant: 'link' })}
                  >
                    {t.servicesLink}
                  </Link>
                )}
              </>
            ) : (
              <>
                <dl className='grid gap-2 sm:grid-cols-2'>
                  <div>
                    <dt>{t.region}</dt>
                    <dd className='break-all'>{outcome.declaredRegion}</dd>
                  </div>
                  <div>
                    <dt>{t.price}</dt>
                    <dd className='break-all'>{outcome.priceVersion}</dd>
                  </div>
                  <div>
                    <dt>{t.data}</dt>
                    <dd>{t.dataValue}</dd>
                  </div>
                  <div>
                    <dt>{t.tools}</dt>
                    <dd>{t.toolsValue}</dd>
                  </div>
                  <div>
                    <dt>{t.budget}</dt>
                    <dd>{t.budgetValue}</dd>
                  </div>
                </dl>
                <p className='font-semibold'>{t.provider}</p>
                <p>{t.providerHelp}</p>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
