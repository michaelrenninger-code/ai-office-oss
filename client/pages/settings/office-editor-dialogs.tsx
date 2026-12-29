import {Button} from '#components/ui/button';
import {Input} from '#components/ui/input';
import { useState } from 'react';
import {
  allowedFields,
  type collisions,
  type Recipe,
} from './office-recipe.js';
import { Panel } from './office-recipe-sources.js';

const example: Record<string, string> = {
  Betreff: 'Angebot',
  Absender: 'Einkauf',
  Nachricht: 'Angebot offen',
  Verkaufschancen: '1 offen',
  Unternehmen: 'Nordhandel',
  Kontakte: '1 Kontakt',
  Aufgaben: 'Rückruf',
  Beträge: '420 EUR · 100 CHF',
  Bestellpositionen: '12 Stück',
  Lieferung: '11.01.2027',
  Kunde: 'Nordhandel',
  'Summen je Währung': '420 EUR · 100 CHF',
  Fälligkeit: '11.01.2027',
  Status: 'Offen',
  Zuordnung: 'Vertrieb',
  Anträge: '1 offen',
  Zuständigkeit: 'Teamleitung',
};
export function EditorChat({
  permitted,
  draft,
  apply,
  invalidate,
}: {
  permitted?: string[];
  draft: Recipe;
  apply: (v: Recipe['values']) => void;
  invalidate: () => void;
}) {
  const [panel, setPanel] = useState('');
  const [question, setQuestion] = useState('');
  const allowed = allowedFields(draft.values).filter(
    (k) => !permitted || permitted.includes(k),
  );
  const show = (mode: string) => {
    invalidate();
    setQuestion(String(draft.values.questionText));
    setPanel(mode);
  };
  const close = () => setPanel('');
  const matching = allowed.filter((key) =>
    question.toLowerCase().includes(key.toLowerCase()),
  );
  return (
    <>
      <Button variant='ghost' data-office-action=''
        type='button'
        data-control-id='chatPreview'
        disabled={!allowed.length}
        onClick={() => show('question')}
      >
        Chat testen
      </Button>
      <Button variant='ghost' data-office-action=''
        type='button'
        data-control-id='evidence'
        disabled={!allowed.length}
        onClick={() => show('proof')}
      >
        Beleg ansehen
      </Button>
      {!allowed.length && (
        <p role='status'>
          Für diese Ansicht sind keine Fundstellen freigegeben.
        </p>
      )}
      {panel && (
        <Panel
          title={
            panel === 'question'
              ? 'Chat · ' + String(draft.values.context)
              : 'Musterauskunft · ' + String(draft.values.context)
          }
          close={close}
        >
          {panel === 'question' ? (
            <>
              <label>
                Frage
                <Input
                  value={question}
                  maxLength={2000}
                  onChange={(e) => setQuestion(e.target.value)}
                />
              </label>
              <Button variant='ghost' data-office-action=''
                type='button'
                data-control-id='ask'
                disabled={!question.trim() || !allowed.length}
                onClick={() => {
                  apply({ questionText: question.trim() });
                  setPanel('answer');
                }}
              >
                Mit Musterdaten fragen
              </Button>
            </>
          ) : (
            <>
              {panel === 'answer' && <p>{question}</p>}
              <p>Nur lesende Musteransicht · {draft.values.view}</p>
              {(panel === 'answer' && matching.length ? matching : allowed).map(
                (key) => (
                  <p key={key}>
                    {key} · {example[key]}
                  </p>
                ),
              )}
              {!allowed.length && <p>Kein Zugriff</p>}
            </>
          )}
        </Panel>
      )}
    </>
  );
}
export function CollisionPanel({
  draft,
  items,
  accept,
  accepted,
}: {
  draft: Recipe;
  items: ReturnType<typeof collisions>;
  accept: () => void;
  accepted: boolean;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <Button variant='ghost' data-office-action=''
        type='button'
        data-control-id='detail'
        onClick={() => setOpen(true)}
      >
        {accepted ? 'Beide Ablagen bestätigt' : 'Überschneidung prüfen'}
      </Button>
      {open && (
        <Panel title='Überschneidung' close={close}>
          <p>
            {draft.values.account} · {draft.values.mailbox} ·{' '}
            {draft.values.from} · {draft.values.mailSubject} ·{' '}
            {draft.values.fileName}
          </p>
          {items.map((i) => (
            <div key={i.id}>
              <p>
                {i.name} · V{i.revision} · {i.from}
              </p>
              <p>
                {draft.values.name} · {i.to}
              </p>
              {i.same && <p>Gleiches Ziel. Ablage ändern und erneut testen.</p>}
            </div>
          ))}
          <Button variant='ghost' data-office-action=''
            type='button'
            data-control-id='accept'
            disabled={items.some((i) => i.same)}
            onClick={() => {
              accept();
              close();
            }}
          >
            Beide Ablagen bestätigen
          </Button>
        </Panel>
      )}
    </>
  );
}
