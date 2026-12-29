import {
  previewRules,
  type ProfileRule,
} from '../../../server/providers/crm/office-profile-rules.js';
import {
  OfficeConversation,
  type OfficeDeskNavigation,
  type OfficeDraftReview,
  type OfficeBlueprint,
} from './office-b-conversation.js';
import {
  useOfficeEditorMode,
  useOfficeDialogText,
  allowsCountrySelection,
} from './office-b-editor.js';
import { Scene } from '../profile-preview/EditorScene.js';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ListFilter,
  Bot,
  PenLine,
  Globe2,
  Info,
  Sparkles,
  MapPin,
  ChevronRight,
} from 'lucide-react';
import { z } from 'zod';
import { Button } from '#components/ui/button';
import type { Version } from './office-draft.js';
import { useCrmApi } from '../../components/crm/api.js';
import {
  officeBinding,
  type officeAnswer,
} from '../../../server/providers/crm/office-b-contract.js';
import { useTrialAccess } from './office-trial-access.js';
import { FilterReview } from './office-filter-review.js';

import {
  OfficeDirectOption,
  OfficeQuestionFrame,
} from './office-b-question.js';

export function OfficeEditorMode({
  workspace,
  automatic,
  show,
}: Pick<ReturnType<typeof useOfficeEditorMode>, 'automatic' | 'show'> & {
  workspace?: boolean;
}) {
  const officeText = useOfficeDialogText();
  return (
    <div
      role='group'
      aria-label={officeText('Erstellen und bearbeiten', 'Create and edit')}
      className='guide-modes'
    >
      <Button
        type='button'
        variant={automatic ? 'outline' : 'secondary'}
        aria-pressed={!automatic}
        onClick={() => show(false)}
      >
        <PenLine aria-hidden='true' /> {officeText('Manuell', 'Manual')}
      </Button>
      <Button
        type='button'
        variant={automatic ? 'secondary' : 'outline'}
        aria-pressed={automatic}
        onClick={() => show(true)}
      >
        <Bot aria-hidden='true' />{' '}
        {workspace
          ? officeText('Mit Agent gestalten', 'Design with agent')
          : officeText('Automatik', 'Automatic')}
      </Button>
    </div>
  );
}

const reference = z.string().min(1).max(256);
const questionData = z
  .object({
    id: reference,
    revision: z.number().int().nonnegative(),
    prompt: z.string().min(1).max(1000),
    options: z
      .array(z.object({ id: reference, label: z.string().min(1).max(256) }))
      .min(1)
      .max(100),
  })
  .refine(
    ({ options }) =>
      new Set(options.map(({ id }) => id)).size === options.length,
  );

type Question = z.infer<typeof questionData>;
type Answer = z.infer<typeof officeAnswer>;

const countryResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('question'), question: questionData }),
  z.object({ status: z.literal('conflict'), question: questionData }),
  z.object({ status: z.literal('invalid') }),
  z.object({
    status: z.literal('proposal'),
    proposal: z.object({
      binding: officeBinding,
      scope: z.tuple([reference]),
      changes: z.tuple([
        z.strictObject({
          fieldId: reference,
          values: z.tuple([z.literal('DE'), z.literal('AT')]),
          missing: z.literal('exclude'),
        }),
      ]),
    }),
  }),
]);

export function OfficeChoiceQuestion({
  question,
  busy,
  choose,
}: {
  question: Question;
  busy: boolean;
  choose: (option: Question['options'][number]) => void;
}) {
  const officeText = useOfficeDialogText();
  return (
    <OfficeQuestionFrame
      key={JSON.stringify([question.id, question.revision])}
      prompt={question.prompt}
      description={officeText(
        'Eine Auswahl antwortet sofort. Der Filter wird zunächst als Vorschlag angezeigt.',
        'Choosing an option answers immediately. The filter appears as a proposal first.',
      )}
      busy={busy}
    >
      <div className='grid min-w-0 gap-2'>
        {question.options.map((option) => (
          <OfficeDirectOption
            key={option.id}
            label={option.label}
            disabled={busy}
            choose={() => choose(option)}
          />
        ))}
      </div>
    </OfficeQuestionFrame>
  );
}

export function OfficeDraftDifference({
  field,
  before,
  after,
  beforeLabel,
  afterLabel,
}: {
  field: string;
  before: string;
  after: string;
  beforeLabel?: string;
  afterLabel?: string;
}) {
  const officeText = useOfficeDialogText();
  return (
    <div className='guide-difference'>
      <dt className='font-medium'>{field}</dt>
      <dd>
        <small>{beforeLabel ?? officeText('Bisher', 'Before')}</small>
        <strong>{before || '—'}</strong>
      </dd>
      <dd aria-hidden='true'>
        <ArrowRight />
      </dd>
      <dd>
        <small>{afterLabel ?? officeText('Vorschlag', 'Proposed')}</small>
        <strong>{after || '—'}</strong>
      </dd>
    </div>
  );
}

type Selection = { answer: Answer; label: string };
export function OfficeCountryDialog({
  direct = false,
  navigation,
  blueprint,
  checkDraft,
  version,
  owner,
  dirty,
  latestRevision,
  goals,
  apply,
  focusStage,
  details,
  rules,
  manual,
  locked,
  reopen,
  refresh,
}: {
  direct?: boolean;
  navigation?: OfficeDeskNavigation;
  blueprint?: OfficeBlueprint;
  checkDraft?: OfficeDraftReview;
  version: Version;
  owner?: string;
  dirty: boolean;
  latestRevision?: number;
  goals: string[];
  apply: (d: Version['definition']) => void;
  manual: (stage: number, target?: 'rules') => void;
  rules?: ProfileRule[];
  focusStage: (i: number) => void;
  details: (i: number) => void;
  locked: boolean;
  reopen?: () => void;
  refresh: () => void;
}) {
  const officeText = useOfficeDialogText();
  const api = useCrmApi();
  const pending = useRef<AbortController | null>(null);
  const [question, setQuestion] = useState<Question>();
  const [selection, setSelection] = useState<Selection>();
  const [proposal, setProposal] = useState<{
    fieldId: string;
    label: string;
  }>();
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [walk, setWalk] = useState<string[]>();
  const usedNavigation = useRef<number | undefined>(undefined);
  const consumeNavigation = useCallback((request: number) => {
    if (usedNavigation.current === request) return false;
    usedNavigation.current = request;
    return true;
  }, []);
  const [conversation, setConversation] = useState(direct);
  const [custom, setCustom] = useState(false);
  const [saved, setSaved] = useState<number>();
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<'conflict' | 'invalid' | 'unknown'>();
  const reset = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setQuestion(undefined);
    setSelection(undefined);
    setProposal(undefined);
    setConversation(false);
    setWalk(undefined);
    setCustom(false);
    setSaved(undefined);
    setReview(false);
    setNotice(undefined);
  }, []);
  const profileId = version.definition.profileId;
  useTrialAccess(profileId, reset);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  const active = version.revision > 0 && !version.archived && !!owner;
  const stale =
    latestRevision !== undefined && latestRevision > version.revision;
  const eligible = active && !dirty && !stale;
  const currentEligible = useRef(eligible);
  useLayoutEffect(() => {
    currentEligible.current = eligible;
  }, [eligible]);

  async function send(confirmed?: Selection) {
    if (!currentEligible.current || pending.current || review) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = countryResult.parse(
        (
          await api<{ data: unknown }>(
            'systemSettings/officeFlows/proposal/country',
            'POST',
            {
              flowId: version.flowId,
              profileId,
              revision: version.revision,
              ...(confirmed && { answer: confirmed.answer }),
            },
            undefined,
            controller.signal,
          )
        ).data,
      );
      controller.signal.throwIfAborted();
      if (!currentEligible.current) return;
      if (result.status === 'conflict' || result.status === 'question') {
        const current = result.question.revision === version.revision;
        setQuestion(current ? result.question : undefined);
        setSelection(undefined);
        if (result.status === 'conflict' || !current) {
          setNotice('conflict');
          refresh();
        }
      } else if (result.status === 'invalid') {
        setQuestion(undefined);
        setSelection(undefined);
        setNotice('invalid');
      } else {
        const {
          binding,
          scope,
          changes: [change],
        } = result.proposal;
        if (
          binding.definitionId !== version.flowId ||
          binding.profileId !== profileId ||
          binding.kind !== version.definition.kind ||
          binding.actorId !== owner ||
          binding.revision !== version.revision ||
          scope[0] !== change.fieldId ||
          (confirmed && confirmed.answer.fieldId !== change.fieldId)
        ) {
          setQuestion(undefined);
          setSelection(undefined);
          setNotice('invalid');
          return;
        }
        setQuestion(undefined);
        setProposal({
          fieldId: change.fieldId,
          label:
            confirmed?.label ??
            (change.fieldId === 'company.country'
              ? officeText('Firmenland', 'Company country')
              : change.fieldId),
        });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const status = (error as { status?: number }).status;
        if (
          status === 409 ||
          status === 403 ||
          status === 404 ||
          error instanceof z.ZodError
        ) {
          setQuestion(undefined);
          setSelection(undefined);
          setNotice(status === 409 ? 'conflict' : 'invalid');
          if (status === 409) refresh();
        } else setNotice('unknown');
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  const source = version.definition.sourceSettings;
  const supported =
    proposal?.fieldId === 'company.country' &&
    !!source &&
    ['manual', 'dialog'].includes(version.definition.start);
  const showProposal = eligible && proposal;
  const selectable =
    allowsCountrySelection(version.definition) &&
    (!source?.companyCountries || source.companyCountries.length > 1);
  const preset =
    selectable &&
    (!source?.companyCountries ||
      (source.companyCountries.length > 2 &&
        ['DE', 'AT'].every((code) => source.companyCountries?.includes(code))));
  const state = officeText(
    stale
      ? 'Eine neuere Revision ist verfügbar. Öffne sie im Versionsverlauf.'
      : dirty
        ? 'In der manuellen Ansicht sind ungesicherte Änderungen. Speichere den Entwurf vor einer neuen Länderprüfung.'
        : 'Der Länderfilter benötigt einen gespeicherten Entwurf.',
    stale
      ? 'A newer revision is available. Open it from version history.'
      : dirty
        ? 'The manual form has unsaved changes. Save the draft before starting a country review.'
        : 'The country filter requires a saved draft.',
  );
  const available = !!owner && !stale && !version.archived && !locked;
  if (conversation && locked && direct)
    return (
      <p role='status' className='guide-main guide-note'>
        {officeText('Entwurfsstand wird abgeglichen.', 'Checking draft state.')}
      </p>
    );
  if (conversation && available)
    return (
      <OfficeConversation
        key={JSON.stringify([
          version.flowId,
          version.revision,
          version.definition,
        ])}
        version={version}
        desk={
          direct
            ? { dirty, checkDraft, blueprint, navigation, consumeNavigation }
            : undefined
        }
        goals={goals}
        country={
          eligible && preset
            ? () => {
                setConversation(false);
                void send();
              }
            : undefined
        }
        details={details}
        resume={walk}
        remember={setWalk}
        advance={(paths, next) => {
          setWalk(paths);
          apply(next);
        }}
        manual={manual}
        showRules={
          !!version.definition.ruleIds?.length ||
          !!previewRules(rules ?? [], null, day, true).length
        }
        focusStage={focusStage}
        apply={(next) => {
          reset();
          if (direct) setConversation(true);
          apply(next);
        }}
        refresh={refresh}
        close={() => {
          reset();
          if (direct) setConversation(true);
        }}
      />
    );
  return (
    <div className='guide-main'>
      {(!question || !eligible) && (
        <div className='guide-hero'>
          <span className='desk-art'>
            <Scene
              n={
                version.definition.kind === 'automation'
                  ? 0
                  : version.definition.kind === 'workflow'
                    ? 1
                    : 2
              }
            />
          </span>
          <div className='guide-kicker'>
            <Sparkles aria-hidden='true' />
            {officeText('Entwurf', 'Draft')} · {version.definition.profileName} · V
            {version.revision}
          </div>
          <h2>
            {saved
              ? officeText('Neue Version gespeichert', 'New version saved')
              : custom
                ? officeText(
                    'Welche Länder möchtest du einbeziehen?',
                    'Which countries should be included?',
                  )
                : showProposal
                  ? review
                    ? officeText('Filter prüfen', 'Check filter')
                    : officeText(
                        'Welche Firmen bleiben im Ablauf?',
                        'Which companies stay in the flow?',
                      )
                  : officeText(
                      'Was möchtest du ändern?',
                      'What would you like to change?',
                    )}
          </h2>
        </div>
      )}
      <div className='guide-body'>
        {saved && (
          <p role='status'>
            {officeText('Gespeichert als Entwurf', 'Saved as draft')} · V{saved} ·{' '}
            {officeText('Keine Aktivierung', 'Not activated')}
          </p>
        )}
        {available &&
          !saved &&
          !question &&
          !proposal &&
          !custom &&
          !notice &&
          !busy && (
            <>
              <Button
                type='button'
                variant='ghost'
                className='guide-command'
                onClick={() => {
                  setDay(new Date().toISOString().slice(0, 10));
                  setConversation(true);
                }}
              >
                <Sparkles />
                <span>
                  {officeText(
                    'Mit dem Entwickleragenten bearbeiten',
                    'Edit with the developer agent',
                  )}
                  <small>
                    {officeText(
                      'Auftrag, Quelle oder einzelne Schritte anpassen',
                      'Adjust the task, source or individual steps',
                    )}
                  </small>
                </span>
                <ChevronRight />
              </Button>
              {dirty && !checkDraft?.checked && (
                <p role='status' className='guide-note'>
                  <Info />
                  {officeText(
                    'Der Entwurf enthält ungesicherte Änderungen. Prüfe sie vor dem Speichern.',
                    'The draft contains unsaved changes. Review them before saving.',
                  )}
                </p>
              )}
              {checkDraft && !stale && (
                <>
                  {checkDraft.failed && (
                    <p role='alert'>
                      {officeText(
                        'Aktion fehlgeschlagen. Der Entwurf bleibt erhalten.',
                        'Action failed. Draft retained.',
                      )}
                    </p>
                  )}
                  {checkDraft.checked && (
                    <p role='status'>
                      {checkDraft.findings
                        ? officeText(
                            'Offene Befunde im Formular prüfen.',
                            'Review findings in the form.',
                          )
                        : officeText(
                            'Feldprüfung ohne Befund. Der Entwurf bleibt inaktiv.',
                            'Field checks passed. The draft stays inactive.',
                          )}
                    </p>
                  )}
                  {!checkDraft.checked ? (
                    <Button
                      type='button'
                      disabled={locked}
                      onClick={checkDraft.audit}
                    >
                      {officeText('Entwurf hier prüfen', 'Check draft here')}
                    </Button>
                  ) : (
                    !checkDraft.findings && (
                      <Button
                        type='button'
                        disabled={locked}
                        onClick={checkDraft.save}
                      >
                        {officeText('Geprüften Entwurf speichern', 'Save checked draft')}
                      </Button>
                    )
                  )}
                </>
              )}
              {dirty && (
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => manual(3)}
                >
                  {officeText('Zur Prüfung im Formular', 'Review in form')}
                  <ChevronRight />
                </Button>
              )}
            </>
          )}
        {!available && !saved && <p role='status'>{state}</p>}
        {stale && !dirty && reopen && (
          <Button type='button' variant='outline' onClick={reopen}>
            {officeText('Neuere Fassung öffnen', 'Open newer revision')}
          </Button>
        )}
        {eligible &&
          !saved &&
          preset &&
          !custom &&
          !question &&
          !proposal &&
          notice !== 'unknown' && (
            <Button
              type='button'
              variant='ghost'
              className='guide-command'
              disabled={busy}
              aria-label={officeText(
                'Länderfilter vorschlagen: Deutschland und Österreich',
                'Suggest country filter: Germany and Austria',
              )}
              onClick={() => void send()}
            >
              <Globe2 aria-hidden='true' />
              <span>
                {officeText('Deutschland und Österreich', 'Germany and Austria')}
                <small>
                  {officeText(
                    'Nur Firmen aus diesen beiden Ländern einbeziehen',
                    'Include only companies from these two countries',
                  )}
                </small>
              </span>
              <ChevronRight aria-hidden='true' />
            </Button>
          )}
        {eligible &&
          selectable &&
          !saved &&
          !custom &&
          !proposal &&
          !question &&
          !notice && (
            <Button
              type='button'
              className='guide-command'
              variant='ghost'
              disabled={busy}
              onClick={() => setCustom(true)}
            >
              <ListFilter aria-hidden='true' />
              <span>
                {officeText('Länder selbst auswählen', 'Choose countries')}
                <small>
                  {officeText(
                    'Einzelne Länder suchen und kombinieren',
                    'Find and combine individual countries',
                  )}
                </small>
              </span>
              <ChevronRight aria-hidden='true' />
            </Button>
          )}
        {eligible && question && (
          <OfficeChoiceQuestion
            question={question}
            busy={busy || notice === 'unknown'}
            choose={(option) => {
              if (pending.current) return;
              const chosen = {
                answer: {
                  questionId: question.id,
                  revision: question.revision,
                  fieldId: option.id,
                },
                label: option.label,
              };
              setSelection(chosen);
              void send(chosen);
            }}
          />
        )}
        {eligible && (notice || busy) && (
          <p role={notice ? 'alert' : 'status'}>
            {busy
              ? officeText(
                  'Entscheidung wird verarbeitet …',
                  'Processing the decision …',
                )
              : notice === 'conflict'
                ? officeText(
                    'Die Auswahl gehört zu einer veralteten Fassung. Wähle im aktuellen Stand erneut.',
                    'The selection refers to an older version. Choose again in the current version.',
                  )
                : notice === 'invalid'
                  ? officeText(
                      'Die Auswahl oder der Zugriff konnte nicht geprüft werden.',
                      'The selection or access could not be verified.',
                    )
                  : officeText(
                      'Die Rückmeldung fehlt. Deine Eingabe ist erhalten.',
                      'The response is unavailable. Your input is retained.',
                    )}
          </p>
        )}
        {eligible && notice === 'unknown' && (
          <Button
            type='button'
            variant='outline'
            onClick={() => void send(selection)}
          >
            {officeText('Anfrage erneut prüfen', 'Check request again')}
          </Button>
        )}
        {showProposal && (
          <>
            {selection && (
              <p role='status'>
                {officeText('Antwort', 'Answer')} · {selection.label} · V
                {selection.answer.revision}
              </p>
            )}
            {!review && (
              <>
                <dl className='guide-country'>
                  <div className='guide-difference'>
                    <dt>
                      <MapPin aria-hidden='true' />
                      {showProposal.label}
                    </dt>
                    <dd>
                      <small>{officeText('Bisher', 'Before')}</small>
                      <strong>
                        <Globe2 aria-hidden='true' />
                        {source?.companyCountries?.join(', ') ||
                          officeText('Alle Länder', 'All countries')}
                      </strong>
                    </dd>
                    <dd aria-hidden='true'>
                      <ArrowRight />
                    </dd>
                    <dd>
                      <small>{officeText('Vorschlag', 'Proposal')}</small>
                      <strong>
                        <span>{officeText('Deutschland', 'Germany')}</span>
                        <span>{officeText('Österreich', 'Austria')}</span>
                      </strong>
                    </dd>
                  </div>
                </dl>
                <p className='guide-note'>
                  <Info aria-hidden='true' />
                  {officeText(
                    'Firmen ohne Länderangabe oder mit einem anderen Land werden ausgeschlossen.',
                    'Companies with no country or another country are excluded.',
                  )}
                </p>
              </>
            )}
            {!supported && (
              <p role='status'>
                {officeText(
                  'Für dieses Feld ist hier keine Übernahme verfügbar.',
                  'This editor cannot apply the selected field here.',
                )}
              </p>
            )}
            {supported && !review && (
              <Button
                type='button'
                className='desk-primary'
                onClick={() => setReview(true)}
              >
                {officeText('Länderfilter prüfen', 'Review country filter')}{' '}
                <ArrowRight aria-hidden='true' />
              </Button>
            )}
          </>
        )}
        {eligible && (question || proposal || busy || notice) && !review && (
          <Button type='button' variant='ghost' onClick={reset}>
            {officeText('Vorschlag verwerfen', 'Discard proposal')}
          </Button>
        )}
        {eligible &&
          !saved &&
          ((showProposal && review) || custom) &&
          owner && (
            <FilterReview
              version={version}
              owner={owner}
              refresh={refresh}
              onSaved={setSaved}
              initialCountrySelection={custom ? [] : ['DE', 'AT']}
              close={() => {
                reset();
                if (direct) setConversation(true);
              }}
            />
          )}
      </div>
    </div>
  );
}
