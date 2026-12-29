import { OfficeDate } from '#components/office/office-date';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { useState } from 'react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import type { dossierData } from '../../../server/providers/crm/office-vorgang-dossier.js';

export type DossierView = NonNullable<ReturnType<typeof dossierData>>['view'];
export function DossierReview({
  value,
  open,
}: {
  value: DossierView;
  open: (id: string, button: HTMLButtonElement) => void;
}) {
  const [filterDay, setFilterDay] = useState(value.cutoff);
  const [query, setQuery] = useState('');
  const cutoff = filterDay > value.cutoff ? value.cutoff : filterDay;
  if (filterDay !== cutoff) setFilterDay(cutoff);
  const term = query.trim().normalize('NFC').toLocaleLowerCase('de');
  const matching = value.records.filter(
    (r) =>
      r.eventDay <= cutoff &&
      r.documentDay <= cutoff &&
      [r.subject, ...r.aliases, r.excerpt].some((t) =>
        t.normalize('NFC').toLocaleLowerCase('de').includes(term),
      ),
  );
  return (
    <section className='min-w-0 wrap-anywhere'>
      <h3>{value.purpose}</h3>
      <label>
        Stichtag der Ansicht
        <OfficeDate
          upper={value.cutoff}
          value={cutoff}
          onChange={(nextDate) => setFilterDay(nextDate)}
        />
      </label>
      <label>
        Suchhinweis oder Namensvariante
        <Input value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {matching.map((r) => (
        <Disclosure
          key={JSON.stringify([
            r.id,
            r.messageId,
            r.source,
            r.version,
            r.section,
          ])}
        >
          <CollapsibleTrigger className='min-h-11 max-w-full whitespace-normal text-start wrap-anywhere'>
            {r.subject} · {r.type} · Ereignis {r.eventDay} · Dokument{' '}
            {r.documentDay}
          </CollapsibleTrigger>
          <CollapsibleContent keepMounted>
            {r.eventDay.slice(0, 4) !== r.documentDay.slice(0, 4) && (
              <p>Abweichende Jahresangabe prüfen.</p>
            )}
            <p>
              {r.source} · {r.version} · {r.section}
            </p>
            <mark>{r.excerpt}</mark>
            <Button
              type='button'
              variant='outline'
              className='h-auto min-h-11 max-w-full whitespace-normal text-start'
              onClick={(e) => open(r.messageId, e.currentTarget)}
            >
              Quellmail zur Fundstelle öffnen
            </Button>
            {r.correction && (
              <p>
                Zuordnung prüfen · {r.correction.subject} ·{' '}
                {r.correction.reason}
              </p>
            )}
            {value.questions
              .filter((q) => q.record === r.id)
              .map((q) => (
                <div key={q.id}>
                  <p>{q.question}</p>
                  <p>Belegte Antwort · {q.answer}</p>
                  <p>Interner Vermerk · {q.internal}</p>
                  {!q.reviewed && (
                    <p>Fachprüfung fehlt. Weitergabe gesperrt.</p>
                  )}
                </div>
              ))}
          </CollapsibleContent>
        </Disclosure>
      ))}
      {!matching.length && (
        <p role='status'>Keine Fundstelle in dieser Auswahl.</p>
      )}
      {value.missing.map((type) => (
        <p key={type}>
          Original ausstehend · {type} · Stand {value.cutoff}
        </p>
      ))}
      {value.publications.map((p) => (
        <p key={p.documentId}>
          {p.manufacturer} · {p.unit} · {p.text} · {p.documentId} · {p.version}{' '}
          · {p.location}{' '}
          {p.changed && 'Fassung ersetzt. Entwurf erneut prüfen.'}
        </p>
      ))}
    </section>
  );
}
