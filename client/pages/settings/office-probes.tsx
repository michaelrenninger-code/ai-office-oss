import {expandSection} from '#components/office/expand-section';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Button} from '#components/ui/button';
import {Switch} from '#components/ui/switch';
import { useState, type ReactNode } from 'react';
import { Building2, ChevronDown, Eye, Settings2 } from 'lucide-react';

// Isolated examples. No actor, credentials, persisted drafts or business
// services are available to these calculations.
const cases = [
  [6, 'Teilrechnung', 'Rechnung wiederholt'],
  [7, 'Lieferzahl', 'Gutschrift ergänzen'],
  [9, 'Serie', 'Nur in Drive'],
  [10, 'Kanzleisuche', 'Finanzierung abgelehnt'],
  [11, 'Stichtag', 'Späteren Stichtag wählen'],
  [12, 'Recherche', 'Phase B freigeben'],
  [16, 'Originale', 'Original B nachreichen'],
  [17, 'Antwort vor Frist', 'Fachliche Antwort auf A'],
  [18, 'Bericht', 'Fehlenden Beleg ergänzen'],
  [19, 'Interne Felder', 'Empfänger ändern'],
  [20, 'Kalender', 'Alten Stand erneut einlesen'],
  [22, 'Nachweise', 'Richtigen dritten Beleg einreichen'],
  [23, 'Label', 'Entfernung bestätigt'],
] as const;
function result(id: number, variant: boolean) {
  switch (id) {
    case 6: {
      const invoices = [
        { order: 1, line: 1, invoice: 'R1', tons: 18 },
        { order: 2, line: 1, invoice: 'R2', tons: 18 },
      ];
      if (variant) invoices.push({ ...invoices[0] });
      const matched = new Map(
        invoices
          .filter((x) => x.order === 1 && x.line === 1)
          .map((x) => [x.invoice, x.tons]),
      );
      const outstanding = [...matched.values()].reduce(
        (open, tons) => open - tons,
        24,
      );
      return outstanding + ' t offen · ' + matched.size + ' Rechnung';
    }
    case 7: {
      const deliveries = [
        { day: 2, truck: 'A', amount: 5 },
        { day: 2, truck: 'A', amount: 3 },
        { day: 2, truck: 'B', amount: 2 },
        { day: 3, truck: 'C', amount: 2 },
      ];
      const trucks = new Set(deliveries.map((d) => d.truck));
      const prices = new Set(
        deliveries.map((d) => (d.day < 3 ? 'Alt' : 'Neu')),
      );
      return (
        trucks.size +
        ' Lkw · ' +
        deliveries.reduce((sum, d) => sum + d.amount, variant ? -2 : 0) +
        ' € · ' +
        [...prices].join(' / ')
      );
    }
    case 9: {
      const series = ['sent', 'scheduled', 'draft', 'draft', 'draft'];
      return (
        series.filter((status) => status === 'draft' && !variant).length +
        ' ausführbar · kein Versand'
      );
    }
    case 10: {
      const timeline = ['Autoantwort', 'Kostenangebot'];
      if (variant) timeline.push('Finanzierung abgelehnt');
      return (
        '1 Kanzlei · ' +
        timeline.length +
        ' Ereignisse · Mandat ' +
        (timeline.includes('Mandat abgelehnt') ? 'abgelehnt' : 'offen')
      );
    }
    case 11: {
      const day = variant ? 4 : 2;
      const ledger = [
        { name: 'Vertrag', date: 3, verified: true },
        { name: 'Zahlung', date: 1, verified: false },
        { name: 'Überschneidung', date: 2, verified: false },
      ];
      return (
        (ledger
          .filter((r) => r.date <= day && r.verified)
          .map((r) => r.name)
          .join(', ') || 'Kein Bestand') +
        ' · offen · ' +
        ledger
          .filter((r) => !r.verified)
          .map((r) => r.name)
          .join(', ')
      );
    }
    case 12:
      return 'A-4 · ' + new Set(variant ? [1, 1] : []).size + ' Recherche-IDs';
    case 16: {
      const originals = [
        { po: 'A', document: 'A', signature: 'S1' },
        { po: 'B', document: variant ? 'B' : 'A', signature: 'S2' },
      ];
      return (
        originals
          .filter((r) => r.document === r.po && !(variant && r.po === 'A'))
          .map((r) => r.po + ' · ' + r.signature)
          .join(' / ') + ' · Entwurf'
      );
    }
    case 17:
      return (
        [
          { period: 'A · Januar', answer: variant, auto: false },
          { period: 'B · Februar', answer: true, auto: true },
        ]
          .filter((r) => r.auto || !r.answer)
          .map((r) => r.period)
          .join(' / ') + ' · offen'
      );
    case 18:
      return [0, variant ? 12 : null, -4].map((n) => n ?? 'Fehlt').join(' / ');
    case 19: {
      const record = {
        text: 'Gespräch',
        price: 10,
        file: 'intern',
        source: 'intern',
        approvedFor: 'A',
      };
      const recipient = variant ? 'B' : 'A';
      return (
        record.text +
        ' · ' +
        (recipient === record.approvedFor ? 'freigegeben' : 'neu prüfen')
      );
    }
    case 20: {
      const invites = variant ? [1, 2, 1] : [1, 2];
      return 'V' + Math.max(...invites) + ' · A · Bericht offen';
    }
    case 22: {
      const received = new Set(['A', 'B', variant ? 'C' : 'B']);
      return (
        ['A', 'B', 'C'].filter((k) => !received.has(k)).join(', ') ||
        'Vollständig'
      );
    }
    case 23:
      return [true, false]
        .map((inbound) =>
          inbound && !variant ? 'Projekt · Eingang' : 'Projekt',
        )
        .join(' / ');
  }
}
export function Probes({
  cap,
  profile,
  count,
  account,
  role,
}: {
  cap: ReactNode;
  profile: string;
  count: number;
  account: string;
  role: string;
}) {
  const [index, setIndex] = useState(0),
    [variant, setVariant] = useState(false),
    [peek, setPeek] = useState(false);
  const [id, title, toggle] = cases[index];
  const label = (n: number, name: string) =>
    'T' + String(n).padStart(2, '0') + ' · ' + name;
  return (
    <section
      id='f7'
      className={'ai' + (peek ? ' view8' : '')}
      data-page8='probes'
    >
      {cap}
      <div className='workspace7'>
        <div tabIndex={-1} id='sheet7' data-r9-part='body'>
          <div className='explain9' data-r9-part='impact'>
            Beispiele prüfen, ohne die aktuelle Konfiguration zu ändern.
          </div>
          <h2>Weitere Gegenproben</h2>
          <p>Isolierte Beispieldaten · unabhängig vom aktuellen Ablauf.</p>
          <Disclosure
            className='picker8'
            data-field8='sample.case'
            data-r9-control='F7.field.sample.case'
          >
            <CollapsibleTrigger data-r9-part='pick'>
              <Settings2 className='s8' />
              <span>Prüffall</span>
              <b>{label(id, title)}</b>
              <ChevronDown className='s8' />
            </CollapsibleTrigger><CollapsibleContent keepMounted>
            <div
              className='picks8'
              data-r9-part='choice'
              role='group'
              aria-label='Prüffall'
            >
              {cases.map(([code, name], i) => (
                <Button variant='ghost' data-office-action=''
                  type='button'
                  key={code}
                  data-f7='choose'
                  data-r9-control='F7.choose'
                  data-v={'sample.case|' + code}
                  aria-pressed={i === index}
                  onClick={(e) => {
                    setIndex(i);
                    const box = e.currentTarget.closest('[data-slot=collapsible]');
                    expandSection(box,false);
                    box?.querySelector<HTMLButtonElement>('[data-slot=collapsible-trigger]')?.focus();
                  }}
                >
                  <span>{label(code, name)}</span>
                </Button>
              ))}
            </div>
          </CollapsibleContent></Disclosure>
          <label className='row7 checkbox'>
            <Settings2 className='s8' />
            <span>{toggle}</span>
            <Switch


              aria-label={toggle}
              data-k='sample.variant'
              data-r9-control='F7.field.sample.variant'
              checked={variant}
              onCheckedChange={(checkedNow) => setVariant(checkedNow)}
            />
          </label>
          <div className='detail7' aria-live='polite'>
            <span>Ergebnis</span>
            <b>{result(id, variant)}</b>
          </div>
        </div>
        <div className='rail7' data-r9-part='side'>
          <div className='sideTitle8' data-r9-part='preview'>
            <span className='mark8'>
              <Building2 className='s8' />
            </span>
            <div>
              <small>Fachprofil</small>
              <h2>{profile}</h2>
            </div>
          </div>
          {Object.entries({
            Zweck:
              profile === 'Werkstatt'
                ? 'Wartung'
                : profile === 'Privat · Kanzlei'
                  ? 'Kanzleisuche'
                  : 'Vertrieb',
            Rolle: role,
            Konto: account,
            Abläufe: count,
          }).map(([k, v]) => (
            <div key={k} className='detail7' data-r9-part='impact13'>
              <span>{k}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
      </div>
      <div className='bottom7' role='status' data-r9-part='foot'>
        <div className='bar7'>
          <p>R14 · Lokale Simulation</p>
          <Button variant='ghost' type='button' data-office-action=''
            className='peek8'
            data-f7='peek'
            data-r9-control='F7.peek'
            onClick={() => setPeek(!peek)}
          >
            <Eye className='s8' />
            <span>{peek ? 'Zurück' : 'Vorschau'}</span>
          </Button>
        </div>
      </div>
    </section>
  );
}
