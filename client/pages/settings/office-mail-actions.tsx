import { ButtonGroup } from '#components/ui/button-group';
import { Button } from '#components/ui/button';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Input } from '#components/ui/input';
import { Switch } from '#components/ui/switch';
import {
  localInstants,
  validTask as checkTask,
} from '../../../server/providers/crm/office-fall-time.js';
import type { Held } from './office-journal.js';
import { blocked, icons } from './office-preview-config.js';
import { createUuid } from '@nocobase/app-client';
import { useState, useLayoutEffect, useRef, useId } from 'react';
import {
  BadgeCheck,
  CalendarClock,
  ChevronDown,
  CornerDownLeft,
  Ellipsis,
  FileText,
  Folder,
  ListChecks,
  Mail,
  Zap,
} from 'lucide-react';

const actions = [
  ['Anhänge ablegen', Folder, 'Dateien', 18],
  ['Bestellung erfassen', FileText, 'Auftragszeilen', 17],
  ['Aufgaben erkennen', ListChecks, 'Aufgaben', 11],
  ['Weiterleiten', CornerDownLeft, 'Entwürfe', 6],
  ['Termin reservieren', CalendarClock, 'Kalender', 12],
  ['Antworten', Mail, 'Entwürfe', 6],
] as const;
export type Selection = {
  attachment?: boolean;
  index: number;
  event: boolean;
  error?: string;
};
export type Result = {
  message?: string;
  status?: string;
  key: string;
  view: number;
  summary: string;
};
type Sample = Record<string, string>;
type Letter = { id: string; address: string; subject: string; sent: boolean };
export function Tools({
  config,
  text,
  children,
  ids,
  sent,
  active,
  start,
  isolate,
  detail = false,
  automatic = false,
}: {
  config: Sample;
  text: string;
  children?: React.ReactNode;
  ids: string[];
  sent: boolean;
  active?: Selection;
  start: (v: Selection, origin?: HTMLButtonElement) => void;
  isolate?: (id: string) => void;
  detail?: boolean;
  automatic?: boolean;
}) {
  const [choice, setChoice] = useState<{ index: number; ids: string }>();
  const selectionKey = JSON.stringify(ids);
  const choose = choice?.ids === selectionKey;
  const chooser = useRef<HTMLDivElement>(null);
  const choiceTrigger = useRef<HTMLButtonElement>(null);
  const [more, setMore] = useState(false);
  const extraId = useId();
  const promptId = useId();
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const moreActions = useRef<HTMLDivElement>(null);
  const [trigger, setTrigger] = useState(0);
  const buttons = actions
    .map(([, , target], i) => ({ target, i }))
    .sort(
      (a, b) => +config['a' + a.i + '.order'] - +config['a' + b.i + '.order'],
    )
    .map(({ target, i }) => {
      const get = (key: string) => config['a' + i + '.' + key];
      const label = get('label');
      const Icon = (actions[icons.indexOf(get('icon'))] ?? actions[i])[1];
      if (
        blocked(config, i) ||
        config.link !== '1' ||
        get('enabled') !== '1' ||
        (automatic
          ? get('mode') === '0'
          : get('mode') === '1' ||
            (get('view') !== '4' && !(detail && get('view') === '5')) ||
            get('place') === (detail ? '1' : '2') ||
            get('show') !== '1' ||
            (i === 4 || (get('mode') !== '0' && get('source') === '1')) !==
              sent ||
            (ids.length > 1 && get('batch') !== '1'))
      )
        return null;
      const contains = (key: string) =>
        text.toLowerCase().includes(get(key).trim().toLowerCase());
      const error =
        blocked(config, i) ||
        (automatic &&
        get('source') === '0' &&
        config.eventFolder !== 'Posteingang'
          ? 'Die Nachricht liegt außerhalb des eingestellten Ordners.'
          : !contains('filter') || (get('except').trim() && contains('except'))
            ? 'Filter oder Ausnahme verhindert den Start.'
            : !ids[0]
              ? 'Markiere eine Nachricht.'
              : automatic && trigger !== +get('source')
                ? 'Anderes Ereignis gewählt.'
                : (i === 4 ||
                      (get('mode') !== '0' && get('source') === '1')) !== sent
                  ? 'Richtung der Mail passt nicht.'
                  : ids.length > 1
                    ? 'Bitte eine einzelne Nachricht wählen.'
                    : undefined);
      return automatic ? (
        <Button
          variant='ghost'
          type='button'
          data-office-action=''
          key={i}
          data-ak='event'
          data-r9-control='AK9.event'
          data-v={i}
          onClick={(event) =>
            start({ index: i, event: true, error }, event.currentTarget)
          }
        >
          <Zap />
          <span>{label}</span>
        </Button>
      ) : (
        <Button
          variant='ghost'
          type='button'
          data-office-action=''
          key={i}
          className='mini h-auto min-h-(--office-touch-target)! max-w-full text-start whitespace-normal wrap-anywhere'
          data-ak='start'
          data-r9-control='AK9.start'
          title={label + ' · ' + target}
          data-v={i}
          aria-pressed={i === active?.index}
          onClick={(event) => {
            if (ids.length > 1 && isolate) {
              choiceTrigger.current = event.currentTarget;
              setChoice(
                choose && choice.index === i
                  ? undefined
                  : { index: i, ids: selectionKey },
              );
            } else {
              start({ index: i, event: false, error }, event.currentTarget);
            }
          }}
        >
          <Icon />
          <span>{label}</span>
        </Button>
      );
    })
    .filter(Boolean);
  const chooserOpen = Boolean(
    choose &&
    isolate &&
    ids.length > 1 &&
    buttons.some((button) => button?.key === String(choice.index)),
  );
  if (choice && !chooserOpen) setChoice(undefined);
  if (more && buttons.length <= 3) setMore(false);
  useLayoutEffect(() => {
    if (chooserOpen) chooser.current?.querySelector('button')?.focus();
    else {
      const opener = choiceTrigger.current;
      choiceTrigger.current = null;
      if (
        opener &&
        opener.ownerDocument.activeElement === opener.ownerDocument.body
      )
        (opener.isConnected ? opener : moreTrigger.current)?.focus();
    }
  }, [chooserOpen, choice?.index]);
  useLayoutEffect(() => {
    if (more) moreActions.current?.querySelector('button')?.focus();
  }, [more]);
  if (automatic)
    return (
      <Disclosure data-fold='events'>
        <CollapsibleTrigger>
          Automatischen Start prüfen
          <ChevronDown />
        </CollapsibleTrigger>
        <CollapsibleContent keepMounted>
          <div>
            <div
              className='aField [&>[data-slot=field]]:col-span-full'
              data-r9-control='AK9.field.s.trigger'
            >
              <OfficeSelect
                label='Ereignis'
                placeholder='—'
                required
                value={String(trigger)}
                onChange={(id) => setTrigger(Number(id))}
                options={[
                  'Eingang',
                  'Gesendet',
                  'Datei',
                  'Datensatzänderung',
                  'Zeitpunkt',
                  'Antwort fehlt',
                ].map((name, i) => ({ id: String(i), name }))}
              />
            </div>
            <div className='aRow'>{buttons}</div>
          </div>
        </CollapsibleContent>
      </Disclosure>
    );
  if (!ids[0]) return <div className='aRow'>{children}</div>;
  return (
    <>
      <div className='aRow'>
        {buttons.slice(0, 3)}
        {buttons.length > 3 && (
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-ak='more'
            data-r9-control='AK9.more'
            ref={moreTrigger}
            aria-pressed={more}
            aria-expanded={more}
            aria-controls={more ? extraId : undefined}
            className='min-h-(--office-touch-target)!'
            onClick={() => {
              if (more) setChoice(undefined);
              setMore(!more);
            }}
          >
            <Ellipsis />
            <span>Mehr</span>
          </Button>
        )}
        {children}
      </div>
      {more && buttons.length > 3 && (
        <div
          id={extraId}
          className='aRow'
          ref={moreActions}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            setMore(false);
            moreTrigger.current?.focus();
          }}
        >
          {buttons.slice(3)}
        </div>
      )}
      {chooserOpen && isolate && (
        <ButtonGroup
          data-office-cluster='control'
          aria-labelledby={promptId}
          className='aRow w-full min-w-0 border-t pt-3'
          ref={chooser}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            setChoice(undefined);
            choiceTrigger.current?.focus();
          }}
        >
          <span id={promptId} className='col-span-full min-w-0 wrap-anywhere'>
            Für die getrennte Prüfung eine Nachricht auswählen
          </span>
          {ids.map((id) => (
            <Button
              variant='ghost'
              data-office-action=''
              className='min-h-(--office-touch-target)! max-w-full whitespace-normal wrap-anywhere'
              key={id}
              type='button'
              onClick={(event) => {
                const workspace = event.currentTarget.closest('#ak9');
                setChoice(undefined);
                isolate(id);
                requestAnimationFrame(() =>
                  Array.from(
                    workspace?.querySelectorAll<HTMLButtonElement>(
                      '[data-ak="mark"]',
                    ) ?? [],
                  )
                    .find((button) => button.dataset.v === id)
                    ?.focus(),
                );
              }}
            >
              {id}
            </Button>
          ))}
        </ButtonGroup>
      )}
    </>
  );
}
export function MailProposal(
  props: React.ComponentProps<typeof BoundMailProposal>,
) {
  const { action, letter, company, sample } = props;
  const prefix = 'a' + action.index + '.';
  const scope = JSON.stringify([
    sample.profile,
    sample.account,
    sample.scope,
    sample.revision,
    letter?.id,
    letter?.sent,
    company,
    action.index,
    action.event,
    action.attachment,
    sample[prefix + 'flow'],
    sample[prefix + 'version'],
    blocked(sample, action.index),
    sample.link,
    sample.attachments,
  ]);
  return (
    <div
      className='contents'
      onKeyDown={(event) => {
        if (
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          !(event.target instanceof Element) ||
          !event.currentTarget.contains(event.target) ||
          event.target.closest(
            '[role="listbox"], [role="combobox"][aria-expanded="true"]',
          )
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        props.close();
      }}
    >
      <BoundMailProposal data-office-cluster='panel' key={scope} {...props} />
    </div>
  );
}

function BoundMailProposal({
  action,
  stored,
  hold,
  later,
  letter,
  company,
  sample,
  results,
  partial,
  restart,
  save,
  close,
}: {
  action: Selection;
  stored?: Held;
  hold: (value: Held | undefined) => void;
  later: () => void;
  letter?: Letter;
  company?: 'B-17' | 'B-42';
  sample: Sample;
  results: Result[];
  partial: (items: Result[]) => void;
  restart: () => void;
  save: (items: Result[]) => void;
  close: () => void;
}) {
  const i = action.index;
  const sourceError =
    action.error ||
    blocked(sample, i) ||
    (sample.link !== '1' ||
    sample['a' + i + '.enabled'] !== '1' ||
    sample['a' + i + '.mode'] === (action.event ? '0' : '1')
      ? 'Aktion oder Quelle nicht freigegeben.'
      : '');
  const south = company ? company === 'B-42' : letter?.id === 'M-83';
  const storedSourceChanged =
    stored &&
    (stored.message !== letter?.id ||
      stored.index !== i ||
      stored.event !== action.event ||
      stored.company !== (south ? 'B-42' : 'B-17') ||
      stored.version !== sample['a' + i + '.version'] ||
      stored.flow !== sample['a' + i + '.flow']);
  if (sourceError || storedSourceChanged || !letter)
    return (
      <div
        className='aConfirm min-w-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]! [&_button]:min-h-(--office-touch-target)! [&_button]:max-w-full [&_button]:whitespace-normal'
        data-r9-part='confirmation'
      >
        <div className='aNote bad' data-r9-part='message13' role='alert'>
          {sourceError ||
            (storedSourceChanged
              ? 'Stand geändert. Bitte mit aktueller Auswahl neu starten.'
              : 'Bitte eine einzelne Nachricht wählen.')}
        </div>
        <div className='aRow'>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-ak='restart'
            data-r9-control='AK9.restart'
            onClick={restart}
          >
            Neu prüfen
          </Button>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-ak='cancel'
            data-r9-control='AK9.cancel'
            onClick={close}
          >
            Abbrechen
          </Button>
        </div>
      </div>
    );
  return (
    <ReadyMailProposal
      data-office-cluster='panel'
      action={action}
      company={company}
      stored={stored}
      hold={hold}
      later={later}
      letter={letter}
      south={south}
      sample={sample}
      results={results}
      partial={partial}
      restart={restart}
      save={save}
      close={close}
    />
  );
}

function ReadyMailProposal({
  action,
  company,
  stored,
  hold,
  later,
  letter,
  south,
  sample,
  results,
  partial,
  restart,
  save,
  close,
}: Omit<React.ComponentProps<typeof BoundMailProposal>, 'letter'> & {
  letter: Letter;
  south: boolean;
}) {
  const i = action.index;
  const submitted = useRef<string | null>(null);
  const [changed, setChanged] = useState(stored?.changed ?? false);
  const [unknown, setUnknown] = useState(stored?.unknown ?? false);
  const [verified, setVerified] = useState(false);
  const [fail, setFail] = useState(stored?.fail ?? '0');
  const [a, setA] = useState(stored?.a ?? !action.attachment),
    [b, setB] = useState(
      stored?.b ?? (!action.attachment && i !== 1 && i !== 4),
    );
  const [format, setFormat] = useState(stored?.format ?? 0),
    [recipient, setRecipient] = useState(
      stored?.recipient ?? (i === 5 ? 2 : -1),
    );
  const [attach, setAttach] = useState(stored?.attach ?? false),
    [price, setPrice] = useState(stored?.price ?? false);
  const [proposal, setProposal] = useState(() => createUuid());
  const [values, setValues] = useState<Record<string, string>>({
    unknown: action.attachment ? 'Technische Anlage' : 'Später klären',
    lang: 'Deutsch',
    subject: 'Lieferplanung',
    room: 'Telefon',
    date: '2027-01-12',
    at: '10:00',
    date2: '2027-01-14',
    at2: '10:00',
    zone: sample.zone,
    due: '2026-12-21',
    due1: '2026-12-21',
    time: '09:00',
    time1: '09:00',
    priority: 'Normal',
    priority1: 'Normal',
    owner: sample.owner,
    owner1: sample.owner,
    kind: 'Aufgabe',
    kind1: 'Aufgabe',
    ...stored?.values,
  });
  const [quoted, setQuoted] = useState(stored?.quoted ?? false);
  const field = (
    k: string,
    title: string,
    type: string | string[] = 'text',
  ) => {
    const control = 'AK9.field.z.' + k;
    if (Array.isArray(type))
      return (
        <div
          className='aField [&>[data-slot=field]]:col-span-full'
          data-r9-control={control}
        >
          <OfficeSelect
            label={title}
            placeholder='—'
            required
            value={values[k]}
            options={type.map((name) => ({ id: name, name }))}
            onChange={(value) => {
              setValues({ ...values, [k]: value });
              setProposal(createUuid());
            }}
          />
        </div>
      );
    return (
      <label className='aField'>
        <span>{title}</span>
        <Input
          data-r9-control={control}
          value={values[k]}
          onChange={(e) => setValues({ ...values, [k]: e.target.value })}
          type={type}
          maxLength={220}
        />
      </label>
    );
  };
  const task = (n: number) => {
    const j = n ? '' : '1';
    return (
      <>
        <div className='aRow'>
          {field('due' + j, 'Fällig', 'date')}
          {field('time' + j, 'Um', 'time')}
          {field('priority' + j, 'Priorität', ['Normal', 'Hoch'])}
        </div>
        <Disclosure>
          <CollapsibleTrigger>
            Zuständigkeit &amp; Erinnerung
            <ChevronDown />
          </CollapsibleTrigger>
          <CollapsibleContent keepMounted>
            <div>
              {field('owner' + j, 'Intern verantwortlich')}
              {field('kind' + j, 'Typ', ['Aufgabe', 'Wiedervorlage'])}
              <div className='aLine'>
                <span>Erinnerung</span>
                <b>
                  {sample.days} Tage · {values.zone}
                </b>
              </div>
            </div>
          </CollapsibleContent>
        </Disclosure>
      </>
    );
  };
  const taskDetail = (n: number) =>
    ['kind', 'owner', 'due', 'time', 'priority']
      .map((k) => values[k + (n ? '' : '1')])
      .join(' · ');
  const validTask = (j: string) =>
    checkTask(values, j, sample.allowNoDate === '1');
  const times = (suffix: string) =>
    localInstants(values['date' + suffix], values['at' + suffix], values.zone);
  const slotError = () => {
    const first = times(''),
      second = times('2');
    return (
      !values.room.trim() ||
      !values.subject.trim() ||
      (a && first.length !== 1) ||
      (b && second.length !== 1) ||
      (a &&
        b &&
        Math.abs(Date.parse(second[0]) - Date.parse(first[0])) <
          minutes * 60000)
    );
  };

  const [minutes, setMinutes] = useState(stored?.minutes ?? +sample.minutes);
  const label = sample['a' + i + '.label'];
  const [, , target, view] = actions[i];
  const no = south ? 'K-42' : sample.num,
    po = south ? 'PO 4720' : sample.code;
  useLayoutEffect(() => {
    hold(
      letter && !action.error
        ? {
            message: letter.id,
            index: i,
            event: action.event,
            version: sample['a' + i + '.version'],
            flow: sample['a' + i + '.flow'],
            company: south ? 'B-42' : 'B-17',
            a,
            b,
            format,
            recipient,
            price,
            attach,
            quoted,
            unknown,
            fail,
            minutes,
            changed,
            values,
          }
        : undefined,
    );
    return () => {
      hold(undefined);
    };
  });
  const address =
    recipient === 2
      ? letter?.address
      : recipient === 1
        ? 'planung@partner.example'
        : recipient === 0
          ? sample.recipient
          : '';
  const filename = (kind: string) =>
    sample.pattern
      .replaceAll('{Kundennummer}', no)
      .replaceAll('{Bestellnummer}', po.split(' ').at(-1) ?? po)
      .replaceAll('{Belegdatum}', '2026-12-18')
      .replaceAll('{Dokumentart}', kind)
      .replaceAll(
        '{Endung}',
        kind === 'Bestellung' && format === 1 ? 'docx' : 'pdf',
      );
  const draft =
    po +
    (values.lang === 'Deutsch' ? ' · Termine · ' : ' · Dates · ') +
    address +
    ' · 02: 12.01.2027' +
    (b ? ' · 03: 19.01.2027' : '') +
    (attach ? ' · ' + filename('Bestellung') : '') +
    (quoted ? ' · ' + letter?.subject : '') +
    ' · ' +
    sample.signature;
  const names = [
    [filename('Bestellung'), filename('Rechnung')],
    [po + ' / 02 · Profil A · 24 t', po + ' / 03 · Profil B · 8 t'],
    ['Bestätigung senden', 'Liefertermin zu ' + po + ' / 02 klären'],
    [draft],
    [values.date + ' · ' + values.at, values.date2 + ' · ' + values.at2],
    [draft],
  ][i];
  const parts = (
    i === 0 && values.unknown === 'Technische Anlage'
      ? [...names, filename('Technik')]
      : names
  )
    .map((name, n) => ({
      message: letter?.id,
      status: i === 4 ? 'Vorläufig' : undefined,
      key: [
        sample.profile,
        sample.account,
        sample['a' + i + '.flow'],
        sample['a' + i + '.version'],
        no,
        i,
        i === 4 ? 'Q-9' : i <= 2 ? po : letter?.id,
        n,
      ].join('|'),
      view,
      summary: [
        no,
        name,
        i === 1
          ? n
            ? '19.01.2027'
            : '12.01.2027'
          : i === 2
            ? taskDetail(n)
            : i === 4
              ? minutes +
                ' min · vorläufig · ' +
                values.subject +
                ' · ' +
                values.room +
                ' · ' +
                values.zone
              : i === 0
                ? (n === 0
                    ? sample.folder
                    : n === 1
                      ? sample.docTarget
                      : 'Technik · Technische Anlage') + ' / 2027'
                : 'Entwurf',
      ].join(' · '),
    }))
    .filter((_, n) => n === 2 || (n ? b : a));
  const slots = parts.filter((p) => results.some((r) => r.key === p.key));
  const note: Result = {
    message: letter?.id,
    status: 'Offen',
    key: JSON.stringify([sample.profile, sample.account, no, 'Q-9', 'Vermerk']),
    view: 9,
    summary: [
      no,
      values.subject,
      'Anfrage vom 18.12.2026 um 13 Uhr an ' + letter?.address,
      sample.calendarName,
      ...parts.map((p) => p.summary),
    ].join(' · '),
  };
  const missing =
    i === 4 && slots.length > 0 && !results.some((r) => r.key === note.key);
  const collision = values.date2 === '2027-01-14' && values.at2 === '10:00';
  const dst = (k: string) =>
    !!values['date' + k] &&
    !!values['at' + k] &&
    !!values.zone.trim() &&
    times(k).length !== 1;
  const error =
    (changed
      ? 'Stand geändert. Bitte mit aktueller Auswahl neu starten.'
      : '') ||
    (i === 1 && format === 2 && sample.ocr !== '1'
      ? 'Texterkennung ist gesperrt.'
      : '') ||
    (i === 0 &&
    (!sample.folder.trim() ||
      !sample.docTarget.trim() ||
      !sample.pattern.trim() ||
      names.some((n) => /[\\/:*?"<>|{}]/.test(n)))
      ? 'Ordner oder Namensmuster korrigieren.'
      : '') ||
    (i === 4 && b && collision
      ? 'Zweiter Termin kollidiert mit einem fremden Eintrag.'
      : '') ||
    (i === 4 && ((a && dst('')) || (b && dst('2')))
      ? 'Zeitumstellung. Eine eindeutige Uhrzeit wählen.'
      : '') ||
    ((!company && letter.id === 'M-89' && [1, 2, 3].includes(i)) ||
    (!company && ['M-84', 'M-85', 'M-86'].includes(letter.id))
      ? 'Zuordnung prüfen. Keine Übernahme.'
      : letter.id === 'M-85' && [0, 1, 3].includes(i)
        ? 'Kein passender Anhang.'
        : !parts.length
          ? 'Mindestens einen Eintrag wählen.'
          : !missing && slots.length === parts.length
            ? 'Bereits übernommen.'
            : format >= 3
              ? 'Beleg gesperrt oder unklar.'
              : i === 2 && ((a && !validTask('1')) || (b && !validTask('')))
                ? 'Fälligkeit, Zeit oder Zuständigkeit fehlt.'
                : i === 4 &&
                    (!Number.isInteger(minutes) ||
                      minutes <= 0 ||
                      minutes > 480 ||
                      slotError())
                  ? 'Dauer oder Zeit prüfen.'
                  : (i === 3 || i === 5) &&
                      (!address ||
                        (attach && (price || sample.attachments !== '1')))
                    ? 'Empfänger oder Preisfreigabe prüfen.'
                    : '');
  function commit() {
    const operation = JSON.stringify([proposal, missing]);
    if (error || unknown || submitted.current === operation) return;
    submitted.current = operation;
    if (i !== 4) {
      save(parts.filter((p) => !slots.some((x) => x.key === p.key)));
      return;
    }
    if (missing) {
      save([note]);
      return;
    }
    if (fail === '2') {
      setUnknown(true);
      return;
    }
    if (fail === '1') {
      partial(parts);
      return;
    }
    save([...parts, note]);
  }
  const toggle = (
    k: string,
    title: string,
    v: boolean,
    change: (x: boolean) => void,
  ) => (
    <label className='aField'>
      <span>{title}</span>
      <Switch
        data-r9-control={'AK9.field.z.' + k}
        checked={v}
        onCheckedChange={(checkedNow) => {
          change(checkedNow);
          setProposal(createUuid());
        }}
      />
    </label>
  );
  return (
    <>
      <div
        style={{ display: 'contents' }}
        data-proposal={proposal}
        onChangeCapture={() => setProposal(createUuid())}
      >
        <h2>{label}</h2>
        <p>
          {action.event ? 'Ereignis' : 'Manuell'} · V
          {sample['a' + i + '.version']} · {letter?.id}
        </p>
        {!action.error && letter && !missing && !unknown && (
          <>
            {i === 0 && (
              <>
                <h2>Originale ablegen</h2>
                <p>
                  {sample.app} · {no} / {sample.folder} / 2027
                </p>
              </>
            )}
            {i === 0 &&
              field('unknown', 'Unbekannter Anhang', [
                'Später klären',
                'Technische Anlage',
              ])}
            {i < 2 && (
              <div
                className='aField [&>[data-slot=field]]:col-span-full'
                data-r9-control='AK9.field.z.format'
              >
                <OfficeSelect
                  label={i ? 'Original' : 'Beleg'}
                  placeholder='—'
                  required
                  value={String(format)}
                  onChange={(id) => {
                    setFormat(Number(id));
                    setProposal(createUuid());
                  }}
                  options={(i
                    ? [
                        'PDF',
                        'Word-Tabelle',
                        'Scan',
                        'Geschützt',
                        'Unklare Lieferzeile',
                      ]
                    : ['Original-PDF', 'Word', 'Scan', 'Nicht lesbar']
                  ).map((name, j) => ({ id: String(j), name }))}
                />
              </div>
            )}
            {i === 2 && (
              <p>2 neue Bitten · Zitat und bestehende Aufgabe ausgelassen</p>
            )}
            {i === 3 || i === 5 ? (
              <>
                <div className='aRow'>
                  {(i === 3 ? [0, 1] : [2]).map((n) => (
                    <Button
                      variant='ghost'
                      type='button'
                      data-office-action=''
                      key={n}
                      data-ak='who'
                      data-r9-control='AK9.who'
                      data-v={n}
                      aria-pressed={recipient === n}
                      onClick={() => {
                        setRecipient(n);
                        setProposal(createUuid());
                      }}
                    >
                      {n === 2
                        ? 'Antwort an ' + letter.address
                        : sample.forward +
                          ' · ' +
                          (n ? 'Planung' : sample.brand)}
                    </Button>
                  ))}
                </div>
                <div className='aRow'>
                  {field('lang', 'Sprache', ['Deutsch', 'Englisch'])}
                  {toggle('second', 'Auch 03', b, setB)}
                </div>
                {toggle(
                  'quoted',
                  'Ursprüngliche Nachricht zitieren',
                  quoted,
                  setQuoted,
                )}
                {toggle('attach', 'Original-PDF anhängen', attach, setAttach)}
                {toggle(
                  'flag',
                  'Ohne Preise · Preis im Original',
                  price,
                  setPrice,
                )}
                {address ? (
                  <p
                    dir='auto'
                    className='aMail min-w-0 text-start wrap-anywhere'
                    data-r9-part='message13'
                  >
                    {draft}
                  </p>
                ) : (
                  <p>Empfängerrolle zuerst klären.</p>
                )}
              </>
            ) : (
              names.map((name, n) => (
                <section
                  className='aResult'
                  data-r9-part='proposal'
                  key={n ? 'second' : 'first'}
                >
                  {toggle(
                    i === 0
                      ? n
                        ? 'invoice'
                        : 'original'
                      : i === 4
                        ? 'slots.' + n
                        : n
                          ? 'two'
                          : 'one',
                    name,
                    n ? b : a,
                    n ? setB : setA,
                  )}
                  {i === 2 && (n ? b : a) && task(n)}
                  {i === 4 && (
                    <div className='aRow'>
                      {field(n ? 'date2' : 'date', 'Datum', 'date')}
                      {field(n ? 'at2' : 'at', 'Beginn', 'time')}
                    </div>
                  )}
                  {i === 1 && (
                    <>
                      <div className='aLine'>
                        <span>Bisher bestätigt</span>
                        <b>{n ? '17.01.2027' : '10.01.2027'}</b>
                      </div>
                      <div className='aLine'>
                        <span>Neuer Wunsch</span>
                        <b>{n ? '19.01.2027' : '12.01.2027'}</b>
                      </div>
                    </>
                  )}
                </section>
              ))
            )}
            {i === 2 && (
              <>
                <h2>Welche Frist soll gelten?</h2>
                <div className='aRow'>
                  {['2026-12-18', '2026-12-21'].map((d, j) => (
                    <Button
                      variant='ghost'
                      type='button'
                      data-office-action=''
                      key={d}
                      data-ak='due'
                      data-r9-control='AK9.due'
                      data-v={d}
                      onClick={() => {
                        setValues({ ...values, due: d, due1: d });
                        setProposal(createUuid());
                      }}
                    >
                      {j ? 'Nächster Werktag' : 'Heute'}
                    </Button>
                  ))}
                </div>
              </>
            )}
            {i === 1 && (
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                data-ak='concurrent'
                data-r9-control='AK9.concurrent'
                onClick={() => setChanged(true)}
              >
                Zwischenänderung simulieren
              </Button>
            )}
            {i === 4 && (
              <>
                {collision && (
                  <>
                    <div className='aNote bad'>
                      Am 14.01. um 10 Uhr bereits belegt.
                    </div>
                    <Button
                      variant='ghost'
                      type='button'
                      data-office-action=''
                      data-ak='free'
                      data-r9-control='AK9.free'
                      onClick={() => {
                        setValues({ ...values, at2: '11:00' });
                        setProposal(createUuid());
                      }}
                    >
                      11 Uhr wählen · noch nicht angeboten
                    </Button>
                  </>
                )}
                <label className='aField'>
                  <span>Dauer in Minuten</span>
                  <Input
                    data-r9-control='AK9.field.z.minutes'
                    type='number'
                    value={minutes}
                    onChange={(e) => setMinutes(Number(e.target.value))}
                  />
                </label>
                {field('subject', 'Thema')}
                {field('room', 'Ort')}
                {field('zone', 'Zeitzone')}
                <small>
                  {sample.calendarName} · vorläufig, ohne Gäste. Ein Vermerk bei{' '}
                  {no}.
                </small>
                <div
                  className='aField [&>[data-slot=field]]:col-span-full'
                  data-r9-control='AK9.field.z.fail'
                >
                  <OfficeSelect
                    label='Gegenprobe'
                    placeholder='—'
                    required
                    value={fail}
                    onChange={(id) => {
                      setFail(id);
                      setProposal(createUuid());
                    }}
                    options={[
                      'Normal',
                      'Vermerk scheitert',
                      'Status unbekannt',
                    ].map((name, n) => ({ id: String(n), name }))}
                  />
                </div>
              </>
            )}
          </>
        )}
      </div>
      <div
        className='aConfirm min-w-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]! [&_button]:min-h-(--office-touch-target)! [&_button]:max-w-full [&_button]:whitespace-normal'
        data-r9-part='confirmation'
      >
        {missing && <div role='status'>Reserviert, Vermerk fehlt.</div>}
        {verified && (
          <div role='status'>
            Im Musterziel geprüft · kein weiterer Treffer.
          </div>
        )}
        {error ? (
          <>
            <div className='aNote bad' data-r9-part='message13' role='alert'>
              {error}
            </div>
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              data-ak='restart'
              data-r9-control='AK9.restart'
              onClick={restart}
            >
              Neu prüfen
            </Button>
          </>
        ) : unknown ? (
          <>
            <div role='status'>Status unbekannt. Zuerst beim Ziel prüfen.</div>
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              className='strong'
              data-ak='reconcile'
              data-r9-control='AK9.reconcile'
              onClick={() => {
                setUnknown(false);
                setFail('0');
                setVerified(true);
                setProposal(createUuid());
              }}
            >
              Beim Ziel nachsehen
            </Button>
          </>
        ) : (
          <div className='aRow'>
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              className='strong'
              key={proposal}
              data-v={proposal}
              data-ak='commit'
              data-r9-control='AK9.commit'
              onClick={commit}
            >
              <BadgeCheck />
              {missing
                ? 'Nur Vermerk nachholen'
                : parts.length + ' · ' + target + ' übernehmen'}
            </Button>
          </div>
        )}
        <div className='aRow'>
          {!action.error && letter && (
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              data-ak='later'
              data-r9-control='AK9.later'
              onClick={later}
            >
              Später klären
            </Button>
          )}
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-ak='cancel'
            data-r9-control='AK9.cancel'
            onClick={close}
          >
            Abbrechen
          </Button>
        </div>
      </div>
    </>
  );
}
