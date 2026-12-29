import {ResultSettings} from './office-result-settings.js';
import { ClearRoutes, StepRoutes } from './office-step-routes.js';
import {useOfficeDialogText} from './office-b-editor.js';
import {expandSection} from '#components/office/expand-section';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Button} from '#components/ui/button';
import {Textarea} from '#components/ui/textarea';
import {StepBrief} from './office-step-brief.js';
import {stepSkills,type SkillGrants} from './office-step-skills.js';
import {Checkbox} from '#components/ui/checkbox';
import {ValidatedInput} from '#components/office/validated-input';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  Bot,
  Network,
  MessagesSquare,
  Target,
  Shapes,
  Eye,
  NotebookPen,
  CalendarClock,
  CirclePause,
  ListChecks,
} from 'lucide-react';
import {
  officeStepDefaults,
  officeStepTypes,
} from '../../../server/providers/crm/office-steps.js';
import { initialRoutes, routedStep, sequenceProblem } from './office-sequence.js';

import { ChevronDown, Settings2, Clock, ShieldCheck } from 'lucide-react';
import { initialOfficeStep, step, type Definition, type FlowStep } from './office-draft.js';

export function OfficeSteps({
  d,
  agents,
  slots,
  grants,
  update,
  designer = false,
}: {
  d: Definition;
  agents: string[];
  grants?: SkillGrants;
  slots?: ReadonlyMap<string,string>;
  update: (steps: FlowStep[] | undefined) => void;
  designer?: boolean;
}) {
  const steps = d.steps ?? [];
  const officeText=useOfficeDialogText();
  const [expanded, setExpanded] = useState('');
  const sequence = useRef<HTMLElement>(null);
  const startGraph = useRef<HTMLButtonElement>(null);
  const addStep = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (target === undefined) return;
    pendingFocus.current = undefined;
    const step = Array.from(sequence.current?.querySelectorAll<HTMLElement>('[data-step-id]') ?? [])
      .find((element) => element.dataset.stepId === target)
      ?.querySelector<HTMLButtonElement>('[data-slot=collapsible-trigger]');
    (step ?? startGraph.current ?? addStep.current)?.focus();
  });
  function focusStep(id: string) {
    pendingFocus.current = id;
    setExpanded(id);
  }

  const prefix = designer ? 'Dev12.' : 'F7.';
  function attr(key: string) {
    return {
      'data-r9-control': prefix + key,
      ...(designer ? { 'data-dev': key } : { 'data-f7': key }),
    };
  }
  const types = officeStepTypes(d.kind);
  const graph = steps.some((row) => row.routes);
  const linked = initialRoutes(d);
  const cont = ['Weiter', 'Rückfrage', 'Stopp'];
  const problem = sequenceProblem(d, agents);
  const initial = () => [
    initialOfficeStep(
      d.kind, d.goals,
      d.instructions || 'Ausgewählte Eingaben prüfen',
      d.agent || '',
    ),
    step('Zielaktion', 'Ergebnisse zur Prüfung vorlegen'),
  ];
  return (
    <section ref={sequence} className='office-sequence min-w-0 wrap-anywhere'>
      {steps.map((s, i) => {
        const allowed=stepSkills(s,slots,grants);
        const change = (patch: Partial<FlowStep>) =>
          update(steps.map((row) => {
            if (row.id !== s.id) return row;
            const next = { ...s, ...patch };
            return graph ? routedStep(next) : next;
          }));
        const move = (delta: number) => {
          const copy = [...steps];
          copy.splice(i, 1);
          copy.splice(i + delta, 0, s);
          update(copy);
        };
        const key = (k: string) => 'steps.' + i + '.' + k;
        const control = (k: string) => prefix + 'field.' + key(k);
        function picker(k: Exclude<keyof FlowStep,"routes"|"resultRules">, label: string, values: string[]) {
          const multi = k === 'scope' || k === 'skills';
          const list = k === 'skills' ? (s.skills ?? []) : s.scope;
          const value = multi
            ? list.length > 1
              ? list[0] + ' + ' + (list.length - 1)
              : list[0]
            : s[k];
          const Icon =
            (
              { type: Shapes, scope: Eye, stop: CirclePause } as Record<
                string,
                typeof Settings2
              >
            )[k] ?? Settings2;
          return (
            <Disclosure
              className={'picker8' + (multi ? ' multiple8' : '')}
              data-field8={key(k)}
              data-dfield={designer ? key(k) : undefined}
              data-r9-control={control(k)}
            >
              <CollapsibleTrigger>
                <Icon className='s8' />
                <span>{label}</span>
                <b>{value || 'Bitte wählen'}</b>
                <ChevronDown className='s8' />
              </CollapsibleTrigger><CollapsibleContent keepMounted>
              <div
                className={
                  values.length % 2 === 0 && values.length <= 6
                    ? 'picks8 pair8'
                    : 'picks8'
                }
                role='group'
                aria-label={label}
              >
                {values.flatMap((v) => {
                  const ids = k === 'agent' && slots ? [...slots].filter(([,name]) => name === v).map(([id]) => id) : [];
                  return (ids.length ? ids : [undefined]).map((id) => {
                  const selected = multi ? list.includes(v) : id && s.agentSlot ? id === s.agentSlot : s[k] === v;
                  return (
                    <Button variant='ghost' data-office-action=''
                      type='button'
                      key={id ?? v}
                      {...attr('choose')}
                      data-v={key(k) + '|' + v}
                      aria-pressed={selected}
                      onClick={(e) => {
                        if (multi)
                          change({
                            [k]: selected
                              ? list.filter((t) => t !== v)
                              : [...list, v],
                          });
                        else {
                          const details = e.currentTarget.closest('[data-slot=collapsible]');
                          if (details) {
                            expandSection(details,false);
                            details.querySelector<HTMLButtonElement>('[data-slot=collapsible-trigger]')?.focus();
                          }
                          if (k === 'type' && s.type !== v)
                            update(steps.map((current) => {
                              if (current.id !== s.id) return current;
                              const next = {
                                ...officeStepDefaults(),
                                id: s.id,
                                instruction: s.instruction,
                                scope: s.scope,
                                type: v,
                                ...(graph && v === 'Agent' && { action: 'Lesen' }),
                              };
                              return graph ? routedStep({ ...next, routes: s.routes }) : next;
                            }));
                          else if (k === 'agent' && slots) change({agent:v,agentSlot:id});
                          else change({ [k]: v });
                        }
                      }}
                    >
                      {v}{ids.length > 1 ? ' · ' + id : ''}
                    </Button>
                  );
                  });
                })}
              </div>
            </CollapsibleContent></Disclosure>
          );
        }
        const StepIcon =
          (
            {
              Agent: Bot,
              Entscheidung: Network,
              Rückfrage: MessagesSquare,
              Zielaktion: Target,
              Warten: Clock,
            } as Record<string, typeof Settings2>
          )[s.type] ?? ListChecks;
        return (
          <Disclosure
            key={s.id}
            data-step-id={s.id}
            open={expanded === s.id}
            onOpenChange={(expandedNow) => {
              {
                if (expandedNow) setExpanded(s.id);
                else setExpanded((prev) => (prev === s.id ? '' : prev));
              }
            }}
          >
            <CollapsibleTrigger>
              <StepIcon className='s8' />
              <span>
                {i + 1} · {s.type}
                {s.type === 'Agent' ? ' · ' + (s.agent || 'auswählen') : ''}
              </span>
              <ChevronDown className='s8' />
            </CollapsibleTrigger><CollapsibleContent keepMounted>
            {picker('type', 'Art', types)}
            {graph && <StepRoutes steps={steps} index={i} update={update} expand={focusStep} />}
            <label className='row7 text'>
              <NotebookPen className='s8' />
              <span>Auftrag</span>
              <Textarea
                rows={s.type==='Agent'?3:1}
                maxLength={8000}
                data-r9-control={control('instruction')}
                data-k={key('instruction')}
                data-dfield={designer ? key('instruction') : undefined}
                value={s.instruction}
                onChange={(e) => change({ instruction: e.target.value })}
              />
            </label>
            {s.type === 'Agent' && (
              <>
                {picker('agent', 'Fachagent', agents)}
                {s.action==='Lesen' && d.goals.length===1 && d.goals[0]==='O1' && (d.start==='manual'||d.start==='dialog')&& <ResultSettings value={s.resultRules} change={resultRules=>change({resultRules})}/>}
                <Button variant='ghost' data-office-action=''
                  type='button'
                  disabled={!s.agent}
                  onClick={() =>
                    change({
                      skills: [],
                      action: 'Lesen',
                      pdf: false,
                      scope: [],
                      model: 'Vom Agenten',
                    })
                  }
                >
                  Rolle nur für diesen Schritt übernehmen und Rechte neu wählen
                </Button>
                {picker('model', 'Modell', [
                  'Vom Agenten',
                  'Kompakt',
                  'Analyse',
                  'Lokal',
                ])}
                {picker('action', 'Darf', ['Lesen', 'Vorschlag'])}
                {allowed?<StepBrief step={s} allowed={allowed} update={change}/>:picker('skills', 'Skills für diesen Ablauf', [
                  'Extraktion',
                  'Abgleich',
                  'Formulierung',
                  'Recherche',
                ])}
                {s.skills === undefined ? allowed?null:(
                  <small>Skills vom Fachagenten</small>
                ) : (
                  !s.skills.length && (
                    <p role='alert'>Keine Skills gewählt. Probe gesperrt.</p>
                  )
                )}
                <label className='row7 checkbox'>
                  <ShieldCheck className='s8' />
                  <span>Freigegebenes Wissen</span>
                  <Checkbox

                    data-r9-control={control('pdf')}
                    data-k={key('pdf')}
                    data-dfield={designer ? key('pdf') : undefined}
                    checked={s.pdf}
                    onCheckedChange={(checkedNow) => change({ pdf: checkedNow })}
                  />
                </label>
                {s.pdf && (
                  <p>
                    Ohne nachgewiesene Wissensfreigabe bleibt die Probe
                    gesperrt.
                  </p>
                )}
              </>
            )}
            {picker('scope', 'Erhält', [
              'Schlüssel',
              'Wert',
              'Beleg',
              'Mailtext',
              'Anhang',
            ])}
            {s.type === 'Entscheidung' && (
              <>
                {picker('rule', 'Prüfung', [
                  'Eindeutiger Treffer',
                  'Antwort erhalten',
                ])}
                {picker('yes', 'Ein Treffer / Ja', cont)}
                {picker('no', 'Keiner / Nein', cont)}
                {s.rule === 'Eindeutiger Treffer' && picker('many', 'Mehrere', cont)}
                {picker('unknown', 'Unbekannt', ['Rückfrage', 'Stopp'])}
              </>
            )}
            {s.type === 'Warten' && (
              <>
                <label className='row7 number'>
                  <CalendarClock className='s8' />
                  <span>Tage</span>
                  <ValidatedInput
                    type='number'
                    lower={1}
                    upper={3650}
                    data-r9-control={control('days')}
                    data-k={key('days')}
                    data-dfield={designer ? key('days') : undefined}
                    value={s.days || ''}
                    onChange={(e) => change({ days: Number(e.target.value) })}
                  />
                </label>
                {picker(
                  'stop',
                  'Vorzeitiges Ende',
                  designer
                    ? [
                        'Fachliche Antwort',
                        'Manuell erledigt',
                        'Nachweis liegt vor',
                        'Nie',
                      ]
                    : [
                        'Fachliche Antwort',
                        'Nie',
                        'Manuell erledigt',
                        'Nachweis liegt vor',
                      ],
                )}
                {picker('after', 'Bei Ablauf', cont)}
              </>
            )}
            <div className='bar7'>
              {i > 0 && (
                <Button variant='ghost' data-office-action='' type='button' {...attr('up')} onClick={() => move(-1)}>
                  ↑ Früher
                </Button>
              )}
              {i < steps.length - 1 && (
                <Button variant='ghost' data-office-action='' type='button' {...attr('down')} onClick={() => move(1)}>
                  ↓ Später
                </Button>
              )}
              <Button variant='ghost' data-office-action=''
                type='button'
                {...attr('drop')}
                onClick={() => {
                  focusStep(steps[i + 1]?.id ?? steps[i - 1]?.id ?? '');
                  update(steps.filter((t) => t.id !== s.id));
                }}
              >
                Entfernen
              </Button>
            </div>
          </CollapsibleContent></Disclosure>
        );
      })}
      <div className='bar7' data-office-region='actions'>
        {graph && <ClearRoutes steps={steps} update={(next) => {
          pendingFocus.current = '';
          update(next);
        }} />}
        {linked && (
          <Button ref={startGraph} type='button' variant='outline' className='min-h-11' onClick={() => {
            pendingFocus.current = expanded || steps[0]?.id || '';
            update(linked);
          }}>
            {officeText('Schrittziele festlegen', 'Set step destinations')}
          </Button>
        )}
        {!graph && <Button ref={addStep} variant='ghost' data-office-action=''
          type='button'
          className='hot'
          {...attr('add')}
          disabled={steps.length >= 50}
          onClick={() => {
            const next = steps.length ? [...steps] : initial();
            const added = step('Warten', 'Nur ausgewählte Zeilen');
            focusStep(added.id);
            next.splice(Math.max(0, next.length - 1), 0, added);
            update(next);
          }}
        >
          ＋ Schritt einfügen
        </Button>}
        {!steps.length && (
          <Button variant='ghost' data-office-action='' type='button' onClick={() => update(initial())}>
            Schrittfolge bearbeiten
          </Button>
        )}
      </div>
      {problem && <p role='alert'>{problem}</p>}
    </section>
  );
}
