import { useLocale } from '@nocobase/i18n/client';
import { ChevronDown } from 'lucide-react';
import { useId } from 'react';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { casePrioritiesText } from '../../locales/case-priorities.js';

export interface CasePriorityItem {
  key: string;
  subject: string;
  purpose: string;
  account?: string;
  label: string;
  status: 'overdue' | 'today' | 'review' | 'upcoming' | 'undated' | 'missing';
  urgent?: boolean;
  due?: string;
  remaining: number | null;
  currency?: string;
}

function formatCaseAmount(
  value: number | null,
  currency: string | undefined,
  locale: string,
  minorUnit: string,
) {
  if (
    value === null ||
    !Number.isSafeInteger(value) ||
    !currency ||
    !/^[A-Za-z]{3}$/u.test(currency)
  ) {
    return undefined;
  }
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const scale = 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2);
  return Math.abs(value) <= Number.MAX_SAFE_INTEGER / 2
    ? format.format(value / scale)
    : [value, currency, minorUnit].join(' ');
}

function CasePriority({
  item,
  locale,
  onOpen,
}: {
  item: CasePriorityItem;
  locale: string;
  onOpen: (key: string) => void;
}) {
  const t = casePrioritiesText(locale);
  const due = item.status !== 'review' && item.due ? Date.parse(item.due) : NaN;
  const amount = formatCaseAmount(
    item.remaining,
    item.currency,
    locale,
    t.minor,
  );
  return (
    <div
      className='grid min-w-0 justify-items-start gap-1 text-sm wrap-anywhere'
      data-office-cluster='info'
    >
      <div
        className='flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1'
        data-office-cluster='info'
      >
        <strong>{item.label}</strong>
        <StatusBadge className='max-w-full whitespace-normal'>
          {t[item.status]}
        </StatusBadge>
      </div>
      {item.urgent && <strong>{t.urgentReview}</strong>}
      <p className='text-muted-foreground'>
        {[item.subject, item.purpose, item.account].filter(Boolean).join(' · ')}
      </p>
      {Number.isFinite(due) && (
        <p>
          {t.due}{' '}
          <time dateTime={item.due}>
            {new Intl.DateTimeFormat(locale, {
              dateStyle: 'medium',
              timeZone: 'UTC',
            }).format(due)}
          </time>
        </p>
      )}
      {amount !== undefined && (
        <p>
          {t.remaining} {amount}
        </p>
      )}
      <Button
        type='button'
        variant='outline'
        size='sm'
        className='h-auto min-h-11 max-w-full whitespace-normal text-start'
        aria-label={[t.open, item.subject, item.purpose, item.account]
          .filter(Boolean)
          .join(' · ')}
        onClick={() => onOpen(item.key)}
      >
        {t.open}
      </Button>
    </div>
  );
}

export function CasePriorities({
  items,
  onOpen,
}: {
  items: readonly CasePriorityItem[];
  onOpen: (key: string) => void;
}) {
  const { locale = 'en-US' } = useLocale();
  const heading = useId();
  const [first, ...more] = items;
  if (!first) return null;
  const t = casePrioritiesText(locale);
  return (
    <section aria-labelledby={heading} className='grid min-w-0 gap-2'>
      <h2 id={heading} className='text-sm font-semibold'>
        {t.title}
      </h2>
      <div
        className='grid min-w-0 gap-2 rounded-md border-s-2 border-primary bg-muted/50 p-3'
        data-office-cluster='panel'
      >
        <h3 className='text-sm font-semibold'>{t.next}</h3>
        <CasePriority
          item={first}
          locale={locale}
          onOpen={onOpen}
          data-office-cluster='info'
        />
      </div>
      {more.length > 0 && (
        <Collapsible className='min-w-0'>
          <CollapsibleTrigger
            render={<Button type='button' variant='outline' size='sm' />}
            className='group h-auto min-h-11 max-w-full whitespace-normal text-start'
          >
            {t.more}
            <ChevronDown
              aria-hidden
              data-office-cluster='control'
              className='group-aria-expanded:rotate-180'
            />
          </CollapsibleTrigger>
          <CollapsibleContent className='min-w-0'>
            <ul className='grid min-w-0 gap-2 divide-y divide-border'>
              {more.map((item) => (
                <li key={item.key} className='min-w-0 py-2'>
                  <CasePriority
                    item={item}
                    locale={locale}
                    onOpen={onOpen}
                    data-office-cluster='info'
                  />
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  );
}
