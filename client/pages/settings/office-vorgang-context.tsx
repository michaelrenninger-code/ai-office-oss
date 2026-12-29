import {Button} from '#components/ui/button';
import {Input} from '#components/ui/input';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {OfficeDate} from '#components/office/office-date';
import {Checkbox} from '#components/ui/checkbox';
import { useState, useRef } from 'react';
import { useCrmApi } from '../../components/crm/api.js';
import type { correspondenceView } from '../../../server/providers/crm/office-vorgang-context.js';
export type ContextView = ReturnType<typeof correspondenceView>;
type Answer = NonNullable<ContextView['answer']>;
export function ContextPanel({
  profileId,
  relationshipId,
  value,
  archive,
  pick,
  open,
}: {
  profileId: string;
  relationshipId: string;
  value: ContextView;
  archive: { id: string; folder: string; version: string; name: string }[];
  pick?: (messages: string[], operation: string) => void;
  open: (id: string, el: HTMLButtonElement) => void;
}) {
  const api = useCrmApi();
  const [selected, setSelected] = useState<string[]>([]),
    [text, setText] = useState(''),
    [filter, setFilter] = useState(''),
    [start, setStart] = useState(''),
    [end, setEnd] = useState(''),
    [detail, setDetail] = useState(''),
    [history, setHistory] = useState<
      { id: string; question: string; answer: Answer }[]
    >([]),
    [error, setError] = useState(false),
    [busy, setBusy] = useState(false);
  const questionInput = useRef<HTMLInputElement>(null);
  const [closed, setClosed] = useState(false);
  function closeQuestion() {
    setClosed(true);
    questionInput.current?.focus();
  }
  const last = useRef<HTMLButtonElement | null>(null);
  const since = start ? Date.parse(start + 'T00:00:00Z') : 0;
  const until = end
    ? Date.parse(end + 'T23:59:59.999Z')
    : Math.max(0, ...value.mailbox.map((m) => m.at));
  const visible = value.mailbox.filter((m) => m.at >= since && m.at <= until);
  function reset() {
    setHistory([]);
    setSelected([]);
    pick?.([], '');
  }

  async function request(fileId?: string, sent = false) {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      const question = text.trim() || history.at(-1)?.question;
      const { data } = await api<{
        data:
          | { correspondence: ContextView }
          | { archived: { name: string; base64: string } };
      }>('systemSettings/officeEvidence', 'POST', {
        profileId,
        relationshipId,
        ...(fileId
          ? { action: 'archive', fileId }
          : {
              action: 'correspondence',
              selection: {
                messages: selected,
                question,
                from: since,
                until,
                includeSent: sent,
                previous: history.at(-1)?.answer.stamp,
              },
            }),
      });
      if ('archived' in data) {
        const bytes = Uint8Array.from(atob(data.archived.base64), (c) =>
          c.charCodeAt(0),
        );
        const a = document.createElement('a');
        a.download = data.archived.name;
        a.href = URL.createObjectURL(
          new Blob([bytes], { type: 'application/octet-stream' }),
        );
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      } else if (data.correspondence.answer && question) {
        setClosed(false);
        setHistory([
          ...history,
          {
            id: String(history.length + 1),
            question,
            answer: data.correspondence.answer,
          },
        ]);
        setText('');
      }
    } catch {
      setHistory([]);
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  function close() {
    setDetail('');
    last.current?.focus();
  }
  return (
    <section
      className='min-w-0 break-words'
      aria-label='Vorgang und Korrespondenz'
    >
      <h3>{value.purpose}</h3>
      {value.sources.map((s) => (
        <p key={s.id}>
          {s.id} · {s.kind} · {s.complete ? 'geprüft' : 'unvollständig'}
        </p>
      ))}
      {archive.map((f) => (
        <Button variant='ghost' data-office-action=''
          type='button'
          disabled={busy}
          key={f.id}
          onClick={() => void request(f.id)}
        >
          Ablage öffnen · {f.folder} · {f.name} · {f.version}
        </Button>
      ))}
      {value.bindings.length > 0 && (
        <label>
          Auftrag oder Monat filtern
          <Input
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setDetail('');
            }}
          />
        </label>
      )}
      {value.bindings
        .filter((b) =>
          [b.order, b.period, b.position].some((t) => t.includes(filter)),
        )
        .map((b) => (
          <div key={b.id}>
            <Button variant='ghost' data-office-action=''
              ref={(el) => {
                if (detail === b.id) last.current = el;
              }}
              type='button'
              aria-pressed={detail === b.id}
              onClick={(e) => {
                last.current = e.currentTarget;
                setDetail(b.id);
              }}
            >
              Aufgabe {b.id} · {b.period} · {b.order}
            </Button>
            {detail === b.id && (
              <div
                onKeyDown={(e) => {
                  if (e.key === 'Escape') close();
                }}
              >
                <Disclosure>
                  <CollapsibleTrigger>Firma {b.company}</CollapsibleTrigger><CollapsibleContent keepMounted>Kontakt {b.contact} ·
                  Auftraggeber {b.buyer} · Werk {b.plant} · Eigentümer {b.owner}{' '}
                  · Postfach {b.mailbox} · Empfänger {b.recipient}
                </CollapsibleContent></Disclosure>
                <Disclosure>
                  <CollapsibleTrigger>
                    Bestellung {b.order} · Position {b.position}
                  </CollapsibleTrigger><CollapsibleContent keepMounted>
                  {b.visit && (
                    <p>
                      Besuch {b.visit} · {b.role}
                    </p>
                  )}
                  {b.amount && (
                    <p>
                      Rechnung {(b.amount.invoice / 100).toFixed(2)} · offen{' '}
                      {(b.amount.open / 100).toFixed(2)} {b.amount.currency}
                    </p>
                  )}
                  <p>
                    {b.original.join(' › ')} · {b.file} · {b.version} →{' '}
                    {b.folder}
                  </p>
                  {pick && b.priceMissing && (
                    <Button variant='ghost' data-office-action=''
                      type='button'
                      onClick={() => pick([b.message], 'task')}
                    >
                      Wiedervorlage zum Angebot prüfen
                    </Button>
                  )}
                  <Button variant='ghost' data-office-action=''
                    type='button'
                    onClick={(e) => open(b.message, e.currentTarget)}
                  >
                    {b.priceMissing ? 'Preis fehlt · ' : ''}
                    {b.stage} · Quellmail öffnen
                  </Button>
                </CollapsibleContent></Disclosure>
                <Button variant='ghost' data-office-action='' type='button' onClick={close}>
                  Zur gefilterten Liste
                </Button>
              </div>
            )}
          </div>
        ))}
      <fieldset disabled={busy}>
        <legend>Postfach · Nachrichten markieren</legend>
        <label>
          Ab (UTC)
          <OfficeDate

            value={start}
            onChange={(nextDate) => {
              reset();
              setStart(nextDate);
            }}
          />
        </label>
        <label>
          Bis (UTC)
          <OfficeDate

            value={end}
            onChange={(nextDate) => {
              reset();
              setEnd(nextDate);
            }}
          />
        </label>
        {!visible.length && <p>Keine Nachrichten im gewählten Zeitraum.</p>}
        {visible.map((m) => (
          <label key={m.id}>
            <Checkbox

              checked={selected.includes(m.id)}
              onCheckedChange={(checkedNow) => {
                setHistory([]);
                pick?.([], '');
                setSelected(
                  checkedNow
                    ? [...selected, m.id]
                    : selected.filter((id) => id !== m.id),
                );
              }}
            />
            {m.direction === 'in' ? 'Eingang' : 'Gesendet'} · {m.id} ·{' '}
            {new Date(m.at).toLocaleString('de-DE')}
          </label>
        ))}
        {pick && selected.length > 0 && (
          <div>
            {[
              ['draft', 'Entwürfe'],
              ['task', 'Aufgaben'],
              ['file', 'Originale'],
              ['field', 'Positionen'],
              ['reservation', 'Termine'],
            ].map(([operation, title]) => (
              <Button variant='ghost' data-office-action=''
                type='button'
                key={operation}
                onClick={() => pick(selected, operation)}
              >
                {title} zur Auswahl vormerken
              </Button>
            ))}
          </div>
        )}
        <label>
          Frage zur Auswahl
          <Input
            ref={questionInput}
            maxLength={400}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <Button variant='ghost' data-office-action=''
          type='button'
          disabled={!selected.length || !text.trim()}
          onClick={() => void request()}
        >
          Frage stellen
        </Button>
        {history.length > 0 && (
          <Button variant='ghost' data-office-action='' type='button' onClick={() => void request(undefined, true)}>
            Gesendet im Verlauf erweitern
          </Button>
        )}
      </fieldset>
      {error && <p role='alert'>Zugriff oder Quellenstand prüfen.</p>}
      {closed && history.length > 0 && (
        <Button variant='ghost' data-office-action='' type='button' onClick={() => setClosed(false)}>
          Verlauf anzeigen
        </Button>
      )}
      {!closed &&
        history.map(({ id, question, answer }) => (
          <article
            key={id}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                closeQuestion();
              }
            }}
          >
            <h4>{question}</h4>
            {answer.gaps.map((g) => (
              <p key={g}>Lücke · {g}</p>
            ))}
            {answer.facts.map((f) => (
              <p key={f.id}>
                Beleg · {f.sender} → {f.recipient} ·{' '}
                {new Date(f.at).toLocaleString('de-DE')} · {f.excerpt}{' '}
                <Button variant='ghost' data-office-action=''
                  type='button'
                  onClick={(e) => open(f.id, e.currentTarget)}
                >
                  Quelle {f.id}
                </Button>
              </p>
            ))}
            {answer.automatic.map((id) => (
              <p key={id}>Automatische Antwort · {id}</p>
            ))}
            <p>Deutung · {answer.interpretation}</p>
            <p>Intern · {answer.internal}</p>
            {id === history.at(-1)?.id && (
              <Button variant='ghost' data-office-action='' type='button' onClick={closeQuestion}>
                Rückfrage schließen
              </Button>
            )}
          </article>
        ))}
    </section>
  );
}
