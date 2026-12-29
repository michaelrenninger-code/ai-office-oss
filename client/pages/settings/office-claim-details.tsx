import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';
import { officeClaimDetailsText } from '../../locales/office-claim-details.js';

export function ClaimDetails({
  row,
  language,
}: {
  row: CaseRow;
  language: string;
}) {
  if (row.evidenceIssue || !row.finance) return null;
  const { creditor, reminderStage, collection, consequenceQuote, kind } =
    row.finance;
  const hasCreditor = Boolean(creditor?.trim());
  const hasStage = Boolean(reminderStage?.trim());
  const hasQuote = Boolean(consequenceQuote?.trim());
  const debtCollection = collection === '1';
  const notice = debtCollection || hasStage || kind === 'reminder';
  if (!hasCreditor && !hasQuote && !notice) return null;
  const text = officeClaimDetailsText(language);
  return (
    <div
      className='grid min-w-0 gap-1 wrap-anywhere'
      data-office-cluster='info'
    >
      {(hasCreditor || hasStage) && (
        <dl className='grid min-w-0 gap-1'>
          {hasCreditor && (
            <div
              className='flex min-w-0 flex-wrap gap-x-2'
              data-office-cluster='info'
            >
              <dt className='font-medium'>{text('creditor')}</dt>
              <dd>{creditor}</dd>
            </div>
          )}
          {hasStage && (
            <div
              className='flex min-w-0 flex-wrap gap-x-2'
              data-office-cluster='info'
            >
              <dt className='font-medium'>{text('reminderStage')}</dt>
              <dd>{reminderStage}</dd>
            </div>
          )}
        </dl>
      )}
      {debtCollection && <p className='font-medium'>{text('collection')}</p>}
      {notice && <p className='text-muted-foreground'>{text('claim')}</p>}
      {hasQuote && (
        <figure className='grid min-w-0 gap-1'>
          <figcaption className='text-muted-foreground'>
            {[
              text('quote'),
              text('source'),
              row.proof?.name,
              row.source,
              text('location') + ' ' + row.section,
              text('version') + ' ' + row.version,
            ]
              .filter(Boolean)
              .join(' · ')}
          </figcaption>
          <blockquote className='min-w-0 border-s-2 ps-2 whitespace-pre-wrap'>
            {consequenceQuote}
          </blockquote>
        </figure>
      )}
    </div>
  );
}
