import { drawingLookup } from '../../../server/providers/crm/office-steps.js';
import {
  ShieldCheck,
  CirclePause,
  Archive,
  Check,
  ArrowRight,
} from 'lucide-react';
import { useOfficeDialogText } from './office-b-editor.js';
import { useTrialAccess } from './office-trial-access.js';
import { auditorText } from '../../locales/office-auditor.js';
import {
  auditorConfirmation,
  auditorReport,
} from '../../../server/providers/crm/office-auditor-contract.js';
type Proof = (typeof auditorReport)['_output'];
import { Switch } from '#components/ui/switch';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { useSubmission } from '@nocobase/app-client';
import { activationOverlaps } from '../../../server/providers/crm/office-editor-overlap.js';
import { useState, useCallback, useLayoutEffect } from 'react';
import {
  useCrmApi,
  useCrmText,
  useSessionUser,
} from '../../components/crm/api.js';
import type { Version } from './office-draft.js';
import { ActivationSummary } from './office-activation-summary.js';
import { officeActivationText } from '../../locales/office-activation.js';
export function OfficeState(
  props: Omit<Parameters<typeof StateControls>[0], 'scope' | 'actor'>,
) {
  const user = useSessionUser();
  const v = props.version;
  const scope = user
    ? JSON.stringify([
        user.id,
        'officeFlows.state',
        v.definition.profileId,
        v.flowId,
        v.revision,
        v.sequence ?? 0,
        v.active,
        v.archived,
      ])
    : undefined;
  return scope ? (
    <StateControls key={scope} {...props} scope={scope} actor={user?.name} />
  ) : null;
}
function StateControls({
  scope,
  actor,
  version,
  others = [],
  refresh,
  designer = false,
  versionPage = false,
  compact = false,
}: {
  scope: string;
  actor?: string;
  version: Version;
  others?: Version[];
  refresh: () => Promise<unknown>;
  designer?: boolean;
  versionPage?: boolean;
  compact?: boolean;
}) {
  const api = useCrmApi();
  const { text, language } = useCrmText();
  const officeText = auditorText(language);
  const activationText = officeActivationText(language);
  const localize = useOfficeDialogText();
  const structural =
    !drawingLookup(version.definition) &&
    version.definition.steps?.some((step) => step.routes || step.resultRules);
  const review = useSubmission({ scope: scope + '.audit' });
  const [reviewed, setReviewed] = useState<{
    binding: string;
    report: Proof;
  }>();
  const [invalidated, setInvalidated] = useState(false);
  const [accepted, setAccepted] = useState('');
  const generationRef = useTrialAccess(
    version.definition.profileId,
    useCallback(() => {
      setReviewed(undefined);
      setAccepted('');
      setInvalidated(true);
    }, []),
  );
  const submission = useSubmission({ scope });
  const uncertain = submission.pending && !submission.submitting;
  const proofKey = 'office:state-proof:' + scope;
  const [retained, setRetained] = useState<string | undefined>(() => {
    if (!submission.pending) return;
    try {
      return auditorConfirmation.shape.proofId.safeParse(
        sessionStorage.getItem(proofKey),
      ).data;
    } catch {
      return;
    }
  });
  // An ID can only reconstruct an existing operation. The submission controller
  // compares the entire command digest before the callback runs.
  function remember(id?: string) {
    setRetained(id);
    try {
      if (id) sessionStorage.setItem(proofKey, id);
      else sessionStorage.removeItem(proofKey);
    } catch {
      /* The same open form can still retry. */
    }
  }
  const [confirm, setConfirm] = useState<false | 'archive' | 'toggle'>(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const { active, flowId, revision, sequence, definition } = version;
  const overlaps = active ? [] : activationOverlaps(version, others);
  const clashes = confirm === 'toggle' && !active ? overlaps : [];
  // Catalog and grant decisions are still checked transactionally by the server.
  // Local bindings also expire when a relevant loaded publisher changes.
  const writers =
    definition.mapping.length || definition.sourceSettings?.readTables?.length
      ? others
          .filter(
            (v) =>
              v.active &&
              v.flowId !== flowId &&
              v.definition.profileId === definition.profileId &&
              v.definition.goals.includes('O2'),
          )
          .sort((a, b) => a.flowId.localeCompare(b.flowId))
          .map((v) => [
            v.flowId,
            v.revision,
            v.sequence ?? 0,
            v.definition.mapping,
          ])
      : [];
  const binding = JSON.stringify([
    definition,
    version.knowledgeReview,
    version.launchBlocked,
    overlaps,
    writers,
  ]);
  const [latestBinding, setLatestBinding] = useState(binding);
  if (latestBinding !== binding) {
    setLatestBinding(binding);
    setReviewed(undefined);
    setAccepted('');
    setInvalidated(true);
  }
  useLayoutEffect(() => {
    generationRef.current++;
  }, [generationRef, binding]);
  const proof =
    !invalidated &&
    reviewed?.binding === binding &&
    reviewed.report.flowId === flowId &&
    reviewed.report.profileId === definition.profileId &&
    reviewed.report.revision === revision &&
    reviewed.report.sequence === (sequence ?? 0)
      ? reviewed.report
      : undefined;
  const stamp = JSON.stringify([flowId, revision, sequence, clashes]);
  const blocked =
    clashes.length > 0 && (clashes.some((x) => x.same) || accepted !== stamp);
  if (version.archived)
    return (
      <p role='status'>
        Archiviert · Stand öffnen und als neue Fassung speichern.
      </p>
    );
  const action = active ? (versionPage ? 'pause' : 'archive') : 'activate';
  const needsProof = confirm === 'toggle' && !active;
  const proofId = uncertain
    ? invalidated
      ? undefined
      : retained
    : proof?.passed
      ? proof.proofId
      : undefined;
  async function audit() {
    if (busy || !needsProof || blocked) return;
    setBusy(true);
    setReviewed(undefined);
    setError(false);
    try {
      const start = generationRef.current;
      const result = await review.run(
        {
          flowId,
          profileId: definition.profileId,
          revision,
          sequence: sequence ?? 0,
        },
        async (key, signal, snapshot) => {
          const response = await api<{ data: Proof }>(
            'systemSettings/officeFlows/checkRevision',
            'POST',
            snapshot,
            key,
            signal,
          );
          return signal.aborted ? undefined : response.data;
        },
      );
      if (start !== generationRef.current) return;
      if (
        !result ||
        result.flowId !== flowId ||
        result.profileId !== definition.profileId ||
        result.revision !== revision ||
        result.sequence !== (sequence ?? 0)
      )
        throw Error('Stale review');
      setReviewed({ binding, report: auditorReport.parse(result) });
      setInvalidated(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (busy || !confirm || blocked || (needsProof && !proofId)) return;
    setBusy(true);
    setError(false);
    try {
      const done = await submission.run(
        {
          flowId,
          revision,
          sequence: sequence ?? 0,
          profileId: definition.profileId,
          state:
            confirm === 'archive' ? 'archived' : active ? 'paused' : 'active',
          confirm: true,
          ...(needsProof && proofId ? { proofId } : {}),
          ...(clashes.length ? { acknowledged: clashes.map((x) => x.id) } : {}),
        },
        async (key, signal, snapshot, recovering) => {
          if (uncertain && !recovering)
            throw Error('Missing original operation');
          remember(snapshot.proofId);
          const { data } = await api<{
            data: { state: string; revision: number; sequence: number };
          }>('systemSettings/officeFlows/state', 'POST', snapshot, key, signal);
          if (
            signal.aborted ||
            data?.state !== snapshot.state ||
            data.revision !== snapshot.revision ||
            data.sequence !== snapshot.sequence + 1
          )
            throw Error('Unconfirmed state change');
          remember();
          return true;
        },
      );
      if (!done) return;
      setConfirm(false);
      await refresh();
    } catch {
      setError(true);
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div data-flow-state={flowId} data-compact={compact || undefined}>
      {structural && !active && (
        <p role='status'>
          {localize(
            'Pfadprüfung verfügbar. Freigabe zur Ausführung steht aus.',
            'Route check available. Execution approval pending.',
          )}
        </p>
      )}
      {version.knowledgeReview && (
        <p role='status'>
          PDF-Wissen gesperrt oder geändert. Freigabe prüfen und neue Fassung
          speichern.
        </p>
      )}
      {compact ? (
        <label className='inline-flex items-center gap-3 text-sm font-medium'>
          <Switch
            checked={!!active}
            disabled={
              busy || (!active && (!!version.knowledgeReview || !!structural))
            }
            aria-label={
              definition.name + ' · ' + localize('Testbetrieb', 'Test mode')
            }
            onCheckedChange={() => {
              setError(false);
              if (!uncertain) {
                setReviewed(undefined);
                setInvalidated(false);
              }
              setAccepted('');
              setConfirm('toggle');
            }}
          />
          {active
            ? localize('Test pausieren', 'Pause test')
            : localize('Für Test aktivieren', 'Enable for tests')}
        </label>
      ) : (
        <Button
          variant='ghost'
          data-office-action=''
          type='button'
          disabled={
            busy || (!active && (version.knowledgeReview || structural))
          }
          data-r9-control={(designer ? 'Dev12.' : 'F7.') + action}
          data-f7={action}
          data-control-id={active ? 'disable' : 'activate'}
          data-dev={designer ? action : undefined}
          onClick={() => {
            setError(false);
            if (!uncertain) {
              setReviewed(undefined);
              setInvalidated(false);
            }
            setAccepted('');
            setConfirm('toggle');
          }}
        >
          {active
            ? versionPage
              ? 'Pausieren'
              : 'Aussetzen'
            : 'Für Test aktivieren'}
        </Button>
      )}
      {versionPage && !compact && (
        <Button
          variant='ghost'
          data-office-action=''
          type='button'
          disabled={busy}
          data-control-id='archiveFlow'
          onClick={() => setConfirm('archive')}
        >
          Archivieren
        </Button>
      )}
      {confirm && (
        <div
          className='r-advice state-review'
          role='group'
          aria-label={localize('Testbetrieb ändern', 'Change test mode')}
          data-cleared={!!proofId}
        >
          <div className='state-review-head'>
            <span aria-hidden='true'>
              {confirm === 'archive' ? (
                <Archive />
              ) : active ? (
                <CirclePause />
              ) : (
                <ShieldCheck />
              )}
            </span>
            <div>
              <strong>
                {confirm === 'archive'
                  ? localize('Fassung archivieren?', 'Archive revision?')
                  : active
                    ? localize('Testbetrieb pausieren?', 'Pause test mode?')
                    : proofId
                      ? localize(
                          'Für manuelle Tests aktivieren?',
                          'Enable for manual tests?',
                        )
                      : localize(
                          'Testbetrieb vorbereiten',
                          'Prepare test mode',
                        )}
              </strong>
              <p>
                {definition.profileName} · {definition.name} · V{revision}
              </p>
            </div>
          </div>
          {needsProof && (
            <div className='state-route'>
              <span data-current={!proofId}>
                {proofId ? <Check aria-hidden='true' /> : '1 · '}
                {localize('Prüfen', 'Review')}
              </span>
              <ArrowRight aria-hidden='true' />
              <span data-current={!!proofId}>
                2 · {localize('Bestätigen', 'Confirm')}
              </span>
            </div>
          )}
          {confirm === 'archive' ? (
            <p>
              {localize(
                'Diese Fassung wird archiviert. Neue Teststarts enden.',
                'This revision will be archived. New tests will stop.',
              )}
            </p>
          ) : active ? (
            <p>
              {localize(
                'Neue Teststarts pausieren. Die gespeicherte Fassung bleibt erhalten.',
                'Pause new tests and keep the saved revision.',
              )}
            </p>
          ) : (
            <p>
              {localize(
                'Nur manuell gestartete Tests. Keine Postfachüberwachung und kein Versand.',
                'Manual tests only. No mailbox monitoring or sending.',
              )}
            </p>
          )}
          {needsProof && (
            <ActivationSummary
              data-office-cluster='panel'
              actor={actor}
              version={version}
              language={language}
            />
          )}
          {needsProof && invalidated && (
            <p role='status'>{activationText('stale')}</p>
          )}
          {!!clashes.length && (
            <div>
              {clashes.map((x) => (
                <p key={x.id}>
                  {x.source} · {x.name} · {x.target}
                </p>
              ))}
              {clashes.some((x) => x.same) ? (
                <p role='alert'>
                  Gleiches Ziel. Ablage vor der Aktivierung ändern.
                </p>
              ) : (
                <label>
                  <Checkbox
                    checked={accepted === stamp}
                    onCheckedChange={(checkedNow) =>
                      setAccepted(checkedNow ? stamp : '')
                    }
                  />
                  Weitere Ablagen bestätigen
                </label>
              )}
            </div>
          )}
          {needsProof && uncertain && proofId && (
            <p role='status'>{officeText('retryActivation')}</p>
          )}
          {needsProof && (
            <>
              {proof && (
                <div
                  className='state-proof'
                  data-passed={proof.passed}
                  role='status'
                >
                  <strong>
                    {officeText(proof.passed ? 'passed' : 'failed')}
                  </strong>
                  <p>{officeText(proof.coverage.scope)}</p>
                  <p>{officeText(proof.coverage.modelBinding)}</p>
                  {proof.references?.map((ref) => (
                    <p key={[ref.flowId, ref.kind, ref.index].join('.')}>
                      {ref.flowId !== proof.flowId &&
                        officeText('upstream') + ' · '}
                      {officeText(ref.kind)} {ref.index + 1} ·{' '}
                      {ref.status === 'unavailable'
                        ? officeText('unavailableReference')
                        : ref.label}
                      {ref.status === 'typeChanged' &&
                        ' · ' + officeText('typeChanged')}
                    </p>
                  ))}
                  {proof.cases
                    .filter((c) => c.passed === false)
                    .map((c) => (
                      <p key={c.id}>{officeText(c.id)}</p>
                    ))}
                </div>
              )}
            </>
          )}
          <div className='state-actions'>
            {needsProof && !proofId && !uncertain && (
              <Button
                data-review-revision=''
                type='button'
                variant='outline'
                disabled={busy || blocked}
                onClick={() => void audit()}
              >
                <ShieldCheck aria-hidden='true' />
                {busy
                  ? localize('Prüfung läuft …', 'Checking…')
                  : officeText('check')}
              </Button>
            )}
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
              Abbrechen
            </Button>
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              className='r-violet'
              hidden={compact && needsProof && !proofId}
              data-confirm-state=''
              data-control-id={
                confirm === 'archive'
                  ? 'confirmArchive'
                  : active
                    ? 'deactivate'
                    : 'approve'
              }
              disabled={busy || blocked || (needsProof && !proofId)}
              onClick={() => void apply()}
            >
              {confirm === 'archive'
                ? 'Archivierung bestätigen'
                : active
                  ? 'Aussetzen bestätigen'
                  : 'Aktivierung bestätigen'}
            </Button>
          </div>
        </div>
      )}
      {uncertain ? (
        <p role='alert'>{text('flowSaveUnknown')}</p>
      ) : (
        error && (
          <p role='alert'>
            Status nicht bestätigt. Lade die aktuelle Fassung und prüfe Ziele,
            Feldrechte und offene Rückfragen.
          </p>
        )
      )}
    </div>
  );
}
