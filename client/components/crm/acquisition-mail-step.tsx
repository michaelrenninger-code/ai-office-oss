import { useLocale } from '@nocobase/i18n/client';
import { Button } from '#components/ui/button';
import { StatusBadge } from '../status-badge.js';
import {
  type AcquisitionMailStatus,
  acquisitionMailStepText,
} from '../../locales/crm/acquisition-mail-step.js';

export type { AcquisitionMailStatus } from '../../locales/crm/acquisition-mail-step.js';

export function AcquisitionMailStep({
  detail,
  status,
  onOpen,
}: {
  detail: boolean;
  status: AcquisitionMailStatus;
  onOpen: () => void;
}) {
  const { locale } = useLocale();
  const t = acquisitionMailStepText(locale, status);
  if (!detail) {
    return (
      <span
        className='text-muted-foreground wrap-anywhere'
        data-office-cluster='info'
      >
        {t.title} · {status === 'stop' ? t.status : t.action}
      </span>
    );
  }
  return (
    <span
      className='inline-flex min-w-0 max-w-full flex-wrap items-center gap-2 whitespace-normal'
      data-office-cluster='info'
    >
      <span>{t.title}</span>
      <StatusBadge
        className='min-w-0 max-w-full whitespace-normal'
        tone={status === 'stop' || status === 'bounce' ? 'warning' : 'neutral'}
      >
        {t.status}
      </StatusBadge>
      <Button
        className='h-auto min-h-11 max-w-full whitespace-normal text-start'
        type='button'
        size='sm'
        variant='outline'
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
      >
        {t.action}
      </Button>
    </span>
  );
}
