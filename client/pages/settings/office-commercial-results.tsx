import { commercialText } from './office-commercial-text.js';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Disclosure } from '#components/office/disclosure';
import { Button } from '#components/ui/button';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import type { commercialReview } from '../../../server/providers/crm/office-commercial-review.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { PageControls } from './office-record-pages.js';

type Result = ReturnType<typeof commercialReview>;
type Citation = Result['lines'][number]['delivery']['entries'][number];
const pageSize = 8;
export type OpenCommercialOrigin = (
  entry: Citation,
  trigger: HTMLButtonElement,
) => void;

export function CommercialResults({
  result,
  language,
  openOriginal,
  disabled,
}: {
  result: Result;
  language: string;
  openOriginal?: OpenCommercialOrigin;
  disabled?: boolean;
}) {
  const t = commercialText(language);
  const searchId = useId();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const pageContent = useRef<HTMLDivElement>(null);
  const focusPage = useRef(false);
  const needle = query.trim().toLocaleLowerCase(language);
  const filtered = needle
    ? result.lines.filter(
        (line) =>
          line.lineId.toLocaleLowerCase(language).includes(needle) ||
          [...line.delivery.entries, ...line.invoice.entries].some((entry) =>
            [entry.documentId, entry.location].some((text) =>
              text.toLocaleLowerCase(language).includes(needle),
            ),
          ),
      )
    : result.lines;
  const last = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const current = Math.min(page, last);
  useLayoutEffect(() => {
    if (focusPage.current) {
      focusPage.current = false;
      pageContent.current?.focus();
    }
  }, [current]);
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 9 });
  const calendar = new Intl.DateTimeFormat(language, { timeZone: 'UTC' });
  const day = (value: string) => calendar.format(Date.parse(value));
  const quantity = (value: number | null, unit: string) =>
    value === null ? '—' : number.format(value) + ' ' + unit;
  return (
    <section
      aria-label={t.result + ' · ' + result.orderId}
      className='min-w-0 space-y-3 break-words border-t border-border pt-3'
    >
      {result.lines.length > pageSize && (
        <Field className='max-w-sm'>
          <FieldLabel htmlFor={searchId}>{t.searchLines}</FieldLabel>
          <Input
            id={searchId}
            type='search'
            value={query}
            disabled={disabled}
            maxLength={140}
            className='min-h-11'
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
          />
        </Field>
      )}
      {!filtered.length && <p role='status'>{t.noLines}</p>}
      <div
        ref={pageContent}
        tabIndex={-1}
        role='group'
        aria-label={t.matchedLines}
        className='grid min-w-0 gap-3'
      >
        {filtered
          .slice(current * pageSize, (current + 1) * pageSize)
          .map((line) => (
            <Disclosure key={line.lineId} defaultOpen>
              <CollapsibleTrigger>
                {t.position} {line.lineId} ·{' '}
                {line.invoice.dueSoon && line.invoice.status === 'open'
                  ? t.status.soon
                  : t.status[line.invoice.status as keyof typeof t.status] ??
                    t.status.unverified}
              </CollapsibleTrigger>
              <CollapsibleContent className='min-w-0 space-y-2'>
                <dl className='grid min-w-0 gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'>
                  <dt>{t.delivered}</dt>
                  <dd>{quantity(line.delivery.delivered, line.unit)}</dd>
                  <dt>{t.deliveryOpen}</dt>
                  <dd>
                    {line.delivery.displayOpen
                      ? quantity(
                          line.delivery.displayOpen.value,
                          line.delivery.displayOpen.unit,
                        )
                      : quantity(line.delivery.open, line.unit)}
                  </dd>
                  {Boolean(line.delivery.excess) && (
                    <>
                      <dt>{t.excess}</dt>
                      <dd>{quantity(line.delivery.excess, line.unit)}</dd>
                    </>
                  )}
                  {Boolean(line.cancelledQuantity) && (
                    <>
                      <dt>{t.cancelledQuantity}</dt>
                      <dd>{quantity(line.cancelledQuantity, line.unit)}</dd>
                    </>
                  )}
                  <dt>{t.invoiced}</dt>
                  <dd>{quantity(line.invoice.invoiced, line.unit)}</dd>
                  <dt>{t.invoiceOpen}</dt>
                  <dd>{quantity(line.invoice.open, line.unit)}</dd>
                  {line.invoice.orderRemainder != null &&
                    line.invoice.orderRemainder !== line.invoice.open && (
                      <>
                        <dt>{t.orderRemainder}</dt>
                        <dd>{quantity(line.invoice.orderRemainder, line.unit)}</dd>
                      </>
                    )}
                  <dt>{t.dueDay}</dt>
                  <dd>
                    {line.invoice.dueDay ? day(line.invoice.dueDay) : '—'}
                  </dd>
                  <dt>{t.window}</dt>
                  <dd>
                    {line.window
                      ? day(line.window.from) + ' – ' + day(line.window.until)
                      : '—'}
                  </dd>
                </dl>
                {[...line.delivery.entries, ...line.invoice.entries].map(
                  (entry) => (
                    <div
                      key={JSON.stringify([
                        entry.documentId,
                        entry.version,
                        entry.dateCell,
                      ])}
                      className='grid min-w-0 justify-items-start gap-1 text-muted-foreground wrap-anywhere'
                    >
                      <p>
                        {entry.documentId} · {entry.version} · {entry.location}{' '}
                        · {day(entry.day)} · {entry.quantityCell.raw}{' '}
                        {entry.unit} ·{' '}
                        {t.timing[entry.timing as keyof typeof t.timing]}
                      </p>
                      {openOriginal && (
                        <Button
                          type='button'
                          variant='outline'
                          disabled={disabled}
                          className='min-h-11 max-w-full whitespace-normal text-start'
                          aria-label={`${t.originalMessage} · ${entry.documentId} · ${entry.version} · ${entry.location}`}
                          onClick={(event) =>
                            openOriginal(entry, event.currentTarget)
                          }
                        >
                          {t.originalMessage}
                        </Button>
                      )}
                    </div>
                  ),
                )}
              </CollapsibleContent>
            </Disclosure>
          ))}
      </div>
      {last > 0 && (
        <PageControls
          current={current}
          last={last}
          size={pageSize}
          count={filtered.length}
          text={officeBusinessRecordText(language)}
          onPage={(next) => {
            focusPage.current = true;
            setPage(next);
          }}
        />
      )}
      <p>
        {t.report} {day(result.report.from)} – {day(result.report.until)} ·{' '}
        {result.report.inWindow ? t.inWindow : t.outsideWindow} ·{' '}
        {t.freshness[result.report.freshness as keyof typeof t.freshness] ??
          t.freshness.unknown}
      </p>
    </section>
  );
}
