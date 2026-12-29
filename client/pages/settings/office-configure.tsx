import {expandSection} from '#components/office/expand-section';
import { OfficeSelect } from '#components/office/OfficeSelect';
import {Switch} from '#components/ui/switch';
import {Input} from '#components/ui/input';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Button} from '#components/ui/button';
import { useState } from 'react';
import { BadgeCheck, ChevronDown, Plug, Network } from 'lucide-react';
import {
  sections,
  reviewPreview,
  durationAnswer,
  icons,
  actionNames,
  triggerNames,
  blocked,
  problem,
  changedConfig,
  editPreview,
  type Config,
} from './office-preview-config.js';
import type { Version } from './office-draft.js';
import type { Table } from './use-office-profile.js';
export function Configure({
  saved,
  hideVoice,
  testLink,
  profileName,
  views,
  tables,
  versions,
  publish,
  back,
  focus,
  initial,
}: {
  saved: Config;
  hideVoice: boolean;
  testLink: () => void;
  profileName: string;
  views: string[];
  tables: Table[];
  versions: Version[];
  publish: (v: Config) => Promise<void>;
  back: () => void;
  focus: (v: number) => void;
  initial: number;
}) {
  const [s, setS] = useState(initial);
  const [index, setIndex] = useState(0);
  const [c, setC] = useState<Config>(
    hideVoice ? { ...saved, allowVoice: '0' } : saved,
  );
  const [question, setQuestion] = useState('');
  const answer = durationAnswer(question);
  const issues = reviewPreview(c);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const prefix = 'a' + index + '.';
  const a = (k: string) => c[prefix + k];
  const update = (k: string, v: string) => {
    setNotice('');
    setC(editPreview(c, k, v, saved));
  };
  const table = tables.find((t) => t.id === c.table);
  const choices = (items: string[], offset = 0) =>
    items.map((v, i) => [String(i + offset), v]);
  const direct = (items: string[]) => items.map((v) => [v, v]);
  function input(k: string, label: string, type: string | string[][] = 'text') {
    const key = k.startsWith('a.') ? prefix + k.slice(2) : k;
    const control = 'AK9.field.' + (k.includes('.') ? k : 'c.' + k);
    const v =
      key === 's.config'
        ? String(s)
        : key === 's.action'
          ? String(index)
          : (c[key] ?? '');
    const change = (v: string) => {
      if (key === 's.config') setS(+v);
      else if (key === 's.action') setIndex(+v);
      else update(key, v);
    };
    if (Array.isArray(type))
      return (
        <OfficeSelect
          className='aField'
          label={label}
          placeholder={type.find(([id]) => !id)?.[1] ?? '—'}
          required={!type.some(([id]) => !id)}
          data-r9-control={control}
          value={v}
          options={type.filter(([id]) => id).map(([id, name]) => ({ id, name }))}
          onChange={change}
        />
      );
    return (
      <label className='aField'>
        <span>{label}</span>
        {type === 'checkbox' ? (
          <Switch
            data-r9-control={control}


            checked={v === '1'}
            onCheckedChange={(checkedNow) => change(checkedNow ? '1' : '0')}
          />
        ) : (
          <Input
            data-r9-control={control}
            type={type}
            maxLength={220}
            value={v}
            onChange={(e) => change(e.target.value)}
          />
        )}
      </label>
    );
  }
  const toggle = (k: string, l: string) => input(k, l, 'checkbox');
  const line = (l: string, v: string) => (
    <div className='aLine' key={l}>
      <span>{l}</span>
      <b>{v}</b>
    </div>
  );
  const more = (l: string, v: React.ReactNode) => (
    <Disclosure>
      <CollapsibleTrigger>
        {l}
        <ChevronDown />
      </CollapsibleTrigger><CollapsibleContent keepMounted>
      <div>{v}</div>
    </CollapsibleContent></Disclosure>
  );
  const nav = (n: number, t: string) => (
    <Button variant='ghost' type='button' data-office-action=''
      data-ak='view'
      data-r9-control='AK9.view'
      data-v={n}
      onClick={() => focus(n)}
    >
      <span>{t}</span>
    </Button>
  );
  async function save() {
    const issue = problem(c, saved);
    if (issue) {
      setNotice(issue);
      return;
    }
    setBusy(true);
    try {
      await publish(changedConfig(c, saved));
    } catch {
      setNotice(
        'Einstellungen konnten nicht übernommen werden. Der Entwurf bleibt geöffnet.',
      );
      setBusy(false);
    }
  }
  return (
    <div
      style={{ display: 'contents' }}
      data-preview-config={s}
      data-dirty={JSON.stringify(saved) !== JSON.stringify(c)}
    >
      <h2>Arbeitsvorschau einrichten</h2>
      <p>Diese Auswahl gilt in der Vorschau für {profileName}.</p>
      {input('s.config', 'Einstellbereich', choices(sections, 1))}
      {s === 1 && (
        <>
          {input('s.action', 'Mini-Kachel', choices(actionNames))}
          {input('a.flow', 'Aktive Fassung', [
            ['AK-M' + index, 'Beispiel · V' + a('version')],
            ...versions
              .filter((v) => v.active && v.definition.kind !== 'chat')
              .map((v) => [v.flowId, v.definition.name + ' · V' + v.revision]),
          ])}
          {toggle('a.enabled', 'Aktiv')}
          {input(
            'a.mode',
            'Startart',
            choices(['Nur manuell', 'Nur automatisch', 'Beides']),
          )}
          {a('mode') !== '1' &&
            more(
              'Manuell · ' + a('label'),
              <>
                {input('a.label', 'Beschriftung')}
                {input('a.view', 'Ansicht', choices(views, 1))}
                {input(
                  'a.place',
                  'Startort',
                  choices(['Liste und Detail', 'Liste', 'Detail']),
                )}
                {input(
                  'a.icon',
                  'Symbol',
                  icons.map((v, i) => [v, actionNames[i]]),
                )}
                {input('a.order', 'Reihenfolge', 'number')}
                {toggle('a.show', 'Sichtbar')}
                {toggle('a.chat', 'Auch im Fachchat')}
                {index === 0 && toggle('a.batch', 'Mehrere getrennt ablegen')}
              </>,
            )}
          {a('mode') !== '0' &&
            more(
              'Automatisch · ' + triggerNames[+a('source')],
              <>
                {input('a.source', 'Ereignis', choices(triggerNames))}
                {input('eventFolder', 'Ordner')}
                {input('a.filter', 'Enthält')}
                {input('a.except', 'Ausnahme')}
                {input(
                  'a.repeat',
                  'Wiederholung',
                  choices(['Je Stand einmal', 'Nach Änderung']),
                )}
              </>,
            )}
          <p>
            Bei verknüpften Abläufen gelten Startart und Filter der aktiven
            Version.
          </p>
        </>
      )}
      {s === 2 && (
        <>
          {toggle('model', 'Modell verbunden')}
          {toggle('ocr', 'Texterkennung für Scans')}
          {line(
            'Agent',
            versions.find((v) => v.definition.agent)?.definition.agent ||
              'Keiner',
          )}
          {line('Wissen', c.edition ? 'V' + c.edition : 'Entzogen')}
          <p>Modelle, Skills und Rechte je Schritt im Ablauf festlegen.</p>
        </>
      )}
      {s === 3 && (
        <>
          {input('account', 'Musterkonto')}
          {input('alias', 'Eigener Alias')}
          {input('app', 'Dokumentspeicher')}
          {input('calendarName', 'Kalender')}
          {toggle('read', 'Mailtext lesen')}
          {toggle('attachments', 'Anhänge')}
          {toggle('storage', 'Dateien ablegen')}
          {toggle('calendar', 'Kalender lesen')}
          {toggle('block', 'Kalender blockieren')}
          {toggle('allowVoice', 'Diktat simulieren')}
          {toggle('cc', 'CC als Hinweis')}
          <Button variant='ghost' type='button' data-office-action=''
            data-ak='check'
            data-r9-control='AK9.check'
            onClick={() =>
              setNotice(
                ['Postfach', 'Anhänge', 'Dateien', 'Kalender']
                  .map(
                    (l, i) =>
                      l +
                      ' ' +
                      (c[['read', 'attachments', 'storage', 'calendar'][i]] ===
                      '1'
                        ? 'gewählt'
                        : 'gesperrt'),
                  )
                  .join(' · '),
              )
            }
          >
            <Plug />
            <span>Verbindung prüfen</span>
          </Button>
        </>
      )}
      {s === 4 && (
        <>
          {input('brand', 'Profilbezeichnung')}
          {input('sender', 'Absender')}
          {input('signature', 'Signatur')}
          {input('zone', 'Zeitzone')}
          {input('minutes', 'Termindauer in Minuten', 'number')}
          {input('defaultView', 'Startansicht', choices(views, 1))}
          {input('preferred', 'Bevorzugte Kachel', choices(actionNames))}
        </>
      )}
      {s === 5 && (
        <>
          {input('owner', 'Verantwortlich')}
          {input('days', 'Erinnerung nach Tagen', 'number')}
          {toggle('allowNoDate', 'Ohne Termin erlauben')}
          {line('Kanal', c.channel)}
          {line('Ende', c.end)}
          {nav(3, 'Rückfragen ansehen')}
        </>
      )}
      {s === 6 && (
        <>
          {input('role', 'Als Rolle testen', direct(['Eigentümer', 'Leser']))}
          {toggle('access', 'Vorschau zugelassen')}
          {toggle('crm', 'Verknüpfte Datensätze lesen')}
          {toggle('allowPrice', 'Preise bei Leserecht')}
          {toggle('write', 'Änderungen erlauben')}
          {toggle('allowRules', 'Regeln pflegen')}
          {toggle('link', 'Quellen ergänzen')}
          {input('level', 'Lesetiefe', 'number')}
          {input('period', 'Prüfzeitraum in Tagen', 'number')}
          {more(
            'Effektive Freigaben',
            <>
              {actionNames.map((name, i) =>
                line(name, blocked(c, i) ? 'Gesperrt' : 'Erlaubt'),
              )}
              {line('Versand', 'Gesperrt')}
            </>,
          )}
          <p>Das Fachprofil kann Zugriffe nur einschränken.</p>
        </>
      )}
      {s === 7 && (
        <>
          <h2>Quelle → Beziehung → Ziel</h2>
          {line('Quelle', c.account + ' · ' + c.addr)}
          {line('Zuordnung', c.primary + ' · ' + c.num + ' · ' + c.site)}
          {line('Schreibziel', c.code + ' / 02 · Wunsch')}
          {more(
            'Firma und Kontakt',
            <>
              {input('primary', 'Firma oder Akte')}
              {input('subject', 'Vorgangsart')}
              {input('num', 'Nummer als Text')}
              {input('scope', 'Nummernkreis')}
              {input('site', 'Werk oder Ort')}
              {input('code', 'Auftragsbezeichnung')}
              {input('nameA', 'Kontaktrolle')}
              {input('addr', 'Adresse')}
              {input('second', 'Zweite Firma')}
              {input('addrB', 'Zweite Adresse')}
              {input('validFrom', 'Gültig ab', 'date')}
              {input('validTo', 'Gültig bis', 'date')}
              {input('forward', 'Weiterleitung an')}
              {input('recipient', 'Empfängeradresse')}
            </>,
          )}
          {more(
            'Tabelle und Feld',
            <>
              {input('table', 'Tabelle', [
                ['', 'Bitte wählen'],
                ...tables.map((t) => [t.id, t.name]),
              ])}
              {input('field', 'Wunschfeld', [
                ['', 'Bitte wählen'],
                ...(table?.fields ?? [])
                  .filter(
                    (f) =>
                      !f.archived &&
                      f.read &&
                      f.write &&
                      !f.protected &&
                      ['Datum', 'Text'].includes(f.type),
                  )
                  .map((f) => [f.id, f.name]),
              ])}
              {line(
                'Passende Abläufe',
                versions
                  .filter((v) =>
                    v.definition.mapping.some(
                      (m) => m.binding?.table === c.table,
                    ),
                  )
                  .map((v) => v.definition.name)
                  .join(' · '),
              )}
            </>,
          )}
          {more(
            'Ablage je Dokumentart',
            <>
              {input('folder', 'Bestellungen')}
              {input('docTarget', 'Rechnungen')}
              {input('pattern', 'Namensmuster')}
              {line('Ordner-ID', 'FD-' + c.profile + '-B-17')}
            </>,
          )}
          <div className='aRow'>
            <Button variant='ghost' type='button' data-office-action=''
              data-ak='testLink'
              data-r9-control='AK9.testLink'
              onClick={testLink}
            >
              <Network />
              <span>Zuordnung testen</span>
            </Button>
            {nav(9, 'Zur Firma')}
          </div>
        </>
      )}
      {s === 8 && (
        <>
          {toggle('approve', 'Persönliche Übernahme erlaubt')}
          {toggle('autoFile', 'Eindeutige Originale automatisch ablegen')}
          <div className='aNote'>
            Entwürfe, Termine, Aufgaben und Änderungen brauchen deine letzte
            Bestätigung.
          </div>
          {line('Versand und Einladungen', 'Immer gesperrt')}
        </>
      )}
      {s === 9 && (
        <>
          {input('retention', 'Aufbewahrung in Tagen', 'number')}
          {line('Betrieb', 'Lokale Muster')}
          {nav(20, 'Ausführungen öffnen')}
        </>
      )}
      {issues.map((issue) => (
        <div className='aNote' key={issue.key} data-preview-issue={issue.key}>
          <p>{issue.reason}</p>
          <Button variant='ghost' type='button' data-office-action=''
            onClick={() => {
              setS(issue.section);
              requestAnimationFrame(() => {
                const el = document.querySelector<HTMLElement>(
                  '[data-preview-config] [data-r9-control="AK9.field.c.' +
                    issue.key +
                    '"]',
                );
                const group = el?.closest('[data-slot=collapsible]');
                if (group) expandSection(group,true);
                el?.focus();
              });
            }}
          >
            Zum Feld
          </Button>
          {issue.key === 'minutes' && (
            <label>
              Rückfrage zum Vorschlag
              <Input
                value={question}
                maxLength={300}
                onChange={(e) => setQuestion(e.target.value)}
              />
              {question && !answer && (
                <span>
                  Bitte eine eindeutige Dauer von 1 bis 480 Minuten angeben.
                </span>
              )}
            </label>
          )}
          {issue.value !== undefined && (
            <Button variant='ghost' type='button' data-office-action=''
              disabled={issue.key === 'minutes' && !!question && !answer}
              onClick={() => {
                const value =
                  issue.key === 'minutes' && answer
                    ? String(answer)
                    : issue.value!;
                update(issue.key, value);
                setS(issue.section);
                setQuestion('');
              }}
            >
              In den Entwurf übernehmen ·{' '}
              {issue.key === 'minutes'
                ? (answer ?? 60) + ' Minuten'
                : issue.value === '0'
                  ? 'Aus'
                  : issue.value + ' Tage'}
            </Button>
          )}
        </div>
      ))}
      {notice && (
        <div role='status' className='aNote'>
          {notice}
        </div>
      )}
      <div className='aConfirm' data-r9-part='confirmation'>
        <div className='aRow'>
          <Button variant='ghost' type='button' data-office-action=''
            className='strong'
            data-ak='publish'
            data-r9-control='AK9.publish'
            disabled={busy}
            onClick={() => void save()}
          >
            <BadgeCheck />
            <span>Einstellungen übernehmen</span>
          </Button>
          <Button variant='ghost' type='button' data-office-action=''
            data-ak='undo'
            data-r9-control='AK9.undo'
            disabled={busy}
            onClick={back}
          >
            <span>Zurück</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
