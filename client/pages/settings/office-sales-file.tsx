import {CompanyName} from '#components/crm/company-mark';
import {Button} from '#components/ui/button';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {OfficeDate} from '#components/office/office-date';
import {Input} from '#components/ui/input';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  ArrowLeft,
  ArrowUpRight,
  ShieldCheck,
  Paperclip,
  Mail,
  CalendarDays,
  Layers3,
} from 'lucide-react';
import {
  nextOutcomes,
  outcomes,
} from '../../../server/providers/crm/office-round-data.js';
import {
  shortDay,
  type Case,
} from '../../../server/providers/crm/office-sales-logic.js';
import { Timeline } from './acquisition-timeline.js';
import { roundChronology, labelTone, selectTimeline } from '../../../server/providers/crm/acquisition-timeline.js';
import type { RoundData } from '../../../server/providers/crm/office-round.js';
export type Entry = { id: number; page: string; msg?: string; pos?: string };
export function FileView({
  d,
  c,
  all,
  entry,
  changePage,
  back,
  open,
  save,
  busy,
  notice,
}: {
  d: RoundData;
  c: Case;
  all: Case[];
  entry: Entry;
  changePage: (page:string)=>void;
  back: () => void;
  open: (id: number, page?: string, msg?: string, pos?: string) => void;
  save: (t: string, id: number, proof?: string, date?: string) => void;
  busy: boolean;
  notice: string;
}) {
  const page=entry.page, setPage=changePage;
  const [confirm, setConfirm] = useState('');
  const [proof, setProof] = useState(''),
    [date, setDate] = useState('');
  const needsProof = confirm === 'agreed' || confirm === 'visited';
  const company = all.filter((o) => o.companyRef === c.companyRef),
    t = c.task,
    matches = c.messages.filter(
      (x) =>
        x.providerId ===
        (entry.msg ??
          c.personal?.providerId ??
          c.messages.find((o) => o.ref === c.event.mail)?.providerId),
    ),
    m = matches[0];
  const chronicle=roundChronology(company);
  const allChronicle=roundChronology(all);
  const contactChronicle={...allChronicle,events:c.contactId?selectTimeline(allChronicle.events,{contactId:c.contactId}):roundChronology([c]).events};
  function chronicleView(firm:boolean){
    const data=firm?chronicle:contactChronicle;
    return <section className="act-frame sx-chronicle-detail">
      <header className="act-heading"><h3>{firm?'Firmenverlauf':'Kontaktverlauf'} · {firm?c.firm:c.name}</h3><span>Testbelege · {firm?'Alle zugehörigen Personen':'Nur diese Person'}</span></header>
      <Timeline key={firm?'firm':'person'} events={data.events} companyId={firm?c.companyId||undefined:undefined} contactId={firm?undefined:c.contactId||undefined} onOpen={event=>{
        const origins=data.origins.get(event.id)??[];
        const origin=origins.find(o=>o.contact===c.id)??origins[0];
        if(origin)open(origin.contact,'Original',origin.message);
      }}/>
    </section>;
  }
  if(page==='Firma'||page==='Firmenverlauf')return <>
    <div className="sx-controls"><Button variant='ghost' type='button' data-office-action='' data-back onClick={back}><ArrowLeft/> Zurück</Button><Button variant='ghost' type='button' data-office-action='' aria-pressed={page==='Firma'} onClick={()=>setPage('Firma')}>Firmenakte</Button><Button variant='ghost' type='button' data-office-action='' aria-pressed={page==='Firmenverlauf'} onClick={()=>setPage('Firmenverlauf')}>Verlauf</Button></div>
    <div className="sx-casehead"><div><small>{c.companyRef} · {c.sector}</small><h2>{c.companyId?<CompanyName id={c.companyId} name={c.firm}/>:c.firm}</h2><p>{c.product}</p></div><b>{company.length} Kontakte</b></div>
    {page==='Firmenverlauf'?chronicleView(true):<section className="sx-panel sx-text"><h3>Personen und Werke</h3>{company.map(o=><Button variant='ghost' type='button' data-office-action='' key={o.id} className="sx-mini" onClick={()=>open(o.id,'Kundenakte')}><span><b>{o.name}</b><small>{o.job} · {o.site}</small></span><span className="act-tag" data-label-tone={labelTone(o.status)}>{o.status}</span><ArrowUpRight/></Button>)}</section>}
  </>;
  if (matches.length !== 1)
    return (
      <section role='alert'>
        <Button variant='ghost' type='button' data-office-action='' data-back onClick={back}>
          Zurück
        </Button>
        Original fehlt oder ist nicht eindeutig. Einzelprüfung erforderlich.
      </section>
    );
  const next =
    c.result.state === 'suggestion' &&
    !c.previous &&
    !c.step &&
    !t?.manual &&
    (!t || t.status === 'open');
  const changed =
    next && (!t || c.due !== c.next || (t.goal && t.goal !== d.plan.goal));
  const options = nextOutcomes(d.plan.goal, c.step);
  const actions: Record<string, string> = {
    ...outcomes,
    task: t ? 'Aufgabe aktualisieren' : 'CRM-Aufgabe anlegen',
    reply: 'Antwort erhalten',
    block: 'Sperren',
    complete: 'Erledigen',
  };
  const action = (key: string) => (
    <Button variant='ghost' type='button' data-office-action=''
      disabled={busy}
      key={key}
      onClick={() => {
        setDate('');
        setProof('');
        setConfirm(key);
      }}
    >
      {actions[key]}
    </Button>
  );
  const crm = (label: string, path: string) => (
    <Link target='_blank' rel='noopener noreferrer' to={path}>
      {label} <ArrowUpRight />
    </Link>
  );
  const trace = (
    <section className='sx-panel sx-text'>
      <h3>
        <ShieldCheck />
        Warum dieser Kunde?
      </h3>
      <dl>
        {[
          ['Firma · F.A', c.companyRef + ' · ' + c.firm],
          ['Person · K.A', c.ref + ' · ' + c.name],
          ['Werk · Ch.C', c.site],
          ['Konto', c.account],
          ['Aussendung · T.A', c.event.source.tracking],
          ['Erstversand · T.T', c.event.source.original],
          ['Rückkehr · J.AJ', shortDay(c.event.day)],
          ['Beleg · J.BZ', c.event.exact ? 'TAG' : 'FRÜHESTENS'],
          ['Aktueller Bezug', m.ref + ' · ' + m.thread],
          ['Ziel', t ? 'CRM-Aufgabe ' + t.id : 'Keine Aufgabe verknüpft'],
        ].map(([key, v]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p>
        Die gespeicherten CRM-Schlüssel verbinden Person und Firma. Ein
        gemeinsamer Domainname reicht nicht aus. Die Testrunde nutzt künstliche
        Mailbelege.
      </p>
      <div className='sx-controls'>
        {crm('Firma', '/companies/' + c.companyId)}
        {crm('Kontakt', '/contacts/' + c.contactId)}
        {c.opportunityId && crm('Chance', '/opportunities/' + c.opportunityId)}
      </div>
    </section>
  );
  const product =
    d.plan.goal === 'Vorstellungstermin vorschlagen' ? null : (
      <section className='sx-panel sx-text violet'>
        <h3>
          <Layers3 />
          Fallprüfung · Fertigungswissen
        </h3>
        <small>DEMOMETAL · README 12 · K1 und K2 · Regelbasierter Test</small>
        <h4>
          {c.product} · {c.application}
        </h4>
        <p>
          {c.part} · {c.material} · {c.proof}
        </p>
        <p>
          <b>Belegt</b> ·{' '}
          {c.personal
            ? c.personal.body
            : 'Es liegt eine Abwesenheitsmeldung vor. Ein Bedarf ist nicht bestätigt.'}
        </p>
        <p>
          <b>Technisch prüfen</b> · Drehen aus Stangenmaterial und
          Kaltfließpressen getrennt bewerten. Eine gepresste Vorform mit gezielt
          gedrehten Funktionsflächen ist ein dritter Prüfweg.
        </p>
        <p>
          <b>Offen</b> · Zeichnungsstand, Geometrie, Toleranzen, Losgröße und
          Zukauf sind zu klären. Keine Zusage zu Fertigbarkeit oder Preis.
        </p>
        <p>
          <b>Vorrang</b> ·{' '}
          {c.blocked
            ? 'Kontakt gesperrt. Keine Ansprache.'
            : c.personal
              ? 'Zuerst die letzte Kundenfrage klären.'
              : c.previous
                ? 'Wechsel und Zuständigkeit prüfen.'
                : c.question}
        </p>
        <p>
          Prüfstand der Musterakte · Keine externe Modellanfrage.
          Originalzeichnungen und reale Historie fehlen.
        </p>
      </section>
    );
  return (
    <>
      <div className='sx-controls'>
        <Button variant='ghost' type='button' data-office-action='' data-back onClick={back}>
          <ArrowLeft />
          Zurück
        </Button>
        {[
          'Kundenakte',
          'Verlauf',
          'Original',
          'Bauteil',
          'Zuordnung',
          'Bearbeitung',
        ].map((k) => (
          <Button variant='ghost' type='button' data-office-action=''
            key={k}
            aria-pressed={page === k}
            onClick={() => {
              setPage(k);
              setConfirm('');
            }}
          >
            {k}
          </Button>
        ))}
      </div>
      <div className='sx-casehead'>
        <div>
          <small>
            {c.companyRef} · Werk {c.site} · {c.sector}
          </small>
          <h2>{c.companyId?<CompanyName id={c.companyId} name={c.firm}/>:c.firm}</h2>
          <p>
            {c.name} · {c.job} · {c.ref}
          </p>
        </div>
        <b className='act-tag' data-label-tone={labelTone(c.status)}>{c.status}</b>
      </div>
      {page==='Verlauf'&&<><div className='sx-controls'><Button variant='ghost' type='button' data-office-action='' onClick={()=>open(c.id,'Firmenverlauf')}>Gesamten Firmenverlauf öffnen</Button></div>{chronicleView(false)}</>}
      <div className='sx-case' data-chronicle={page==='Verlauf'}>
        <div hidden={page==='Verlauf'}>
          {page === 'Original' ? (
            <section className='sx-panel sx-text'>
              <h3>
                <Mail />
                {m.subject}
              </h3>
              <small>
                {shortDay(m.day)} · {m.folder} · {m.ref} · {c.account}
              </small>
              <p>
                Von {m.from}
                <br />
                An {m.to}
              </p>
              <blockquote>
                {m.manual
                  ? 'Manueller Vermerk · Kein Original vorhanden'
                  : m.body}
              </blockquote>
              {entry.pos && (
                <p>
                  RFQ-{c.id} · Position {entry.pos}
                </p>
              )}
              {m.filename && (
                <Disclosure>
                  <CollapsibleTrigger>
                    <Paperclip />
                    {m.filename}
                  </CollapsibleTrigger><CollapsibleContent keepMounted>
                  <pre>{m.file}</pre>
                </CollapsibleContent></Disclosure>
              )}
              <div className='sx-controls'>
                {c.messages.map((msg) => (
                  <Button variant='ghost' type='button' data-office-action=''
                    key={msg.ref}
                    aria-pressed={msg.ref === m.ref}
                    onClick={() => open(c.id, 'Original', msg.providerId)}
                  >
                    {msg.kind}
                  </Button>
                ))}
              </div>
            </section>
          ) : page === 'Zuordnung' ? (
            trace
          ) : page === 'Bauteil' ? (
            product
          ) : page === 'Bearbeitung' ? (
            <section className='sx-panel sx-text'>
              <h3>Bearbeitungsverlauf</h3>
              {d.history
                .filter((h) => h.contact === c.id || !h.contact)
                .map((h) => (
                  <p key={h.at + h.label}>
                    {new Date(h.at).toLocaleString('de-DE', {
                      timeZone: 'Europe/Berlin',
                    })}{' '}
                    · {h.label}
                  </p>
                ))}
              <p>
                Auslöser · {c.event.mail} zu {c.event.source.original}
              </p>
            </section>
          ) : (
            <>
              <section className='sx-panel sx-text'>
                <h3>Letzter Eingang</h3>
                <blockquote>{m.body}</blockquote>
                <div className='sx-controls'>
                  <Button variant='ghost' type='button' data-office-action='' onClick={() => open(c.id, 'Original')}>
                    Original öffnen <ArrowUpRight />
                  </Button>
                  <Button variant='ghost' type='button' data-office-action='' onClick={() => setPage('Zuordnung')}>
                    Warum dieser Kunde?
                  </Button>
                </div>
              </section>
              {c.deal && (
                <section className='sx-panel sx-text'>
                  <h3>{c.deal}</h3>
                  <p>
                    {c.stage === 'contact' ? 'Kontakt' : c.stage} ·{' '}
                    {c.application}
                  </p>
                  {c.rfq && (
                    <>
                      <h4>
                        RFQ-{c.id} · Kundenfrist {shortDay(c.deadline)}
                      </h4>
                      {c.positions.map(
                        ({ number: n, part, revision, material }) => (
                          <p key={n}>
                            <b>
                              {entry.pos === n ? 'Ausgewählt · ' : ''}Position{' '}
                              {n}
                            </b>{' '}
                            · {part} · Rev. {revision} · {material}
                          </p>
                        ),
                      )}
                      <Button variant='ghost' type='button' data-office-action=''
                        onClick={() =>
                          open(
                            c.id,
                            'Original',
                            c.inquiry?.providerId,
                            entry.pos,
                          )
                        }
                      >
                        Anfrage mit Anlage öffnen
                      </Button>
                    </>
                  )}
                  {crm(
                    'Verkaufschance öffnen',
                    '/opportunities/' + c.opportunityId,
                  )}
                </section>
              )}
              {product}
            </>
          )}
          {page !== 'Verlauf' && page !== 'Kundenakte' && (
            <section className='sx-panel sx-text'>
              <h3>Ansprechpartner</h3>
              {company.map((o) => (
                <Button variant='ghost' type='button' data-office-action=''
                  key={o.id}
                  className='sx-mini'
                  onClick={() => open(o.id)}
                >
                  {o.name} · {o.job} · {o.previous ? 'Früher' : o.site}
                  <ArrowUpRight />
                </Button>
              ))}
            </section>
          )}
        </div>
        <aside>
          <section className='sx-panel sx-text teal'>
            <h3>
              <CalendarDays />
              Nächster Schritt
            </h3>
            <h4>{c.action}</h4>
            <p>{c.result.reason}</p>
            {next && (
              <p>
                <b>{shortDay(c.next)} · 09:00 Uhr</b>
                <br />
                {d.plan.goal}
              </p>
            )}
            {t && (
              <div className='sx-saved'>
                <b>
                  {t.status === 'completed' ? 'Erledigt' : 'CRM-Aufgabe'} ·{' '}
                  {shortDay(c.due)}
                </b>
                <p>{t.name}</p>
                {crm('Im CRM öffnen', '/tasks/' + t.id)}
                {t.manual && <p>Manuell geändert. Anpassung gesperrt.</p>}
              </div>
            )}
            {c.step && (
              <p>
                {c.step === 'proposed' ? 'Aktivität' : 'Ergebnis'} ·{' '}
                {outcomes[c.step]}
              </p>
            )}
            <div className='sx-controls'>
              {confirm ? (
                <>
                  <p>
                    {actions[confirm]} für {c.name} speichern?
                  </p>
                  {needsProof && (
                    <>
                      <label>
                        Datum
                        <OfficeDate

                          value={date}
                          onChange={(nextDate) => setDate(nextDate)}
                        />
                      </label>
                      <label>
                        Beleg
                        <Input
                          value={proof}
                          maxLength={240}
                          onChange={(e) => setProof(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                  <Button variant='ghost' type='button' data-office-action=''
                    className='sx-action'
                    disabled={busy || (needsProof && (!date || !proof.trim()))}
                    onClick={() => {
                      save(
                        confirm,
                        c.id,
                        needsProof ? proof.trim() : undefined,
                        needsProof ? date : undefined,
                      );
                      setConfirm('');
                    }}
                  >
                    Bestätigen
                  </Button>
                  <Button variant='ghost' type='button' data-office-action='' onClick={() => setConfirm('')}>Abbrechen</Button>
                </>
              ) : (
                <>
                  {changed && (
                    <Button variant='ghost' type='button' data-office-action=''
                      className='sx-action'
                      disabled={busy}
                      onClick={() => setConfirm('task')}
                    >
                      {t ? 'Aufgabe aktualisieren' : 'CRM-Aufgabe anlegen'}
                    </Button>
                  )}
                  {c.active && !t?.manual && action('complete')}
                  {!c.blocked && !c.previous && (
                    <>
                      {c.result.state !== 'review' &&
                        options
                          .filter((o) => o !== 'proposed' || !c.personal)
                          .map(action)}
                      {!c.personal && action('reply')}
                      {action('block')}
                    </>
                  )}
                </>
              )}
            </div>
            <p role='status'>{notice}</p>
          </section>
          <section className='sx-panel sx-text'>
            <h3>Personen und Werke</h3>
            {company.map((o) => (
              <Button variant='ghost' type='button' data-office-action=''
                key={o.id}
                className='sx-mini'
                onClick={() => open(o.id, 'Verlauf')}
              >
                <span>
                  <b>{o.name}</b>
                  <small>
                    {o.job} · Werk {o.site} ·{' '}
                    {o.previous ? 'Früher' : 'Mandat offen'}
                  </small>
                </span>
                <ArrowUpRight />
              </Button>
            ))}
          </section>
          {page === 'Kundenakte' && <section className='sx-panel sx-text'><h3>Verlauf</h3><div className='sx-controls'><Button variant='ghost' type='button' data-office-action='' onClick={()=>setPage('Verlauf')}>Kontaktchronik · {contactChronicle.events.length}</Button><Button variant='ghost' type='button' data-office-action='' onClick={()=>open(c.id,'Firmenverlauf')}>Firmenchronik · {chronicle.events.length}</Button></div></section>}
        </aside>
      </div>
    </>
  );
}

