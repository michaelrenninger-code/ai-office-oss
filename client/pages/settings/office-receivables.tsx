import { useTranslation } from '@nocobase/i18n/client';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import type { report } from '../../../server/providers/crm/office-fall-ledger.js';
import { receivableText } from '../../locales/office-receivables.js';

export function Receivables({
  summary,
  open,
  sourceButtonId,
}: {
  summary: ReturnType<typeof report>;
  open: (
    id: string,
    version: string,
    line: string,
    button: HTMLButtonElement,
  ) => void;
  sourceButtonId?: (
    group: string,
    id: string,
    version: string,
    line: string,
  ) => string;
}) {
  const { t, i18n } = useTranslation('crm');
  const locale = i18n.language || 'de-DE';
  const language = locale.split('-')[0];
  const labels =
    language === 'de'
      ? receivableText.de
      : language === 'zh'
        ? receivableText.zh
        : receivableText.en;
  const text = (key: keyof typeof labels) =>
    i18n.exists?.('crm.receivables.' + key, { ns: 'crm' })
      ? t('crm.receivables.' + key, { ns: 'crm' })
      : labels[key];
  return (
    <div className='grid gap-2'>
      {summary.incomplete && <p role='status'>{text('incomplete')}</p>}
      {summary.items.map((item) => (
        <section className='grid gap-2 rounded-lg border p-3' key={item.id}>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <strong className='break-all'>{item.id}</strong>
            <StatusBadge tone={item.status === 'paid' ? 'success' : 'neutral'}>
              {text(item.status)}
            </StatusBadge>
          </div>
          {(item.status === 'open' || item.status === 'paid') && (
            <p>
              {item.remaining} {summary.filter.currency} · {text('minor')}
            </p>
          )}
          {item.dueDay && (
            <p>
              {text('due')} · {item.dueDay}
            </p>
          )}
          <div className='flex flex-wrap items-center gap-2'>
            <span>{text('evidence')}</span>
            {item.evidence.map((e) => (
              <Button
                type='button'
                variant='outline'
                size='sm'
                key={JSON.stringify([e.id, e.line, e.version])}
                id={sourceButtonId?.(item.id, e.id, e.version, e.line)}
                className='h-auto min-h-11 max-w-full whitespace-normal text-start wrap-anywhere'
                onClick={(event) =>
                  open(e.id, e.version, e.line, event.currentTarget)
                }
              >
                {e.kind === 'reminder' && text('reminder') + ' · '}
                {e.id} · {e.line}
              </Button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
