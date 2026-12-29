import {Button} from '#components/ui/button';
import {Input} from '#components/ui/input';
import {ValidatedInput} from '#components/office/validated-input';
import {Checkbox} from '#components/ui/checkbox';
import { Filters } from './office-filters.js';
import { matches, type Columns } from './office-sales-data.js';
import { useEffect, useRef, useState, useLayoutEffect } from 'react';
import { Link } from 'react-router';
import { createPortal } from 'react-dom';
import { useWorkspaceToolbar } from '../../layouts/components/workspace-toolbar.js';
import {
  LayoutDashboard,
  ChartColumn,
  Mail,
  ListChecks,
  CalendarClock,
  CalendarDays,
  History,
  Building2,
  Users,
  TrendingUp,
  Layers3,
  Search,
  RefreshCw,
  SlidersHorizontal,
  ArrowLeft,
  ChevronRight,
  Menu,
  LayoutList,
  LayoutGrid,
  X,
} from 'lucide-react';
import { useCrmApi, useRefresh } from '../../components/crm/api.js';
import {
  goals,
  type Plan,
} from '../../../server/providers/crm/office-round-data.js';
import {
  project,
  scopeRows,
  weekOf,
  stamp,
  shortDay,
  type Case,
} from '../../../server/providers/crm/office-sales-logic.js';
import type { RoundData } from '../../../server/providers/crm/office-round.js';
import { sections, table, tabs, type Section } from './office-sales-data.js';
import { FileView, type Entry } from './office-sales-file.js';
import { Batch } from './office-sales-batch.js';
import { Dashboard } from './office-sales-dashboard.js';
import './office-round.css';
import {Timeline} from './acquisition-timeline.js';
import { roundChronology } from '../../../server/providers/crm/acquisition-timeline.js';
const icons = [
  LayoutDashboard,
  ChartColumn,
  Mail,
  ListChecks,
  CalendarClock,
  CalendarDays,
  History,
  Building2,
  Users,
  TrendingUp,
  Layers3,
];
const initial = {
  area: 'Überblick' as Section,
  tab: '',
  query: '',
  ids: undefined as number[] | undefined,
  cols: {} as Columns,
  grid: false,
  period: '',
};
export default function WinterRound() {
  const api = useCrmApi(),
    refresh = useRefresh(),
    body = useRef<HTMLDivElement>(null),
    offset = useRef<number[]>([]);
  const [data, setData] = useState<RoundData>(),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(false),
    [notice, setNotice] = useState(''),
    [edit, setEdit] = useState<Plan>(),
    [panel, setPanel] = useState(''),
    [focus, setFocus] = useState(false),
    [drawer, setDrawer] = useState(false);
  const [view, setView] = useState(initial),
    [stack, setStack] = useState<Entry[]>([]),
    [seq, setSeq] = useState(0);
  const { area, tab, query, cols, grid } = view;
  const dockHost = useWorkspaceToolbar(true, 400);
  useEffect(() => {
    let mounted = true;
    api<{ data: RoundData }>('systemSettings/officeEvidence', 'POST', {
      action: 'winterRound',
      command: { type: 'read' },
    })
      .then((r) => {
        if (mounted) {
          setData(r.data);
          setError(false);
        }
      })
      .catch(() => {
        if (mounted) {
          setError(true);
          setData(undefined);
        }
      })
      .finally(() => {
        if (mounted) setBusy(false);
      });
    return () => {
      mounted = false;
    };
  }, [api, seq]);
  async function save(
    type: string,
    contact?: number,
    proof?: string,
    date?: string,
  ) {
    if (!data || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const r = await api<{ data: RoundData }>(
        'systemSettings/officeEvidence',
        'POST',
        {
          action: 'winterRound',
          command: {
            type,
            confirmed: true,
            revision: data.revision,
            ...(type === 'plan'
              ? { plan: edit }
              : type === 'connect'
                ? {}
                : { contact, ...(proof ? { proof, date } : {}) }),
          },
        },
      );
      setData(r.data);
      setNotice(r.data.history[0].label);
      setEdit(undefined);
      void refresh();
    } catch {
      setData(undefined);
      setError(true);
      setSeq((x) => x + 1);
      setNotice('Speicherung nicht bestätigt. Aktuellen Stand prüfen.');
      setEdit(undefined);
      setStack([]);
    } finally {
      setBusy(false);
    }
  }
  const entry = stack.at(-1),
    rows = data ? project(data) : [];
  const selected = entry && rows.find((c) => c.id === entry.id);
  function go(section: Section, mode?: string, q = '', selection?: Case[]) {
    setView({
      ...initial,
      area: section,
      tab: mode ?? tabs[section]?.[0] ?? '',
      query: q,
      ids: selection?.map((c) => c.id),
    });
    setStack([]);
    setPanel('');
    setDrawer(false);
    setEdit(undefined);
    setNotice('');
    offset.current = [];
    body.current?.scrollTo(0, 0);
  }
  function open(id: number, page = 'Kundenakte', msg?: string, pos?: string) {
    setPanel('');
    targets.current.push(document.activeElement as HTMLElement);
    offset.current.push(body.current?.scrollTop ?? 0);
    setStack((s) => [...s, { id, page, msg, pos }]);
    setNotice('');
    setDrawer(false);
  }
  const targets = useRef<HTMLElement[]>([]);
  const prev = useRef(0);
  useLayoutEffect(() => {
    if (prev.current > stack.length) {
      body.current?.scrollTo(0, offset.current.pop() ?? 0);
      targets.current.pop()?.focus({ preventScroll: true });
    } else {
      body.current?.scrollTo(0, 0);
      if (stack.length)
        body.current?.querySelector<HTMLElement>('[data-back]')?.focus();
    }
    prev.current = stack.length;
  }, [stack.length]);
  const back = () => {
    setStack((s) => s.slice(0, -1));
    setNotice('');
  };
  const search = (c: Case) =>
    [
      c.firm,
      c.sector,
      c.product,
      c.part,
      c.site,
      c.name,
      c.job,
      c.email,
      c.account,
      c.wave,
      c.approval,
      c.ref,
      c.companyRef,
      c.event.mail,
      c.event.source.tracking,
      c.status,
      c.personal ? 'Antwort' : 'Ungeklärt',
      ...c.messages.map((m) => m.body),
    ]
      .join(' ')
      .toLowerCase();
  const pool = scopeRows(rows, view.ids).filter((c) =>
    query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((term) => search(c).includes(term)),
  );
  const ranges = [
    'Datum verstrichen',
    'Heute',
    'Nächste 7 Tage',
    'Später',
    'Kein sicherer Tag',
  ];
  const period = (c: Case) => {
    const day = c.event.day;
    if (!day) return ranges[4];
    if (tab === 'Wochen')
      return (
        'KW ' +
        weekOf(day) +
        ' · ' +
        new Date(
          Date.parse(day) +
            3 * 86400000 -
            ((new Date(day).getUTCDay() + 6) % 7) * 86400000,
        ).getUTCFullYear()
      );
    const diff = (Date.parse(day) - Date.parse(stamp)) / 86400000;
    return ranges[diff < 0 ? 0 : diff === 0 ? 1 : diff <= 7 ? 2 : 3];
  };
  const timeFilter =
    area === 'Abwesenheiten' && (tab === 'Tagesübersicht' || tab === 'Wochen');
  const gridData = table(
    area,
    tab,
    timeFilter && view.period
      ? pool.filter((c) => period(c) === view.period)
      : pool,
  );
  const filtered = gridData.rows.filter((r) => matches(r, cols));
  const chronicle = roundChronology(area==='Verlauf' ? pool : []);

  const update = (patch: Partial<typeof initial>) => {
    setView((v) => ({ ...v, ...patch }));
    body.current?.scrollTo(0, 0);
  };
  const overview = area === 'Überblick';
  const items = tabs[area] ?? [];
  const empty = !data?.records.length;
  const dashboard = overview || area === 'Auswertung';
  const list = (
    <>
      <div className='sx-listhead'>
        <b>{filtered.length} Treffer</b>
        {view.ids && pool.length !== view.ids.length && (
          <span>
            Auswahl geändert · {pool.length} von {view.ids.length} weiterhin
            verfügbar
          </span>
        )}
        <Button variant='ghost' type='button' data-office-action=''
          onClick={() =>
            update({ query: '', ids: undefined, cols: {}, period: '' })
          }
        >
          Filter löschen
        </Button>
        <Button variant='ghost' type='button' data-office-action=''
          aria-pressed={!grid}
          aria-label='Liste'
          onClick={() => update({ grid: false })}
        >
          <LayoutList />
        </Button>
        <Button variant='ghost' type='button' data-office-action=''
          aria-pressed={grid}
          aria-label='Kacheln'
          onClick={() => update({ grid: true })}
        >
          <LayoutGrid />
        </Button>
      </div>
      <Filters
        heads={gridData.heads}
        rows={gridData.rows}
        cols={cols}
        apply={(cols) => update({ cols })}
      />
      <div className={grid ? 'sx-results sx-grid' : 'sx-results'}>
        {filtered.map(({ key, c, cells, line, message, pos }) => (
          <Button variant='ghost' type='button' data-office-action=''
            className='sx-row'
            data-contact={c.id}
            key={key}
            onClick={() =>
              open(
                c.id,
                area === 'Firmen'
                  ? 'Firma'
                  : message !== undefined && area !== 'Chancen'
                    ? 'Original'
                    : area === 'Bauteile'
                      ? 'Bauteil'
                      : area === 'Verlauf'
                        ? 'Verlauf'
                        : 'Kundenakte',
                message,
                pos,
              )
            }
          >
            {cells.map((v, i) => (
              <span key={gridData.heads[i]} data-label={gridData.heads[i]}>
                {i === 0 ? (
                  <>
                    <b>{v}</b>
                    <small>{line}</small>
                  </>
                ) : i === 2 ? (
                  <em data-tone={c.blocked ? 'stop' : c.personal ? 'ok' : ''}>
                    {v}
                  </em>
                ) : (
                  v
                )}
                {area === 'Abwesenheiten' && i === 1 && (
                  <small>
                    {c.event.exact ? 'TAG · ' + c.event.mail : c.event.evidence}
                  </small>
                )}
                {area === 'Abwesenheiten' && i === 2 && (
                  <small>{c.hold || 'Nur Automatik · planbar'}</small>
                )}
                {area === 'Abwesenheiten' && i === 3 && (
                  <small>
                    {c.deadline && 'Extern · ' + shortDay(c.deadline) + ' · '}
                    {c.due
                      ? 'Intern · ' + shortDay(c.due)
                      : c.next
                        ? 'Vorschlag · ' + shortDay(c.next)
                        : 'Intern offen'}
                  </small>
                )}
              </span>
            ))}
            <ChevronRight />
          </Button>
        ))}
      </div>
      {!filtered.length && (
        <div className='sx-panel sx-text'>
          <h3>Keine Treffer</h3>
          <p>
            {area === 'Aufgaben'
              ? 'Öffne eine Rückkehrmeldung und bestätige die vorgeschlagene CRM-Aufgabe.'
              : 'Prüfe Suchbegriff, Ansicht oder Spaltenfilter.'}
          </p>
          <Button variant='ghost' type='button' data-office-action=''
            onClick={() => go(area === 'Aufgaben' ? 'Abwesenheiten' : area)}
          >
            Zur Gesamtliste
          </Button>
        </div>
      )}
    </>
  );
  const headerTools = (
    <>
          {!entry && (
            <label>
              <Search />
              <Input
                type='search'
                aria-label='Suchen'
                placeholder='Firma, Kontakt, Bauteil …'
                value={query}
                onChange={(ev) =>
                  update({ query: ev.target.value, ids: undefined })
                }
              />
            </label>
          )}
          <Button variant='ghost' type='button' data-office-action=''
            title='Daten neu lesen'
            aria-label='Daten neu lesen'
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setSeq((v) => v + 1);
            }}
          >
            <RefreshCw />
          </Button>
          <Button variant='ghost' type='button' data-office-action=''
            className='sx-goal'
            aria-label='Ziel & Frist'
            disabled={!data || busy}
            onClick={() => {
              setPanel('');
              setEdit(edit ? undefined : data?.plan);
              body.current?.scrollTo(0, 0);
            }}
          >
            <SlidersHorizontal />
            <span>Ziel & Frist</span>
          </Button>
    </>
  );
  return (
    <section
      className={
        'sx-desk' + (focus ? ' sx-focused' : '') + (drawer ? ' sx-drawer' : '')
      }
      data-testid='sales-desk'
      data-ai-office-round-docked={dockHost ? '' : undefined}
      aria-busy={busy}
    >
      {dockHost && createPortal(<div className='sx-shell-tools'>{headerTools}</div>, dockHost)}
      <nav aria-label='Akquise'>
        {sections.map((section, i) => {
          const Icon = icons[i];
          return (
            <div key={section}>
              {(i === 0 || i === 7) && (
                <small>{i ? 'Vertrieb' : 'Arbeitsplatz'}</small>
              )}
              <Button variant='ghost' type='button' data-office-action=''
                aria-current={area === section ? 'page' : undefined}
                onClick={() => go(section)}
              >
                <Icon />
                {section}
              </Button>
            </div>
          );
        })}
        {dockHost && <span className='sx-demo-label' title={shortDay(stamp) + ' Berlin'}>DEMOMETAL · Testdaten · Kein Versand</span>}
        <footer>
          <span>
            Winter · Testdaten
            <br />
            Kein Versand
          </span>
          <Link to='/'>
            <ArrowLeft />
            AI OFFICE
          </Link>
        </footer>
      </nav>
      {drawer && (
        <Button variant='ghost' type='button' data-office-action=''
          className='sx-mask'
          aria-label='Menü schließen'
          onClick={() => setDrawer(false)}
        />
      )}
      <div className='sx-main'>
        <header className={dockHost ? 'sr-only' : undefined}>
          <Button variant='ghost' type='button' data-office-action=''
            className='sx-hamburger'
            aria-label='Menü'
            onClick={() => {
              setFocus(false);
              setDrawer(!drawer);
            }}
          >
            <Menu />
          </Button>
          <div>
            <h1>{area}</h1>
            <small>
              DEMOMETAL · Testdaten · Kein Versand · {shortDay(stamp)} Berlin
            </small>
          </div>
          {!dockHost && headerTools}
        </header>
        {!entry && overview && data && !empty && (
          <div className='sx-tabs sx-daily'>
            {['Tagessteuerung', 'Datenstand', 'Änderungen'].map((k) => (
              <Button variant='ghost' type='button' data-office-action=''
                key={k}
                aria-expanded={panel === k}
                aria-pressed={panel === k}
                onClick={() => {
                  setEdit(undefined);
                  setPanel(panel === k ? '' : k);
                  body.current?.scrollTo(0, 0);
                }}
              >
                {k}
              </Button>
            ))}
            <Button variant='ghost' type='button' data-office-action=''
              className='sx-zoom'
              aria-pressed={focus}
              onClick={() => setFocus(!focus)}
            >
              Arbeitsfokus · {focus ? 'ein' : 'aus'}
            </Button>
            {query && (
              <Button variant='ghost' type='button' data-office-action='' onClick={() => update({ query: '' })}>
                Filter löschen
              </Button>
            )}
          </div>
        )}
        {!entry && items.length > 0 && (
          <div className='sx-tabs'>
            {area === 'Abwesenheiten' && (
              <Button variant='ghost' type='button' data-office-action=''
                className='sx-to-tasks'
                onClick={() =>
                  go(
                    'Aufgaben',
                    'Rückkehr-Aufgaben',
                    query,
                    pool.filter((c) => c.linked),
                  )
                }
              >
                <ListChecks />
                Rückkehr-Aufgaben
              </Button>
            )}
            {items.map((k) => (
              <Button variant='ghost' type='button' data-office-action=''
                key={k}
                aria-pressed={tab === k}
                onClick={() => update({ tab: k, cols: {}, period: '' })}
              >
                {k}
              </Button>
            ))}
          </div>
        )}
        <div
          className='sx-work'
          data-return={
            area === 'Abwesenheiten' && tab !== 'Nachfassrunden' && !entry
          }
          ref={body}
        >
          {overview && data && !panel && !entry && (
            <div className='sx-controls sx-status'>
              <b>Teststand · {shortDay(stamp)}</b>
              <span>
                {rows.length} Kontakte · {rows.filter((c) => c.active).length}{' '}
                offene Aufgaben · Kein Postfachabgleich
              </span>
              <Button variant='ghost' type='button' data-office-action='' onClick={() => setPanel('Datenstand')}>Details</Button>
            </div>
          )}
          {panel && data && (
            <section className='sx-panel sx-text sx-daily-info'>
              <div className='sx-controls'>
                <h3>{panel}</h3>
                <Button variant='ghost' type='button' data-office-action='' aria-label='Schließen' onClick={() => setPanel('')}>
                  <X />
                </Button>
              </div>
              {panel === 'Tagessteuerung' ? (
                <>
                  <p>11. Januar 2027 · Testtag · {data.plan.goal}</p>
                  <div className='sx-controls'>
                    <Button variant='ghost' type='button' data-office-action='' onClick={() => go('Aufgaben', 'Kundenfrist')}>
                      Kundenfristen prüfen
                    </Button>
                    <Button variant='ghost' type='button' data-office-action='' onClick={() => go('Post', 'Persönlich')}>
                      Antworten prüfen
                    </Button>
                    <Button variant='ghost' type='button' data-office-action=''
                      onClick={() =>
                        go('Abwesenheiten', 'Tagesübersicht', 'Heute empfohlen')
                      }
                    >
                      Heute nachfassen
                    </Button>
                    <Button variant='ghost' type='button' data-office-action='' onClick={() => go('Abwesenheiten', 'Klärfälle')}>
                      Rückkehr klären
                    </Button>
                    <Button variant='ghost' type='button' data-office-action=''
                      onClick={() => go('Abwesenheiten', 'Nachfassrunden')}
                    >
                      Runde vorbereiten
                    </Button>
                  </div>
                </>
              ) : panel === 'Datenstand' ? (
                <>
                  <p>
                    Testbestand · Stand {data.revision} · {rows.length} Kontakte
                    · {rows.filter((c) => c.task).length} verknüpfte Aufgaben
                  </p>
                  {[...new Set(rows.map((c) => c.account))].map((a) => {
                    const ms = rows
                      .filter((c) => c.account === a)
                      .flatMap((c) => c.messages);
                    return (
                      <p key={a}>
                        {a} · {ms.length} Nachrichten ·{' '}
                        {ms.filter((m) => m.file).length} Anlagen
                      </p>
                    );
                  })}
                  <p>
                    Simulierte Postfächer ohne Synchronisation und Versand.
                    CRM-Daten stammen aus der Testdatenbank.
                  </p>
                </>
              ) : (
                data.history.slice(0, 10).map((h) => (
                  <div key={h.at + h.label}>
                    <small>
                      {new Date(h.at).toLocaleString('de-DE', {
                        timeZone: 'Europe/Berlin',
                      })}{' '}
                      · Berlin
                    </small>
                    {h.contact ? (
                      <Button variant='ghost' type='button' data-office-action=''
                        className='sx-mini'
                        onClick={() => open(h.contact)}
                      >
                        K-{h.contact} · {h.label} <ChevronRight />
                      </Button>
                    ) : (
                      h.label
                    )}
                  </div>
                ))
              )}
            </section>
          )}
          {edit && (
            <form
              className='sx-panel sx-text'
              onSubmit={(e) => {
                e.preventDefault();
                void save('plan');
              }}
            >
              <div className='sx-controls'>
                <h3>Kampagnenziel</h3>
                <Button variant='ghost' data-office-action=''
                  type='button'
                  onClick={() => setEdit(undefined)}
                  aria-label='Schließen'
                >
                  <X />
                </Button>
              </div>
              <div className='sx-controls'>
                {goals.map((goal, i) => (
                  <Button variant='ghost' data-office-action=''
                    type='button'
                    key={goal}
                    aria-pressed={edit.goal === goal}
                    onClick={() => setEdit({ ...edit, goal })}
                  >
                    {i ? 'Vorstellungstermin' : 'Technische Frage'}
                  </Button>
                ))}
              </div>
              <div className='sx-controls'>
                <label>
                  Vertriebsziel
                  <ValidatedInput
                    mandatory
                    maxLength={128}
                    value={edit.goal}
                    onChange={(e) => setEdit({ ...edit, goal: e.target.value })}
                  />
                </label>
                <label>
                  Arbeitstage
                  <ValidatedInput
                    type='number'
                    lower={1}
                    upper={60}
                    mandatory
                    value={edit.delay || ''}
                    onChange={(e) =>
                      setEdit({ ...edit, delay: Number(e.target.value) })
                    }
                  />
                </label>
                <label>
                  <Checkbox

                    checked={edit.holiday}
                    onCheckedChange={(checkedNow) =>
                      setEdit({ ...edit, holiday: checkedNow })
                    }
                  />{' '}
                  Montag sperren
                </label>
                <Button variant='ghost' type='submit' data-office-action=''
                  className='sx-action'
                  disabled={busy || !edit.goal.trim()}
                >
                  Regel speichern
                </Button>
              </div>
              <p>
                Bestehende Aufgaben bleiben bis zur Einzelbestätigung erhalten.
                Keine Freigabe und kein Versand.
              </p>
            </form>
          )}
          {error ? (
            <section className='sx-panel sx-text' role='alert'>
              <h3>Stand nicht bestätigt</h3>
              <p>
                Die Version, eine CRM-Zuordnung oder deine Berechtigung hat sich
                möglicherweise geändert. Prüfe den aktuellen Stand.
              </p>
              <Button variant='ghost' type='button' data-office-action=''
                onClick={() => {
                  setBusy(true);
                  setSeq((v) => v + 1);
                }}
              >
                Neu laden
              </Button>
            </section>
          ) : !data ? (
            <p>CRM wird gelesen …</p>
          ) : empty ? (
            <section className='sx-panel sx-text'>
              <h2>DEMOMETAL · Vertrieb testen</h2>
              <p>
                16 künstliche Firmen, 32 Kontakte und 8 Chancen einmalig im
                Test-CRM anlegen. Die Originaltabellen bleiben unverändert.
              </p>
              <Button variant='ghost' type='button' data-office-action=''
                className='sx-action'
                disabled={busy}
                onClick={() => void save('connect')}
              >
                Testbestand anlegen
              </Button>
            </section>
          ) : (
            <>
              {notice && !entry && <p role='status'>{notice}</p>}
              <div hidden={!!entry} inert={!!edit}>
                <div hidden={tab !== 'Nachfassrunden'}>
                  <Batch rows={pool} open={open} goal={data.plan.goal} />
                </div>
                {dashboard ? (
                  pool.length ? (
                    <Dashboard
                      rows={pool}
                      open={open}
                      go={(section, mode, items) =>
                        go(section, mode, query, items)
                      }
                      report={overview ? undefined : tab}
                    />
                  ) : (
                    <p>Keine passenden Kontakte.</p>
                  )
                ) : tab === 'Nachfassrunden' ? null : (
                  <>
                    {timeFilter && (
                      <>
                        <div className='sx-periods'>
                          {(tab === 'Wochen'
                            ? [...new Set(pool.map(period))].sort()
                            : ranges
                          ).map((label) => {
                            const count = pool.filter(
                              (c) => period(c) === label,
                            ).length;
                            return (
                              <Button variant='ghost' type='button' data-office-action=''
                                key={label}
                                aria-pressed={view.period === label}
                                onClick={() =>
                                  update({
                                    period: view.period === label ? '' : label,
                                    cols: {},
                                  })
                                }
                              >
                                <span>{label}</span>
                                <strong>{count}</strong>
                                <meter
                                  aria-label={label}
                                  value={count}
                                  min='0'
                                  max={pool.length || 1}
                                />
                              </Button>
                            );
                          })}
                        </div>
                      </>
                    )}
                    {area === 'Abwesenheiten' && tab === 'Tagesübersicht' && (
                      <div className='sx-controls sx-status'>
                        {[
                          'Heute empfohlen',
                          'Datum offen',
                          'Persönlich',
                          'Gesperrt',
                          'Später fällig',
                        ].map((label) => (
                          <Button variant='ghost' type='button' data-office-action=''
                            key={label}
                            aria-pressed={!!cols[2]?.includes(label)}
                            onClick={() =>
                              update({
                                cols: {
                                  ...cols,
                                  2: cols[2]?.includes(label)
                                    ? cols[2].filter((v) => v !== label)
                                    : [...(cols[2] ?? []), label],
                                },
                              })
                            }
                          >
                            {label} ·{' '}
                            {
                              pool.filter(
                                (c) =>
                                  (!view.period || period(c) === view.period) &&
                                  c.status === label,
                              ).length
                            }
                          </Button>
                        ))}
                      </div>
                    )}
                    {area==='Verlauf'&&tab!=='Rollenvergleich'?<Timeline
                      events={chronicle.events} showSearch={false}
                      initialCompact={tab!=='Chronik'}
                      onOpen={event=>{const origin=chronicle.origins.get(event.id)?.[0];if(origin)open(origin.contact,'Original',origin.message);}}
                    />:list}
                  </>
                )}
              </div>
              {entry && selected && (
                <FileView
                  key={stack.length}
                  d={data}
                  entry={entry}
                  changePage={(page)=>setStack(s=>s.map((item,index)=>index===s.length-1?{...item,page}:item))}
                  c={selected}
                  all={rows}
                  open={open}
                  back={back}
                  busy={busy || !!edit}
                  notice={notice}
                  save={(type, id, proof, date) =>
                    void save(type, id, proof, date)
                  }
                />
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

