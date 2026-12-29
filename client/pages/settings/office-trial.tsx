import { drawingLookup } from '../../../server/providers/crm/office-steps.js';
import { OfficeRouteTrial } from './office-route-trial.js';
import { AppliedRules, type RuleContext } from './office-flow-rules.js';
import { scheduleSample } from '../../../server/providers/crm/office-schedule.js';
import {
  triggerFacts,
  triggerSchedule,
  syntheticTriggerFacts,
} from '../../../server/providers/crm/office-trigger.js';
import { triggerText } from '../../locales/office-trigger.js';
import { officeOfferText } from '../../locales/office-offer.js';
import { offerEuros, parseOfferCents } from './office-offer-form.js';
import type { OfferFacts } from '../../../server/providers/crm/office-offer.js';
import { TriggerTrial, TriggerTrialCheck } from './office-trigger-trial.js';
import {
  ActionPreviewDetails,
  ActionPreviewFields,
} from './office-preview-action.js';
import {
  actionPreviewInput,
  type ActionPreviewInput,
  type ActionPreviewResult,
} from '../../../server/providers/crm/office-preview-action-schema.js';
import type { TriggerSource } from './office-trigger-settings.js';
import { sampleTimes } from '../../../server/providers/crm/office-file-rule.js';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Button } from '#components/ui/button';
import { Textarea } from '#components/ui/textarea';
import { Input } from '#components/ui/input';
import { Checkbox } from '#components/ui/checkbox';
import { ValidatedInput } from '#components/office/validated-input';
import { OfficeDate, OfficeTime } from '#components/office/office-date';
import { useTrialAccess } from './office-trial-access.js';
import { TimeChoices } from './office-calendar.js';
import { EvidenceReview } from './office-beleg-review.js';
import { OfficeCalendarTarget } from './office-calendar-target.js';
import { TrialHistory } from './office-trial-history.js';
import { DocumentProbe } from './office-document.js';
import { demoInbox, writeDemoResult, type Inbox } from './office-demo.js';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createUuid, useSubmission } from '@nocobase/app-client';
import {
  ClipboardCheck,
  FileInput,
  FlaskConical,
  History,
  ListFilter,
  Play,
  Sparkles,
} from 'lucide-react';
import { officeHover, useOfficeDialogText } from './office-b-editor.js';
import { TrialSection } from './office-trial-detail.js';
import './office-trial-detail.css';
import { useCrmApi, useCrmText } from '../../components/crm/api.js';
import type { Version } from './office-draft.js';

export interface Report {
  actionPreview?: ActionPreviewResult;
  triggerCheck?: { dueAt?: string; instant?: string; owner?: string };
  ruleContext?: RuleContext;
  status: 'completed' | 'ignored' | 'blocked';
  at: string;
  reason: string;
  outputs: { goal: string; channel: string; text: string }[];
}

type OfferTrialDraft = {
  amount: string;
  date: string;
  observedDay: string;
  reply: 'none' | OfferFacts['replies'][number]['kind'];
};

type TrialProps = {
  version: Version;
  expanded?: boolean;
  launch?: { source: string; mailDirection: 'in' | 'out'; attachment: boolean };
};
export function OfficeTrial(props: TrialProps) {
  const { flowId, revision, sequence, definition } = props.version;
  const scope = [definition.profileId, flowId, revision, sequence];
  if (
    !drawingLookup(definition) &&
    definition.steps?.some((step) => step.routes || step.resultRules)
  )
    return (
      <div className='trial-route-detail' onPointerMove={officeHover}>
        <OfficeRouteTrial
          key={JSON.stringify([...scope, definition.steps])}
          {...props}
        />
      </div>
    );
  return (
    <TrialForm
      key={JSON.stringify([
        ...scope,
        props.version.active,
        props.version.launchBlocked,
        props.version.knowledgeReview,
        props.launch?.source,
        props.launch?.mailDirection,
        props.launch?.attachment,
      ])}
      {...props}
    />
  );
}

function TrialForm({ version, expanded, launch }: TrialProps) {
  const { flowId, revision, definition: d } = version;
  const api = useCrmApi();
  const { text, language } = useCrmText();
  const officeText = useOfficeDialogText();
  const details = triggerText(language);
  const offerText = officeOfferText(language);
  const settings: TriggerSource | undefined = d.sourceSettings;
  const configuration =
    settings?.trigger?.event === d.event ? settings.trigger : undefined;
  const schedule = useMemo(() => {
    if (configuration?.event === 'Zeitplan' && settings)
      return triggerSchedule(configuration, settings);
    return d.event === 'Zeitplan' ? d.recipe?.values : undefined;
  }, [configuration, settings, d.event, d.recipe]);
  const appointment = useMemo(
    () => schedule && scheduleSample(schedule),
    [schedule],
  );
  const [provenance, setProvenance] = useState(() =>
    syntheticTriggerFacts(
      configuration,
      appointment?.instant,
      launch?.mailDirection,
    ),
  );
  const [eventFacts, setEventFacts] = useState({
    localDay: appointment?.day,
    fileSource: d.sourceSettings?.fileSource ?? '',
    ...sampleTimes,
    sender:
      typeof d.recipe?.values.from === 'string' ? d.recipe.values.from : '',
    attachment:
      configuration?.event === 'Datei' ||
      (!!launch?.attachment &&
        (!configuration || configuration.event.startsWith('E-Mail'))),
    fileName: String(
      d.recipe?.values.fileName ??
        (configuration?.event === 'Datei' ? 'Test.pdf' : ''),
    ),
    customer: String(d.recipe?.values.sampleCustomer ?? 'Nordhandel'),
    before:
      configuration?.event === 'CRM-Änderung' ? (settings?.before ?? '') : '',
    after:
      configuration?.event === 'CRM-Änderung' ? (settings?.after ?? '') : '',
    weekday: appointment ? new Date(appointment.day).getUTCDay() || 7 : 1,
    time: appointment?.time ?? d.sourceSettings?.time ?? '09:00',
  });
  const [facts, setFacts] = useState({
    matches: 1,
    elapsed: 0,
    signal: 'Keines',
  });
  const [trigger, setTrigger] = useState(d.event || d.start);
  const offerMinimum = settings?.offerMinimumCents;
  const offerMode = offerMinimum !== undefined && d.event === 'Antwort fehlt';
  const offerTrial = offerMode && trigger === d.event;
  const [offer, setOffer] = useState<OfferTrialDraft>(() => {
    const date = '2026-03-20';
    const days = settings?.wait;
    const sampleWait =
      days !== undefined && Number.isInteger(days) && days >= 1 && days <= 3650
        ? days
        : 3;
    const observedDay = new Date(Date.parse(date) + sampleWait * 86400000)
      .toISOString()
      .slice(0, 10);
    return {
      date,
      observedDay,
      amount:
        offerMinimum === undefined ? '' : offerEuros(offerMinimum, language),
      reply: 'none',
    };
  });
  const amountCents = offerTrial ? parseOfferCents(offer.amount) : undefined;
  const invalidOfferDate =
    offerTrial &&
    (!offer.date || !offer.observedDay || offer.observedDay < offer.date);
  const invalidOffer =
    offerTrial && (amountCents === undefined || invalidOfferDate);
  const configuredTrial = !!configuration && trigger === d.event;
  const checkedFacts = configuredTrial
    ? triggerFacts.safeParse(provenance)
    : undefined;
  const [action, setAction] = useState<ActionPreviewInput>();
  const checkedAction =
    configuredTrial && action
      ? actionPreviewInput.safeParse(action)
      : undefined;
  const showStepFacts =
    d.steps || !(configuredTrial && configuration.event === 'Antwort fehlt');
  const [source, setSource] = useState(launch?.source ?? '');
  const trialSource = offerMode ? offerText('sampleTitle') : source;
  const showTrialConditions =
    !offerMode &&
    (d.steps ||
      settings ||
      schedule ||
      (d.recipe?.groups &&
        d.kind !== 'chat' &&
        d.recipe.values.startKind === 'E-Mail'));
  const [reply, setReply] = useState('');
  const [report, setReport] = useState<Report & { eventId: string }>();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState(false);
  const needsModel = !d.businessCheck && d.kind !== 'automation';
  const submission = useSubmission({
    scope: JSON.stringify([
      'office-trial',
      d.profileId,
      flowId,
      revision,
      version.sequence,
    ]),
  });
  const [inbox, setInbox] = useState<Inbox>();
  const [message, setMessage] = useState('');
  const [transfer, setTransfer] = useState(false);
  const [due, setDue] = useState('');
  const [receipt, setReceipt] = useState<{ id: string; label: string }>();
  const [transferError, setTransferError] = useState('');
  const local =
    !launch &&
    !configuration &&
    (!d.outputSettings ||
      ((!d.goals.includes('O4') ||
        d.outputSettings.communication === 'Postfachentwurf') &&
        (!d.goals.includes('O5') || d.outputSettings.owner === 'Ich'))) &&
    location.origin === 'http://127.0.0.1:13914' &&
    d.event === 'E-Mail eingegangen' &&
    d.goals.filter((g) => g === 'O4' || g === 'O5').length === 1;
  const access = useTrialAccess(
    d.profileId,
    useCallback(() => {
      setReport(undefined);
      setReceipt(undefined);
      setInbox(undefined);
      setMessage('');
      setTransfer(false);
      setSource('');
      setReply('');
      setDue('');
      setError(false);
      setTransferError('');
      setBusy(false);
      inFlight.current = false;
    }, [setTransfer, setReply, setDue]),
  );
  async function load() {
    if (inFlight.current) return;
    const started = access.current;
    inFlight.current = true;
    setBusy(true);
    setTransferError('');
    try {
      const loaded = await demoInbox(api);
      if (started === access.current) setInbox(loaded);
    } catch {
      if (started === access.current)
        setTransferError('Kein lokales Musterpostfach verfügbar.');
    } finally {
      if (started === access.current) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }
  const canRun =
    Boolean(trialSource.trim()) &&
    !invalidOffer &&
    checkedFacts?.success !== false &&
    checkedAction?.success !== false &&
    (!needsModel || Boolean(reply.trim())) &&
    (!transfer || !d.goals.includes('O5') || Boolean(due));
  async function run() {
    if (inFlight.current || !canRun) return;
    const started = access.current;
    inFlight.current = true;
    setError(false);
    setReceipt(undefined);
    setTransferError('');
    setReport(undefined);
    setBusy(true);
    try {
      let eventId =
        local && transfer && trigger === d.event && message
          ? message
          : createUuid();
      const offerFacts: OfferFacts | undefined =
        offerTrial && amountCents !== undefined
          ? {
              amountCents,
              currency: 'EUR',
              documentId: 'sample-offer',
              threadId: 'sample-thread',
              messageId: 'sample-message',
              date: offer.date,
              observedDay: offer.observedDay,
              zone: 'Europe/Berlin',
              replies:
                offer.reply === 'none'
                  ? []
                  : [
                      {
                        threadId: 'sample-thread',
                        inReplyTo: 'sample-message',
                        day: offer.observedDay,
                        kind: offer.reply,
                      },
                    ],
            }
          : undefined;
      const request = {
        ...(version.active && { sequence: version.sequence }),
        ...(version.active &&
          (trigger === 'manual' || trigger === 'dialog') && {
            startView:
              trigger === 'dialog' && !d.businessCheck
                ? 16
                : Number(d.sourceSettings?.akView ?? 4),
          }),
        flowId,
        revision,
        profileId: d.profileId,
        eventId,
        trigger,
        source: trialSource,
        ...(offerFacts && { offer: offerFacts }),
        ...(!offerMode && (d.steps || d.sourceSettings) && { facts }),
        ...(!offerMode &&
          (d.sourceSettings || schedule) && {
            eventFacts: {
              ...eventFacts,
              fileSource:
                trigger !== 'Datei'
                  ? undefined
                  : configuredTrial && provenance?.kind === 'file'
                    ? provenance.sourceId
                    : eventFacts.fileSource,
            },
          }),
        ...(!offerMode &&
          checkedFacts?.success && { triggerFacts: checkedFacts.data }),
        ...(!offerMode &&
          checkedAction?.success && { actionPreview: checkedAction.data }),
        ...(needsModel && { modelReply: reply }),
      };
      const path = version.active
        ? 'systemSettings/officeFlows/dispatch'
        : 'systemSettings/officeFlows/trial';
      const result =
        (version.active && d.businessCheck) || offerMode
          ? await submission.run(request, (key, signal, snapshot) => {
              eventId = snapshot.eventId;
              return api<{ data: Report }>(path, 'POST', snapshot, key, signal);
            })
          : await api<{ data: Report }>(path, 'POST', request);
      if (!result) return;

      if (started !== access.current) return;
      setReport({ ...result.data, eventId });
      const output = result.data.outputs.find(
        (o) => o.goal === 'O4' || o.goal === 'O5',
      );
      if (
        local &&
        transfer &&
        trigger === d.event &&
        message &&
        inbox &&
        output &&
        result.data.status === 'completed'
      ) {
        try {
          const verified = await demoInbox(api);
          if (started !== access.current) return;
          if (
            verified.accountId !== inbox.accountId ||
            verified.ownerId !== inbox.ownerId ||
            !verified.messages.some(
              (m) => m.id === message && m.subject === source,
            )
          )
            throw Error('Source changed');
          const saved = await writeDemoResult(
            api,
            verified,
            output.goal === 'O5' && d.outputSettings
              ? d.outputSettings.task
              : d.name,
            output,
            due,
          );
          if (started !== access.current) return;
          setReceipt(saved);
          setTransfer(false);
        } catch {
          if (started !== access.current) return;
          setTransferError(
            'Modulübergabe nicht bestätigt. Bitte vor einer Wiederholung das Ziel prüfen.',
          );
        }
      }
    } catch {
      if (started === access.current) setError(true);
    } finally {
      if (started === access.current) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }
  function clearReport() {
    setReport(undefined);
    setError(false);
    setReceipt(undefined);
    setTransferError('');
  }
  const form = (
    <div className='trial-detail-body' onPointerMove={officeHover}>
      <p className='trial-context'>
        Nur Musterdaten verwenden. Die Probe speichert das Ergebnis im
        persönlichen Testprotokoll. Kein Versand und keine Änderung von
        Geschäftsdaten.
      </p>
      {!launch &&
        !configuration &&
        location.origin === 'http://127.0.0.1:13914' &&
        d.goals.includes('O3') && <DocumentProbe version={version} />}
      <fieldset disabled={busy} onChange={clearReport}>
        <TrialSection
          title={officeText('Testeingabe', 'Test input')}
          icon={FileInput}
        >
          {!launch && (
            <OfficeSelect
              label='Auslöser'
              placeholder='—'
              value={trigger}
              options={[
                ...(d.event
                  ? [
                      {
                        id: d.event,
                        name: d.event === 'Datei' ? text('trialFile') : d.event,
                      },
                    ]
                  : []),
                ...(['manual', 'both'].includes(d.start)
                  ? [{ id: 'manual', name: 'Manuell' }]
                  : []),
                ...(d.start === 'dialog'
                  ? [{ id: 'dialog', name: 'Dialog' }]
                  : []),
                ...(!offerMode || !version.active
                  ? [{ id: 'unmatched', name: 'Anderes Ereignis' }]
                  : []),
              ]}
              onChange={(id) => {
                setTrigger(id);
                clearReport();
              }}
              required
            />
          )}
          {local &&
            (!inbox ? (
              <Button
                variant='ghost'
                data-office-action=''
                type='button'
                onClick={() => void load()}
              >
                Musterpostfach öffnen
              </Button>
            ) : (
              <OfficeSelect
                label='Beispielnachricht'
                placeholder='Eigene Eingabe'
                value={message}
                options={inbox.messages.map(({ id, subject }) => ({
                  id,
                  name: subject,
                }))}
                onChange={(id) => {
                  setMessage(id);
                  setTransfer(false);
                  setSource(
                    inbox.messages.find((item) => item.id === id)?.subject ??
                      '',
                  );
                  clearReport();
                }}
              />
            ))}
          {!offerMode && (
            <label>
              {d.kind === 'chat' ? 'Frage' : 'Musterereignis'}
              <Textarea
                readOnly={!!message}
                value={source}
                maxLength={4000}
                onChange={(e) => setSource(e.target.value)}
              />
            </label>
          )}
          {offerTrial && (
            <div className='grid min-w-0 gap-2' data-office-cluster='field'>
              <strong>{offerText('sampleTitle')}</strong>
              <label>
                {offerText('sampleAmount')}
                <Input
                  inputMode='decimal'
                  value={offer.amount}
                  aria-invalid={amountCents === undefined}
                  onChange={(event) =>
                    setOffer({ ...offer, amount: event.currentTarget.value })
                  }
                />
              </label>
              <div>
                {offerText('sampleDate')}
                <OfficeDate
                  aria-label={offerText('sampleDate')}
                  mandatory
                  value={offer.date}
                  onChange={(date) => {
                    setOffer({ ...offer, date });
                    clearReport();
                  }}
                />
              </div>
              <div>
                {offerText('observedDay')}
                <OfficeDate
                  aria-label={offerText('observedDay')}
                  mandatory
                  value={offer.observedDay}
                  onChange={(observedDay) => {
                    setOffer({ ...offer, observedDay });
                    clearReport();
                  }}
                />
              </div>
              <OfficeSelect
                label={offerText('sampleReply')}
                placeholder='—'
                value={offer.reply}
                options={(
                  [
                    ['none', offerText('noReply')],
                    ['automatic', offerText('automatic')],
                    ['answer', offerText('answer')],
                    ['unclear', offerText('unclear')],
                  ] as const
                ).map(([id, name]) => ({ id, name }))}
                onChange={(id) => {
                  const reply = (
                    ['none', 'automatic', 'answer', 'unclear'] as const
                  ).find((key) => key === id);
                  if (reply) {
                    setOffer({ ...offer, reply });
                    clearReport();
                  }
                }}
                required
              />
              {amountCents === undefined && (
                <p role='alert'>{offerText('amountError')}</p>
              )}
              {invalidOfferDate && <p role='alert'>{offerText('dateIssue')}</p>}
            </div>
          )}
        </TrialSection>
        {showTrialConditions && (
          <TrialSection
            title={officeText('Testbedingungen', 'Test conditions')}
            icon={ListFilter}
          >
            {d.recipe?.groups &&
              d.kind !== 'chat' &&
              d.recipe.values.startKind === 'E-Mail' && (
                <label>
                  Absender der Probe
                  <Input
                    maxLength={180}
                    value={eventFacts.sender}
                    onChange={(e) =>
                      setEventFacts({ ...eventFacts, sender: e.target.value })
                    }
                  />
                </label>
              )}
            {(d.sourceSettings || schedule) && (
              <>
                <label>
                  <Checkbox
                    style={{ position: 'relative' }}
                    checked={eventFacts.attachment}
                    onCheckedChange={(checkedNow) => {
                      setEventFacts({ ...eventFacts, attachment: checkedNow });
                      clearReport();
                    }}
                  />{' '}
                  Testereignis mit Anhang
                </label>
                {trigger === 'Datei' && !configuredTrial && (
                  <label>
                    {text('trialFileSource')}
                    <Input
                      value={eventFacts.fileSource}
                      maxLength={140}
                      onChange={(e) =>
                        setEventFacts({
                          ...eventFacts,
                          fileSource: e.target.value,
                        })
                      }
                    />
                  </label>
                )}
                {eventFacts.attachment &&
                  (d.recipe ||
                    trigger === 'Datei' ||
                    (configuredTrial &&
                      (action?.action === 'archive' ||
                        action?.action === 'order'))) && (
                    <>
                      <label>
                        Dateiname
                        <Input
                          maxLength={2000}
                          value={eventFacts.fileName}
                          onChange={(e) =>
                            setEventFacts({
                              ...eventFacts,
                              fileName: e.target.value,
                            })
                          }
                        />
                      </label>
                      <label>
                        Kunde im Test
                        <Input
                          maxLength={140}
                          value={eventFacts.customer}
                          onChange={(e) =>
                            setEventFacts({
                              ...eventFacts,
                              customer: e.target.value,
                            })
                          }
                        />
                      </label>
                    </>
                  )}
                {(trigger === 'CRM-Änderung' ||
                  d.sourceSettings?.conditions.includes('Wert geändert')) && (
                  <>
                    <label>
                      Wert vorher
                      <Input
                        maxLength={140}
                        value={eventFacts.before}
                        onChange={(e) =>
                          setEventFacts({
                            ...eventFacts,
                            before: e.target.value,
                          })
                        }
                      />
                    </label>
                    <label>
                      Wert nachher
                      <Input
                        maxLength={140}
                        value={eventFacts.after}
                        onChange={(e) =>
                          setEventFacts({
                            ...eventFacts,
                            after: e.target.value,
                          })
                        }
                      />
                    </label>
                  </>
                )}
                {trigger === 'Zeitplan' && (
                  <>
                    {schedule ? (
                      <label>
                        {text('trialDay')} · {String(schedule.zone)}
                        <OfficeDate
                          mandatory
                          value={eventFacts.localDay}
                          onChange={(day) => {
                            clearReport();
                            const sample = scheduleSample(schedule, day);
                            setEventFacts({
                              ...eventFacts,
                              localDay: day || undefined,
                              time: sample?.time ?? eventFacts.time,
                              weekday: day ? new Date(day).getUTCDay() || 7 : 1,
                            });
                            if (provenance?.kind === 'schedule' && sample)
                              setProvenance({
                                ...provenance,
                                instant: sample.instant,
                              });
                          }}
                        />
                      </label>
                    ) : (
                      <OfficeSelect
                        label='Wochentag'
                        placeholder='—'
                        value={String(eventFacts.weekday)}
                        options={[
                          'Montag',
                          'Dienstag',
                          'Mittwoch',
                          'Donnerstag',
                          'Freitag',
                          'Samstag',
                          'Sonntag',
                        ].map((name, i) => ({ id: String(i + 1), name }))}
                        onChange={(id) => {
                          setEventFacts({ ...eventFacts, weekday: Number(id) });
                          clearReport();
                        }}
                        required
                      />
                    )}
                    <label>
                      Uhrzeit im Test
                      <Input
                        type='time'
                        value={eventFacts.time}
                        onChange={(e) => {
                          clearReport();
                          setEventFacts({
                            ...eventFacts,
                            time: e.target.value,
                          });
                        }}
                      />
                    </label>
                    <TimeChoices
                      value={eventFacts.time ?? ''}
                      change={(time) => {
                        clearReport();
                        setEventFacts({ ...eventFacts, time });
                      }}
                    />
                  </>
                )}
              </>
            )}
            {configuredTrial && provenance && (
              <>
                <TriggerTrial
                  facts={provenance}
                  language={language}
                  onChange={(value) => {
                    setProvenance(value);
                    clearReport();
                  }}
                />
                <ActionPreviewFields
                  goals={d.goals}
                  language={language}
                  facts={provenance}
                  value={action}
                  calendar={{
                    day: appointment?.day,
                    time: appointment?.time ?? eventFacts.time,
                    zone: appointment?.zone,
                  }}
                  onChange={(value) => {
                    setAction(value);
                    clearReport();
                  }}
                  updateFacts={(value) => {
                    setProvenance(value);
                    clearReport();
                  }}
                />
              </>
            )}
            {(d.steps || d.sourceSettings) && (
              <>
                <label>
                  Treffer im Testbestand
                  <ValidatedInput
                    type='number'
                    lower={0}
                    upper={100000}
                    value={facts.matches}
                    onChange={(e) => {
                      clearReport();
                      setFacts({ ...facts, matches: Number(e.target.value) });
                    }}
                  />
                </label>
                {showStepFacts && (
                  <>
                    <label>
                      Vergangene Tage
                      <ValidatedInput
                        type='number'
                        lower={0}
                        upper={3650}
                        value={facts.elapsed}
                        onChange={(e) => {
                          clearReport();
                          setFacts({
                            ...facts,
                            elapsed: Number(e.target.value),
                          });
                        }}
                      />
                    </label>
                    <OfficeSelect
                      label='Testsignal'
                      placeholder='—'
                      value={facts.signal}
                      options={[
                        'Keines',
                        'Fachliche Antwort',
                        'Manuell erledigt',
                        'Nachweis liegt vor',
                      ].map((name) => ({ id: name, name }))}
                      onChange={(id) => {
                        setFacts({ ...facts, signal: id });
                        clearReport();
                      }}
                      required
                    />
                    <small>
                      Simulierter Zeitverlauf und Modellantwort. Keine
                      Anbieteranfrage.
                    </small>
                  </>
                )}
              </>
            )}
          </TrialSection>
        )}
        {needsModel && (
          <TrialSection
            title={officeText('Modellsimulation', 'Model simulation')}
            icon={Sparkles}
            communication
          >
            {d.agent && <strong>Agent · {d.agent}</strong>}
            <label>
              Simulierte Modellantwort
              <Textarea
                maxLength={4000}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
              />
            </label>
          </TrialSection>
        )}
        {!needsModel && d.agent && <strong>Agent · {d.agent}</strong>}
        {message && trigger === d.event && (
          <>
            {d.goals.includes('O5') && (
              <label>
                Termin im Aufgabenkalender
                <OfficeTime
                  value={due}
                  onChange={(nextDate) => {
                    setDue(nextDate);
                    clearReport();
                  }}
                />
              </label>
            )}
            <label className='r-transfer'>
              <Checkbox
                style={{ position: 'relative' }}
                checked={transfer}
                onCheckedChange={(checkedNow) => {
                  setTransfer(checkedNow);
                  clearReport();
                }}
              />
              {d.goals.includes('O5')
                ? 'Aufgabe im lokalen Testbestand anlegen'
                : 'Entwurf ohne Empfänger im Musterpostfach anlegen'}
            </label>
          </>
        )}
        <div className='trial-run'>
          <Button
            variant='ghost'
            data-office-action=''
            type='button'
            className='r-lilac'
            disabled={!canRun}
            onClick={() => void run()}
          >
            <Play aria-hidden='true' />
            {busy ? 'Prüfung läuft …' : 'Test auslösen'}
          </Button>
          {!busy && (!trialSource.trim() || (needsModel && !reply.trim())) && (
            <small>
              {!trialSource.trim()
                ? officeText(
                    'Für den Test eine Mustereingabe ergänzen.',
                    'Add sample input to run the test.',
                  )
                : officeText(
                    'Für den Test die simulierte Antwort ergänzen.',
                    'Add the simulated reply to run the test.',
                  )}
            </small>
          )}
        </div>
        {(checkedFacts?.success === false ||
          checkedAction?.success === false) && (
          <p role='alert'>{details('invalid')}</p>
        )}
      </fieldset>
      {receipt && (
        <div className='r-row' data-receipt={receipt.id}>
          {receipt.label} im Testbestand gespeichert
        </div>
      )}
      {transferError && <p role='alert'>{transferError}</p>}
      {error && (
        <p role='alert'>
          Probe nicht bestätigt. Bitte im Testprotokoll nachsehen, ob diese
          Nachricht bereits verarbeitet wurde.
        </p>
      )}
      {report && (
        <TrialSection
          title={officeText('Testergebnis', 'Test result')}
          icon={ClipboardCheck}
        >
          <div
            data-result={report.status}
            data-office-cluster='info'
            className='r-advice grid min-w-0 gap-4 wrap-anywhere'
          >
            <p role='status' className='font-semibold'>{report.reason}</p>
            <TriggerTrialCheck
              check={report.triggerCheck}
              language={language}
            />
            <ActionPreviewDetails
              value={report.actionPreview}
              language={language}
            />
            {report.status === 'completed' &&
              report.actionPreview?.action === 'reserve' &&
              report.actionPreview.readback === 'verified' &&
              report.actionPreview.flowRevision === revision && (
                <OfficeCalendarTarget
                  trial={{
                    profileId: d.profileId,
                    flowId,
                    revision,
                    eventId: report.eventId,
                  }}
                />
              )}
            {report.ruleContext && (
              <AppliedRules context={report.ruleContext} language={language} />
            )}
            {report.outputs.map((o) => (
              <div className='trial-output' key={o.goal}>
                <b>{o.channel}</b>
                <p>{o.text}</p>
              </div>
            ))}
          </div>
        </TrialSection>
      )}
      {!launch &&
        version.active &&
        location.origin === 'http://127.0.0.1:14914' && (
          <EvidenceReview
            key={[flowId, revision, version.sequence].join(':')}
            version={version}
          />
        )}
      <TrialSection title={officeText('Verlauf', 'History')} icon={History}>
        <TrialHistory
          version={version}
          disabled={busy}
          refreshEventId={report?.eventId}
        />
      </TrialSection>
    </div>
  );
  if (launch) {
    return (
      <section className='r-trial trial-detail' data-trial={flowId}>
        <h4>Testlauf · V{revision}</h4>
        {form}
      </section>
    );
  }
  return (
    <Disclosure
      className='r-trial trial-detail'
      data-trial={flowId}
      defaultOpen={expanded}
    >
      <CollapsibleTrigger>
        <FlaskConical />
        Testlauf · V{revision}
      </CollapsibleTrigger>
      <CollapsibleContent keepMounted>{form}</CollapsibleContent>
    </Disclosure>
  );
}
