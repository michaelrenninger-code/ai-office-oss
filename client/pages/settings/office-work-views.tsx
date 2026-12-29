import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Button} from '#components/ui/button';
import { OfficeSelect } from '#components/office/OfficeSelect';
import {Textarea} from '#components/ui/textarea';
import { CasePanel, type CaseProps } from './office-fall-panel.js';
import {
  balance,
  type report,
} from '../../../server/providers/crm/office-fall-ledger.js';
export type CaseView = {
  order: Parameters<typeof balance>[0];
  receipts: Parameters<typeof balance>[1];
  delivery: string;
  report?: ReturnType<typeof report>;
  openSource: (
    id: string,
    version: string,
    line: string,
    button?: HTMLButtonElement,
  ) => void;
  sourceButtonId?: (id: string, version: string, line: string) => string;
};
import type { Held } from './office-journal.js';
import {
  Building2,
  Contact,
  MessagesSquare,
  Mail,
  Folder,
  BadgeCheck,
  ChevronDown,
  Mic,
  Paperclip,
  Search,
} from 'lucide-react';
import type { Config } from './office-preview-config.js';
import { blocked } from './office-preview-config.js';
import type { Result } from './office-mail-actions.js';
import type { Version } from './office-draft.js';
import type { workState } from './office-preview-config.js';
export function WorkViews({
  caseView,
  caseData,
  view,
  c,
  results,
  state,
  set,
  go,
  focus,
  setup,
  open,
  pending,
  resume,
  questions,
  versions,
  table,
  tools,
  approver,
  respond,
  chat,
  start,
  wrong,
}: {
  caseView?: CaseView;
  caseData?: CaseProps;
  view: number;
  c: Config;
  results: Result[];
  state: typeof workState;
  set: (v: Partial<typeof workState>) => void;
  go: (n: number) => void;
  focus: (id: string, n: number) => void;
  setup: () => void;
  open: (id: string) => void;
  pending: Held[];
  resume: (item: Held) => void;
  questions: string[];
  versions: Version[];
  table: string;
  tools: string;
  approver: string;
  respond: (id: string, yes: boolean) => void;
  chat: () => void;
  start: (i: number) => void;
  wrong: () => void;
}) {
  const configured = caseData?.cases.some((r) => r.binding);
  const title = [
    'Firma und Auftrag finden',
    'Offenes im Profil prüfen',
    'Fehlende Angaben ergänzen',
    'Mail markieren oder öffnen',
    'Text und Anlagen prüfen',
    'Nur bestätigte Entwürfe',
    'Kontakt vor Zuordnung klären',
    'Angebot prüfen',
    'Kundenbeziehung und Vorgänge',
    'Rollen und Gültigkeit',
    'Offene Aufgaben',
    'Reservierungen ohne Einladung',
    'Gelieferte und offene Menge',
    'Auswirkungen vor Freigabe prüfen',
    'Werkzeuge und Rechte',
    'Fragen mit Quellen',
    'Wunsch und Bestätigung getrennt',
    'Originale und Wissensstand',
    'Antworten zuordnen',
    'Belege und offene Schritte',
  ][view - 1];
  const canEdit =
    c.role === 'Eigentümer' && c.allowRules === '1' && c.write === '1';
  const line = (label: string, value: string, key = label) => (
    <div className='aLine' key={key}>
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
  const more = (label: string, children: React.ReactNode) => (
    <Disclosure>
      <CollapsibleTrigger>
        {label}
        <ChevronDown />
      </CollapsibleTrigger><CollapsibleContent keepMounted>
      <div>{children}</div>
    </CollapsibleContent></Disclosure>
  );
  const note = (s: string) => <div className='aNote'>{s}</div>;
  const button = (
    k: string,
    label: string,
    fn: React.MouseEventHandler<HTMLButtonElement>,
    value: string | number = '',
    disabled = false,
    id?: string,
  ) => (
    <Button variant='ghost' data-office-action=''
      type='button'
      aria-label={label}
      id={id}
      data-ak={k}
      data-v={value}
      data-r9-control={'AK9.' + k}
      disabled={disabled}
      onClick={fn}
      className={k === 'respond' ? 'strong' : ''}
    >
      {k === 'visitMic' ? (
        <Mic />
      ) : k === 'respond' ? (
        <BadgeCheck />
      ) : k === 'proof' ? (
        <Paperclip />
      ) : k === 'focus' && view === 1 ? (
        value === 'M-82' ? (
          <Search />
        ) : (
          <Building2 />
        )
      ) : k === 'wrong' ? (
        <Contact />
      ) : k === 'question' ? (
        <MessagesSquare />
      ) : k === 'start' && view === 11 ? (
        <Mail />
      ) : k === 'start' && view === 18 ? (
        <Folder />
      ) : null}
      <span>{label}</span>
    </Button>
  );
  const nav = (n: number, s: string) => button('view', s, () => go(n), n);
  const jump = (id: string, label: string) =>
    button('focus', label, () => focus(id, 17), id);
  const items = results.filter(
    (x) =>
      !x.key.startsWith('["case",') &&
      !x.key.startsWith('["missing",') &&
      (x.view === view || view === 20),
  );
  const slots = results.filter((x) => x.view === 12);
  const slot = slots[+state.slot];
  const held = pending.map((item) => (
    <div className='aRow' key={item.message + item.index}>
      {button(
        'resume',
        c['a' + item.index + '.label'] + ' · ' + item.message,
        () => resume(item),
        item.message + '-' + item.index,
      )}
    </div>
  ));
  const query = questions.map((id) => (
    <div key={id}>
      {button('resolve', 'Klärung · ' + id, () => focus(id, 4), id)}
    </div>
  ));
  const select = (k: 'reply' | 'slot', label: string, list: string[]) => (
    <OfficeSelect
      label={label}
      placeholder='—'
      value={state[k]}
      options={list.map((name, i) => ({ id: String(i), name }))}
      onChange={(id) => set({ [k]: id, msg: '' })}
      required
      className='aField'
      data-r9-control={'AK9.field.s.' + k}
    />
  );
  const visit = () =>
    more(
      'Besuch nachbereiten',
      <>
        {line('Stand', state.visit)}
        {button(
          'visit',
          'Als besucht bestätigen',
          () => set({ visit: 'Besucht' }),
          '',
          !canEdit,
        )}
        {button(
          'moveVisit',
          'Besuch verschieben',
          () => set({ visit: 'Verschoben' }),
          '',
          !canEdit,
        )}
        {more(
          'Bericht vorbereiten',
          <>
            <label className='aField'>
              <span>Besuchsnotiz</span>
              <Textarea
                data-r9-control='AK9.field.s.visitNote'
                value={state.note}
                maxLength={4000}
                onChange={(e) =>
                  set({ note: e.target.value, draft: '', msg: '' })
                }
              />
            </label>
            <div className='aRow'>
              {button('visitMic', 'Diktat simulieren', () =>
                set(
                  c.allowVoice === '1'
                    ? {
                        note: 'Lieferdatum besprochen. Bitte Bestätigung senden und Liefertermin klären.',
                        draft: '',
                        msg: '',
                      }
                    : { msg: 'Nur Texteingabe zugelassen.' },
                ),
              )}
              {button('visitReport', 'Bericht prüfen', () =>
                set({
                  draft: state.note.trim(),
                  msg: state.note.trim()
                    ? 'Entwurf · noch nicht gesichert'
                    : 'Notiz ergänzen.',
                }),
              )}
            </div>
            {state.draft && (
              <>
                {note(state.draft)}
                <div className='aRow'>
                  {button(
                    'storeReport',
                    'Als Musterbericht sichern',
                    () =>
                      set({
                        report: state.draft,
                        draft: '',
                        msg: 'Bericht lokal gesichert.',
                      }),
                    '',
                    !canEdit || state.draft !== state.note.trim(),
                  )}
                </div>
              </>
            )}
            {state.report && <p>{state.report}</p>}
            {state.report &&
              state.report === state.note.trim() &&
              button(
                'start',
                'Folgeaufgaben prüfen',
                () => start(2),
                2,
                !canEdit,
              )}
          </>,
        )}
      </>,
    );
  const calendar = () => (
    <>
      <h2>Terminoptionen</h2>
      <p>Eigener Kalender · ohne Gäste</p>
      {line('14.01. · 10 Uhr', 'Fremdtermin · belegt')}
      {slots.map((t) => line(t.summary, t.status ?? 'Vorläufig', t.key))}
      {!!slots.length && (
        <>
          {select('reply', 'Rückmeldung', [
            'Noch offen',
            'Zusage',
            'Absage',
            'Gegenvorschlag',
            'Automatische Abwesenheit',
          ])}
          {select(
            'slot',
            'Ausgewählte Zeit',
            slots.map((t) => t.summary),
          )}
          {['1', '2'].includes(state.reply) ? (
            <>
              {note(
                state.reply === '1'
                  ? 'Ausgewählte Zeit bestätigen und übrige Optionen von Q-9 freigeben.'
                  : 'Eigene Optionen von Q-9 freigeben.',
              )}
              {button(
                'respond',
                'Antwort bestätigen',
                () => {
                  if (slot) respond(slot.key, state.reply === '1');
                },
                '',
                !slot || !!blocked(c, 4),
              )}
            </>
          ) : (
            <p>Keine Änderung der Belegung.</p>
          )}
        </>
      )}
      {button('sent', 'Gesendete Mail auswählen', () => focus('M-87', 4))}
      {visit()}
    </>
  );
  function body(caseViewOverride?: CaseView) {
    const activeCase = caseViewOverride ?? caseView;
    switch (view) {
      case 1:
        return (
          <>
            {jump('M-82', 'Fall öffnen')}
            {jump('M-83', c.second)}
          </>
        );
      case 2:
        return (
          <>
            {nav(3, 'Rückfragen klären')}
            {nav(20, 'Belege prüfen')}
            {nav(13, 'Offene Menge')}
          </>
        );
      case 3:
        return questions.length || pending.length ? (
          <>
            {held}
            {query}
          </>
        ) : (
          note('Keine Rückfragen offen.')
        );
      case 6:
        return items.length ? null : note('Keine Entwürfe übernommen.');
      case 7:
        return (
          <>
            {line('Absender', c.addr)}
            {button('wrong', 'Kontakt zuordnen', wrong)}
          </>
        );
      case 8:
        return (
          <>
            {line('Artikel A · Januar', 'Angebot · Antwort offen')}
            {line(
              'Preisquelle',
              c.allowPrice === '1' ? 'Freigegebene Liste' : 'Ausgeblendet',
            )}
            {button('review', 'Abgleich zur Prüfung', () => go(14))}
          </>
        );
      case 9:
        return (
          <>
            <div className='aRow'>
              {nav(10, 'Kontakte und Rollen')}
              {nav(17, 'Offene Aufträge')}
              {button('config', 'Zuordnung & Ablage', setup, 7)}
            </div>
            {more(
              'Zuordnungen prüfen',
              <>
                {line('Quelle', c.scope)}
                {line('Verantwortlich', c.owner)}
                {line('Letzte Prüfung', '18.12.2026')}
                {line(
                  'Adresse',
                  c.addr === c.addrB
                    ? 'Doppelt'
                    : 'Eindeutig · gemeinsame Domain',
                )}
                <div className='aRow'>
                  {button(
                    'history',
                    'Kontaktwechsel simulieren',
                    () => set({ switched: true }),
                    '',
                    !canEdit,
                  )}
                  {button(
                    'merge',
                    'Dublettenverweis prüfen',
                    () => set({ merged: true }),
                    '',
                    !canEdit,
                  )}
                  {button(
                    'archive',
                    state.archived
                      ? 'Archivierung aufheben'
                      : 'Firma archivieren',
                    () => set({ archived: !state.archived }),
                    '',
                    !canEdit,
                  )}
                </div>
                <p>
                  {state.merged
                    ? 'U-alt → U-17 · Herkunft protokolliert'
                    : 'Historie bleibt erhalten.'}
                </p>
              </>,
            )}
            {nav(20, 'Verknüpfte Vorgänge')}
          </>
        );
      case 10:
        return (
          <>
            {line('Kontakt', state.switched ? c.addrB : c.addr)}
            {line('Gültigkeit', c.validFrom + ' – ' + c.validTo)}
            {line(
              'Einkauf',
              state.switched ? 'Neu vergeben ab 19.12.' : 'Aktiv',
            )}
            <div className='aRow'>
              {jump('M-82', 'Historische Mail')}
              {jump('M-88', 'Neue Mail')}
              {button('config', 'Rollen und Adressen', setup, 7)}
            </div>
          </>
        );
      case 11:
        return (
          <div className='aRow'>
            {button('question', 'Stand zusammenfassen', chat)}
            {button('start', 'Nachfassen', () => start(5), 5)}
            {nav(10, 'Kontakt')}
            {nav(12, 'Besuch')}
          </div>
        );
      case 12:
        return calendar();
      case 13: {
        if (c.read !== '1' || c.access !== '1') return note('Zugriff fehlt.');
        const order = activeCase?.order ?? {
          order: 'M-82',
          line: '02',
          unit: 't',
          quantity: 24,
        };
        const delivery = activeCase?.delivery ?? 'LFS-2';
        const receipts = activeCase?.receipts ?? [
          { ...order, id: delivery, quantity: 18 },
        ];
        let totals;
        try {
          totals = balance(order, receipts);
        } catch {
          return note('Menge, Einheit oder Beleg prüfen.');
        }
        const summary = activeCase?.report;
        if (
          summary &&
          (summary.filter.profile !== (caseData?.profileId ?? c.profile) ||
            summary.filter.account !== c.account)
        )
          return note('Zuordnung prüfen.');
        return (
          <>
            {line(
              'Geliefert · ' + delivery,
              totals.billed +
                ' ' +
                order.unit +
                ' von ' +
                order.quantity +
                ' ' +
                order.unit,
            )}
            {nav(
              17,
              totals.open + ' ' + order.unit + ' offen · Zeile ' + order.line,
            )}
            {totals.excess > 0 && note('Übermenge prüfen.')}
            {summary && activeCase && c.allowPrice === '1' && (
              <>
                {line(
                  summary.filter.period,
                  summary.total +
                    ' ' +
                    summary.filter.currency +
                    ' · kleinste Einheit',
                )}
                {summary.rows.map((r) => (
                  <section key={JSON.stringify([r.id, r.line])}>
                    {line(
                      r.id + ' · ' + r.line,
                      r.issue
                        ? {
                            missing: 'Kein Beleg',
                            unknown: 'Unbekannt',
                            unassigned: 'Zuordnung offen',
                            overlap: 'Überschneidung',
                          }[r.issue]
                        : String(r.signed),
                    )}
                    {r.reference &&
                      button(
                        'proof',
                        'Zur Quelle',
                        (event) =>
                          activeCase.openSource(
                            r.id,
                            r.version,
                            r.line,
                            event.currentTarget,
                          ),
                        r.id,
                        false,
                        activeCase.sourceButtonId?.(r.id, r.version, r.line),
                      )}
                  </section>
                ))}
              </>
            )}
          </>
        );
      }
      case 14:
        return (
          <>
            {line('Wunschtermin', 'Offen → 12.01.2027')}
            {line('Prüfung', approver)}
            {note('Gesonderte Freigabe offen.')}
            {nav(17, 'Abweichung prüfen')}
          </>
        );
      case 15:
        return (
          <>
            {line('Werkzeuge', tools || 'Kein Werkzeug')}
            {line('Preise', c.allowPrice === '1' ? 'Erlaubt' : 'Ausgeblendet')}
            {button('chat', 'Mit Muster prüfen', chat)}
          </>
        );
      case 16:
        return (
          <>
            <h2>Quellen deiner Frage</h2>
            <p>
              Die Korrespondenz steht an erster Stelle. Ergänzungen richten sich
              nach deinen Profilrechten.
            </p>
            {button('chat', 'Frage stellen', chat)}
          </>
        );
      case 17:
        return (
          <>
            {line('Tabelle', table || 'Nicht zugeordnet')}
            {line('Position 02 · bestätigt', '10.01.2027')}
            {line(
              'Wunsch',
              items.find((x) => x.summary.includes('/ 02'))?.summary ?? 'Offen',
            )}
            <div className='aRow'>
              {button('proof', 'Beleg öffnen', () => open(''))}
              {button('start', 'Zeilen ergänzen', () => start(1), 1)}
              {button('config', 'Feld neu zuordnen', setup, 7)}
            </div>
          </>
        );
      case 18:
        return (
          <>
            {more(
              'Fassung vergleichen',
              <>
                {line('Wissen', c.edition ? 'V' + c.edition : 'Entzogen')}
                {line(
                  'Verwendungen',
                  versions.map((v) => v.definition.name).join(', '),
                )}
              </>,
            )}
            {button('start', 'Ablage prüfen', () => start(0), 0)}
          </>
        );
      case 19:
        return (
          <>
            {note('Zusage im weiteren Kanal · Bezug zu Q-9 offen')}
            {button('channel', 'Antwort zuordnen', () => {
              set({ reply: '1' });
              go(12);
            })}
          </>
        );
      case 20:
        return (
          <>
            {held}
            {query}
            {!items.length && !pending.length && !questions.length && (
              <p>Noch kein Vorgang.</p>
            )}
          </>
        );
    }
  }
  return (
    <>
      <p>
        {c.brand} · {title}
      </p>
      {caseData && (configured || [9, 11, 13, 18].includes(view)) ? (
        <CasePanel
          key={JSON.stringify([caseData.profileId, c.account])}
          data={caseData}
          c={c}
          results={results}
          go={go}
          view={view}
          render={body}
        />
      ) : (
        body()
      )}
      {((!caseData || (c.access === '1' && c.read === '1' && c.crm !== '0')) &&
      (!configured || (view === 20 && canEdit))
        ? items
        : []
      ).map((t) => (
        <section className='aResult' data-receipt={t.key} key={t.key}>
          <strong>{t.summary}</strong>
          {t.status && <p>{t.status}</p>}
          {t.message &&
            button(
              'proof',
              'Zur Quelle',
              () => open(t.message ?? ''),
              t.message,
            )}
        </section>
      ))}
      {state.msg && view === 12 && <div role='status'>{state.msg}</div>}
    </>
  );
}
