import {expandSection} from '#components/office/expand-section';
import {Button} from '#components/ui/button';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Checkbox} from '#components/ui/checkbox';
import {Input} from '#components/ui/input';
import { useState, useRef, useLayoutEffect } from 'react';
import { createUuid } from '@nocobase/app-client';
import { FileText, Check, ChevronDown, Search, Mail } from 'lucide-react';
import {
  sampleContext,
  seed,
  traceSample,
  askSample,
  type Sample,
  type Preferences,
} from './office-sample.js';
import type { Definition } from './office-draft.js';

type Run = ReturnType<typeof traceSample> & { stage: string; token: string };
export function OfficeSample({
  d,
  values,
  problem,
  probes,
}: {
  d: Definition;
  values: Preferences;
  problem: string;
  probes: () => void;
}) {
  const [s, setS] = useState(seed);
  const [run, setRun] = useState<Run>();
  const [answer, setAnswer] = useState<string[]>();
  const anchor = useRef<
    | { button: HTMLElement; top: number; left: number; x: number; y: number }
    | undefined
  >(undefined);
  const [proof, setProof] = useState('');
  const [message, setMessage] = useState('');
  useLayoutEffect(() => {
    const sheet = document.getElementById('sheet7');
    if (!sheet) return;
    if (proof) {
      sheet.scrollTop = 0;
      sheet
        .querySelector<HTMLElement>('[data-original]')
        ?.focus({ preventScroll: true });
    } else if (anchor.current) {
      const { button, top, left, x, y } = anchor.current;
      anchor.current = undefined;
      button.focus({ preventScroll: true });
      sheet.scrollTop = top;
      sheet.scrollLeft = left;
      window.scrollTo(x, y);
    }
  }, [proof]);
  const c = sampleContext(d, values);
  function change(delta: Partial<Sample>) {
    setS({ ...s, ...delta });
    setRun(undefined);
    setAnswer(undefined);
    setProof('');
    setMessage('');
  }
  function action(
    k: string,
    label: string,
    click: () => void,
    hot = false,
    v = '',
  ) {
    return (
      <Button variant='ghost' data-office-action=''
        type='button'
        className={hot ? 'hot' : ''}
        data-f7={k}
        data-v={v}
        data-r9-control={'F7.' + k}
        onClick={(event) => {
          if (k === 'proof') {
            const sheet = event.currentTarget.closest('#sheet7');
            anchor.current = {
              button: event.currentTarget,
              top: sheet?.scrollTop ?? 0,
              left: sheet?.scrollLeft ?? 0,
              x: window.scrollX,
              y: window.scrollY,
            };
          }
          click();
        }}
      >
        <span>{label}</span>
      </Button>
    );
  }
  function field(k: keyof Sample, label: string) {
    const value = s[k],
      key = 'sample.' + k;
    const attrs = { 'data-k': key, 'data-r9-control': 'F7.field.' + key };
    if (k === 'row')
      return (
        <Disclosure className='picker8' data-field8={key}>
          <CollapsibleTrigger>
            <span>{label}</span>
            <b>{value}</b>
            <ChevronDown className='s8' />
          </CollapsibleTrigger><CollapsibleContent keepMounted>
          <div>
            {['01', '02'].map((row) => (
              <Button variant='ghost' data-office-action=''
                type='button'
                key={row}
                data-v={key + '|' + row}
                data-f7='choose'
                aria-pressed={row === value}
                onClick={(e) => {
                  change({ row });
                  const el = e.currentTarget.closest('[data-slot=collapsible]');
                  if (el) {
                    expandSection(el,false);
                    el.querySelector<HTMLButtonElement>('[data-slot=collapsible-trigger]')?.focus();
                  }
                }}
              >
                {row}
              </Button>
            ))}
          </div>
        </CollapsibleContent></Disclosure>
      );
    return typeof value === 'boolean' ? (
      <label className='row7 checkbox'>
        <Check className='s8' />
        <span>{label}</span>
        <Checkbox

          {...attrs}
          checked={value}
          onCheckedChange={(checkedNow) => change({ [k]: checkedNow })}
        />
      </label>
    ) : (
      <label className={'row7 ' + (k === 'value' ? 'number' : 'text')}>
        <FileText className='s8' />
        <span>{label}</span>
        <Input
          {...attrs}
          type={k === 'value' ? 'number' : 'text'}
          value={value}
          onChange={(e) =>
            change({
              [k]: k === 'value' ? Number(e.target.value) : e.target.value,
            })
          }
        />
      </label>
    );
  }
  function line(title: string, text: string) {
    return (
      <div className='detail7'>
        <span>{title}</span>
        <b>{text}</b>
      </div>
    );
  }
  function original(key: string, label: string) {
    return action('proof', label, () => setProof(key), false, key);
  }
  function pilot() {
    if (d.kind === 'chat')
      return (
        <>
          <h2>Frage zur Auswahl</h2>
          <p>
            {c.source.origin} · {c.source.view}
          </p>
          {field('query', 'Teilname oder Frage')}
          <div className='bar7'>
            {action(
              'ask',
              'Frage prüfen',
              () => setAnswer(askSample(c, s, false)),
              true,
            )}
            {action('wide', 'Gesendet erweitern', () =>
              setAnswer(askSample(c, s, true)),
            )}
          </div>
          {answer && (
            <section className='answer8'>
              {answer.map((text) => (
                <div key={text}>
                  {/Treffer|Gesendet|M-4/.test(text) ? (
                    <Mail className='s8' />
                  ) : (
                    <Search className='s8' />
                  )}
                  <span>{text}</span>
                </div>
              ))}
            </section>
          )}
        </>
      );
    if (
      d.kind === 'automation' ||
      (!d.event.includes('Mail') && c.kind !== 'Werkstatt')
    )
      return (
        <>
          <h2>Probelauf</h2>
          <p>
            {d.event || 'Manuell'} · {c.source.parts.join(' und ')}
          </p>
          <p>
            {d.event === 'Zeitplan'
              ? c.source.time + ' · ' + c.source.repeat
              : d.event === 'CRM-Änderung'
                ? c.source.before + ' → ' + c.source.after
                : 'Nur die gewählte Quelle wird geprüft.'}
          </p>
        </>
      );
    if (!c.kind)
      return (
        <p>
          Nur Strukturtest mit neutralem Schlüssel A-1. Keine vorhandenen
          Datensätze.
        </p>
      );
    if (c.kind === 'Werkstatt') {
      const allowed = c.limit(s.old);
      return (
        <>
          <h2>Gerät G-4 · SN-8</h2>
          {field('value', 'Messwert °C')}
          {field('old', 'Historischer Stand')}
          {line('Grenzwert', allowed ? allowed + ' °C' : 'Keine Freigabe')}
          <p>
            {!allowed
              ? 'Quelle gesperrt'
              : s.value > allowed
                ? 'Überschritten · Prüfauftrag vorschlagen. Keine Buchung.'
                : 'Im zulässigen Bereich.'}
          </p>
          {allowed !== null && c.pdf && original('G', 'Bericht · Seite 2')}
        </>
      );
    }
    if (c.kind === 'Privat · Kanzlei')
      return !c.body ? (
        <p>Mailtext nicht freigegeben.</p>
      ) : (
        <>
          <h2>Kanzlei K-2 · ein Verlauf</h2>
          {line('1', 'M-1 · Eingang automatisch bestätigt')}
          {line('2', 'M-2 · Kostenpflichtige Prüfung angeboten')}
          {line('3', 'M-3 · Finanzierung abgelehnt')}
          <p>Mandat weiterhin offen. Keine endgültige Absage.</p>
          {original('K', 'Antworten ansehen')}
        </>
      );
    const wish = c.body && !s.ambiguous;
    return (
      <>
        <h2>K-7 · Bestellung P-17</h2>
        <p>Zwei Positionen im Original. M-4 enthält keinen Anhang.</p>
        {c.pdf && !s.noFile ? (
          <>
            <div className='order7'>
              {line('Position 01', 'Bestätigt · 08.01.')}
              <div className='bar7'>
                {original(
                  '01',
                  s.later && c.body ? 'M-5 · Abs. 1' : 'PDF P-17 · S. 1 · Z. 1',
                )}
              </div>
            </div>
            <div className='order7'>
              {line('Position 02', 'Bestätigt · 10.01.')}
              {wish && line('Neuer Wunsch', '12.01. · offen')}
              <div className='bar7'>
                {original('02', 'PDF P-17 · S. 1 · Z. 2')}
                {wish && original('M', 'M-4 · Abs. 2')}
              </div>
            </div>
            {wish && (
              <p>
                Rückfrage nur zu 02 · Können Sie statt des bestätigten 10.01.
                den 12.01. bestätigen?
              </p>
            )}
          </>
        ) : (
          <p>
            Original nicht freigegeben oder nicht gewählt. Keine sichere
            Zuordnung.
          </p>
        )}
        <Disclosure>
          <CollapsibleTrigger>Weitere Nachrichten</CollapsibleTrigger><CollapsibleContent keepMounted>
          {field('later', 'M-5 bestätigt nur 01')}
        </CollapsibleContent></Disclosure>
      </>
    );
  }
  function advance(next: string) {
    if (!run?.ok) return;
    setMessage('');
    if (!c.enabled('Vorschlag')) return setMessage('Vorschläge gesperrt.');
    if (next !== 'Entwurf' && !c.approvalOk)
      return setMessage('Berechtigung prüfen.');
    if (next === 'Entwurf' || next === 'Freigegeben')
      return setRun({ ...run, stage: next });
    if (!['Freigegeben', 'Teilweise'].includes(run.stage)) return;
    if (
      d.goals.includes('O4') &&
      c.output.communication.includes('Probe') &&
      (!c.can('Versandprobe') || !c.enabled('Versandprobe'))
    )
      return setMessage('Versandprobe nicht freigegeben.');
    setRun({
      ...run,
      stage: next,
      effects: run.effects.map((effect, i) =>
        effect.receipt || (next === 'Teilweise' && i > 0)
          ? effect
          : { ...effect, receipt: 'L-' + run.token + '-' + effect.goal },
      ),
    });
  }
  return (
    <>
      {proof && (
        <div
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setProof('');
            }
          }}
        >
          <h2 tabIndex={-1} data-original=''>
            Original · Muster
          </h2>
          <p>Unveränderliche Quelle im Test</p>
          {proof === 'M' ? (
            <>
              {line(
                'M-4 · Absatz 2',
                'Bitte nur Position 02 am 12.01. liefern.',
              )}
              <p>Zitierter Alttermin 10.01. · nicht erneut buchen.</p>
            </>
          ) : proof === 'K' ? (
            <p>
              M-1 · Nachricht erhalten. M-2 · Prüfung gegen Gebühr möglich. M-3
              · Finanzierung auf diesem Weg ausgeschlossen.
            </p>
          ) : proof === 'G' ? (
            line('Prüfbericht · S. 2', 'G-4 · SN-8 · ' + s.value + ' °C')
          ) : proof === '01' ? (
            <>
              {line('P-17 · S. 1 · Z. 1', '01 · 08.01. bestätigt')}
              {s.later && c.body && line('M-5 · Abs. 1', '01 bleibt am 08.01.')}
            </>
          ) : (
            line('P-17 · S. 1 · Z. 2', '02 · 10.01. bestätigt')
          )}
          {action('back', 'Zurück', () => setProof(''))}
        </div>
      )}
      <div hidden={!!proof}>
        {pilot()}
        <Disclosure>
          <CollapsibleTrigger>Eingaben &amp; Gegenprobe</CollapsibleTrigger><CollapsibleContent keepMounted>
          {field('input', 'Testtext')}
          {field('ambiguous', 'Mehrere Treffer')}
          {field('foreign', 'Anderes Profil')}
          {field('duplicate', 'Wiederholung')}
          {field('noFile', 'Anlage fehlt')}
          {field('reply', 'Fachliche Antwort')}
          {field('elapsed', 'Wartezeit vorbei')}
          {field('row', 'Ausgewählte Zeile')}
        </CollapsibleContent></Disclosure>
        <div className='bar7'>
          {action(
            'test',
            'Probelauf starten',
            () => {
              setMessage('');
              const r = traceSample(d, c, s, problem);
              setRun({
                ...r,
                stage: r.ok ? 'Vorschlag' : 'Angehalten',
                token: createUuid(),
              });
            },
            true,
          )}
          {action('reset', 'Zurücksetzen', () => change(seed))}
          {action('probes', 'Weitere Gegenproben', probes)}
        </div>
        {run && (
          <section className='test7'>
            <h2>{run.stage}</h2>
            {run.errors.map((text) => (
              <p key={text}>{text}</p>
            ))}
            {run.log.length > 0 && (
              <Disclosure>
                <CollapsibleTrigger>Prüfschritte · {run.log.length}</CollapsibleTrigger><CollapsibleContent keepMounted>
                {run.log.map((text, i) => (
                  <p
                    key={
                      text +
                      '-' +
                      run.log.slice(0, i).filter((entry) => entry === text)
                        .length
                    }
                  >
                    {text}
                  </p>
                ))}
              </CollapsibleContent></Disclosure>
            )}
            {!run.ok ? (
              <p>Keine Wirkung. Auswahl und Regeln prüfen.</p>
            ) : (
              <>
                {line('Übergabe', run.id)}
                {run.effects.map((e) => (
                  <div key={e.goal} data-receipt={e.receipt}>
                    {line(
                      e.label,
                      e.receipt ? 'Belegt · ' + e.receipt.slice(-6) : 'Offen',
                    )}
                  </div>
                ))}
                {run.stage === 'Belegt' ? (
                  <p>Belege nur lokal · kein Versand.</p>
                ) : (
                  <div className='bar7'>
                    {run.stage === 'Vorschlag'
                      ? action(
                          'draft',
                          'Entwurf vormerken',
                          () => advance('Entwurf'),
                          true,
                        )
                      : run.stage === 'Entwurf'
                        ? action(
                            'approve',
                            'Freigabe simulieren',
                            () => advance('Freigegeben'),
                            true,
                          )
                        : action(
                            'execute',
                            run.stage === 'Teilweise'
                              ? 'Nur Fehlendes wiederholen'
                              : 'Wirkung simulieren',
                            () => advance('Belegt'),
                            true,
                          )}
                    {run.stage === 'Freigegeben' &&
                      c.output.review === 'Einzeln' &&
                      run.effects.length > 1 &&
                      action('partial', 'Teilausfall prüfen', () =>
                        advance('Teilweise'),
                      )}
                  </div>
                )}
              </>
            )}
            {message && <p role='alert'>{message}</p>}
          </section>
        )}
      </div>
    </>
  );
}
