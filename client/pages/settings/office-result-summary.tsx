import { useRef, useState, type ReactNode } from 'react';
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '#components/ui/table';
import {
  ArrowRight,
  ArrowLeft,
  ChevronDown,
  LockKeyhole,
  Truck,
  ReceiptText,
  CalendarClock,
  FileCheck2,
  HandCoins,
  ContactRound,
  MailCheck,
  FileSearch,
  BellRing,
  Factory,
} from 'lucide-react';
import { Button } from '#components/ui/button';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import type { CheckId } from '../../../server/providers/crm/office-check-contract.js';
import { calculationText } from '../../locales/office-calculation.js';
import { officeOriginalText } from '../../locales/office-original.js';
import { businessReviewText } from '../../locales/office-business-review.js';
import {
  officeReviewOutcomeText,
  type OfficeReviewField,
} from '../../locales/office-review-outcome.js';
import {
  readOutcome,
  type OutcomeFields,
} from './office-business-outcome-values.js';

// Select only facts validated by the same reader as the full review. Never
// total unrelated order lines or round a non-terminating unit price.
function highlights(
  check: CheckId,
  branch: string,
  outcome: NonNullable<ReturnType<typeof readOutcome>>,
  unavailable: string,
): OutcomeFields {
  const { fields, groups } = outcome;
  function pick(keys: OfficeReviewField[], from = fields) {
    return keys.flatMap((k) =>
      from.filter(([key, v]) => key === k && v !== undefined),
    );
  }
  switch (check) {
    case 'np-antwort': {
      if (branch !== 'compared') return [];
      const unit = pick(['unitPrice']);
      return unit.length && unit[0]?.[1] !== unavailable
        ? [...unit, ...pick(['priceBasis'])]
        : pick(['price', 'priceQuantity']);
    }
    case 'np-calloff': {
      const lines = groups?.find((g) => g.title === 'positions')?.rows ?? [];
      if (outcome.totals?.length) return outcome.totals;
      if (lines.length !== 1) return [['positions', lines.length]];
      return branch === 'excess'
        ? pick(['excess', 'overbilled'], lines[0])
        : pick(['ordered', 'received'], lines[0]);
    }
    case 'np-visit-change':
      return [...pick(['previousGap', 'nextGap']), ...pick(['earliest'])];
    case 'np-batch':
      return [
        ...pick(['article', 'batch']),
        ...(branch === 'match'
          ? pick(
              ['document'],
              groups?.find((g) => g.title === 'matches')?.rows[0] ?? [],
            )
          : []),
      ];
    case 'akquise-ruecklauf':
      return pick(['replyCount', 'replyConfirmation']);
    case 'demometal-project':
      return branch === 'project-revision-question'
        ? pick(['requestedRevision', 'projectRevision'])
        : pick(['drawing', 'requestedRevision', 'openQuantity']);
    case 'demometal-employer':
      return pick(
        ['currentRole'],
        groups?.find((g) => g.title === 'currentRole')?.rows[0] ?? [],
      );
    case 'demometal-follow-up':
      return pick(['lastReply']);
    case 'demometal-potenzial':
      return pick(['industry', 'partClass']);
  }
}

const symbols = {
  'np-calloff': Truck,
  'np-antwort': HandCoins,
  'np-visit-change': CalendarClock,
  'np-batch': FileCheck2,
  'akquise-ruecklauf': MailCheck,
  'demometal-project': FileSearch,
  'demometal-employer': ContactRound,
  'demometal-follow-up': BellRing,
  'demometal-potenzial': Factory,
} satisfies Record<CheckId, typeof Truck>;

export function OfficeResultSummary({
  check,
  branch,
  result,
  source,
  language,
  title,
  provenance,
  compact = false,
  historical,
  verify,
  busy,
  primaryDetails = false,
  detailsOpen,
  onDetailsOpenChange,
  children,
}: {
  check: CheckId;
  branch: string;
  result?: string;
  source: string;
  language: string;
  title?: string;
  provenance?: string;
  compact?: boolean;
  historical?: boolean;
  verify?: () => Promise<boolean | undefined>;
  busy: boolean;
  primaryDetails?: boolean;
  detailsOpen?: boolean;
  onDetailsOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const copy = officeReviewOutcomeText(language);
  const text = calculationText(language);
  const review = businessReviewText(language);
  const outcome =
    result === undefined
      ? undefined
      : readOutcome(check, branch, result, language, copy.field, source);
  if (historical && !outcome) return <>{children}</>;
  const stop = outcome?.fields.find(([field]) => field === 'contactStop')?.[1];
  const facts =
    outcome && !stop
      ? highlights(check, branch, outcome, copy.field('unitPriceUnavailable'))
      : [];
  const Icon = symbols[check];
  const pending = compact ? undefined : outcome?.outstanding;
  const internal = check === 'np-antwort';
  const chosen =
    internal && branch === 'compared'
      ? outcome?.fields.find(([field]) => field === 'selectedOffer')?.[1]
      : undefined;
  const next = chosen
    ? officeOriginalText(language)('replyQuestion')
    : outcome &&
      copy.guidance(outcome.additionalGuidance ?? outcome.guidance)[1];
  return (
    <ReviewDisclosure
      data-office-cluster='panel'
      label={text('evidenceDetails')}
      language={language}
      verify={verify}
      busy={busy}
      lead={
        <div
          className={
            compact
              ? 'grid min-w-0 gap-2'
              : 'grid min-w-0 items-center gap-3 md:grid-cols-2'
          }
        >
          <div className='flex min-w-0 items-center gap-3'>
            <span className='grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary'>
              <Icon
                data-office-cluster='info'
                aria-hidden='true'
                className='size-6'
              />
            </span>
            <div className='min-w-0 space-y-1'>
              {internal && (
                <p className='flex items-center gap-1.5 text-sm font-medium text-primary'>
                  <LockKeyhole className='size-4 shrink-0' aria-hidden='true' />
                  {text('internal')}
                </p>
              )}
              {title && (
                <p className='line-clamp-2 text-sm text-muted-foreground'>
                  <bdi>{title}</bdi>
                </p>
              )}
              {provenance && (
                <p className='text-xs text-muted-foreground'>
                  <bdi>{provenance}</bdi>
                </p>
              )}
              <h4 className='text-xl leading-tight font-semibold'>
                {outcome?.decision
                  ? copy.field(outcome.decision)
                  : review.branch(branch)}
              </h4>
              {stop && (
                <p className='text-sm font-medium'>
                  {copy.field('contactStop')} <bdi>{stop}</bdi>
                </p>
              )}
            </div>
          </div>
          {next && (
            <div className='flex min-w-0 items-start gap-2 rounded-xl bg-muted/60 px-3 py-2'>
              <ArrowRight
                aria-hidden='true'
                className='mt-0.5 size-5 shrink-0 text-primary'
              />
              <div className='grid gap-1'>
                <p className='text-sm text-muted-foreground'>
                  {copy.field('next')}
                </p>
                <p className='font-medium leading-snug'>{next}</p>
              </div>
            </div>
          )}
        </div>
      }
      primary={primaryDetails}
      open={detailsOpen}
      onOpenChange={onDetailsOpenChange}
      summary={
        <div className='grid min-w-0 gap-3'>
          {facts.length > 0 && (
            <div className='office-result-metrics grid min-w-0 gap-2 border-y py-3'>
              {chosen && (
                <p className='text-sm font-medium'>
                  {copy.field('offerId')} · <bdi>{chosen}</bdi>
                </p>
              )}
              <dl
                className={
                  internal
                    ? 'flex flex-wrap items-end gap-x-4 gap-y-1'
                    : 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3'
                }
              >
                {facts.map(([key, value]) => {
                  const main =
                    key === 'unitPrice' ||
                    check === 'np-calloff' ||
                    key === 'previousGap' ||
                    key === 'nextGap';
                  return (
                    <div key={key} className='min-w-0'>
                      <dt
                        className={
                          key === 'unitPrice' || key === 'priceBasis'
                            ? 'sr-only'
                            : 'flex items-center gap-1.5 text-sm leading-tight text-muted-foreground'
                        }
                      >
                        {check === 'np-calloff' && key === 'unbilled' && (
                          <ReceiptText
                            aria-hidden='true'
                            className='size-4 shrink-0'
                          />
                        )}
                        {check === 'np-calloff' && key === 'openQuantity' && (
                          <Truck
                            aria-hidden='true'
                            className='size-4 shrink-0'
                          />
                        )}
                        {check === 'np-calloff' && key === 'openQuantity'
                          ? text('deliveryLeft')
                          : copy.field(key)}
                      </dt>
                      <dd
                        className={
                          main
                            ? 'text-3xl leading-tight font-semibold tracking-tight tabular-nums'
                            : 'text-lg leading-snug font-semibold tabular-nums'
                        }
                      >
                        <bdi>
                          {typeof value === 'number'
                            ? new Intl.NumberFormat(language, {
                                maximumFractionDigits: 9,
                              }).format(value)
                            : value}
                        </bdi>
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </div>
          )}
          {pending && pending.length > 0 && (
            <div className='min-w-0'>
              <Table
                aria-label={text('pending')}
                className='table-fixed tabular-nums'
              >
                <TableHeader>
                  <TableRow>
                    <TableHead className='h-auto w-1/5 px-1 pb-2 whitespace-normal text-muted-foreground'>
                      {text('line')}
                    </TableHead>
                    <TableHead className='h-auto w-1/3 px-1 pb-2 text-end whitespace-normal text-muted-foreground'>
                      {text('deliveryLeft')}
                    </TableHead>
                    <TableHead className='h-auto px-1 pb-2 text-end whitespace-normal text-muted-foreground'>
                      {text('invoiceLeft')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pending.slice(0, 3).map((row) => (
                    <TableRow key={row.id}>
                      <TableHead scope='row' className='px-1 whitespace-normal'>
                        <bdi>{row.id}</bdi>
                      </TableHead>
                      <TableCell className='px-1 text-end whitespace-normal'>
                        {row.open}
                      </TableCell>
                      <TableCell className='px-1 text-end whitespace-normal'>
                        {row.unbilled}
                        {row.due && (
                          <div className='text-xs text-muted-foreground'>
                            {text('due')} {row.due}
                          </div>
                        )}
                        {row.status &&
                          (!row.due ||
                            row.status === copy.field('invoiceOverdue')) && (
                            <div className='text-xs font-medium text-primary'>
                              {row.status}
                            </div>
                          )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {pending.length > 3 && (
                <p className='text-sm text-muted-foreground'>
                  {text('moreLines')}
                </p>
              )}
            </div>
          )}
          {!outcome && (
            <p role='status' className='text-sm text-muted-foreground'>
              {copy.field('unavailable')}
            </p>
          )}
        </div>
      }
    >
      {children}
    </ReviewDisclosure>
  );
}

export function ReviewDisclosure({
  label,
  language,
  verify,
  busy,
  summary,
  lead,
  primary = false,
  open,
  onOpenChange,
  children,
}: {
  label: string;
  language: string;
  verify?: () => Promise<boolean | undefined>;
  busy: boolean;
  summary: ReactNode;
  lead?: ReactNode;
  primary?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [localOpen, setLocalOpen] = useState(false);
  const expanded = open ?? localOpen;
  const setExpanded = onOpenChange ?? setLocalOpen;
  const text = calculationText(language);
  return (
    <div
      data-office-cluster='panel'
      data-review-open={expanded || undefined}
      className='grid min-w-0 gap-4'
    >
      {lead}
      {!expanded && summary}
      <Disclosure
        onKeyDown={(event) => {
          if (expanded && event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            event.stopPropagation();
            setExpanded(false);
            trigger.current?.focus();
          }
        }}
        open={expanded}
        onOpenChange={(open) => {
          if (open && busy) return;
          if (!open || !verify) setExpanded(open);
          else
            void verify().then((valid) => {
              if (valid) setExpanded(true);
            });
        }}
      >
        <CollapsibleTrigger
          render={
            primary ? (
              <Button type='button' variant={expanded ? 'ghost' : 'default'} />
            ) : undefined
          }
          ref={trigger}
          aria-disabled={busy && !expanded}
          className={
            primary && !expanded
              ? 'office-review-switch group h-auto min-h-11 max-w-full justify-between gap-2 whitespace-normal text-start'
              : 'office-review-switch group flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 text-start text-sm font-medium transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-expanded:w-fit aria-expanded:text-primary motion-reduce:transition-none'
          }
        >
          {expanded ? (
            <>
              <span>
                <ArrowLeft aria-hidden='true' className='size-4' />
              </span>
              {text('summary')}
            </>
          ) : (
            label
          )}
          {!expanded && (
            <ChevronDown
              aria-hidden='true'
              className='size-4 transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none'
            />
          )}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className='office-result-detail grid min-w-0 gap-4 pt-4'>
            {children}
          </div>
        </CollapsibleContent>
      </Disclosure>
    </div>
  );
}
