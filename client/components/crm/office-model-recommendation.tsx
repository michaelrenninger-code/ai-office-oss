import { useTranslation } from '@nocobase/i18n/client';
import { developmentText } from '../../locales/office-development.js';

export function OfficeModelRecommendation({
  purpose,
}: {
  purpose: 'design' | 'operation' | 'both';
}) {
  const { i18n } = useTranslation();
  const officeText = developmentText(i18n.language);
  return (
    <section
      aria-label={officeText('modelAdvice')}
      className='grid gap-1 rounded-lg border bg-muted/40 p-3 text-xs wrap-anywhere'
    >
      <strong>{officeText('modelAdvice')}</strong>
      {purpose !== 'operation' && (
        <div>
          {officeText('setupRole')} · GPT-6.2 Astra · {officeText('medium')}
        </div>
      )}
      {purpose !== 'design' && (
        <div>
          {officeText('dailyRole')} · GPT-6.2 Sol · {officeText('medium')}
        </div>
      )}
      <p className='text-muted-foreground'>{officeText('modelScope')}</p>
    </section>
  );
}
