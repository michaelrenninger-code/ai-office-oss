import { StatusBadge } from '#components/status-badge';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import type { z } from 'zod';
import { SecurityProofPanel } from './office-security-proof.js';
import { useCrmApi, useLiveSessionUserId } from '../../components/crm/api.js';
import type { securityStatus } from '../../../server/providers/crm/office-security.js';
import { officeSecurityProofText } from '../../locales/office-security-proof.js';

type Status = z.infer<typeof securityStatus>;
export function SecurityStatus() {
  const userId = useLiveSessionUserId();
  const { t } = useTranslation();
  return (
    <div className='office-island col-span-full min-w-0'>
      {userId ? (
        <SecurityConfiguration key={userId} userId={userId} />
      ) : (
        <p role='status'>{t('officeSecurity.failed')}</p>
      )}
    </div>
  );
}

function SecurityConfiguration({ userId }: { userId: string }) {
  const titleId = useId();
  const operationId = useId();
  const api = useCrmApi();
  const { t, i18n } = useTranslation();
  const { operation } = officeSecurityProofText(i18n.language);
  const [status, setStatus] = useState<Status | null>();
  useEffect(() => {
    let controller: AbortController | undefined;
    const reload = () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      void api<{ data: Status }>(
        'systemSettings/officeSecurity',
        'GET',
        undefined,
        undefined,
        request.signal,
      ).then(
        ({ data }) => {
          if (!request.signal.aborted) setStatus(data);
        },
        () => {
          if (!request.signal.aborted) setStatus(null);
        },
      );
    };
    reload();
    window.addEventListener('focus', reload);
    return () => {
      window.removeEventListener('focus', reload);
      controller?.abort();
    };
  }, [api]);

  if (!status)
    return (
      <p role='status'>
        {status === null
          ? t('officeSecurity.failed')
          : t('officeSecurity.loading')}
      </p>
    );

  const enabled = (value: boolean) =>
    value ? t('officeSecurity.enabled') : t('officeSecurity.disabled');
  const audit =
    status.audit === 'off'
      ? enabled(false)
      : status.audit === 'missing'
        ? t('officeSecurity.auditMissing')
        : [
            ...status.fileDays.map((days) =>
              t('officeSecurity.fileDays', { days }),
            ),
            ...(status.otherDestinations
              ? [t('officeSecurity.auditRemote')]
              : []),
          ].join(' · ');
  const checkedAt = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(new Date(status.checkedAt));
  const rows = [
    {
      label: t('officeSecurity.passwordLogin'),
      value: enabled(status.passwordLogin),
      source: 'auth.emailAndPassword.enabled',
    },
    {
      label: t('officeSecurity.selfRegistration'),
      value: enabled(status.selfRegistration),
      source: 'auth.emailAndPassword',
    },
    {
      label: t('officeSecurity.passwordReset'),
      value: enabled(status.resetEnabled),
      source: 'auth.passwordReset.enabled',
    },
    {
      label: t('officeSecurity.sessions'),
      value: status.storedSessions
        ? t('officeSecurity.database')
        : t('officeSecurity.notConfigured'),
      source: 'auth.session.storeSessionInDatabase',
    },
    { label: t('officeSecurity.audit'), value: audit, source: 'audit' },
    {
      label: t('officeSecurity.technicalLogs'),
      value: status.technicalDays
        ? t('officeSecurity.technicalDays', { days: status.technicalDays })
        : t('officeSecurity.noFileRetention'),
      source: 'logging.file',
    },
  ];

  return (
    <div className='space-y-3'>
      <section
        className='space-y-3 rounded-lg border p-3'
        aria-labelledby={titleId}
      >
        <h3 id={titleId} className='font-semibold'>
          {t('officeSecurity.title')}
        </h3>
        <p>
          <time dateTime={status.checkedAt}>
            {t('officeSecurity.checked', { time: checkedAt })}
          </time>
        </p>
        <dl className='grid gap-2'>
          {rows.map(({ label, value, source }) => (
            <div key={source}>
              <dt>{label}</dt>
              <dd>{value}</dd>
              <dd>
                <code className='break-all'>{source}</code>
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <SecurityProofPanel
        key={JSON.stringify([userId, i18n.language])}
        userId={userId}
      />
      <section
        className='space-y-3 rounded-lg border p-3'
        aria-labelledby={operationId}
      >
        <h3 id={operationId} className='font-semibold'>
          {operation.title}
        </h3>
        <StatusBadge tone='warning'>{operation.pending}</StatusBadge>
        <p>{operation.description}</p>
        <dl className='grid gap-3 sm:grid-cols-2'>
          <div className='min-w-0'>
            <dt className='font-semibold'>{operation.sessions}</dt>
            <dd>{operation.sessionsCheck}</dd>
          </div>
          <div className='min-w-0'>
            <dt className='font-semibold'>{operation.logs}</dt>
            <dd>{operation.logsCheck}</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
