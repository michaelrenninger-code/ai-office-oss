import { History, ArrowUpRight } from 'lucide-react';
import { AcquisitionLink } from '#components/crm/acquisition-link';
import { useCrmText } from '#components/crm/api';
import {pastAssignments,type CompanySummary} from '../../../server/providers/crm/acquisition-model.js';

export function FormerContacts({
  company,
  compact = false,
}: {
  company: CompanySummary;
  compact?: boolean;
}) {
  const { text, language } = useCrmText();
  const periods = pastAssignments(company);
  if (!periods.length) return null;
  const format = new Intl.DateTimeFormat(language, { dateStyle: 'medium' });
  const date = (iso: string) => (
    <time dateTime={iso} title={new Date(iso).toLocaleString(language)}>
      {format.format(new Date(iso))}
    </time>
  );
  return (
    <section
      aria-label={text('formerTitle')}
      className={
        compact ? 'min-w-0 space-y-1' : 'rounded-lg border bg-muted/30 p-3'
      }
    >
      <h4 className='flex items-center gap-2 text-sm font-medium'>
        <History size={15} aria-hidden='true' />
        {text('formerTitle')}
        <span className='rounded-full bg-muted px-2 text-xs tabular-nums'>
          {new Set(periods.map((p) => p.contactId)).size}
        </span>
      </h4>
      {!compact && (
        <p className='mt-1 text-xs text-muted-foreground'>
          {text('formerHint')}{' '}
          <AcquisitionLink
            className='font-medium text-primary underline underline-offset-2'
            to={'/companies/' + encodeURIComponent(company.id) + '/history'}
          >
            {text('historyTab')}
          </AcquisitionLink>
        </p>
      )}
      <ul className='divide-y'>
        {periods.map((p) => (
          <li
            key={p.id}
            className='flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm'
          >
            <AcquisitionLink
              className='inline-flex min-w-0 items-center gap-1 font-medium hover:underline'
              to={'/contacts/' + encodeURIComponent(p.contactId)}
            >
              <span className='break-words'>{p.name}</span>
              <ArrowUpRight size={14} aria-hidden='true' />
            </AcquisitionLink>
            <span className='text-xs text-muted-foreground tabular-nums'>
              {p.validTo ? (
                <>
                  {p.validFrom ? (
                    <>{date(p.validFrom)} – </>
                  ) : (
                    text('formerUntil') + ' '
                  )}
                  {date(p.validTo)}
                </>
              ) : (
                text('formerUnknown')
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
