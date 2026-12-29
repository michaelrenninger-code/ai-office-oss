import {Input} from '#components/ui/input';
import {Button} from '#components/ui/button';
import {ValidatedInput} from '#components/office/validated-input';
import {Checkbox} from '#components/ui/checkbox';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import { SecurityStatus } from './office-security.js';
import { TimeChoices } from './office-calendar.js';
import { ProviderProbe } from './office-editor-provider.js';
import { personalTimestamp } from './office-field-data.js';
import { useState } from 'react';
import {
  BadgeCheck,
  CirclePlus,
  CircleMinus,
  Mail,
  CalendarDays,
  Contact,
  ListTodo,
  MessagesSquare,
  Eye,
  PencilLine,
  Lock,
  TriangleAlert,
  KeyRound,
  ShieldCheck,
  User,
  Users,
  Plug,
  Repeat,
  Globe,
  Layout,
  X,
  Circle,
  Play,
  Monitor,
  Sun,
  Moon,
  ListChecks,
} from 'lucide-react';
import {
  ruleProbe,
  fieldError,
  optionsFor,
  type FieldSpec,
} from './office-field-data.js';

const symbols: Record<string, (typeof Circle)[]> = {
  services: [Mail, CalendarDays, Contact, ListTodo],
  channels: [MessagesSquare, Mail],
  roleName: [Eye, PencilLine, Lock],
  operations: [Eye, PencilLine],
  notice: [ListTodo, BadgeCheck, TriangleAlert],
  login: [KeyRound, ShieldCheck, Lock],
  release: [User, Users, Lock],
  rights: [Eye, PencilLine],
  connection: [Plug, Repeat],
  mailProvider: [Globe, Layout, Mail, MessagesSquare, ListTodo],
  linkState: [Plug, Lock, X],
};
const hints: Record<string, string[]> = {
  connection: [
    'Einen neuen Zugang testen',
    'Bisherigen Zugang bis zur Bestätigung behalten',
  ],
  services: [
    'Nachrichten im Postfach anzeigen',
    'Termine im Kalender anzeigen',
    'Kontaktdaten abgleichen',
    'Aufgaben übernehmen',
  ],
};
function attributes(key: string, id = '') {
  return { 'data-control-id': key, 'data-r9-control': key, 'data-id': id };
}
function Clock({
  current,
  set,
  zone,
  clockKey,
}: {
  clockKey: string;
  current: string;
  set: (v: string) => void;
  zone: string;
}) {
  const valid = !fieldError('Ruhezeit ab', current);
  const parts = valid ? current.split(':') : ['00', '00'];
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <>
      <div className='clockTop'>
        <label>
          Uhrzeit · HH:MM
          <Input
            maxLength={5}
            autoComplete='off'
            placeholder='08:30'
            type='text'
            aria-label='Uhrzeit · HH:MM'
            aria-invalid={!valid}
            value={current}
            onChange={(e) => set(e.target.value)}
            {...attributes('value.' + clockKey)}
          />
        </label>
        <div>
          {[-5, 5].map((n) => (
            <Button variant='ghost' data-office-action=''
              type='button'
              key={n}
              {...attributes('nudge', String(n))}
              disabled={!valid}
              onClick={() => {
                const time =
                  (Number(parts[0]) * 60 + Number(parts[1]) + 1440 + n) % 1440;
                set(pad(Math.floor(time / 60)) + ':' + pad(time % 60));
              }}
            >
              {n < 0 ? '− 5 Min.' : '+ 5 Min.'}
            </Button>
          ))}
        </div>
        <small>{zone}</small>
      </div>
      <TimeChoices value={current} change={set} />
      <div className='timeChoices'>
        <b>Stunde</b>
        <div>{units(0)}</div>
        <b>Minute</b>
        <div>{units(1)}</div>
      </div>
    </>
  );
  function units(i: number) {
    return Array.from({ length: i ? 12 : 24 }, (_, n) => {
      const v = pad(i ? n * 5 : n),
        label = (i ? 'Minute ' : 'Stunde ') + v;
      return (
        <Button variant='ghost' data-office-action=''
          type='button'
          key={v}
          {...attributes('clockUnit', i + '|' + v)}
          aria-pressed={valid && parts[i] === v}
          title={label}
          aria-label={label}
          onClick={() => set(parts.map((p, j) => (j === i ? v : p)).join(':'))}
        >
          {v}
        </Button>
      );
    });
  }
}
function Swatch({ index, label }: { index: number; label: string }) {
  const Icon = [Sun, Moon, Monitor][index] ?? Monitor;
  return (
    <span style={{ display: 'block', width: '100%' }}>
      <span
        style={{
          display: 'block',
          padding: '18px 10px',
          borderRadius: 12,
          background: [
            'var(--card)',
            'var(--foreground)',
            'linear-gradient(120deg,var(--card) 50%,var(--foreground) 50%)',
          ][index],
        }}
      >
        <span
          style={{
            display: 'block',
            height: 16,
            borderRadius: 10,
            background: 'color-mix(in srgb,var(--primary) 55%,transparent)',
            marginBottom: 12,
          }}
        />
        <span
          style={{
            display: 'block',
            height: 56,
            border: '2px solid var(--border)',
            borderRadius: 10,
          }}
        />
      </span>
      <Icon /> {label}
    </span>
  );
}
export function Expanded({
  profileId,
  slot,
  spec,
  field,
  current,
  values,
  change,
  original,
  flowNames,
  openFlow,
  tested,
  onTest,
  issue,
}: {
  profileId?: string;
  slot?: string;
  spec: FieldSpec;
  field: string;
  current: string;
  values: Record<string, string>;
  change: (k: string, v: string) => void;
  original: string;
  tested: boolean;
  onTest: () => void;
  issue: string;
  openFlow?: (reference: string) => void;
  flowNames: { id: string; name: string }[];
}) {
  const [elapsed, setElapsed] = useState('0'),
    [absent, setAbsent] = useState(false);
  const [securityRun, setSecurityRun] = useState(0);
  const [probeKey, setProbeKey] = useState('');
  const key = JSON.stringify([elapsed, absent]);
  const [impact, setImpact] = useState(false);
  const { id, multiple } = spec;
  const choices = optionsFor(spec, values);
  const selected = multiple ? current.split(', ').filter(Boolean) : [current];
  const set = (v: string) => change(field, v);
  const error = fieldError(field, current);
  const test = id.endsWith('Test') || id === 'keyState';
  const {
    Adresse,
    Kontoname,
    Verbindung,
    Richtung,
    Person,
    Rolle,
    Vorgänge,
    Anmeldung,
    Sitzung,
    Schlüssel,
    Ereignis,
    Kanäle,
    Zeitzone,
  } = values;
  const result: Record<string, string> = {
    keyState:
      Schlüssel === 'Gültiger Platzhalter'
        ? 'Gültiger Platzhalter · keine externe Verbindung'
        : 'Platzhalter fehlt oder ist ungültig',
    accountTest:
      Verbindung !== 'Verbunden' || !values.Dienste
        ? 'Zugriff gesperrt'
        : fieldError('Adresse', Adresse ?? '') ||
          [Kontoname, Adresse, Richtung].join(' · '),
    roleTest:
      Rolle === 'Gesperrt' || !values['Sichtbare Bereiche'] || !Vorgänge
        ? 'Kein Zugriff'
        : Rolle === 'Lesen' && Vorgänge !== 'Lesen'
          ? 'Die Rolle erlaubt nur Lesen.'
          : [values['Eigene Musterperson'] || Person, Rolle, Vorgänge].join(
              ' · ',
            ),
    securityTest: [Anmeldung, Sitzung, values.Umfang, values.Aufbewahrung].join(
      ' · ',
    ),
    ruleTest: ruleProbe(values, elapsed === '' ? -1 : Number(elapsed), absent),
    noticeTest: Kanäle
      ? [
          Ereignis,
          Kanäle,
          values['Ruhezeit ab'],
          values['Ruhezeit bis'],
          Zeitzone,
        ].join(' · ')
      : 'Kein Kanal gewählt',
  };
  return (
    <div id='expanded' className='arrive' data-r9-part='expanded'>
      <h2
        id='question'
        tabIndex={-1}
        className={spec.visibility === 'srOnly' ? 'srOnly' : ''}
        hidden={spec.visibility === 'hidden'}
      >
        {spec.question}
      </h2>
      <div id='form'>
        {test ? (
          <div className='record testRecord'>
            {id === 'ruleTest' && (
              <>
                <label>
                  Rabatt der Probe in Prozent
                  <ValidatedInput
                    type='number'
                    lower={0}
                    upper={100}
                    step='0.01'
                    value={current}
                    onChange={(e) => set(e.target.value)}
                  />
                </label>
                <label>
                  Nach wie vielen Stunden soll die Vertretung prüfen?{' '}
                  <ValidatedInput
                    type='number'
                    lower={1}

                    placeholder='Keine Frist'
                    value={values['Eskalation nach Stunden'] ?? ''}
                    onChange={(e) =>
                      change('Eskalation nach Stunden', e.target.value)
                    }
                  />
                </label>
                <small>
                  Die erste Rolle in der Liste prüft zuerst. Die zweite
                  übernimmt bei Abwesenheit oder Fristablauf.
                </small>
                <label>
                  Verstrichene Stunden in der Probe
                  <ValidatedInput
                    type='number'
                    lower={0}
                    value={elapsed}
                    onChange={(e) => setElapsed(e.target.value)}
                  />
                </label>
                <label>
                  <Checkbox

                    checked={absent}
                    onCheckedChange={(checkedNow) => setAbsent(checkedNow)}
                  />
                  Erste Rolle abwesend
                </label>
              </>
            )}

            <div className='line wrap'>
              <span className='icon'>
                <ListChecks />
              </span>
              <span className='grow'>
                <b role='status'>
                  {tested && (id !== 'ruleTest' || probeKey === key)
                    ? 'Lokale Probe · ' + (issue || result[id])
                    : 'Noch nicht geprüft'}
                </b>
                <small>{values['Name des Eintrags']}</small>
              </span>
            </div>
            <div className='note'>
              {id === 'keyState'
                ? 'Prüfe den Musterschlüssel für ' +
                  values.Anbieter +
                  '. Es werden keine Daten übertragen.'
                : id === 'ruleTest'
                  ? values.Vorgang +
                    ' · Muster ' +
                    current +
                    ' % · ' +
                    result[id] +
                    ' · laufende Anträge bleiben unverändert.'
                  : result[id]}
            </div>
            <Button variant='ghost' data-office-action=''
              type='button'
              {...attributes('probe')}
              className='tint'
              onClick={() => {
                if (id === 'securityTest') setSecurityRun((n) => n + 1);
                setProbeKey(key);
                onTest();
              }}
            >
              <Play />
              {tested ? 'Erneut prüfen' : 'Jetzt prüfen'}
            </Button>
            {id === 'securityTest' && tested && (
              <SecurityStatus key={securityRun} />
            )}
            {id === 'keyState' && profileId && (
              <ProviderProbe
                key={JSON.stringify([profileId, slot, values])}
                profileId={profileId}
                slot={slot ?? ''}
                values={values}
              />
            )}
          </div>
        ) : id.startsWith('quiet') ? (
          <Clock
            current={current}
            set={set}
            clockKey={id}
            zone={Zeitzone ?? ''}
          />
        ) : spec.choices.length && !choices.length ? (
          <div className='note'>
            Keine passende Auswahl. Bitte prüfe die vorherige Freigabe.
          </div>
        ) : choices.length ? (
          <>
            {(id === 'dateFormat' ||
              (id === 'zone' && values.Datumsformat)) && (
              <p className='note' role='status'>
                {personalTimestamp('2026-12-17T23:30:00Z', values)}
              </p>
            )}
            {id === 'key' && (
              <div className='note'>Nur Platzhalter verwenden.</div>
            )}
            {multiple && (
              <div className='multiCount' aria-live='polite'>
                <b>
                  {choices.filter((c) => selected.includes(c)).length} von{' '}
                  {choices.length} gewählt
                </b>{' '}
                Mehrere möglich
              </div>
            )}
            <div className={spec.layout}>
              {choices.map((o, i) => {
                const on = selected.includes(o);
                const SymbolIcon = symbols[id]?.[i] ?? Circle;
                const Indicator = on
                  ? BadgeCheck
                  : multiple
                    ? CirclePlus
                    : CircleMinus;
                return (
                  <Button variant='ghost' data-office-action=''
                    type='button'
                    key={o}
                    {...attributes('pick.' + id, o)}
                    className={choices.length > 5 ? 'option compact' : 'option'}
                    aria-pressed={on}
                    onClick={() =>
                      set(
                        multiple
                          ? choices
                              .filter((c) =>
                                c === o ? !on : selected.includes(c),
                              )
                              .join(', ')
                          : o,
                      )
                    }
                  >
                    {id === 'theme' ? (
                      <Swatch index={i} label={o} />
                    ) : (
                      <>
                        <span className='icon'>
                          <SymbolIcon />
                        </span>
                        <span className='grow'>
                          <b>{o}</b>
                          <small>{hints[id]?.[i]}</small>
                        </span>
                        <Indicator className='indicator' />
                      </>
                    )}
                  </Button>
                );
              })}
            </div>
            {id === 'member' && (
              <label>
                Eigene Musterperson
                <Input
                  type='text'
                  {...attributes('value.personOwn')}
                  aria-label='Eigene Musterperson'
                  value={values['Eigene Musterperson'] ?? ''}
                  maxLength={120}
                  placeholder='Name der Person'
                  onChange={(e) =>
                    change('Eigene Musterperson', e.target.value)
                  }
                />
              </label>
            )}
            {id === 'provider' && (
              <Disclosure data-section='custom'>
                <CollapsibleTrigger>Anderen Anbieter eintragen</CollapsibleTrigger><CollapsibleContent keepMounted>
                <div className='two'>
                  {['Eigener Anbieter', 'Eigener Modellname'].map((l, i) => (
                    <label key={l}>
                      {l}
                      <Input
                        type='text'
                        {...attributes(
                          i ? 'value.modelOwn' : 'value.providerOwn',
                        )}
                        aria-label={l}
                        value={values[l] ?? ''}
                        maxLength={120}
                        placeholder={
                          i ? 'Modellbezeichnung' : 'Name des Anbieters'
                        }
                        onChange={(e) => change(l, e.target.value)}
                      />
                    </label>
                  ))}
                </div>
                <div className='note'>{spec.note}</div>
              </CollapsibleContent></Disclosure>
            )}
            {(id === 'key' || id === 'linkState') && (
              <>
                <Button variant='ghost' data-office-action=''
                  type='button'
                  {...attributes('impact')}
                  aria-expanded={impact}
                  onClick={() => setImpact(!impact)}
                >
                  {id === 'key'
                    ? 'Betroffene Abläufe ansehen'
                    : 'Auswirkungen prüfen'}
                </Button>
                {impact && (
                  <div className='note'>
                    {flowNames.length
                      ? 'Abläufe im Profil zur Prüfung der Zuordnung'
                      : 'Keine abhängigen Abläufe.'}
                    <ul>
                      {flowNames.map(({ name, id: flowId }) => (
                        <li key={flowId}>
                          {openFlow ? (
                            <Button variant='ghost' data-office-action=''
                              type='button'
                              onClick={() => openFlow(flowId)}
                            >
                              {name}
                            </Button>
                          ) : (
                            name
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
            {id === 'linkState' && (
              <Button variant='ghost' data-office-action=''
                type='button'
                {...attributes('reconnect')}
                title='Nur Musterstatus, keine externe Verbindung'
                onClick={() => set('Verbunden')}
              >
                Erneut verbinden
              </Button>
            )}
          </>
        ) : (
          <label>
            {spec.label}
            <Input
              type='text'
              {...attributes('value.' + id)}
              aria-label={spec.label}
              maxLength={200}
              aria-invalid={!!error}
              value={current}
              placeholder={spec.placeholder}
              onChange={(e) => set(e.target.value)}
            />
          </label>
        )}
        {error && (
          <div role='alert' className='note'>
            {error}
          </div>
        )}
        {!test && id !== 'provider' && id !== 'key' && spec.note && (
          <div className='note'>{spec.note}</div>
        )}
        {id === 'theme' && (
          <Button variant='ghost' data-office-action=''
            type='button'
            {...attributes('undo')}
            onClick={() => set(original)}
          >
            Vorschau zurücknehmen
          </Button>
        )}
      </div>
    </div>
  );
}
