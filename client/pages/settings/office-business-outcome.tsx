import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ChevronDown, Layers, ArrowRight, BookOpen } from 'lucide-react';
import type { CheckId } from '../../../server/providers/crm/office-check-contract.js';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { calculationText } from '../../locales/office-calculation.js';
import { businessReviewText } from '../../locales/office-business-review.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import {
  officeReviewOutcomeText,
  type OfficeReviewField,
} from '../../locales/office-review-outcome.js';
import { EvidenceDisclosure } from './office-evidence-disclosure.js';
import { PageControls } from './office-record-pages.js';
import {
  readOutcome,
  type OutcomeEvidenceReference,
  type OutcomeFields,
  type OutcomeGroup,
} from './office-business-outcome-values.js';

type RenderEvidence = (reference: OutcomeEvidenceReference) => ReactNode;

type Copy = ReturnType<typeof officeReviewOutcomeText>;
const pageSize = 6;
const featured = new Set<OfficeReviewField>([
  'position',
  'offerId',
  'document',
  'project',
  'currentRole',
  'formerRole',
  'confirmedVisit',
  'requestedVisit',
  'claimValue',
  'replyState',
  'appointmentStart',
]);
const emphasis = new Set<OfficeReviewField>([
  'openQuantity',
  'unbilled',
  'price',
  'unitPrice',
  'excess',
  'overbilled',
  'contactStop',
  'requestedRevision',
  'projectRevision',
]);

function OutcomeFacts({
  fields,
  language,
  copy,
  renderEvidence,
}: {
  renderEvidence?: RenderEvidence;
  fields: OutcomeFields;
  language: string;
  copy: Copy;
}) {
  const present = fields.filter((field) => field[1] !== undefined);
  // Business identifiers such as drawing numbers stay in the comparison.
  // Opaque record keys share the existing, accessible reference disclosure.
  const isReference = ([key, value]: OutcomeFields[number]) =>
    ([
      'company',
      'contact',
      'employer',
      'replyMessage',
      'reference',
      'owner',
      'task',
    ].includes(key) &&
      typeof value === 'string' &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(value)) ||
    key === 'documentReference' ||
    key === 'rowReference' ||
    key === 'cancellationReference';
  const values = present.filter((field) => !isReference(field));
  const references = present.filter(isReference);
  const pointers = references.flatMap(([, , pointer]) =>
    pointer ? [pointer] : [],
  );
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 9 });
  return present.length ? (
    <>
      <dl
        data-office-cluster='field'
        className='office-review-facts grid min-w-0 gap-3'
      >
        {values.map(([label, value, evidence], index) => {
          const heading = index === 0 && featured.has(label);
          return (
            <div
              className={
                heading
                  ? 'col-span-full flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-1 border-b pb-2'
                  : evidence || String(value).length > 26
                    ? 'col-span-full min-w-0'
                    : 'min-w-0'
              }
              data-review-field={label}
              data-identity={heading || undefined}
              data-secondary={
                [
                  'invoiceStatus',
                  'invoiceDueDate',
                  'cancelled',
                  'excess',
                  'overbilled',
                ].includes(label) || undefined
              }
              key={label}
            >
              <dt className='mb-0.5 text-xs leading-snug text-muted-foreground'>
                {copy.field(label)}
              </dt>
              <dd
                className={
                  heading
                    ? 'text-base font-semibold tabular-nums'
                    : emphasis.has(label) && !/^0(?:\s|$)/u.test(String(value))
                      ? 'text-base font-semibold text-primary tabular-nums'
                      : 'font-medium tabular-nums'
                }
              >
                <bdi>
                  {typeof value === 'number' ? number.format(value) : value}
                </bdi>
                {evidence && renderEvidence?.(evidence)}
              </dd>
            </div>
          );
        })}
      </dl>
      {pointers.map((pointer) => (
        <div key={pointer.row?.rowReference}>{renderEvidence?.(pointer)}</div>
      ))}
      {references.length > 0 && (
        <EvidenceDisclosure
          data-office-cluster='panel'
          name={copy.field('identifiers')}
        >
          <dl className='grid gap-2 text-xs'>
            {references.map(([key, value]) => (
              <div key={key}>
                <dt className='text-muted-foreground'>{copy.field(key)}</dt>
                <dd className='font-mono'>
                  <bdi>{value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        </EvidenceDisclosure>
      )}
    </>
  ) : null;
}

function OutcomeRows({
  title,
  rows,
  copy,
  language,
  renderEvidence,
}: OutcomeGroup & {
  copy: Copy;
  language: string;
  renderEvidence?: RenderEvidence;
}) {
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLUListElement>(null);
  const focusPage = useRef(false);
  const [open, setOpen] = useState(
    rows.length <= 2 || title === 'projectCandidates',
  );
  const [page, setPage] = useState(0);
  const current = Math.min(page, Math.ceil(rows.length / pageSize) - 1);

  useLayoutEffect(() => {
    if (focusPage.current) {
      focusPage.current = false;
      panel.current?.focus();
    }
  }, [current]);

  const visible = rows.slice(current * pageSize, (current + 1) * pageSize);
  const copies = new Map<string, number>();
  return (
    <Disclosure
      data-office-cluster='panel'
      data-review-group={title}
      data-comparison={
        (rows.length > 1 &&
          rows.every((row) => row[0]?.[0] === rows[0][0]?.[0])) ||
        undefined
      }
      open={open}
      onOpenChange={setOpen}
      className='office-outcome-group min-w-0 rounded-xl border bg-background/40 transition-colors motion-reduce:transition-none'
      onKeyDown={(event) => {
        if (open && event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <CollapsibleTrigger
        ref={trigger}
        id={panelId}
        className='group flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-start font-medium aria-expanded:text-primary transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none'
      >
        <Layers className='size-4 shrink-0 text-primary' aria-hidden='true' />
        <span className='min-w-0 wrap-anywhere'>{copy.field(title)}</span>
        <span className='ms-auto shrink-0 rounded-full bg-muted px-2 text-xs leading-6 text-muted-foreground tabular-nums'>
          {new Intl.NumberFormat(language).format(rows.length)}
        </span>
        <ChevronDown
          aria-hidden='true'
          className='size-4 shrink-0 transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none'
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className='min-w-0 space-y-3 p-2 pt-1'>
          <ul
            ref={panel}
            tabIndex={-1}
            aria-labelledby={panelId}
            className='grid min-w-0 gap-2 rounded-sm focus-visible:outline-2 focus-visible:outline-ring'
          >
            {visible.map((fields) => {
              const values = JSON.stringify(fields);
              // Equal read-only observations can appear more than once.
              const occurrence = (copies.get(values) ?? 0) + 1;
              copies.set(values, occurrence);
              return (
                <li
                  className='grid min-w-0 gap-3 rounded-lg bg-background p-3'
                  key={values + ':' + occurrence}
                >
                  <OutcomeFacts
                    data-office-cluster='field'
                    fields={fields}
                    copy={copy}
                    language={language}
                    renderEvidence={renderEvidence}
                  />
                </li>
              );
            })}
          </ul>
          {rows.length > pageSize && (
            <PageControls
              current={current}
              last={Math.ceil(rows.length / pageSize) - 1}
              size={pageSize}
              count={rows.length}
              text={officeBusinessRecordText(language)}
              onPage={(next) => {
                focusPage.current = true;
                setPage(next);
              }}
            />
          )}
        </div>
      </CollapsibleContent>
    </Disclosure>
  );
}

export function BusinessReviewOutcome({
  check,
  branch,
  result,
  source,
  language,
  legacyOutput,
  summarized = false,
  renderEvidence,
}: {
  check: CheckId;
  branch: string;
  result?: string;
  source?: string;
  language: string;
  legacyOutput?: ReactNode;
  summarized?: boolean;
  renderEvidence?: RenderEvidence;
}) {
  const copy = officeReviewOutcomeText(language);
  const review = businessReviewText(language);
  const outcome =
    result === undefined
      ? undefined
      : readOutcome(check, branch, result, language, copy.field, source);
  if (!outcome) {
    return (
      <div data-office-cluster='panel' className='space-y-2'>
        <dl>
          <dt className='font-medium'>{review.label('branch')}</dt>
          <dd>{review.branch(branch)}</dd>
        </dl>
        {legacyOutput}
        {result !== undefined && (
          <p data-office-cluster='muted' className='text-muted-foreground'>
            {copy.field('unavailable')}
          </p>
        )}
      </div>
    );
  }
  const [reason, next] = copy.guidance(outcome.guidance);
  const [additionalReason, additionalNext] = outcome.additionalGuidance
    ? copy.guidance(outcome.additionalGuidance)
    : [];
  const revisionPair =
    check === 'demometal-project' && branch === 'project-revision-question';
  const revisions = outcome.fields.filter(
    ([field]) => field === 'requestedRevision' || field === 'projectRevision',
  );
  const fields = outcome.fields.filter(
    (field) =>
      !(revisionPair && revisions.includes(field)) &&
      !(summarized && field[0] === 'contactStop'),
  );
  return (
    <div
      data-office-cluster='panel'
      className='office-outcome-layout grid min-w-0 gap-4 wrap-anywhere'
    >
      <div className='office-outcome-context grid min-w-0 content-start gap-4'>
        <dl className='grid min-w-0 gap-3'>
          {!summarized && (
            <div>
              <dt className='sr-only'>{copy.field('decision')}</dt>
              <dd className='text-xl leading-tight font-semibold'>
                {outcome.decision
                  ? copy.field(outcome.decision)
                  : review.branch(branch)}
              </dd>
            </div>
          )}
          <div>
            <dt className='mb-1 flex items-center gap-2 font-medium text-muted-foreground'>
              <BookOpen aria-hidden='true' className='size-4' />
              {copy.field('reason')}
            </dt>
            <dd>
              {reason}
              {additionalReason && <> {additionalReason}</>}
            </dd>
          </div>
          {!summarized && (
            <div className='border-s-2 border-primary ps-3'>
              <dt className='mb-1 flex items-center gap-2 font-medium text-primary'>
                <ArrowRight aria-hidden='true' className='size-4' />
                {copy.field('next')}
              </dt>
              <dd>{additionalNext ?? next}</dd>
            </div>
          )}
        </dl>
        {outcome.totals?.length &&
        (outcome.groups?.find((g) => g.title === 'positions')?.rows.length ??
          0) > 1 ? (
          <dl className='grid grid-cols-2 gap-3 border-t pt-3'>
            {outcome.totals.map(([key, value]) => (
              <div key={key} className='min-w-0'>
                <dt className='text-xs text-muted-foreground'>
                  {calculationText(language)(
                    key === 'openQuantity' ? 'deliveryLeft' : 'invoiceLeft',
                  )}
                </dt>
                <dd className='text-2xl font-semibold tabular-nums'>{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {revisionPair && (
          <div data-office-cluster='warning' className='rounded-lg border p-3'>
            <OutcomeFacts
              data-office-cluster='field'
              copy={copy}
              language={language}
              fields={revisions}
            />
          </div>
        )}
        <OutcomeFacts
          data-office-cluster='field'
          copy={copy}
          language={language}
          fields={fields}
        />
      </div>
      <div className='grid min-w-0 content-start gap-2'>
        {legacyOutput && (
          <Disclosure data-office-cluster='panel'>
            <CollapsibleTrigger className='group flex min-h-(--office-touch-target) items-center gap-2 rounded-lg px-2 text-start font-medium transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none'>
              {copy.field('detail')}
              <ChevronDown
                aria-hidden='true'
                className='size-4 shrink-0 transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none'
              />
            </CollapsibleTrigger>
            <CollapsibleContent className='min-w-0 px-2'>
              {legacyOutput}
            </CollapsibleContent>
          </Disclosure>
        )}
        {outcome.groups
          ?.filter(({ rows }) => rows.length > 0)
          .map((group) => (
            <OutcomeRows
              data-office-cluster='panel'
              key={group.title}
              {...group}
              copy={copy}
              language={language}
              renderEvidence={renderEvidence}
            />
          ))}
      </div>
    </div>
  );
}
