import {CompanyName} from '#components/crm/company-mark';
import {Button} from '#components/ui/button';
import {
  ArrowUpRight,
  ArrowRight,
  Inbox,
  Users,
  Building2,
  ListChecks,
  ChartNoAxesCombined,
  MessageSquareText,
  CalendarDays,
  Layers3,
  History,
} from 'lucide-react';
import {
  dispatches,
  shortDay,
  type Case,
} from '../../../server/providers/crm/office-sales-logic.js';
import type { Section } from './office-sales-data.js';
import { activeResearchIndustries, researchIndustry } from '../../../server/providers/crm/industry-catalog.js';
export type SalesProps = {
  rows: Case[];
  open: (id: number, tab?: string) => void;
  go: (area: Section, tab?: string, selection?: Case[]) => void;
};
type Meter = [string, Case[], Section, string?, string?];
export function Dashboard({
  rows,
  go,
  open,
  report,
}: { report?: string } & SalesProps) {
  const firms = rows.filter(
      (c, i) => rows.findIndex((o) => o.companyId === c.companyId) === i,
    ),
    deals = rows.filter((c) => c.deal),
    responses = rows.filter((c) => c.personal),
    rfqs = rows.filter((c) => c.rfq),
    active = rows.filter((c) => c.active),
    waiting = rows.filter((c) => c.status === 'Heute empfohlen' && !c.task);
  const focus =
    rfqs.find((c) => !c.blocked && !c.step) ?? waiting[0] ?? rows[0];
  const group = (key: 'sector' | 'wave', set: Case[], target: Section) =>
    (key === 'sector'
      ? activeResearchIndustries(set.map((c) => ({ industry: c.sector })))
      : [...new Set(set.map((c) => c[key]))])
      .map((t): Meter => [
        t,
        set.filter((c) => (key === 'sector' ? researchIndustry(c.sector) : c[key]) === t),
        target,
        undefined,
        t,
      ])
      .sort((a, b) => b[1].length - a[1].length);
  const bars = (
    title: string,
    icon: typeof Inbox,
    data: Meter[],
    target: Section,
    theme = 'blue',
  ) => {
    const Icon = icon,
      max = Math.max(1, ...data.map((a) => a[1].length));
    return (
      <section className={'sx-panel ' + theme} data-industry-catalog={title === 'Firmen nach Branche' || title === 'Branchen' ? true : undefined}>
        <Button variant='ghost' type='button' data-office-action='' className='sx-panel-head' onClick={() => go(target)}>
          <Icon />
          <strong>{title}</strong>
          <ArrowUpRight />
        </Button>
        <div className='sx-bars'>
          {data.map(([label, items, area, tab]) => (
            <Button variant='ghost' type='button' data-office-action='' key={label} data-sales-label={label} onClick={() => go(area, tab, items)}>
              <span>{label}</span>
              <i>
                <i style={{ width: (100 * items.length) / max + '%' }} />
              </i>
              <b>{items.length}</b>
            </Button>
          ))}
        </div>
      </section>
    );
  };
  const mail: Meter[] = [
    ['Ausgänge', rows, 'Post', 'Ausgang'],
    ['Abwesenheiten', rows, 'Abwesenheiten'],
    ['Persönlich', responses, 'Post', 'Persönlich'],
    ['Mit Anlage', rfqs, 'Post', 'Mit Anlage'],
    ['Sperren', rows.filter((c) => c.blocked), 'Kontakte', 'Gesperrt'],
  ];
  const tasks: Meter[] = [
    ['Offen', active, 'Aufgaben', 'Offen'],
    [
      'Erledigt',
      rows.filter((c) => c.task?.status === 'completed'),
      'Aufgaben',
      'Erledigt',
    ],
    ['Kundenfrist', rfqs, 'Aufgaben', 'Kundenfrist'],
    [
      'Heute empfohlen',
      rows.filter((c) => c.status === 'Heute empfohlen'),
      'Abwesenheiten',
      undefined,
      'Heute empfohlen',
    ],
    ['Ohne Aufgabe', rows.filter((c) => !c.task), 'Aufgaben', 'Ohne Aufgabe'],
  ];
  const signal: Meter[] = [
    ['Chancen', deals, 'Chancen', 'Erfasste Chancen'],
    ['Letzte Antworten', responses, 'Chancen'],
    ['Anfragen', rfqs, 'Chancen', 'Anfragen'],
    ['Belegte Angebote', [], 'Chancen', 'Angebote'],
    ['Bauteile mit A-Beleg', [], 'Bauteile', 'A-Beleg'],
  ];
  const people: Meter[] = [
    ['Kontakte', rows, 'Kontakte'],
    [
      'Einkauf',
      rows.filter((c) => c.job.includes('Einkauf')),
      'Kontakte',
      'Einkauf',
    ],
    [
      'Entwicklung',
      rows.filter((c) => c.job === 'Entwicklung'),
      'Kontakte',
      'Entwicklung',
    ],
    [
      'Frühere Kontakte',
      rows.filter((c) => c.previous),
      'Kontakte',
      'Frühere Kontakte',
    ],
    ['Direkte Antwort', responses, 'Post', 'Persönlich'],
  ];
  const latest = (list: Case[], title: string, target: Section) => (
    <section className='sx-panel violet'>
      <Button variant='ghost' type='button' data-office-action='' className='sx-panel-head' onClick={() => go(target)}>
        <MessageSquareText />
        <strong>{title}</strong>
        <ArrowUpRight />
      </Button>
      {list.slice(0, 3).map((c) => (
        <Button variant='ghost' type='button' data-office-action=''
          className='sx-mini'
          key={c.id}
          onClick={() => open(c.id, 'Verlauf')}
        >
          <span>
            <b>{c.companyId?<CompanyName id={c.companyId} name={c.firm}/>:c.firm}</b>
            <small>
              {c.name} · {c.part}
            </small>
          </span>
          <ArrowRight />
        </Button>
      ))}
    </section>
  );
  if (report) {
    const sent = dispatches(rows);
    const dates = sent
      .flatMap((c) =>
        c.messages
          .filter(
            (m) => m.kind === 'Ausgang' && m.ref === c.event.source.original,
          )
          .map((m) => m.day),
      )
      .sort();
    const reports: Record<string, Meter[]> = {
      Rückmeldungen: mail,
      Versandwellen: group('wave', sent, 'Post').map(
        ([label, items]): Meter => [label, items, 'Post', 'Ausgang'],
      ),
      Branchen: group('sector', firms, 'Firmen'),
      Zustellung: [
        ['Erstversand erfasst', sent, 'Post', 'Ausgang'],
        [
          'Zustellung ungeklärt',
          rows.filter((c) => !c.personal),
          'Post',
          'Ausgang',
          'Ungeklärt',
        ],
        ['Persönlich beantwortet', responses, 'Post', 'Persönlich'],
      ],
      Aufgaben: tasks,
      'Anfragen & Angebote': signal,
    };
    return (
      <div className='sx-analysis'>
        {bars(
          report,
          ChartNoAxesCombined,
          reports[report] || mail,
          report === 'Branchen' ? 'Firmen' : 'Post',
          'teal',
        )}
        <section className='sx-panel sx-text'>
          <h3>Wie wird gezählt?</h3>
          <p>
            Testjournal · Erstversand {shortDay(dates[0])} bis{' '}
            {shortDay(dates.at(-1) ?? '')} · {sent.length} eindeutige Sendungen
          </p>
          <p>
            Jede Ansprache hat eine eigene Tracking-ID. Branchen zählen Firmen
            einmal. Eine automatische Antwort ist keine persönliche Rückmeldung.
            Für die Zustellung fehlt ein unabhängiger Nachweis.
            Nullwerte der Branchenliste beziehen sich nur auf diesen Testbestand; sie sind keine DEMOMETAL-Bestandszahlen.
          </p>
          <p>Ein Klick auf eine Zeile öffnet die zugehörigen Datensätze.</p>
          <Button variant='ghost' type='button' data-office-action='' onClick={() => go('Verlauf')}>
            Zum Belegverlauf <ArrowRight />
          </Button>
        </section>
      </div>
    );
  }
  return (
    <>
      <div className='sx-start'>
        <section className='sx-focus'>
          <div>
            <span className='sx-eyebrow'>
              <CalendarDays />
              {focus.rfq
                ? 'Kundenfrist · ' + shortDay(focus.deadline)
                : 'Nächster Schritt'}
            </span>
            <h2>
              {focus.rfq ? 'Anfrage klären' : focus.action} · {focus.part}
            </h2>
            <p>
              {focus.companyId?<CompanyName id={focus.companyId} name={focus.firm}/>:focus.firm} · Werk {focus.site} · {focus.name}
            </p>
            <p>{focus.personal?.body ?? focus.question}</p>
            <Button variant='ghost' type='button' data-office-action='' className='sx-action' onClick={() => open(focus.id)}>
              Fall öffnen <ArrowRight />
            </Button>
          </div>
          <Layers3 className='sx-art' />
        </section>
        <div className='sx-tiles'>
          {(
            [
              ['Firmen', firms, Building2, 'Firmen'],
              ['Kontakte', rows, Users, 'Kontakte'],
              ['Persönlich', responses, Inbox, 'Post', 'Persönlich'],
              [
                'Chancen',
                deals,
                ChartNoAxesCombined,
                'Chancen',
                'Erfasste Chancen',
              ],
            ] as const
          ).map(([label, n, Icon, area, tab]) => (
            <Button variant='ghost' type='button' data-office-action='' key={label} onClick={() => go(area, tab, n)}>
              <span>
                <Icon />
                {label}
              </span>
              <b>{n.length}</b>
            </Button>
          ))}
        </div>
      </div>
      <div className='sx-hub'>
        {bars('E-Mails', Inbox, mail, 'Post')}
        {bars('Aufgaben', ListChecks, tasks, 'Aufgaben', 'teal')}
        {bars(
          'Signale & Chancen',
          ChartNoAxesCombined,
          signal,
          'Chancen',
          'violet',
        )}
        {latest(responses, 'Zuletzt geantwortet', 'Post')}
        {bars(
          'Firmen nach Branche',
          Building2,
          group('sector', firms, 'Firmen'),
          'Firmen',
        )}
        {bars('Kontakte & Zugang', Users, people, 'Kontakte', 'teal')}
        {latest(deals, 'Nächste Chancen', 'Chancen')}
        {bars(
          'Datenstand',
          History,
          [
            ['Erfasste Ausgänge', rows, 'Post', 'Ausgang'],
            [
              'Ohne Rückkehrdatum',
              rows.filter((c) => !c.event.day),
              'Abwesenheiten',
              undefined,
              'Datum offen',
            ],
            [
              'Offene Freigabe',
              firms.filter((c) => !c.approved),
              'Firmen',
              undefined,
              'Firmenfreigabe offen',
            ],
          ],
          'Verlauf',
        )}
      </div>
    </>
  );
}
