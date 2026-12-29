import './office-trial-history.css';
import { OfficeResultSummary } from './office-result-summary.js';
import { calculationText } from '../../locales/office-calculation.js';
import { ReviewValues } from './office-source-list.js';
import {
  ArrowLeft,
  ChevronDown,
  CircleCheck,
  CircleSlash,
  Clock3,
  FileClock,
  History,
  ListChecks,
  RotateCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { AppliedRules } from './office-flow-rules.js';
import { OfficeCalendarTarget } from './office-calendar-target.js';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Button } from '#components/ui/button';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { trialHistoryPath, useTrialAccess } from './office-trial-access.js';
import { personalKey } from './office-editor-settings.js';
import { personalTimestamp } from './office-field-data.js';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { output } from 'zod';
import { useCrmApi, useCrmText } from '../../components/crm/api.js';
import { businessReviewText } from '../../locales/office-business-review.js';
import { trialHistoryCopy } from '../../locales/office-trial-history.js';
import { evidenceText } from '../../locales/office-evidence-input.js';
import type { reviewResult } from '../../../server/providers/crm/office-business-review.js';
import { TriggerTrialCheck } from './office-trigger-trial.js';
import { ActionPreviewDetails } from './office-preview-action.js';
import type { Version } from './office-draft.js';
import type { Report } from './office-trial.js';
import { OfficeEvidenceReadback } from './office-evidence-input.js';
import { readEvidenceSource } from './office-evidence-source.js';
import type { OutcomeEvidenceReference } from './office-business-outcome-values.js';
import { EvidenceDisclosure } from './office-evidence-disclosure.js';
import { BusinessReviewOutcome } from './office-business-outcome.js';

type ReviewResult = output<typeof reviewResult>;
type BusinessReview = Pick<
  ReviewResult,
  'binding' | 'branch' | 'references' | 'source'
> &
  Partial<Pick<ReviewResult, 'result'>>;
type HistoryReport = Report & {
  eventId: string;
  hasOlder?: boolean;
  businessReview?: BusinessReview;
};

export function TrialOutcomeFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { language } = useCrmText();
  const copy = trialHistoryCopy(language);
  return (
    <OfficeSelect
      label={copy.outcome}
      placeholder={copy.all}
      value={value}
      onChange={onChange}
      clearable={false}
      options={[
        { id: 'all', name: copy.all },
        { id: 'completed', name: copy.completed },
        { id: 'blocked', name: copy.blocked },
        { id: 'ignored', name: copy.ignored },
      ]}
    />
  );
}

export function TrialHistory(props: Parameters<typeof BoundHistory>[0]) {
  const { flowId, revision, definition, knowledgeReview } = props.version;
  return (
    <BoundHistory
      key={JSON.stringify([
        flowId,
        revision,
        definition.profileId,
        knowledgeReview,
        props.version.launchBlocked,
        props.version.sequence,
      ])}
      {...props}
    />
  );
}
function BoundHistory({
  version,
  current = true,
  disabled = false,
  refreshEventId,
}: {
  version: Version;
  current?: boolean;
  disabled?: boolean;
  refreshEventId?: string;
}) {
  const { revision, definition: d } = version;
  const path = trialHistoryPath(version);
  const api = useCrmApi();
  const { language } = useCrmText();
  const panelId = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const officeText = (de: string, en: string) =>
    language.startsWith('de') ? de : en;
  const [personal, setPersonal] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [pages, setPages] = useState<string[]>([]);
  const title = useRef<HTMLHeadingElement>(null);
  const [previous, setPrevious] = useState<HistoryReport[]>();
  const [readError, setReadError] = useState(false);
  const copy = trialHistoryCopy(language);
  const [outcome, setOutcome] = useState('all');
  const controller = useRef<AbortController>(null);
  const clear = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setPrevious(undefined);
    setPersonal({});
    setBusy(false);
    setReadError(false);
    setPages([]);
    setOutcome('all');
  }, []);
  const access = useTrialAccess(d.profileId, clear);
  useEffect(() => () => controller.current?.abort(), []);
  const history = useCallback(
    async (next: string[] = []) => {
      if (controller.current || disabled) return;
      const request = new AbortController();
      controller.current = request;
      const started = access.current;
      const valid = () => !request.signal.aborted && started === access.current;
      setBusy(true);
      setReadError(false);
      try {
        const [result, prefs] = await Promise.all([
          api<{ data: HistoryReport[] }>(
            next.length
              ? path +
                  '&beforeEventId=' +
                  encodeURIComponent(next[next.length - 1])
              : path,
            'GET',
            undefined,
            undefined,
            request.signal,
          ),
          api<{ data: Record<string, Record<string, string>> }>(
            'users/me/preferences',
            'GET',
            undefined,
            undefined,
            request.signal,
          ).catch(() => undefined),
        ]);
        if (!valid()) return;
        setPersonal(prefs?.data[personalKey] ?? {});
        setPages(next);
        setPrevious(result.data);
        title.current?.focus();
      } catch {
        if (!valid()) return;
        setPrevious(undefined);
        setReadError(true);
      } finally {
        if (controller.current === request) controller.current = null;
        if (valid()) setBusy(false);
      }
    },
    [access, api, disabled, path],
  );

  const lastRefresh = useRef(refreshEventId);
  useEffect(() => {
    if (
      disabled ||
      busy ||
      !refreshEventId ||
      lastRefresh.current === refreshEventId
    )
      return;
    const frame = requestAnimationFrame(() => {
      lastRefresh.current = refreshEventId;
      if (previous) void history();
    });
    return () => cancelAnimationFrame(frame);
  }, [busy, disabled, refreshEventId, previous, history]);

  const visible = previous?.filter(
    (entry) => outcome === 'all' || outcome === entry.status,
  );
  function close() {
    clear();
    opener.current?.focus();
  }
  return (
    <div className='office-trial-history'>
      <Button
        ref={opener}
        variant='ghost'
        data-office-action=''
        aria-expanded={!!previous}
        aria-controls={previous ? panelId : undefined}
        disabled={disabled || version.launchBlocked || version.knowledgeReview}
        aria-disabled={busy || undefined}
        type='button'
        onClick={() => void history()}
      >
        {previous ? (
          <RotateCw aria-hidden='true' />
        ) : (
          <History aria-hidden='true' />
        )}
        {busy
          ? officeText('Testprotokoll wird geladen', 'Loading test history')
          : previous
            ? officeText('Testprotokoll aktualisieren', 'Refresh test history')
            : officeText('Testprotokoll öffnen', 'Open test history')}
      </Button>
      {readError && (
        <p role='alert'>
          {officeText(
            'Das Testprotokoll konnte nicht geladen werden.',
            'Could not load the test history.',
          )}
        </p>
      )}
      {previous && (
        <section
          id={panelId}
          data-history={previous.length}
          className='history-panel'
          aria-labelledby={panelId + '-title'}
          aria-busy={busy}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.defaultPrevented) {
              event.stopPropagation();
              close();
            }
          }}
        >
          <header className='history-header'>
            <FileClock aria-hidden='true' />
            <div>
              <h3 tabIndex={-1} ref={title} id={panelId + '-title'}>
                {officeText('Letzte Testläufe', 'Recent test runs')}
              </h3>
              <p>
                V{revision} ·{' '}
                {current
                  ? officeText('Aktuelle Fassung', 'Current version')
                  : officeText('Überholt', 'Superseded')}
              </p>
            </div>
            <Button
              type='button'
              size='icon'
              variant='ghost'
              aria-label={officeText(
                'Testprotokoll schließen',
                'Close test history',
              )}
              className='history-close'
              onClick={close}
            >
              <X aria-hidden='true' />
            </Button>
          </header>
          {(pages.length > 0 || previous.at(-1)?.hasOlder) && (
            <div
              className='flex flex-wrap items-center gap-2'
              data-office-cluster='toolbar'
            >
              {pages.length > 0 && (
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-(--office-touch-target)'
                  disabled={busy}
                  onClick={() => void history(pages.slice(0, -1))}
                >
                  {copy.newer}
                </Button>
              )}
              {previous.at(-1)?.hasOlder && (
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-(--office-touch-target)'
                  disabled={busy}
                  onClick={() =>
                    void history([
                      ...pages,
                      previous[previous.length - 1].eventId,
                    ])
                  }
                >
                  {copy.older}
                </Button>
              )}
              <span className='text-sm text-muted-foreground'>
                {copy.pageScope}
              </span>
            </div>
          )}
          {previous.length ? (
            <>
              <p className='history-scope'>
                {officeText(
                  'Eine erfolgreiche Probe bestätigt die Prüfung vor der Modulübergabe.',
                  'A successful test confirms the checks before module handoff.',
                )}
              </p>
              {previous.length > 1 || outcome !== 'all' ? (
                <div className='history-filter' data-office-cluster='field'>
                  <TrialOutcomeFilter value={outcome} onChange={setOutcome} />
                </div>
              ) : null}
              {visible?.length ? (
                <ol className='history-list'>
                  {visible.map((h) => (
                    <li key={h.eventId}>
                      <HistoryEntry
                        entry={h}
                        language={language}
                        timestamp={personalTimestamp(h.at, personal)}
                        version={version}
                        current={current && !disabled}
                      />
                    </li>
                  ))}
                </ol>
              ) : (
                <p className='history-scope' role='status'>
                  {copy.noMatches}
                </p>
              )}
            </>
          ) : (
            <p className='history-scope'>
              {officeText('Noch keine Testläufe.', 'No test runs yet.')}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

function HistoryEntry({
  entry: h,
  language,
  timestamp,
  version,
  current,
}: {
  entry: HistoryReport;
  language: string;
  timestamp: string;
  version: Version;
  current: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const officeText = (de: string, en: string) =>
    language.startsWith('de') ? de : en;
  const business = businessReviewText(language);
  const reviewOutput =
    h.businessReview && h.outputs.find(({ goal }) => goal === 'O1');
  const generalOutputs = reviewOutput
    ? h.outputs.filter((item) => item !== reviewOutput)
    : h.outputs;
  const ResultIcon =
    h.status === 'completed'
      ? CircleCheck
      : h.status === 'ignored'
        ? CircleSlash
        : ShieldAlert;
  return (
    <Disclosure
      className='history-entry'
      data-outcome={h.status}
      open={open}
      onOpenChange={setOpen}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <CollapsibleTrigger ref={trigger} className='history-trigger'>
        <ResultIcon className='history-result-icon' aria-hidden='true' />
        <span className='history-summary'>
          <strong>
            {h.businessReview
              ? business.label('receiptStatus')
              : h.status === 'completed'
                ? officeText('Erfolgreich', 'Successful')
                : h.status === 'ignored'
                  ? officeText('Übersprungen', 'Skipped')
                  : officeText('Gesperrt', 'Blocked')}
          </strong>
          <span className='history-reason'>{h.reason}</span>
        </span>
        <time dateTime={h.at}>
          <Clock3 aria-hidden='true' />
          {timestamp}
        </time>
        <ChevronDown className='history-chevron' aria-hidden='true' />
      </CollapsibleTrigger>
      <CollapsibleContent className='history-details'>
        <small className='history-id'>
          {officeText('Ereignis-ID', 'Event ID')} · {h.eventId}
        </small>
        <TriggerTrialCheck check={h.triggerCheck} language={language} />
        <ActionPreviewDetails value={h.actionPreview} language={language} />
        {current &&
          !h.businessReview &&
          h.status === 'completed' &&
          h.actionPreview?.action === 'reserve' &&
          h.actionPreview.readback === 'verified' &&
          h.actionPreview.flowRevision === version.revision && (
            <OfficeCalendarTarget
              trial={{
                profileId: version.definition.profileId,
                flowId: version.flowId,
                revision: version.revision,
                eventId: h.eventId,
              }}
            />
          )}
        {h.ruleContext && (
          <AppliedRules context={h.ruleContext} language={language} />
        )}
        {generalOutputs.length > 0 && (
          <div className='history-outputs'>
            <h4>
              <ListChecks aria-hidden='true' />
              {officeText('Ausgaben', 'Outputs')}
            </h4>
            {generalOutputs.map((o) => (
              <p key={o.goal}>
                {o.channel} · {o.text}
              </p>
            ))}
          </div>
        )}
        {open && h.businessReview && reviewOutput && (
          <BusinessReviewDetails
            overview
            review={h.businessReview}
            language={language}
            legacyOutput={
              <p data-office-cluster='muted' className='whitespace-pre-wrap'>
                {reviewOutput.channel} · {reviewOutput.text}
              </p>
            }
          />
        )}
        <Button
          variant='ghost'
          type='button'
          className='history-return'
          onClick={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          <ArrowLeft aria-hidden='true' />
          {officeText('Zurück zum Testlauf', 'Back to test run')}
        </Button>
      </CollapsibleContent>
    </Disclosure>
  );
}

export function BusinessReviewDetails({
  review,
  language,
  onUseSource,
  calculation = false,
  provenance,
  overview = false,
  summarized = false,
  legacyOutput,
  renderEvidence,
}: {
  review: BusinessReview;
  language: string;
  onUseSource?: (source: string) => void;
  calculation?: boolean;
  provenance?: ReactNode;
  overview?: boolean;
  summarized?: boolean;
  legacyOutput?: ReactNode;
  renderEvidence?: (reference: OutcomeEvidenceReference) => ReactNode;
}) {
  const titleId = useId();
  const copy = businessReviewText(language);
  const evidence = evidenceText(language);
  const references = [...new Set(review.references)];
  const explicitSource =
    review.source && readEvidenceSource(review.source)
      ? review.source
      : undefined;
  const sourceTrigger = useRef<HTMLButtonElement>(null);
  const [openSource, setOpenSource] = useState<string>();
  const showSource = !!explicitSource && openSource === explicitSource;
  const metadata = (
    <>
      {provenance}
      <dl className='grid min-w-0 gap-2'>
        <div>
          <dt className='font-medium'>{copy.label('version')}</dt>
          <dd>
            {review.binding.id} ·{' '}
            {new Intl.NumberFormat(language).format(review.binding.version)}
          </dd>
        </div>
      </dl>
      {references.length > 6 ? (
        <ReviewValues
          data-office-cluster='panel'
          key={JSON.stringify(references)}
          title={copy.label('references')}
          values={references}
          language={language}
        />
      ) : (
        <>
          {' '}
          <h5 id={titleId + '-references'} className='font-medium'>
            {copy.label('references')}
          </h5>
          <ul
            aria-labelledby={titleId + '-references'}
            className='list-disc space-y-1 ps-4'
          >
            {references.map((reference) => (
              <li key={reference}>
                <bdi>{reference}</bdi>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
  const detail = (
    <section
      aria-labelledby={titleId}
      className={
        calculation
          ? 'min-w-0 space-y-3 text-sm wrap-anywhere'
          : 'min-w-0 space-y-3 rounded-lg border p-3 text-sm wrap-anywhere'
      }
    >
      <h4 id={titleId} className={calculation ? 'sr-only' : 'font-semibold'}>
        {calculation ? copy.label('finding') : copy.label('title') + ' · O1'}
      </h4>
      <BusinessReviewOutcome
        data-office-cluster='panel'
        key={JSON.stringify([review.binding.id, review.branch, review.result])}
        check={review.binding.id}
        branch={review.branch}
        result={review.result}
        source={explicitSource}
        language={language}
        legacyOutput={legacyOutput}
        summarized={summarized || overview}
        renderEvidence={renderEvidence}
      />
      {calculation || overview ? (
        <EvidenceDisclosure
          data-office-cluster='panel'
          name={calculationText(language)('technical')}
        >
          {metadata}
        </EvidenceDisclosure>
      ) : (
        metadata
      )}
      {explicitSource && (
        <div
          className='grid min-w-0 gap-2'
          onKeyDown={(event) => {
            if (
              showSource &&
              event.key === 'Escape' &&
              !event.defaultPrevented
            ) {
              event.stopPropagation();
              setOpenSource(undefined);
              sourceTrigger.current?.focus();
            }
          }}
        >
          <Button
            ref={sourceTrigger}
            type='button'
            variant='outline'
            aria-expanded={showSource}
            aria-controls={titleId + '-source'}
            onClick={() =>
              setOpenSource(showSource ? undefined : explicitSource)
            }
          >
            {evidence.label('sourceDetails')}
          </Button>
          <div id={titleId + '-source'} hidden={!showSource}>
            {showSource && (
              <OfficeEvidenceReadback
                check={review.binding.id}
                source={explicitSource}
                language={language}
              />
            )}
          </div>
          {onUseSource && (
            <Button
              type='button'
              variant='outline'
              onClick={() => onUseSource(explicitSource)}
            >
              {evidence.label('reuseSource')}
            </Button>
          )}
        </div>
      )}
    </section>
  );
  if (!overview) return detail;
  return (
    <OfficeResultSummary
      data-office-cluster='panel'
      historical
      busy={false}
      key={JSON.stringify([
        review.binding.id,
        review.result,
        review.branch,
        review.references,
      ])}
      language={language}
      check={review.binding.id}
      branch={review.branch}
      result={review.result}
      source={explicitSource ?? ''}
    >
      {detail}
    </OfficeResultSummary>
  );
}
