import { useCrmText, useEvidenceQuery } from '#components/crm/api';
import type { CampaignOutcomeReport } from '../../../server/providers/crm/office-return-campaign-report.js';

const copy = {
  de: {
    title: 'Kampagnenerfolge',
    loading: 'Kampagnenerfolge werden geladen.',
    error:
      'Kampagnenerfolge konnten nicht geladen werden. Prüfen Sie Ihren Zugriff.',
    missing: 'Belegquelle noch nicht angebunden',
    count: 'belegte Firmen',
    one: '1 belegte Firma',
    accepted: 'Anbieterannahme',
    delivered: 'Zustellung',
    personalReply: 'Persönliche Antwort',
    interest: 'Interesse',
    inquiry: 'Anfrage',
    offer: 'Angebot',
    order: 'Auftrag',
    mailSubmission: 'Mail-Annahmebeleg',
    reviewedReply: 'Geprüfte Rückmeldung',
  },
  en: {
    title: 'Campaign results',
    loading: 'Loading campaign results.',
    error: 'Campaign results could not be loaded. Check your access.',
    missing: 'Evidence source not connected',
    count: 'companies with evidence',
    one: '1 company with evidence',
    accepted: 'Provider acceptance',
    delivered: 'Delivery',
    personalReply: 'Personal reply',
    interest: 'Interest',
    inquiry: 'Inquiry',
    offer: 'Quote',
    order: 'Order',
    mailSubmission: 'Mail acceptance receipt',
    reviewedReply: 'Reviewed reply',
  },
  zh: {
    title: '营销活动成果',
    loading: '正在加载营销活动成果。',
    error: '无法加载营销活动成果。请检查访问权限。',
    missing: '尚未连接凭证来源',
    count: '家有凭证的公司',
    one: '1 家有凭证的公司',
    accepted: '服务商接收',
    delivered: '送达',
    personalReply: '本人回复',
    interest: '有意向',
    inquiry: '询价',
    offer: '报价',
    order: '订单',
    mailSubmission: '邮件接收凭证',
    reviewedReply: '已核对的回复',
  },
};

export function CampaignResults({
  path,
  revision,
}: {
  path: string;
  revision?: number;
}) {
  const { language } = useCrmText();
  const labels = language.startsWith('de')
    ? copy.de
    : language.startsWith('zh')
      ? copy.zh
      : copy.en;
  const report = useEvidenceQuery<CampaignOutcomeReport>(
    path,
    true,
    undefined,
    revision === undefined ? undefined : String(revision),
  );
  return (
    <section aria-label={labels.title} className='space-y-4'>
      <h2 className='text-lg font-semibold'>{labels.title}</h2>
      {report.isError ? (
        <p role='alert'>{labels.error}</p>
      ) : report.data ? (
        <ul className='divide-y divide-border'>
          {report.data.stages.map(({ stage, source, companies }) => (
            <li key={stage} className='space-y-2 py-3'>
              <h3 className='font-medium'>{labels[stage]}</h3>
              <p>
                {source
                  ? companies.length === 1
                    ? labels.one
                    : companies.length + ' ' + labels.count
                  : labels.missing}
              </p>
              {companies.length > 0 && (
                <ul className='list-disc space-y-1 ps-5'>
                  {companies.map(({ id, name, proofs }) => (
                    <li key={id}>
                      {name}
                      <ul className='ps-4 text-sm text-muted-foreground'>
                        {proofs.map(({ source: kind, reference, at }) => (
                          <li key={reference}>
                            {labels[kind]} ·{' '}
                            <time dateTime={at}>
                              {new Date(at).toLocaleString(language)}
                            </time>{' '}
                            · {reference}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p role='status'>{labels.loading}</p>
      )}
    </section>
  );
}
