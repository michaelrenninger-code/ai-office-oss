import { CompanyName } from '#components/crm/company-mark';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Button } from '#components/ui/button';
import { Textarea } from '#components/ui/textarea';
import { useState, useEffect } from 'react';
import {
  eligible,
  batchDay,
  proposal,
  shortDay,
  weekOf,
  type Case,
} from '../../../server/providers/crm/office-sales-logic.js';
export function Batch({
  rows,
  goal,
  open,
}: {
  rows: Case[];
  goal: string;
  open: (id: number) => void;
}) {
  const [pair, setPair] = useState(false),
    [selection, setSelection] = useState<Record<string, string>>({}),
    [drafts, setDrafts] = useState(false);
  const [texts, setTexts] = useState<Record<string, string>>({}),
    [week, setWeek] = useState('');
  useEffect(() => {
    if (!Object.keys(texts).length) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [texts]);
  const ready = rows.filter((c) => !c.hold);
  const monday = (c: Case) =>
    new Date(
      Date.parse(c.event.day) -
        ((new Date(c.event.day).getUTCDay() + 6) % 7) * 86400000,
    )
      .toISOString()
      .slice(0, 10);
  const weeks = Array.from(new Set(ready.map(monday))).sort(
    (a, b) =>
      ready.filter((c) => monday(c) === b).length -
        ready.filter((c) => monday(c) === a).length || a.localeCompare(b),
  );
  const pool = ready.filter((c) => !week || monday(c) === week);
  const chosen = pool.filter((c) => selection[c.key] === 'Vormerken');
  const slots = [
    ...new Set(
      pool.map((c) => monday(c) + '|' + batchDay(c.event.day, c.due, pair)),
    ),
  ].sort(
    (a, b) =>
      weeks.indexOf(a.split('|')[0]) - weeks.indexOf(b.split('|')[0]) ||
      a.localeCompare(b),
  );
  function bulk(set: Case[], mode: string) {
    const next = { ...selection };
    for (const c of set)
      if (!next[c.key] || next[c.key] === 'Vormerken')
        next[c.key] = eligible(c, mode) ? 'Vormerken' : '';
    setSelection(next);
    setDrafts(false);
  }
  return (
    <>
      <section className='sx-panel sx-text'>
        <h3>Nachfassrunden · {pool.length} planbar</h3>
        <p>
          Dienstag nach der Rückkehrwoche, frühestens am internen Prüftag.
          Feiertage einzeln prüfen. Eine Vormerkung erteilt keine
          Versandfreigabe.
        </p>
        <div className='sx-controls'>
          <OfficeSelect
            options={weeks.map((id) => ({
              id,
              name: 'KW ' + weekOf(id) + ' · ' + shortDay(id),
            }))}
            placeholder={'Alle Wochen'}
            hideLabel
            label='Rückkehrwoche'
            value={week}
            onChange={(next) => setWeek(next)}
          />
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            aria-pressed={!pair}
            onClick={() => setPair(false)}
          >
            Je Woche
          </Button>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            aria-pressed={pair}
            onClick={() => setPair(true)}
          >
            Wochenpaar
          </Button>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            onClick={() => bulk(pool, '')}
          >
            Auswahl leeren
          </Button>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            className='sx-action'
            disabled={!chosen.length}
            onClick={() => setDrafts(!drafts)}
          >
            Anschreiben vorbereiten · {chosen.length}
          </Button>
        </div>
        {drafts &&
          chosen.map((c) => (
            <label key={c.id}>
              {c.companyId ? (
                <CompanyName id={c.companyId} name={c.firm} />
              ) : (
                c.firm
              )}{' '}
              · {c.name}
              <Textarea
                aria-label={'Entwurf ' + c.name}
                value={texts[c.key + goal] ?? proposal(c, goal)}
                onChange={(e) =>
                  setTexts({ ...texts, [c.key + goal]: e.target.value })
                }
              />
              <small>
                Lokaler Entwurf · Empfänger, Sprache und Freigabe prüfen. Vor
                dem Schließen kopieren.
              </small>
            </label>
          ))}
      </section>
      {slots.map((slot) => {
        const [origin, tue] = slot.split('|');
        const set = pool.filter(
          (c) =>
            monday(c) === origin && batchDay(c.event.day, c.due, pair) === tue,
        );
        return (
          <section className='sx-panel sx-text' key={slot}>
            <h3>
              Rückkehr KW {weekOf(origin)} · Dienstag, {shortDay(tue)} · KW{' '}
              {weekOf(tue)}
            </h3>
            <div className='sx-controls'>
              {[
                'Alle vormerken',
                'Nur Firmen mit Freigabe',
                'Freigabe erforderlich',
              ].map((m) => (
                <Button
                  variant='ghost'
                  type='button'
                  data-office-action=''
                  key={m}
                  onClick={() => bulk(set, m)}
                >
                  {m}
                </Button>
              ))}
            </div>
            {set.map((c) => (
              <div className='sx-controls sx-select' key={c.id}>
                <Button
                  variant='ghost'
                  type='button'
                  data-office-action=''
                  onClick={() => open(c.id)}
                >
                  {c.companyId ? (
                    <CompanyName id={c.companyId} name={c.firm} />
                  ) : (
                    c.firm
                  )}{' '}
                  · {c.name}
                </Button>
                <small>
                  {c.approval} ·{' '}
                  {c.contactApproved
                    ? 'Kontakt freigegeben'
                    : 'Kontaktfreigabe offen'}
                </small>
                {['Vormerken', 'Individuell', 'Herausnehmen'].map((m) => (
                  <Button
                    variant='ghost'
                    type='button'
                    data-office-action=''
                    key={m}
                    aria-pressed={selection[c.key] === m}
                    onClick={() => {
                      setSelection({
                        ...selection,
                        [c.key]: selection[c.key] === m ? '' : m,
                      });
                      setDrafts(false);
                    }}
                  >
                    {m}
                  </Button>
                ))}
              </div>
            ))}
          </section>
        );
      })}
      <section className='sx-panel sx-text'>
        <h3>Separat prüfen · {rows.length - ready.length}</h3>
        {rows
          .filter((c) => c.hold)
          .map((c) => (
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              className='sx-mini'
              key={c.id}
              onClick={() => open(c.id)}
            >
              <b>
                {c.companyId ? (
                  <CompanyName id={c.companyId} name={c.firm} />
                ) : (
                  c.firm
                )}{' '}
                · {c.name}
              </b>
              <span>{c.hold}</span>
            </Button>
          ))}
      </section>
    </>
  );
}
