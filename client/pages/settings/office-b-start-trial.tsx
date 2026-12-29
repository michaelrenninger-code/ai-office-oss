import { FindingText } from './office-finding-text.js';
import { createUuid, useSubmission } from '@nocobase/app-client';
import { ArrowLeft, FlaskConical, History, Play } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { OfficeDialog } from '#components/office/office-dialog';
import { ValidatedInput } from '#components/office/validated-input';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Checkbox } from '#components/ui/checkbox';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Textarea } from '#components/ui/textarea';
import { StatusBadge } from '#components/status-badge';
import {
  useCrmApi,
  useCrmText,
  useEvidenceQuery,
  useLiveSessionUserId,
} from '../../components/crm/api.js';
import { businessReviewText } from '../../locales/office-business-review.js';
import { evidenceText } from '../../locales/office-evidence-input.js';
import type { Version } from './office-draft.js';
import { OfficeQuestionFrame } from './office-b-question.js';
import { trialHistoryPath, useTrialAccess } from './office-trial-access.js';
import {
  BusinessReviewDetails,
  TrialOutcomeFilter,
} from './office-trial-history.js';
import { trialHistoryCopy } from '../../locales/office-trial-history.js';
import {
  OfficeEvidenceInput,
  OfficeEvidenceReadback,
} from './office-evidence-input.js';
import {
  completeEvidenceSource,
  emptyEvidenceSource,
  readEvidenceSource,
} from './office-evidence-source.js';
import type { trialEntry } from '../../../server/providers/crm/office-trials.js';
import type { dispatchInput } from '../../../server/providers/crm/office-state.js';
import type { z } from 'zod';

import {
  flowPath,
  goalLabels,
  launchIssue,
  type StartTranslate,
} from './office-start-options.js';
type Entry = z.output<typeof trialEntry>;
type Dispatch = z.input<typeof dispatchInput>;
type Request = Omit<Dispatch, 'eventId'>;
type Facts = NonNullable<Request['facts']>;
type Events = NonNullable<Request['eventFacts']>;
type Stage = 'inputs' | 'preview' | 'receipt' | 'recovery';

const memory = new Map<string, string>();

function pendingEvent(key: string) {
  try {
    return sessionStorage.getItem(key) ?? memory.get(key);
  } catch {
    return memory.get(key);
  }
}

// Keep only the opaque receipt key when leaving a trial with an unknown outcome.
function remember(key: string, eventId: string | undefined) {
  if (eventId) memory.set(key, eventId);
  else memory.delete(key);
  try {
    if (eventId) sessionStorage.setItem(key, eventId);
    else sessionStorage.removeItem(key);
  } catch {
    // The in-tab fallback still guards against duplicate starts.
  }
}

function sourceName(version: Version, officeText: StartTranslate) {
  const origin = version.definition.sourceSettings?.origin;
  switch (origin) {
    case 'Kunde':
      return officeText('Kunde', 'Customer');
    case 'Tabelle':
      return officeText('Tabelle', 'Table');
    case 'Termin':
      return officeText('Termin', 'Appointment');
    case 'Aufgabe':
      return officeText('Aufgabe', 'Task');
    case 'Bericht':
      return officeText('Bericht', 'Report');
    case 'Dokument':
      return officeText('Dokument', 'Document');
    default:
      return officeText('E-Mail', 'Email');
  }
}

function activeVersion(versions: Version[], request: Request) {
  return versions.some(
    (v) =>
      v.flowId === request.flowId &&
      v.definition.profileId === request.profileId &&
      v.revision === request.revision &&
      v.sequence === request.sequence &&
      v.active &&
      !v.archived &&
      !v.launchBlocked &&
      !v.knowledgeReview &&
      (request.trigger === 'dialog'
        ? Boolean(
            v.definition.businessCheck &&
            v.definition.start === 'dialog' &&
            v.definition.sourceSettings?.akChat !== false,
          )
        : v.definition.kind !== 'chat' &&
          ['manual', 'both'].includes(v.definition.start)) &&
      Number(v.definition.sourceSettings?.akView ?? 4) === request.startView,
  );
}

function statusText(entry: Entry, officeText: StartTranslate) {
  if (entry.status === 'completed')
    return officeText('Abgeschlossen', 'Completed');
  if (entry.status === 'ignored') return officeText('Übersprungen', 'Skipped');
  if (entry.reason.includes(' · Rückfrage · '))
    return officeText('Rückfrage in der Probe', 'Question in test');
  if (entry.reason.includes(' · Wartezeit offen · '))
    return officeText('Wartebedingung offen', 'Wait condition open');
  return officeText('Gesperrt', 'Blocked');
}

function TrialReceipt({
  entry,
  t: officeText,
  onUseSource,
}: {
  entry: Entry;
  t: StartTranslate;
  onUseSource?: (source: string) => void;
}) {
  const { language } = useCrmText();
  const copy = businessReviewText(language);
  const review = entry.outputs.some(({ goal }) => goal === 'O1')
    ? entry.businessReview
    : undefined;
  return (
    <div className='office-single-preview grid gap-2'>
      <div>
        <StatusBadge
          tone={
            review
              ? 'neutral'
              : entry.status === 'completed'
                ? 'success'
                : 'warning'
          }
        >
          {review ? copy.label('receiptStatus') : statusText(entry, officeText)}
        </StatusBadge>
      </div>
      <p className='[overflow-wrap:anywhere]'>{entry.reason}</p>
      {entry.outputs.map((output) =>
        review && output.goal === 'O1' ? (
          <BusinessReviewDetails
            key={output.goal}
            overview
            review={review}
            language={language}
            onUseSource={onUseSource}
            legacyOutput={
              <div className='min-w-0 wrap-anywhere'>
                <p className='font-semibold'>
                  {copy.label(copy.isQuestion(review) ? 'question' : 'finding')}
                </p>
                <strong>{output.channel}</strong>
                <FindingText value={output.text} language={language} />
              </div>
            }
          />
        ) : (
          <div className='min-w-0 wrap-anywhere' key={output.goal}>
            <strong>{output.channel}</strong>
            <p className='whitespace-pre-wrap'>{output.text}</p>
          </div>
        ),
      )}
      <p>
        {review
          ? copy.label('receiptEffect')
          : officeText(
              'Wirkung: Eintrag im persönlichen Testprotokoll.',
              'Effect: entry in the private test history.',
            )}
      </p>
      <p className='text-muted-foreground [overflow-wrap:anywhere]'>
        {review
          ? copy.label('receipt')
          : officeText('Testquittung', 'Test receipt')}{' '}
        ·{' '}
        {new Intl.DateTimeFormat(language, {
          dateStyle: 'medium',
          timeStyle: 'medium',
        }).format(new Date(entry.at))}{' '}
        · {entry.eventId}
      </p>
    </div>
  );
}

function TrialHeader({
  version,
  history,
  t: officeText,
}: {
  version: Version;
  history?: boolean;
  t: StartTranslate;
}) {
  const { language } = useCrmText();
  const business = version.definition.businessCheck
    ? businessReviewText(language)
    : undefined;
  return (
    <div className='office-single-header'>
      <div className='grid min-w-0 gap-1'>
        <div className='flex items-center gap-2 text-xs font-medium text-primary'>
          {history ? (
            <History aria-hidden='true' />
          ) : (
            <FlaskConical aria-hidden='true' />
          )}
          {business
            ? business.label(history ? 'history' : 'start')
            : history
              ? officeText('Testverlauf', 'Test history')
              : officeText('Einzelstart · Testlauf', 'Single run · Test')}
        </div>
        <h3 className='font-semibold wrap-anywhere'>
          {version.definition.name}
        </h3>
        <p className='text-xs text-muted-foreground wrap-anywhere'>
          {version.definition.profileName} ·{' '}
          {business?.label('approved') ??
            officeText('Freigegebene Fassung', 'Approved version')}{' '}
          V{version.revision}
        </p>
      </div>
    </div>
  );
}

export function StartHistory(props: Parameters<typeof BoundStartHistory>[0]) {
  const { version } = props;
  return (
    <BoundStartHistory
      key={JSON.stringify([
        trialHistoryPath(version),
        version.sequence,
        version.active,
        version.archived,
        version.launchBlocked,
        version.knowledgeReview,
        version.definition.businessCheck,
      ])}
      {...props}
    />
  );
}

function BoundStartHistory({
  version,
  close,
  t: officeText,
}: {
  version: Version;
  close: () => void;
  t: StartTranslate;
}) {
  const { language } = useCrmText();
  const business = version.definition.businessCheck
    ? businessReviewText(language)
    : undefined;
  const [withdrawn, setWithdrawn] = useState(false);
  const copy = trialHistoryCopy(language);
  const [pickedSource, setPickedSource] = useState<{
    source: string;
    accessRevision: string;
  }>();
  const [outcome, setOutcome] = useState('all');
  const closeInput = useCallback(() => setPickedSource(undefined), []);
  const accessWithdrawn = useRef(false);
  const path = trialHistoryPath(version);
  const history = useEvidenceQuery<Entry[]>(path, !withdrawn);
  const revision = history.accessRevision;
  useTrialAccess(
    version.definition.profileId,
    useCallback(() => {
      if (accessWithdrawn.current) return;
      accessWithdrawn.current = true;
      setWithdrawn(true);
      setPickedSource(undefined);
      close();
    }, [close]),
  );
  const selectedSource =
    pickedSource && pickedSource.accessRevision === revision && history.data
      ? pickedSource
      : undefined;
  if (pickedSource && !selectedSource) setPickedSource(undefined);
  if (withdrawn) return null;
  const visible = history.data?.filter(
    (entry) => outcome === 'all' || outcome === entry.status,
  );
  return (
    <OfficeDialog
      close={close}
      aria-label={
        (business?.label('history') ??
          officeText('Testverlauf', 'Test history')) +
        ' · ' +
        version.definition.name
      }
      className='profile-desk guide-start office-single'
    >
      <TrialHeader version={version} history t={officeText} />
      <div className='office-single-body grid gap-3'>
        {history.isPending ? (
          <p role='status'>
            {business?.label('historyLoading') ??
              officeText('Testverlauf wird geladen.', 'Loading test history.')}
          </p>
        ) : !history.data ? (
          <div className='grid gap-2' data-office-cluster='field'>
            <p role='alert'>
              {business?.label('historyUnavailable') ??
                officeText(
                  'Der Testverlauf konnte nicht geprüft werden.',
                  'Could not verify the test history.',
                )}
            </p>
            <Button
              type='button'
              variant='outline'
              className='justify-self-start'
              onClick={() => void history.refetch()}
            >
              {copy.retry}
            </Button>
          </div>
        ) : history.data.length ? (
          <>
            {history.data.length > 1 || outcome !== 'all' ? (
              <TrialOutcomeFilter value={outcome} onChange={setOutcome} />
            ) : null}
            {visible?.length ? (
              visible.map((entry) => {
                const binding = entry.businessReview?.binding;
                const match = version.definition.businessCheck;
                const canUse =
                  binding &&
                  match &&
                  binding.id === match.id &&
                  binding.version === match.version &&
                  binding.requireReleaseDate === match.requireReleaseDate &&
                  version.active &&
                  !version.archived &&
                  !version.launchBlocked &&
                  !version.knowledgeReview &&
                  !launchIssue(version, officeText) &&
                  ((version.definition.start === 'dialog' &&
                    version.definition.sourceSettings?.akChat !== false) ||
                    ['manual', 'both'].includes(version.definition.start));
                return (
                  <TrialReceipt
                    key={entry.eventId}
                    entry={entry}
                    t={officeText}
                    onUseSource={
                      canUse && revision
                        ? (source) =>
                            setPickedSource({
                              source,
                              accessRevision: revision,
                            })
                        : undefined
                    }
                  />
                );
              })
            ) : (
              <p role='status'>{copy.noMatches}</p>
            )}
          </>
        ) : (
          <p>
            {business?.label('historyEmpty') ??
              officeText(
                'Noch keine Testläufe für diese Fassung.',
                'No tests for this version yet.',
              )}
          </p>
        )}
      </div>
      <div className='office-single-actions'>
        <Button type='button' variant='outline' onClick={close}>
          <ArrowLeft />{' '}
          {business?.label('back') ??
            officeText('Zurück zur Auswahl', 'Back to selection')}
        </Button>
      </div>
      {selectedSource && revision && (
        <StartTrial
          version={version}
          accessRevision={revision}
          initialSource={selectedSource.source}
          returnToHistory
          close={closeInput}
          onReceipt={() => {
            void history.refetch();
          }}
          t={officeText}
        />
      )}
    </OfficeDialog>
  );
}

type TrialProps = {
  version: Version;
  accessRevision: string;
  close: () => void;
  onReceipt: (entry: Entry) => void;
  t: StartTranslate;
  initialSource?: string;
  returnToHistory?: boolean;
};

export function StartTrial(props: TrialProps) {
  const user = useLiveSessionUserId();
  const { definition: d, flowId, revision, sequence } = props.version;
  const scope = JSON.stringify([
    'office-single-test',
    user,
    d.profileId,
    flowId,
    revision,
    sequence,
  ]);
  return (
    <BoundStart key={scope} {...props} scope={scope} signedIn={Boolean(user)} />
  );
}

function BoundStart({
  version,
  accessRevision,
  close,
  onReceipt,
  scope,
  signedIn,
  initialSource,
  returnToHistory,
  t: officeText,
}: TrialProps & { scope: string; signedIn: boolean }) {
  const api = useCrmApi();
  const { language } = useCrmText();
  const { definition: d } = version;
  const binding = d.businessCheck;
  const business = binding ? businessReviewText(language) : undefined;
  const evidence = evidenceText(language);
  const submission = useSubmission({ scope: signedIn ? scope : undefined });
  const sourceId = useId();
  const sourceField = useRef<HTMLTextAreaElement>(null);
  const [unresolved, setUnresolved] = useState(() => pendingEvent(scope));
  const [stage, setStage] = useState<Stage>(() =>
    unresolved ? 'recovery' : 'inputs',
  );
  const [source, setSource] = useState(() =>
    initialSource && readEvidenceSource(initialSource)
      ? initialSource
      : binding
        ? emptyEvidenceSource(binding.id)
        : '',
  );
  const [sourceError, setSourceError] = useState<
    'format' | 'incomplete' | 'tooLarge'
  >();
  const [pasteJson, setPasteJson] = useState(false);
  const editor = useRef<HTMLDivElement>(null);
  const [withdrawn, setWithdrawn] = useState(false);
  const accessWithdrawn = useRef(false);
  const [reply, setReply] = useState('');
  const [facts, setFacts] = useState<Facts>({
    matches: 1,
    elapsed: 0,
    signal: 'Keines',
  });
  const [eventFacts, setEventFacts] = useState<Events>({
    attachment: false,
    before: d.sourceSettings?.before ?? '',
    after: d.sourceSettings?.after ?? '',
    weekday: 1,
    time: d.sourceSettings?.time ?? '09:00',
    sender: String(d.recipe?.values.from ?? ''),
    fileName: String(d.recipe?.values.fileName ?? ''),
    customer: String(d.recipe?.values.sampleCustomer ?? ''),
  });
  const [review, setReview] = useState<Request>();
  const [dispatched, setDispatched] = useState<Dispatch>();
  const [receipt, setReceipt] = useState<Entry>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const lock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const withdraw = useCallback(() => {
    if (accessWithdrawn.current) return;
    accessWithdrawn.current = true;
    setWithdrawn(true);
    setSource('');
    setReply('');
    setReview(undefined);
    setReceipt(undefined);
    setDispatched(undefined);
    close();
  }, [close]);
  const access = useTrialAccess(d.profileId, withdraw);
  const originalAccessRevision = useRef(accessRevision);
  useLayoutEffect(() => {
    if (accessRevision !== originalAccessRevision.current) withdraw();
  }, [accessRevision, withdraw]);

  useEffect(() => {
    if (stage !== 'inputs') heading.current?.focus();
  }, [stage]);

  useEffect(() => {
    if (!sourceError || stage !== 'inputs') return;
    if (pasteJson) sourceField.current?.focus();
    else
      editor.current
        ?.querySelector<HTMLElement>(
          '[aria-invalid="true"], [data-source-error]',
        )
        ?.focus();
  }, [sourceError, stage, pasteJson]);

  function back() {
    if (!lock.current) close();
  }

  const asksForModel = !business && d.kind !== 'automation';
  const asksForFacts = !business && Boolean(d.steps || d.sourceSettings);
  const eventInputs =
    !business &&
    Boolean(
      d.sourceSettings?.conditions.includes('Anhang vorhanden') ||
      d.sourceSettings?.conditions.includes('Wert geändert') ||
      d.recipe?.values.startKind === 'E-Mail',
    );
  const needsValues = d.sourceSettings?.conditions.includes('Wert geändert');
  const needsSender = d.recipe?.values.startKind === 'E-Mail';
  const issueAtStart = launchIssue(version, officeText);
  const valid =
    signedIn &&
    !issueAtStart &&
    (business || source.trim()) &&
    (!asksForModel || reply.trim());
  const destination =
    business?.label('display') ?? goalLabels(version, officeText).join(' · ');
  const outputLabel =
    business?.label('possibleOutput') ??
    officeText('Mögliche Ausgabe der Probe', 'Possible test output');
  function prepare() {
    if (!valid || lock.current || !version.sequence || pendingEvent(scope))
      return;
    if (binding) {
      if (source.length > 4000) {
        setSourceError('tooLarge');
        return;
      }
      if (!readEvidenceSource(source)) {
        setSourceError('format');
        return;
      }
      if (!pasteJson && !completeEvidenceSource(binding.id, source)) {
        setSourceError('incomplete');
        return;
      }
    }
    setIssue('');
    setReview({
      flowId: version.flowId,
      profileId: d.profileId,
      revision: version.revision,
      sequence: version.sequence,
      trigger: business && d.start === 'dialog' ? 'dialog' : 'manual',
      startView: Number(d.sourceSettings?.akView ?? 4),
      source: source.trim(),
      ...(asksForFacts && { facts }),
      ...(eventInputs && { eventFacts }),
      ...(asksForModel && { modelReply: reply.trim() }),
    });
    setStage('preview');
  }

  async function checkAccess() {
    const current = await api<{ data: string }>('workspace/accessRevision');
    if (current.data !== accessRevision) throw Error('access changed');
  }

  async function verify(eventId: string, current: () => boolean) {
    await checkAccess();
    if (!current()) return;
    const response = await api<{ data: Entry[] }>(trialHistoryPath(version));
    if (!current()) return;
    await checkAccess();
    return response.data.find((entry) => entry.eventId === eventId);
  }

  async function request(action: 'confirm' | 'recover' | 'retry') {
    if (lock.current) return;
    const generation = access.current;
    let eventId = pendingEvent(scope);
    if (action === 'confirm' && (!review || eventId)) return;
    if (action !== 'confirm' && !eventId) return;
    if (action === 'retry' && !submission.pending) return;
    lock.current = true;
    setBusy(true);
    setIssue('');
    const current = () =>
      !accessWithdrawn.current && generation === access.current;
    try {
      if (action === 'confirm' || action === 'retry') {
        const payload = action === 'confirm' ? review : dispatched;
        if (!payload) return;
        await checkAccess();
        if (!current()) return;
        const flows = await api<{ data: Version[] }>(flowPath);
        if (!current()) return;
        if (!activeVersion(flows.data, payload))
          throw Error('approval changed');
        await checkAccess();
        if (!current()) return;
        if (action === 'confirm') {
          eventId = createUuid();
          remember(scope, eventId);
          setUnresolved(eventId);
        }
        if (!eventId) return;
        const submitted = { ...payload, eventId };
        setDispatched(submitted);
        try {
          await submission.run(submitted, (operationKey, signal, snapshot) =>
            api<unknown>(
              flowPath + '/dispatch',
              'POST',
              snapshot,
              operationKey,
              signal,
            ),
          );
        } catch {
          // A lost response or duplicate can still have a server-side receipt.
        }
      }
      if (!current() || !eventId) return;
      const result = await verify(eventId, current);
      if (!current()) return;
      if (!result) throw Error('missing receipt');
      submission.acknowledgeOutcome('committed');
      remember(scope, undefined);
      setUnresolved(undefined);
      setReceipt(result);
      setDispatched(undefined);
      setStage('receipt');
      onReceipt(result);
    } catch {
      if (!current()) return;
      if (eventId) {
        setStage('recovery');
        setIssue(
          business?.label('receiptMissing') ??
            officeText(
              'Im Testprotokoll liegt noch keine bestätigte Quittung für diesen Start vor.',
              'The test history has no verified receipt for this start yet.',
            ),
        );
      } else {
        setReview(undefined);
        setSource(binding ? emptyEvidenceSource(binding.id) : '');
        setReply('');
        setStage('inputs');
        setIssue(
          business?.label('accessChanged') ??
            officeText(
              'Freigabe oder Zugriff haben sich geändert. Öffne den Auftrag erneut.',
              'Approval or access changed. Open the job again.',
            ),
        );
      }
    } finally {
      lock.current = false;
      if (current()) setBusy(false);
    }
  }

  function edit() {
    setIssue('');
    setReview(undefined);
    setReceipt(undefined);
    setStage('inputs');
  }

  if (withdrawn) return null;

  return (
    <OfficeDialog
      close={back}
      aria-label={
        (business?.label('start') ?? officeText('Einzelstart', 'Single run')) +
        ' · ' +
        d.name
      }
      className='profile-desk guide-start office-single'
      aria-busy={busy}
    >
      <TrialHeader version={version} t={officeText} />
      <div className='office-single-body grid gap-3'>
        <p>
          {business?.label('scope') ??
            officeText(
              'Manueller Einzeltest mit synthetischen Eingaben. Ziel ist das persönliche Testprotokoll. Modellbudget: 0.',
              'Manual single test with synthetic inputs. The destination is the private test history. Model budget: 0.',
            )}
        </p>
        {issueAtStart && <p role='alert'>{issueAtStart}</p>}
        {stage === 'inputs' && !issueAtStart && (
          <fieldset disabled={busy} className='grid min-w-0 gap-3'>
            {binding && business && (
              <div ref={editor} className='grid min-w-0 gap-3'>
                {initialSource && <p>{evidence.label('reused')}</p>}
                <h4 id={sourceId} className='font-semibold'>
                  {evidence.label('title')}
                </h4>
                <p
                  id={sourceId + '-hint'}
                  className='text-sm text-muted-foreground'
                >
                  {pasteJson
                    ? business.label('sourceHint')
                    : evidence.label('hint')}
                </p>
                <Button
                  type='button'
                  variant='outline'
                  className='justify-self-start'
                  onClick={() => {
                    if (pasteJson && !readEvidenceSource(source)) {
                      setSourceError('format');
                      return;
                    }
                    setSourceError(undefined);
                    setPasteJson(!pasteJson);
                  }}
                >
                  {evidence.label(pasteJson ? 'editFields' : 'pasteJson')}
                </Button>
                {!pasteJson && (
                  <OfficeEvidenceInput
                    check={binding.id}
                    source={source}
                    language={language}
                    invalid={sourceError === 'incomplete'}
                    onChange={(value) => {
                      setSource(value);
                      setSourceError(undefined);
                    }}
                  />
                )}
                {sourceError && (
                  <p
                    role='alert'
                    id={sourceId + '-error'}
                    data-source-error=''
                    tabIndex={-1}
                    className='text-sm text-destructive'
                  >
                    {sourceError === 'format'
                      ? business.label('sourceInvalid')
                      : evidence.label(sourceError)}
                  </p>
                )}
              </div>
            )}
            {(!business || pasteJson) && (
              <label className='grid gap-1'>
                {business?.label('source') ?? (
                  <>
                    {officeText('Synthetische Quelle', 'Synthetic source')} ·{' '}
                    {sourceName(version, officeText)}
                  </>
                )}
                <Textarea
                  ref={sourceField}
                  rows={3}
                  maxLength={4000}
                  value={source}
                  aria-required={business ? true : undefined}
                  aria-invalid={!!sourceError || undefined}
                  aria-describedby={
                    business
                      ? `${sourceId}-hint${sourceError ? ` ${sourceId}-error` : ''}`
                      : undefined
                  }
                  onChange={(event) => {
                    setSource(event.target.value);
                    setSourceError(undefined);
                  }}
                />
              </label>
            )}
            {asksForModel && (
              <OfficeQuestionFrame
                prompt={officeText(
                  'Welche Modellantwort möchtest du prüfen?',
                  'Which model reply would you like to test?',
                )}
                description={officeText(
                  'Gib eine simulierte Antwort für diesen Lauf ein.',
                  'Enter a simulated reply for this run.',
                )}
                busy={false}
              >
                <label className='grid gap-1'>
                  {officeText(
                    'Simulierte Modellantwort',
                    'Simulated model reply',
                  )}
                  <Textarea
                    rows={3}
                    maxLength={4000}
                    value={reply}
                    onChange={(event) => setReply(event.target.value)}
                  />
                </label>
              </OfficeQuestionFrame>
            )}
            {asksForFacts && (
              <div className='office-single-fields'>
                <label className='grid gap-1'>
                  {officeText('Treffer im Testbestand', 'Matches in test data')}
                  <ValidatedInput
                    type='number'
                    lower={0}
                    upper={100000}
                    value={facts.matches}
                    onChange={(event) =>
                      setFacts({
                        ...facts,
                        matches: Number(event.target.value),
                      })
                    }
                  />
                </label>
                <label className='grid gap-1'>
                  {officeText(
                    'Vergangene Tage im Test',
                    'Elapsed days in test',
                  )}
                  <ValidatedInput
                    type='number'
                    lower={0}
                    upper={3650}
                    value={facts.elapsed}
                    onChange={(event) =>
                      setFacts({
                        ...facts,
                        elapsed: Number(event.target.value),
                      })
                    }
                  />
                </label>
                <OfficeSelect
                  label={officeText('Testsignal', 'Test signal')}
                  placeholder='—'
                  value={facts.signal}
                  options={(
                    [
                      ['Keines', officeText('Keines', 'None')],
                      [
                        'Fachliche Antwort',
                        officeText('Fachliche Antwort', 'Subject matter reply'),
                      ],
                      [
                        'Manuell erledigt',
                        officeText('Manuell erledigt', 'Completed manually'),
                      ],
                      [
                        'Nachweis liegt vor',
                        officeText('Nachweis liegt vor', 'Evidence available'),
                      ],
                    ] as const
                  ).map(([id, name]) => ({ id, name }))}
                  onChange={(id) =>
                    setFacts({ ...facts, signal: id as Facts['signal'] })
                  }
                  required
                />
              </div>
            )}
            {eventInputs && (
              <div className='office-single-fields'>
                <label className='flex items-center gap-2'>
                  <Checkbox
                    checked={eventFacts.attachment}
                    onCheckedChange={(attachment) =>
                      setEventFacts({ ...eventFacts, attachment })
                    }
                  />
                  {officeText(
                    'Testanhang vorhanden',
                    'Test attachment present',
                  )}
                </label>
                {needsSender && (
                  <label className='grid gap-1'>
                    {officeText('Testabsender', 'Test sender')}
                    <Input
                      value={eventFacts.sender}
                      maxLength={180}
                      onChange={(event) =>
                        setEventFacts({
                          ...eventFacts,
                          sender: event.target.value,
                        })
                      }
                    />
                  </label>
                )}
                {eventFacts.attachment && (
                  <>
                    <label className='grid gap-1'>
                      {officeText('Testdateiname', 'Test filename')}
                      <Input
                        value={eventFacts.fileName}
                        maxLength={2000}
                        onChange={(event) =>
                          setEventFacts({
                            ...eventFacts,
                            fileName: event.target.value,
                          })
                        }
                      />
                    </label>
                    <label className='grid gap-1'>
                      {officeText('Kunde im Test', 'Customer in test')}
                      <Input
                        value={eventFacts.customer}
                        maxLength={140}
                        onChange={(event) =>
                          setEventFacts({
                            ...eventFacts,
                            customer: event.target.value,
                          })
                        }
                      />
                    </label>
                  </>
                )}
                {needsValues && (
                  <>
                    <label className='grid gap-1'>
                      {officeText('Wert vorher', 'Value before')}
                      <Input
                        maxLength={140}
                        value={eventFacts.before}
                        onChange={(event) =>
                          setEventFacts({
                            ...eventFacts,
                            before: event.target.value,
                          })
                        }
                      />
                    </label>
                    <label className='grid gap-1'>
                      {officeText('Wert nachher', 'Value after')}
                      <Input
                        maxLength={140}
                        value={eventFacts.after}
                        onChange={(event) =>
                          setEventFacts({
                            ...eventFacts,
                            after: event.target.value,
                          })
                        }
                      />
                    </label>
                  </>
                )}
              </div>
            )}
            <p>
              {outputLabel} · {destination}
            </p>
          </fieldset>
        )}
        {stage === 'preview' && review && (
          <div className='office-single-preview grid gap-2'>
            <h4 ref={heading} tabIndex={-1}>
              {business?.label('preview') ??
                officeText('Vorschau des Einzeltests', 'Single test preview')}
            </h4>
            <dl className='office-single-fields'>
              <div>
                <dt>
                  {business?.label('source') ?? (
                    <>
                      {officeText('Quelle', 'Source')} ·{' '}
                      {sourceName(version, officeText)}
                    </>
                  )}
                </dt>
                <dd className='min-w-0 whitespace-pre-wrap wrap-anywhere'>
                  {business ? (
                    <OfficeEvidenceReadback
                      source={review.source}
                      check={binding?.id}
                      language={language}
                    />
                  ) : (
                    review.source
                  )}
                </dd>
              </div>
              {review.modelReply && (
                <div>
                  <dt>
                    {officeText(
                      'Simulierte Modellantwort',
                      'Simulated model reply',
                    )}
                  </dt>
                  <dd className='whitespace-pre-wrap'>{review.modelReply}</dd>
                </div>
              )}
              {review.facts && (
                <div>
                  <dt>
                    {officeText(
                      'Testumfang und Zeitraum',
                      'Test scope and period',
                    )}
                  </dt>
                  <dd>
                    {review.facts.matches} · {officeText('Treffer', 'matches')}{' '}
                    · {review.facts.elapsed} {officeText('Tage', 'days')} ·{' '}
                    {review.facts.signal}
                  </dd>
                </div>
              )}
              {review.eventFacts && (
                <div>
                  <dt>
                    {officeText(
                      'Testmerkmale der Quelle',
                      'Test source attributes',
                    )}
                  </dt>
                  <dd>
                    {[
                      review.eventFacts.attachment
                        ? officeText('Mit Anhang', 'With attachment')
                        : officeText('Ohne Anhang', 'Without attachment'),
                      review.eventFacts.sender,
                      review.eventFacts.attachment &&
                        review.eventFacts.fileName,
                      review.eventFacts.attachment &&
                        review.eventFacts.customer,
                      review.eventFacts.before || review.eventFacts.after
                        ? [
                            review.eventFacts.before || '—',
                            review.eventFacts.after || '—',
                          ].join(' → ')
                        : undefined,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </dd>
                </div>
              )}
              <div>
                <dt>{outputLabel}</dt>
                <dd>{destination}</dd>
              </div>
            </dl>
          </div>
        )}
        {stage === 'recovery' && (
          <>
            <h4 ref={heading} tabIndex={-1}>
              {business?.label('checkReceipt') ??
                officeText('Testquittung prüfen', 'Check test receipt')}
            </h4>
            <p className='[overflow-wrap:anywhere]'>{unresolved}</p>
          </>
        )}
        {stage === 'receipt' && receipt && (
          <>
            <h4 ref={heading} tabIndex={-1}>
              {business?.label('result') ??
                officeText('Ergebnis des Einzeltests', 'Single test result')}
            </h4>
            <TrialReceipt entry={receipt} t={officeText} />
          </>
        )}
        {busy && (
          <p role='status'>
            {business?.label('pending') ??
              officeText('Einzeltest wird geprüft.', 'Checking single test.')}
          </p>
        )}
        {issue && <p role='alert'>{issue}</p>}
      </div>
      <div className='office-single-actions'>
        <Button
          type='button'
          variant='outline'
          disabled={busy}
          onClick={stage === 'preview' ? edit : back}
        >
          <ArrowLeft />{' '}
          {stage === 'preview'
            ? (business?.label('edit') ??
              officeText('Eingaben ändern', 'Change inputs'))
            : returnToHistory
              ? trialHistoryCopy(language).back
              : (business?.label('back') ??
                officeText('Zurück zur Auswahl', 'Back to selection'))}
        </Button>
        {stage === 'inputs' && !issueAtStart && (
          <Button type='button' disabled={!valid || busy} onClick={prepare}>
            {business?.label('previewAction') ??
              officeText('Vorschau prüfen', 'Review preview')}
          </Button>
        )}
        {stage === 'preview' && (
          <Button
            type='button'
            disabled={busy}
            onClick={() => void request('confirm')}
          >
            <Play />{' '}
            {business?.label('confirm') ??
              officeText('Probe bestätigen', 'Confirm test')}
          </Button>
        )}
        {stage === 'recovery' && (
          <>
            {dispatched && submission.pending && (
              <Button
                type='button'
                variant='outline'
                disabled={busy}
                onClick={() => void request('retry')}
              >
                {business?.label('retry') ??
                  officeText(
                    'Denselben Test erneut anfragen',
                    'Request the same test again',
                  )}
              </Button>
            )}
            <Button
              type='button'
              disabled={busy}
              onClick={() => void request('recover')}
            >
              {business?.label('checkReceipt') ??
                officeText('Testprotokoll prüfen', 'Check test history')}
            </Button>
          </>
        )}
        {stage === 'receipt' && (
          <Button type='button' onClick={edit}>
            {business?.label('rerun') ??
              officeText('Erneut ausführen', 'Run again')}
          </Button>
        )}
      </div>
    </OfficeDialog>
  );
}
