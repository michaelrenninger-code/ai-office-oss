import { useId } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { officeOriginalDocumentText } from '../../locales/office-original-document.js';
import { officeOriginalText } from '../../locales/office-original.js';
import { officeReviewOutcomeText } from '../../locales/office-review-outcome.js';
import { EvidenceDisclosure } from './office-evidence-disclosure.js';
import type { OriginalDocumentExcerpt } from './office-original-document.js';

export function OriginalDocumentView({
  excerpt,
  language,
}: {
  excerpt: OriginalDocumentExcerpt;
  language: string;
}) {
  const heading = useId();
  const copy = officeOriginalDocumentText(language);
  const field = officeReviewOutcomeText(language).field;
  const number = new Intl.NumberFormat(language);
  const source = (
    <EvidenceDisclosure name={officeOriginalText(language)('details')}>
      <dl className='grid min-w-0 gap-2 text-sm sm:grid-cols-2'>
        <div className='min-w-0'>
          <dt className='text-muted-foreground'>{field('document')}</dt>
          <dd>
            <bdi>{excerpt.id}</bdi>
          </dd>
        </div>
        <div className='min-w-0'>
          <dt className='text-muted-foreground'>{field('version')}</dt>
          <dd>
            <bdi>{excerpt.version}</bdi>
          </dd>
        </div>
        {excerpt.type === 'certificate' && (
          <>
            <div className='min-w-0'>
              <dt className='text-muted-foreground'>
                {field('documentReference')}
              </dt>
              <dd>
                <bdi>{excerpt.row.documentReference}</bdi>
              </dd>
            </div>
            <div className='min-w-0'>
              <dt className='text-muted-foreground'>{field('rowReference')}</dt>
              <dd>
                <bdi>{excerpt.row.rowReference}</bdi>
              </dd>
            </div>
          </>
        )}
      </dl>
    </EvidenceDisclosure>
  );

  if (excerpt.type === 'certificate') {
    const { row } = excerpt;
    return (
      <>
        <section
          data-office-cluster='panel'
          aria-labelledby={heading}
          className='min-w-0 space-y-3 rounded-lg border p-3'
        >
          <h5 id={heading} className='font-semibold'>
            {copy('certificateData')}
          </h5>
          <dl className='grid min-w-0 grid-cols-2 gap-3 text-sm sm:grid-cols-4'>
            {(
              [
                ['position', number.format(row.position)],
                ['article', row.article],
                ['batch', row.batch],
                ['location', row.location],
              ] as const
            ).map(([name, value]) => (
              <div key={name} className='min-w-0 space-y-1'>
                <dt className='text-muted-foreground'>{field(name)}</dt>
                <dd className='font-medium'>
                  <bdi>{value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        </section>
        {source}
      </>
    );
  }

  const category =
    excerpt.kind === 'Lieferung'
      ? 'documentDelivery'
      : excerpt.kind === 'Rechnung'
        ? 'documentInvoice'
        : excerpt.kind === 'Avis'
          ? 'documentNotice'
          : undefined;
  const dayFormat = new Intl.DateTimeFormat(language, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const received =
    excerpt.received &&
    new Intl.DateTimeFormat(language, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(new Date(excerpt.received)) + ' UTC';
  return (
    <>
      {(category || received) && (
        <dl
          data-office-cluster='panel'
          className='grid min-w-0 gap-3 rounded-lg border p-3 text-sm sm:grid-cols-2'
        >
          {category && (
            <div>
              <dt className='text-muted-foreground'>{field('documentKind')}</dt>
              <dd className='font-medium'>{field(category)}</dd>
            </div>
          )}
          {received && (
            <div>
              <dt className='text-muted-foreground'>
                {field('documentReceived')}
              </dt>
              <dd>
                <time dateTime={excerpt.received}>{received}</time>
              </dd>
            </div>
          )}
        </dl>
      )}
      {excerpt.lines && (
        <section
          data-office-cluster='panel'
          className='min-w-0 rounded-lg border'
        >
          <h5 id={heading} className='border-b px-3 py-2 font-semibold'>
            {copy('rows')}
          </h5>
          <Table
            aria-labelledby={heading}
            className='table-fixed text-xs sm:text-sm'
          >
            <TableHeader>
              <TableRow>
                <TableHead
                  scope='col'
                  className='whitespace-normal wrap-anywhere'
                >
                  {field('position')}
                </TableHead>
                <TableHead
                  scope='col'
                  className='whitespace-normal wrap-anywhere'
                >
                  {copy('amount')}
                </TableHead>
                <TableHead
                  scope='col'
                  className='whitespace-normal wrap-anywhere'
                >
                  {copy('day')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {excerpt.lines.map(({ position, amount, unit, day }, index) => (
                <TableRow key={JSON.stringify([position, index])}>
                  <TableCell className='align-top font-medium whitespace-normal wrap-anywhere'>
                    <bdi>{position}</bdi>
                  </TableCell>
                  <TableCell className='align-top whitespace-normal wrap-anywhere tabular-nums'>
                    <bdi>
                      {amount} {unit}
                    </bdi>
                  </TableCell>
                  <TableCell className='align-top whitespace-normal wrap-anywhere tabular-nums'>
                    <time dateTime={day}>
                      {dayFormat.format(new Date(day + 'T00:00:00Z'))}
                    </time>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}
      <EvidenceDisclosure
        name={copy('originalText')}
        defaultOpen={!excerpt.lines || excerpt.lines.length === 1}
      >
        <pre
          dir='auto'
          className='min-w-0 text-xs whitespace-pre-wrap wrap-anywhere sm:text-sm'
        >
          {excerpt.original}
        </pre>
      </EvidenceDisclosure>
      {source}
    </>
  );
}
