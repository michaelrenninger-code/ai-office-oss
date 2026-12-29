import {
  OfficeResultSummary,
  ReviewDisclosure,
} from './office-result-summary.js';
import { FindingText } from './office-finding-text.js';
import {
  useState,
  useRef,
  useId,
  useCallback,
  useLayoutEffect,
  type KeyboardEvent,
} from 'react';
import { ArrowLeft, ChevronDown, X } from 'lucide-react';
import type { output } from 'zod';
import type { calculationResult } from '../../../server/providers/crm/office-state.js';
import { OfficeDialog } from '#components/office/office-dialog';
import { Textarea } from '#components/ui/textarea';
import { Button } from '#components/ui/button';
import {
  errorCode,
  useCrmApi,
  useCrmText,
  useLiveSessionUserId,
} from '#components/crm/api';
import { businessReviewText } from '../../locales/office-business-review.js';
import { calculationText } from '../../locales/office-calculation.js';
import { evidenceText } from '../../locales/office-evidence-input.js';
import { officeOriginalText } from '../../locales/office-original.js';
import { officeReviewOutcomeText } from '../../locales/office-review-outcome.js';
import {
  OfficeOriginalDetails,
  OfficeOriginalPicker,
  type OfficeOriginal,
  type OfficeOriginalAnchor,
} from './office-original-picker.js';
import { officeOriginalSummary } from './office-original-summary.js';
import { OfficeOriginalExcerpt } from './office-original-excerpt.js';
import { scopedOfferPreview } from './office-original-offers.js';
import { evidenceDocumentReader } from './office-original-document.js';
import {
  readOutcome,
  type OutcomeEvidenceReference,
} from './office-business-outcome-values.js';
import { OfficeOriginalRecord } from './office-original-record.js';
import {
  OfficeEvidenceInput,
  OfficeEvidenceReadback,
} from './office-evidence-input.js';
import {
  completeEvidenceSource,
  emptyEvidenceSource,
  missingEvidenceFields,
  readEvidenceSource,
} from './office-evidence-source.js';
import { BusinessReviewDetails } from './office-trial-history.js';
import type { Version } from './office-draft.js';
import { flowPath } from './office-start-options.js';
import { useTrialAccess } from './office-trial-access.js';

type Finding = output<typeof calculationResult> & {
  source: string;
  original?: OfficeOriginal;
};
const accessErrors = [
  'conflict',
  'forbidden',
  'unauthorized',
  'sessionExpired',
  'notFound',
];
function sameOriginalIdentity(
  candidate: OfficeOriginal,
  value: OfficeOriginal,
) {
  return (
    candidate.kind === value.kind &&
    candidate.id === value.id &&
    candidate.context?.entity === value.context?.entity &&
    candidate.context?.id === value.context?.id &&
    candidate.mail?.accountId === value.mail?.accountId &&
    candidate.mail?.messageId === value.mail?.messageId &&
    candidate.mail?.attachmentId === value.mail?.attachmentId &&
    candidate.calendar?.taskId === value.calendar?.taskId &&
    candidate.calendar?.start === value.calendar?.start
  );
}

function sameOriginal(candidate: OfficeOriginal, value: OfficeOriginal) {
  return (
    sameOriginalIdentity(candidate, value) &&
    candidate.token === value.token &&
    candidate.version === value.version &&
    candidate.source === value.source &&
    candidate.mail?.excerpt === value.mail?.excerpt &&
    candidate.refs.length === value.refs.length &&
    candidate.refs.every((ref, index) => ref === value.refs[index])
  );
}

type CalculationProps = {
  version: Version;
  revision: string;
  anchor?: OfficeOriginalAnchor;
  close: () => void;
};

export function Calculation(props: CalculationProps) {
  const { version, revision, anchor } = props;
  const scope = JSON.stringify([
    version.definition.profileId,
    version.flowId,
    version.revision,
    version.sequence,
    revision,
    anchor?.projectId,
    anchor?.context?.entity,
    anchor?.context?.id,
    anchor?.mail?.accountId,
    anchor?.mail?.messageId,
    anchor?.calendar?.taskId,
    anchor?.calendar?.start,
  ]);
  return <ScopedCalculation key={scope} {...props} />;
}

function ScopedCalculation({
  version,
  revision,
  anchor,
  close,
}: CalculationProps) {
  const { language } = useCrmText();
  const text = calculationText(language);
  const copy = businessReviewText(language);
  const input = evidenceText(language);
  const originalCopy = officeOriginalText(language);
  const api = useCrmApi();
  const user = useLiveSessionUserId();
  const previousUser = useRef(user);
  const d = version.definition;
  const binding = d.businessCheck!;
  const initial = emptyEvidenceSource(binding.id);
  const projectScoped = Boolean(anchor?.projectId);
  const hasAnchor = projectScoped || !!(anchor?.mail || anchor?.calendar || anchor?.context);
  const [manualOpen, setManualOpen] = useState(!hasAnchor);
  const [manualSource, setManualSource] = useState(initial);
  const [original, setOriginal] = useState<OfficeOriginal>();
  const [originals, setOriginals] = useState<OfficeOriginal[]>();
  const [choosing, setChoosing] = useState(false);
  const priceReview = binding.id === 'np-antwort';
  const scopedOffer =
    original && priceReview ? scopedOfferPreview(original.source) : undefined;
  const source = scopedOffer?.source ?? original?.source ?? manualSource;
  const foreignOffer = scopedOffer?.mismatch === true;
  const missing = original ? missingEvidenceFields(binding.id, source) : [];
  const originalIncomplete = missing.length > 0;
  const missingLabels = missing.map((path) =>
    path
      .slice(1)
      .map((key, index) =>
        typeof key === 'number'
          ? input.row(key)
          : input.field(
              key,
              path
                .slice(0, index + 2)
                .filter((entry) => typeof entry === 'string'),
            ),
      )
      .join(' · '),
  );
  const [stage, setStage] = useState<
    'edit' | 'preview' | 'result' | 'response'
  >('edit');
  const [discard, setDiscard] = useState(false);
  const [confirmCopy, setConfirmCopy] = useState(false);
  const [paste, setPaste] = useState(false);
  const [busy, setBusy] = useState<'originals' | 'calculate'>();
  const [issue, setIssue] = useState<{
    message: string;
    input?: boolean;
    retryOriginals?: boolean;
  }>();
  const [current, setCurrent] = useState<Finding>();
  const [previous, setPrevious] = useState<Finding>();
  const [compare, setCompare] = useState(false);
  const [resultDetails, setResultDetails] = useState(false);
  const canOpenReply =
    priceReview &&
    current?.review.branch === 'compared' &&
    current.review.result !== undefined &&
    !!readOutcome(
      'np-antwort',
      current.review.branch,
      current.review.result,
      language,
      officeReviewOutcomeText(language).field,
    )?.fields.some(
      ([field, value]) =>
        field === 'selectedOffer' && typeof value === 'string',
    );
  const [withdrawn, setWithdrawn] = useState(false);
  const [reselect, setReselect] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const compareId = useId();
  const compareAction = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const originalAction = useRef<HTMLButtonElement>(null);
  const returnToOriginalAction = useRef(false);
  const manualAction = useRef<HTMLDivElement>(null);
  const focusManual = useRef(false);
  const copyAction = useRef<HTMLButtonElement>(null);
  const returnToCopyAction = useRef(false);
  const replyAction = useRef<HTMLButtonElement>(null);
  const returnToReply = useRef(false);
  const resultScroll = useRef(0);
  const returnToOptions = useRef(false);
  const pending = useRef<AbortController | null>(null);
  const clear = useCallback(() => {
    pending.current?.abort();
    setManualSource('');
    setOriginal(undefined);
    setOriginals(undefined);
    setChoosing(false);
    setIssue(undefined);
    setBusy(undefined);
    setCurrent(undefined);
    setPrevious(undefined);
    setResultDetails(false);
    setWithdrawn(true);
    setReselect(false);
    setDiscard(false);
    setConfirmCopy(false);
  }, [setDiscard, setConfirmCopy]);
  const generation = useTrialAccess(d.profileId, clear);
  useLayoutEffect(() => {
    if (previousUser.current && previousUser.current !== user) clear();
    previousUser.current = user;
  }, [clear, user]);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  useLayoutEffect(() => {
    if (returnToCopyAction.current) {
      returnToCopyAction.current = false;
      copyAction.current?.focus();
      return;
    }
    if (stage === 'result' && returnToReply.current) {
      returnToReply.current = false;
      if (body.current) body.current.scrollTop = resultScroll.current;
      replyAction.current?.focus({ preventScroll: true });
      return;
    }
    if (returnToOptions.current) {
      returnToOptions.current = false;
      return;
    }
    if (body.current) body.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [stage, discard, confirmCopy, withdrawn, reselect]);
  useLayoutEffect(() => {
    if (!choosing && returnToOriginalAction.current) {
      returnToOriginalAction.current = false;
      originalAction.current?.focus();
    }
  }, [choosing]);
  useLayoutEffect(() => {
    if (stage === 'edit' && manualOpen && !original && focusManual.current) {
      focusManual.current = false;
      manualAction.current?.focus();
    }
  }, [manualOpen, original, stage]);
  useLayoutEffect(() => {
    if (issue)
      body.current
        ?.querySelector<HTMLElement>(
          issue.input ? '[aria-invalid=true],[role=alert]' : '[role=alert]',
        )
        ?.focus();
  }, [issue]);
  async function supplementOriginal() {
    if (projectScoped || !original || !(await verifyOriginal(original))) return;
    setConfirmCopy(false);
    openManual();
    const evidence = readEvidenceSource(source);
    if (evidence && (binding.id === 'akquise-ruecklauf' || priceReview)) {
      // These controls are supplied by the approved original, not by manual inputs.
      const fields = { ...evidence };
      if (priceReview) delete fields.comparison;
      else delete fields.suppressed;
      edit(JSON.stringify(fields));
      return;
    }
    edit(source);
  }
  function openManual() {
    if (projectScoped) return;
    focusManual.current = true;
    setManualOpen(true);
    if (original) chooseOriginal(undefined);
  }
  function edit(value: string) {
    setManualSource(value);
    chooseOriginal(undefined);
  }
  function chooseOriginal(value: OfficeOriginal | undefined) {
    setOriginal(value);
    setChoosing(false);
    setStage('edit');
    setIssue(undefined);
    setCompare(false);
  }
  function cancelCopy() {
    returnToCopyAction.current = true;
    setConfirmCopy(false);
    setIssue(undefined);
  }
  function cancel() {
    if (confirmCopy) {
      if (!busy) cancelCopy();
      return;
    }
    if (discard) {
      setDiscard(false);
      return;
    }
    if (!withdrawn && (manualSource !== initial || original || current)) {
      setDiscard(true);
      return;
    }
    close();
  }
  function preview() {
    if (projectScoped && !original) return;
    if (!original && source.length > 4000) {
      setIssue({ message: text('limit'), input: true });
      return;
    }
    if (!original && !completeEvidenceSource(binding.id, source)) {
      setIssue({ message: input.label('incomplete'), input: true });
      return;
    }
    setPaste(false);
    setIssue(undefined);
    setStage('preview');
  }
  const flow = {
    profileId: d.profileId,
    flowId: version.flowId,
    revision: version.revision,
    sequence: version.sequence,
  };
  async function request<T>(
    action: 'originals' | 'calculate',
    run: (call: {
      signal: AbortSignal;
      valid: () => boolean;
      access: () => Promise<boolean>;
    }) => Promise<T>,
  ) {
    if (pending.current || !user) return;
    const generationId = generation.current;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    const valid = () => generationId === generation.current && !signal.aborted;
    const access = async () =>
      (
        await api<{ data: string }>(
          'workspace/accessRevision',
          'GET',
          undefined,
          undefined,
          signal,
        )
      ).data === revision;
    setBusy(action);
    setIssue(undefined);
    try {
      if (!(await access())) {
        if (valid()) clear();
        return;
      }
      if (valid()) return await run({ signal, valid, access });
    } catch (error) {
      if (!valid()) return;
      const { code, field } = errorCode(error);
      if (accessErrors.includes(code)) {
        clear();
        return;
      }
      if (action === 'originals') {
        setIssue({ message: originalCopy('retry'), retryOriginals: true });
      } else if (field === 'source' || code === 'validation') {
        if (!original) setStage('edit');
        setIssue({ message: text('error'), input: !original });
      } else {
        setIssue({ message: text('retry') });
      }
    } finally {
      pending.current = null;
      if (!signal.aborted) setBusy(undefined);
    }
  }
  const readOriginals = (signal: AbortSignal) =>
    api<{ data: OfficeOriginal[] }>(
      flowPath + '/originals',
      'POST',
      { ...flow, ...anchor },
      undefined,
      signal,
    );
  function loadOriginals() {
    void request('originals', async ({ signal, valid, access }) => {
      const { data } = await readOriginals(signal);
      if (!valid()) return;
      if (!(await access())) {
        if (valid()) clear();
        return;
      }
      if (!valid()) return;
      setOriginals(data);
      setChoosing(true);
    });
  }
  function recoverChangedOriginal() {
    setOriginal(undefined);
    setOriginals(undefined);
    setChoosing(false);
    setCurrent(undefined);
    setPrevious(undefined);
    setResultDetails(false);
    setCompare(false);
    setConfirmCopy(false);
    setDiscard(false);
    setIssue(undefined);
    setStage('edit');
    setReselect(true);
  }
  function originalStatus(
    expected: OfficeOriginal[],
    options: OfficeOriginal[],
  ) {
    if (
      expected.every((value) =>
        options.some((candidate) => sameOriginal(candidate, value)),
      )
    )
      return 'current';
    if (
      expected.every((value) =>
        options.some((candidate) => sameOriginalIdentity(candidate, value)),
      )
    )
      return 'changed';
    return 'unavailable';
  }
  async function verifyFindings(values: (OfficeOriginal | undefined)[]) {
    const originals = values.filter(
      (value): value is OfficeOriginal => !!value,
    );
    return request('originals', async ({ signal, valid, access }) => {
      if (!originals.length) return valid();
      const { data } = await readOriginals(signal);
      if (!valid()) return false;
      if (!(await access())) {
        if (valid()) clear();
        return false;
      }
      if (!valid()) return false;
      const status = originalStatus(originals, data);
      if (status === 'changed') recoverChangedOriginal();
      else if (status === 'unavailable') clear();
      else setOriginals(data);
      return status === 'current';
    });
  }
  function verifyOriginal(value: OfficeOriginal) {
    return verifyFindings([value]);
  }
  function calculate() {
    if (stage !== 'preview' || originalIncomplete || foreignOffer || (projectScoped && !original)) return;
    void request('calculate', async ({ signal, valid, access }) => {
      const response = await api<{ data: output<typeof calculationResult> }>(
        flowPath + '/calculate',
        'POST',
        original
          ? { ...flow, ...anchor, original: original.token }
          : { ...flow, source },
        undefined,
        signal,
      ).catch(async (error: unknown) => {
        if (!original || errorCode(error).code !== 'conflict' || !valid())
          throw error;
        // Only a freshly authorized replacement can explain a conflict as a version change.
        const { data } = await readOriginals(signal).catch(() => {
          throw error;
        });
        if (!valid()) return;
        if (!(await access()) || originalStatus([original], data) !== 'changed')
          throw error;
        if (valid()) recoverChangedOriginal();
      });
      if (!response) return;
      const { data } = response;
      if (!valid()) return;
      const saved = data.review.binding;
      if (
        saved.id !== binding.id ||
        saved.version !== binding.version ||
        saved.requireReleaseDate !== binding.requireReleaseDate ||
        !(await access())
      ) {
        if (valid()) clear();
        return;
      }
      if (!valid()) return;
      if (
        current?.source !== source ||
        current?.original?.token !== original?.token
      )
        setPrevious(current);
      setCurrent({ ...data, source, original });
      setResultDetails(false);
      setCompare(false);
      setStage('result');
    });
  }
  async function switchResponse(next: 'response' | 'result') {
    if (!current || !canOpenReply) return;
    const verified = await verifyFindings([current.original]);
    if (!verified) return;
    if (next === 'response')
      resultScroll.current = body.current?.scrollTop ?? 0;
    returnToReply.current = next === 'result';
    setCompare(false);
    setStage(next);
  }
  async function toggleComparison() {
    if (!current || !previous || busy) return;
    const originals = compare
      ? [current.original]
      : [current.original, previous.original];
    if (!(await verifyFindings(originals))) return;
    setCompare(!compare);
    compareAction.current?.focus({ preventScroll: true });
  }
  function closeComparisonOnEscape(event: KeyboardEvent) {
    if (!compare || event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    void toggleComparison();
  }
  async function restorePrevious() {
    if (!previous || !(await verifyFindings([previous.original]))) return;
    if (previous.original) chooseOriginal(previous.original);
    else edit(previous.source);
  }
  async function backToOriginal() {
    if (!original || !(await verifyOriginal(original))) return;
    returnToOptions.current = true;
    setStage('edit');
    setChoosing(true);
    setIssue(undefined);
    setCompare(false);
  }
  function closeOriginalPicker() {
    returnToOriginalAction.current = true;
    setChoosing(false);
  }
  function selectOriginal(value: OfficeOriginal) {
    setReselect(false);
    closeOriginalPicker();
    chooseOriginal(value);
  }
  const changed = new Set<string>();
  if (previous && current) {
    const a = readEvidenceSource(previous.source) ?? {},
      b = readEvidenceSource(current.source) ?? {};
    for (const k of [...Object.keys(a), ...Object.keys(b)])
      if (JSON.stringify(a[k]) !== JSON.stringify(b[k]))
        changed.add(input.field(k, [binding.id, k]));
  }
  const finding = (value: Finding) => {
    const selected = value.original;
    const document = selected
      ? evidenceDocumentReader(selected.source, language)
      : undefined;
    const renderEvidence =
      selected && document
        ? (reference: OutcomeEvidenceReference) => {
            const detail = document(reference);
            if (!detail)
              return (
                <span className='block text-sm text-muted-foreground'>
                  {text('unavailableExcerpt')}
                </span>
              );
            return (
              <OfficeOriginalExcerpt
                data-office-cluster='control'
                original={selected}
                language={language}
                title={detail.title}
                label={detail.title}
                excerpt={detail.excerpt}
                kind={detail.kind}
                disabled={!!busy}
                verify={verifyOriginal}
              />
            );
          }
        : undefined;
    return (
      <OfficeResultSummary
        key={`${value.review.digest}:${selected?.token ?? ''}`}
        compact={compare}
        provenance={
          compare
            ? selected
              ? officeOriginalSummary(selected, language, originalCopy)
              : text('manualInputs')
            : undefined
        }
        verify={selected ? () => verifyOriginal(selected) : undefined}
        busy={!!busy}
        primaryDetails={!compare && value === current && !canOpenReply}
        detailsOpen={!compare && value === current ? resultDetails : undefined}
        onDetailsOpenChange={
          !compare && value === current ? setResultDetails : undefined
        }
        data-office-cluster='panel'
        check={value.review.binding.id}
        branch={value.review.branch}
        source={value.source}
        result={value.review.result}
        title={selected?.label === selected?.id ? undefined : selected?.label}
        language={language}
      >
        <BusinessReviewDetails
          review={{ ...value.review, source: value.source }}
          language={language}
          renderEvidence={renderEvidence}
          calculation
          summarized
          provenance={
            <p className='text-sm text-muted-foreground'>
              {d.profileName} · {d.name} · V{version.revision}
            </p>
          }
        />
        <div className='grid min-w-0 gap-3'>
          {selected && (
            <>
              <OfficeOriginalDetails original={selected} language={language} />
              <OfficeOriginalRecord
                data-office-cluster='control'
                original={selected}
                language={language}
                potential={binding.id === 'demometal-potenzial'}
                disabled={!!busy}
                verify={verifyOriginal}
              />
            </>
          )}
          <FindingText
            key={value.review.digest}
            fold
            germanSummary={!!selected}
            value={value.text}
            language={language}
          />
        </div>
      </OfficeResultSummary>
    );
  };
  const counts =
    stage === 'preview' && original
      ? Object.entries(readEvidenceSource(source) ?? {}).flatMap(
          ([key, value]) =>
            Array.isArray(value) && value.length
              ? [{ key, count: value.length }]
              : [],
        )
      : [];
  const readback =
    stage === 'preview' ? (
      <OfficeEvidenceReadback
        check={binding.id}
        source={source}
        language={language}
        compact={!!original}
      />
    ) : null;
  const unavailable = withdrawn || !user;
  const showOriginalPicker =
    stage === 'edit' &&
    choosing &&
    !!originals?.length &&
    !issue?.retryOriginals;
  const preferOriginal = reselect || (hasAnchor && !original && !manualOpen);
  const summary = stage === 'result' && !unavailable && !discard;
  const headerClose =
    summary ||
    (stage === 'preview' && !unavailable && !discard && !confirmCopy);
  return (
    <OfficeDialog
      className={
        summary
          ? 'profile-desk guide-start office-single office-result'
          : 'profile-desk guide-start office-single'
      }
      close={cancel}
      initialFocus={heading}
      aria-label={text('start')}
      aria-busy={!!busy}
    >
      <div className='office-single-header'>
        <h3 tabIndex={-1} ref={heading} className='font-semibold'>
          {unavailable
            ? copy.label('accessChanged')
            : discard
              ? text('discard')
              : reselect
                ? originalCopy('originalChanged')
                : confirmCopy
                  ? originalCopy('copyTitle')
                  : stage === 'response'
                    ? originalCopy('replyTitle')
                    : stage === 'result'
                      ? text('result')
                      : text('start')}
        </h3>
        {headerClose && (
          <Button
            variant='ghost'
            size='icon'
            className='size-11'
            aria-label={text('close')}
            onClick={cancel}
          >
            <X />
          </Button>
        )}
      </div>
      <div ref={body} className='office-single-body grid gap-3 wrap-anywhere'>
        {confirmCopy && !unavailable && (
          <p>
            {originalCopy(
              manualSource === initial ? 'copyHint' : 'replaceHint',
            )}
          </p>
        )}
        {!unavailable && !discard && !confirmCopy && (
          <>
            {stage !== 'response' &&
              stage !== 'result' &&
              !original &&
              !showOriginalPicker &&
              !reselect && (
                <p className='text-sm text-muted-foreground'>
                  {d.profileName} · {d.name} · V{version.revision}
                </p>
              )}
            {stage === 'edit' && (
              <>
                <div hidden={showOriginalPicker} className='grid min-w-0 gap-2'>
                  {original && (
                    <OfficeOriginalDetails
                      original={original}
                      language={language}
                    />
                  )}
                  {reselect && (
                    <p className='text-sm text-muted-foreground'>
                      {originalCopy('reselectHint')}
                    </p>
                  )}
                  <div className='flex flex-wrap gap-1'>
                    <Button
                      type='button'
                      ref={originalAction}
                      variant={
                        preferOriginal
                          ? 'default'
                          : original
                            ? 'ghost'
                            : 'outline'
                      }
                      className='min-h-11 h-auto whitespace-normal'
                      disabled={!!busy}
                      onClick={() =>
                        original && !choosing
                          ? void backToOriginal()
                          : loadOriginals()
                      }
                    >
                      {original && !choosing
                        ? originalCopy('change')
                        : originalCopy(
                            reselect || issue?.retryOriginals
                              ? 'retrySearch'
                              : 'find',
                          )}
                    </Button>
                    {original && !projectScoped && (
                      <>
                        <Button
                          type='button'
                          variant='ghost'
                          className='min-h-11 h-auto whitespace-normal'
                          disabled={!!busy}
                          onClick={openManual}
                        >
                          {originalCopy('manual')}
                        </Button>
                        <Button
                          type='button'
                          ref={copyAction}
                          variant='ghost'
                          className='min-h-11 h-auto whitespace-normal'
                          disabled={!!busy}
                          onClick={() => setConfirmCopy(true)}
                        >
                          {originalCopy('edit')}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                {choosing && originals && !issue?.retryOriginals && (
                  <OfficeOriginalPicker
                    language={language}
                    options={originals}
                    original={original}
                    disabled={!!busy}
                    select={selectOriginal}
                    requiresOriginal={reselect || projectScoped}
                    cancel={closeOriginalPicker}
                  />
                )}
                {preferOriginal && !projectScoped && !showOriginalPicker && !reselect && (
                  <Button
                    type='button'
                    variant='ghost'
                    className='min-h-11 justify-self-start'
                    onClick={openManual}
                  >
                    {originalCopy('manualInput')}
                  </Button>
                )}
                {!original && !projectScoped && !reselect && (
                  <div
                    hidden={showOriginalPicker || !manualOpen}
                    className='grid min-w-0 gap-3'
                  >
                    <div className='text-sm' tabIndex={-1} ref={manualAction}>
                      {text('scope')}
                    </div>
                    <Button
                      type='button'
                      variant='outline'
                      className='min-h-11 justify-self-start'
                      onClick={() => {
                        if (paste && !readEvidenceSource(manualSource)) {
                          setIssue({
                            message: copy.label('sourceInvalid'),
                            input: true,
                          });
                          return;
                        }
                        setIssue(undefined);
                        setPaste(!paste);
                      }}
                    >
                      {input.label(paste ? 'editFields' : 'pasteJson')}
                    </Button>
                    {paste ? (
                      <Textarea
                        rows={6}
                        aria-label={input.label('pasteJson')}
                        value={manualSource}
                        onChange={(event) => edit(event.target.value)}
                        aria-invalid={issue?.input}
                      />
                    ) : (
                      <OfficeEvidenceInput
                        check={binding.id}
                        source={manualSource}
                        language={language}
                        invalid={issue?.input}
                        onChange={edit}
                      />
                    )}
                    <p className='text-sm text-muted-foreground'>
                      {new Intl.NumberFormat(language).format(
                        manualSource.length,
                      )}{' '}
                      / {new Intl.NumberFormat(language).format(4000)} ·{' '}
                      {text('limit')}
                    </p>
                  </div>
                )}
              </>
            )}
            {stage === 'preview' && (
              <>
                {!original && <p>{text('scope')}</p>}
                {original && (
                  <OfficeOriginalDetails
                    original={original}
                    language={language}
                  />
                )}
                {original && (
                  <OfficeOriginalRecord
                    data-office-cluster='control'
                    original={original}
                    language={language}
                    potential={binding.id === 'demometal-potenzial'}
                    disabled={!!busy}
                    verify={verifyOriginal}
                  />
                )}
                {foreignOffer && (
                  <p role='alert' className='text-sm text-destructive'>
                    {originalCopy('foreignOffer')}
                  </p>
                )}
                {originalIncomplete && (
                  <section
                    data-office-cluster='warning'
                    className='grid min-w-0 gap-2 rounded-lg border p-3'
                  >
                    <h4 className='font-semibold'>{originalCopy('missing')}</h4>
                    <p className='text-sm'>{originalCopy('missingHint')}</p>
                    <ul className='list-disc ps-4 text-sm'>
                      {missingLabels.map((label, index) => (
                        <li key={JSON.stringify(missing[index])}>{label}</li>
                      ))}
                    </ul>
                  </section>
                )}
                {original ? (
                  <ReviewDisclosure
                    data-office-cluster='panel'
                    language={language}
                    busy={!!busy}
                    label={text('previewFields')}
                    verify={() => verifyOriginal(original)}
                    summary={
                      counts.length > 0 ? (
                        <dl className='flex min-w-0 flex-wrap gap-x-4 gap-y-1'>
                          {counts.map(({ key, count }) => (
                            <div
                              key={key}
                              className='flex min-w-0 items-baseline gap-1.5'
                            >
                              <dt className='text-sm text-muted-foreground'>
                                {input.field(key, [binding.id, key])}
                              </dt>
                              <dd className='font-semibold tabular-nums'>
                                {new Intl.NumberFormat(language).format(count)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      ) : null
                    }
                  >
                    {readback}
                  </ReviewDisclosure>
                ) : (
                  readback
                )}
              </>
            )}
            {stage === 'response' && canOpenReply && (
              <div data-office-cluster='warning' className='grid min-w-0 gap-1'>
                <h4 className='font-semibold'>
                  {originalCopy('replyQuestion')}
                </h4>
                <p className='text-sm text-muted-foreground'>
                  {originalCopy('replyNotice')}
                </p>
              </div>
            )}
            {stage === 'result' && current && (
              <>
                {previous && (
                  <Button
                    ref={compareAction}
                    type='button'
                    variant='outline'
                    className='min-h-11 h-auto justify-self-start whitespace-normal'
                    aria-controls={compare ? compareId : undefined}
                    aria-expanded={compare}
                    aria-disabled={!!busy}
                    onClick={() => void toggleComparison()}
                    onKeyDown={closeComparisonOnEscape}
                  >
                    {text(compare ? 'closeCompare' : 'compare')}
                    <ChevronDown
                      aria-hidden='true'
                      className={compare ? 'rotate-180' : ''}
                    />
                  </Button>
                )}
                {compare && previous ? (
                  <div
                    id={compareId}
                    className='grid min-w-0 gap-4'
                    onKeyDown={closeComparisonOnEscape}
                  >
                    {changed.size > 0 && (
                      <p className='text-sm text-muted-foreground'>
                        {text('changed')} · {[...changed].join(', ')}
                      </p>
                    )}
                    <div className='grid min-w-0 gap-4 md:grid-cols-2'>
                      <section
                        aria-labelledby={compareId + '-current'}
                        className='grid min-w-0 content-start gap-2'
                      >
                        <h4
                          id={compareId + '-current'}
                          className='font-semibold'
                        >
                          {text('current')}
                        </h4>
                        {finding(current)}
                      </section>
                      <section
                        aria-labelledby={compareId + '-previous'}
                        className='grid min-w-0 content-start gap-2'
                      >
                        <h4
                          id={compareId + '-previous'}
                          className='font-semibold'
                        >
                          {text('previous')}
                        </h4>
                        {finding(previous)}
                      </section>
                    </div>
                  </div>
                ) : (
                  finding(current)
                )}
              </>
            )}
          </>
        )}
        {!unavailable && !discard && busy && (
          <p role='status'>
            {busy === 'originals' ? originalCopy('loading') : text('busy')}
          </p>
        )}
        {!unavailable && !discard && issue && (
          <p role='alert' tabIndex={-1} className='text-sm text-destructive'>
            {issue.message}
          </p>
        )}
      </div>
      <div className='office-single-actions'>
        {confirmCopy && !unavailable ? (
          <>
            <Button variant='outline' disabled={!!busy} onClick={cancelCopy}>
              {originalCopy('keepOriginal')}
            </Button>
            <Button disabled={!!busy} onClick={() => void supplementOriginal()}>
              {originalCopy('copyConfirm')}
            </Button>
          </>
        ) : discard && !unavailable ? (
          <>
            <Button variant='outline' onClick={close}>
              {text('leave')}
            </Button>
            <Button onClick={() => setDiscard(false)}>{text('keep')}</Button>
          </>
        ) : (
          <>
            {!headerClose && (
              <Button variant='outline' onClick={cancel}>
                {text('close')}
              </Button>
            )}
            {!unavailable && (
              <>
                {stage === 'result' && compare && previous && (
                  <Button
                    type='button'
                    variant='outline'
                    disabled={!!busy}
                    onClick={() => void restorePrevious()}
                  >
                    {text('restore')}
                  </Button>
                )}
                {stage !== 'edit' && stage !== 'response' && (
                  <Button
                    aria-label={original ? originalCopy('back') : undefined}
                    variant='outline'
                    disabled={!!busy}
                    onClick={() =>
                      original ? void backToOriginal() : edit(source)
                    }
                  >
                    <ArrowLeft />
                    {original
                      ? summary && priceReview
                        ? text('sources')
                        : originalCopy('back')
                      : copy.label('edit')}
                  </Button>
                )}
                {canOpenReply && stage === 'result' && (
                  <Button
                    ref={replyAction}
                    aria-label={originalCopy('replyView')}
                    disabled={!!busy}
                    onClick={() => void switchResponse('response')}
                  >
                    {text('reply')}
                  </Button>
                )}
                {stage === 'response' && (
                  <Button
                    disabled={!!busy}
                    onClick={() => void switchResponse('result')}
                  >
                    {originalCopy('backPrice')}
                  </Button>
                )}
                {showOriginalPicker && (
                  <Button variant='outline' onClick={closeOriginalPicker}>
                    <ArrowLeft />
                    {originalCopy(
                      original
                        ? 'keepOriginal'
                        : manualOpen && !reselect
                          ? 'backToInput'
                          : 'backToSearch',
                    )}
                  </Button>
                )}
                {stage === 'edit' && !showOriginalPicker && !preferOriginal && (
                  <Button disabled={!!busy} onClick={preview}>
                    {copy.label('previewAction')}
                  </Button>
                )}
                {stage === 'preview' && originalIncomplete && (
                  <Button
                    disabled={!!busy}
                    ref={copyAction}
                    onClick={() => setConfirmCopy(true)}
                  >
                    {originalCopy('edit')}
                  </Button>
                )}
                {stage === 'preview' &&
                  !originalIncomplete &&
                  !foreignOffer && (
                    <Button disabled={!!busy} onClick={calculate}>
                      {text('evaluate')}
                    </Button>
                  )}
              </>
            )}
          </>
        )}
      </div>
    </OfficeDialog>
  );
}
