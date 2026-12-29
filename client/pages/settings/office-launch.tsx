import {
  registeredAction,
  registeredEvent,
} from '../../../server/providers/crm/office-action-registry.js';
import { Button } from '#components/ui/button';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { useCallback, useState } from 'react';
import { Play, Zap } from 'lucide-react';
import { useCrmApi, useCrmText } from '../../components/crm/api.js';
import { OfficeTrial } from './office-trial.js';
import { useTrialAccess } from './office-trial-access.js';
import { triggerText } from '../../locales/office-trigger.js';
import type { TriggerSource } from './office-trigger-settings.js';
import type { Version } from './office-draft.js';
import { createUuid, useSubmission } from '@nocobase/app-client';
type Outcome = {
  reason: string;
  status: string;
  outputs: { goal: string; channel: string; text: string }[];
};
function needsFacts({ definition }: Version) {
  const settings: TriggerSource | undefined = definition.sourceSettings;
  return (
    !!settings?.trigger ||
    ['Datei', 'CRM-Änderung', 'Zeitplan', 'Antwort fehlt'].includes(
      definition.event,
    )
  );
}
export function Launch(props: React.ComponentProps<typeof BoundLaunch>) {
  return (
    <BoundLaunch
      key={JSON.stringify([
        props.view,
        props.identity,
        props.source,
        props.ambiguous,
        props.sent,
        props.opened,
        props.versions.map((v) => [
          v.archived,
          v.definition.profileId,
          v.flowId,
          v.revision,
          v.sequence,
          v.active,
          v.knowledgeReview,
          v.launchBlocked,
        ]),
      ])}
      {...props}
    />
  );
}
function BoundLaunch({
  events,
  versions,
  view,
  identity,
  source,
  ambiguous,
  sent,
  opened,
}: {
  events: { current: Map<string, string> };
  versions: Version[];
  view: number;
  identity: string;
  source: string;
  ambiguous: boolean;
  sent: boolean;
  opened: boolean;
}) {
  const api = useCrmApi();
  const { language } = useCrmText();
  const text = triggerText(language);
  const submission = useSubmission({
    scope: JSON.stringify(['office-launch', view, identity]),
  });
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<Outcome>();
  const [chosen, setChosen] = useState('');
  const [trial, setTrial] = useState<Version>();
  const manual = versions.filter((v) => registeredAction(v, view, opened));
  const eventVersions =
    view !== 4 ? [] : versions.filter((v) => registeredEvent(v));
  const detailed = eventVersions.some(needsFacts);
  const mailEvent = sent ? 'E-Mail gesendet' : 'E-Mail eingegangen';
  const eventOptions = [
    ...new Set(eventVersions.map((v) => v.definition.event)),
  ];
  const [event, setEvent] = useState('');
  const trigger =
    event ||
    (eventOptions.includes(mailEvent) ? mailEvent : (eventOptions[0] ?? ''));
  const clearTrial = useCallback(() => setTrial(undefined), []);
  useTrialAccess(trial?.definition.profileId ?? '', clearTrial);

  async function start(v: Version, event: boolean) {
    if (!identity || ambiguous || busy) return;
    const d = v.definition;
    const action = event ? undefined : registeredAction(v, view, opened);
    if (event ? registeredEvent(v) !== trigger : !action) return;
    if (event && needsFacts(v)) {
      if (trigger !== d.event) return;
      setOut(undefined);
      setTrial(v);
      return;
    }
    setTrial(undefined);
    const key = [d.profileId, v.flowId, v.revision, v.sequence, identity].join(
      '|',
    );
    if (!events.current.has(key)) events.current.set(key, createUuid());
    setBusy(true);
    setOut(undefined);
    setChosen(d.name);
    try {
      const request = {
        flowId: v.flowId,
        revision: v.revision,
        sequence: v.sequence,
        profileId: d.profileId,
        eventId: events.current.get(key),
        trigger: action?.trigger ?? trigger,
        ...(action && { startView: action.startView }),
        source,
        ...(!d.businessCheck &&
          d.kind !== 'automation' && { modelReply: 'Muster · ' + source }),
        facts: { matches: 1, elapsed: 0, signal: 'Keines' },
        eventFacts: {
          attachment: identity === 'M-82' || identity === 'M-83',
          before: '',
          after: '',
          weekday: 1,
          time: '09:00',
        },
      };
      const path = 'systemSettings/officeFlows/dispatch';
      const response = d.businessCheck
        ? await submission.run(request, (operation, signal, snapshot) =>
            api<{ data: Outcome }>(path, 'POST', snapshot, operation, signal),
          )
        : await api<{ data: Outcome }>(path, 'POST', request);
      if (!response) return;
      if (response.data.status === 'ignored') events.current.delete(key);
      setOut(response.data);
    } catch {
      setOut({
        status: 'blocked',
        reason:
          'Start nicht bestätigt. Prüfe Doppelstart, Berechtigung und aktive Version.',
        outputs: [],
      });
    } finally {
      setBusy(false);
    }
  }
  if (!manual.length && !eventVersions.length) return null;
  return (
    <div className='aTools'>
      <small>
        {identity} · {source}
      </small>
      {ambiguous ? (
        <p role='status'>
          Bitte eine eindeutige Quelle auswählen. Keine Übergabe.
        </p>
      ) : (
        <>
          <div className='aRow'>
            {manual.map((v) => (
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                key={v.flowId}
                className='mini'
                data-ak='start'
                data-v={v.flowId}
                title={v.definition.name + ' · V' + v.revision}
                aria-disabled={busy}
                onClick={() => void start(v, false)}
              >
                <Play />
                {v.definition.sourceSettings?.akLabel || v.definition.name}
              </Button>
            ))}
          </div>
          {eventVersions.length > 0 && (
            <Disclosure>
              <CollapsibleTrigger>
                {detailed ? text('launchEvents') : 'Automatischen Start prüfen'}
              </CollapsibleTrigger>
              <CollapsibleContent keepMounted>
                <OfficeSelect
                  label={text('event')}
                  placeholder='—'
                  value={trigger}
                  disabled={busy}
                  options={eventOptions.map((name) => ({ id: name, name }))}
                  onChange={(id) => {
                    setEvent(id);
                    setOut(undefined);
                    setTrial(undefined);
                  }}
                  required
                  className='aField'
                />
                <div className='aRow'>
                  {eventVersions
                    .filter((v) => v.definition.event === trigger)
                    .map((v) => (
                      <Button
                        variant='ghost'
                        type='button'
                        data-office-action=''
                        key={v.flowId}
                        aria-disabled={busy}
                        data-ak='event'
                        onClick={() => void start(v, true)}
                      >
                        <Zap />
                        {v.definition.name}
                      </Button>
                    ))}
                </div>
                {trial && (
                  <OfficeTrial
                    expanded
                    version={trial}
                    launch={{
                      source,
                      mailDirection: sent ? 'out' : 'in',
                      attachment: identity === 'M-82' || identity === 'M-83',
                    }}
                  />
                )}
              </CollapsibleContent>
            </Disclosure>
          )}
          {out && (
            <div role='status'>
              <strong>
                {chosen} ·{' '}
                {out.status === 'completed'
                  ? 'Probe abgeschlossen'
                  : out.status === 'ignored'
                    ? 'Kein Start'
                    : 'Gesperrt'}
              </strong>
              <p>{out.reason}</p>
              {out.outputs.map((o) => (
                <p key={o.goal}>
                  {o.channel} · {o.text}
                </p>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
