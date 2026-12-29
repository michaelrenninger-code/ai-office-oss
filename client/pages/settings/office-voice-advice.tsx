import {Button} from '#components/ui/button';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Input} from '#components/ui/input';
import { outsideReview } from './office-settings-review.js';
import { createUuid } from '@nocobase/app-client';
import { useState, useRef } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  MessageCircle,
  Repeat,
  Sparkles,
} from 'lucide-react';
export function VoiceAdvice({
  inspect,
  ready,
}: {
  inspect: (profile: boolean, apply: boolean) => void;
  ready: boolean;
}) {
  const [alternative, setAlternative] = useState(false);
  const [reject, setReject] = useState(false);
  const [ask, setAsk] = useState(false);
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<[string, string, string][]>([]);
  const [hold, setHold] = useState(false);
  const used = useRef(false);
  function propose(alt: boolean) {
    setAlternative(alt);
    setReject(false);
    setHold(false);
    setAsk(false);
  }
  function answer() {
    const q = question.trim();
    if (!q) return;
    const keep = /behalten|aktivieren|einschalten/i.test(q);
    const remove = /ausblenden|abschalten|ausschalten|entfernen/i.test(q);
    const blocked = outsideReview(q);
    const unsure = blocked || keep === remove;
    setTurns((old) => [
      ...old,
      [
        q,
        blocked
          ? 'Keine Rechteänderung und kein Versand durch den Auditor.'
          : unsure
            ? 'Bitte entscheide, ob die Taste sichtbar bleiben soll.'
            : keep
              ? 'Diktat im Profil einschalten. Das Mikrofon bleibt in der Probe aus.'
              : 'Taste ausblenden. Die Texteingabe bleibt verfügbar.',
        createUuid(),
      ],
    ]);
    propose(keep);
    setHold(unsure);
    setQuestion('');
  }
  const button = (
    k: string,
    t: string,
    click: () => void,
    cls = 'auLink',
    icon?: React.ReactNode,
  ) => (
    <Button variant='ghost' data-office-action=''
      type='button'
      className={cls}
      data-audit10={k}
      data-r9-control={'Audit10.' + k}
      onClick={click}
    >
      {icon}
      {t}
    </Button>
  );
  return (
    <article className='auCard' data-r9-part='finding' data-voice-advice=''>
      <div
        className='detailScroll11'
        tabIndex={0}
        role='region'
        aria-label='Auswirkung und Vorschlag'
      >
        <div className='auTrail'>
          <span className='severity11 advice'>Hinweis</span>
          <span className='trace14' data-r9-part='auditLocation14'>
            {alternative
              ? 'Mein Profil › Diktat anbieten'
              : 'Arbeitsvorschau › Verbindungen'}
          </span>
          {button('go', alternative ? 'Zum Profil' : 'Einstellung öffnen', () =>
            inspect(alternative, false),
          )}
        </div>
        <div className='reason11' data-r9-part='impactAudit'>
          <h3>Diktat im Fachchat</h3>
          <p>
            Im Profil ist Diktat aus. Der Fachchat zeigt trotzdem die
            Mikrofontaste.
          </p>
        </div>
        {reject ? (
          <div className='auFeedback' role='status'>
            <b>Vorschlag abgelehnt.</b> Dein Wert bleibt erhalten. Du kannst
            eine andere Lösung wählen oder die Einstellung selbst ändern.
          </div>
        ) : hold ? (
          <div className='auResponse' role='status'>
            {turns.at(-1)?.[1]}
          </div>
        ) : (
          <div className='auProposal'>
            <b>
              <Sparkles />
              {alternative ? 'Gegenvorschlag · Diktat anbieten' : 'Vorschlag'}
            </b>
            <p>
              {alternative
                ? 'Aktiviere Diktat im Profil, damit die Taste bleibt. Das Mikrofon bleibt in der Probe aus.'
                : 'Mikrofontaste ausblenden. Du kannst weiterhin tippen.'}
            </p>
            <div className='auDiff'>
              <div>
                <small>Aktuell</small>
                <strong>{alternative ? 'Diktat aus' : 'Taste sichtbar'}</strong>
              </div>
              <ArrowRight />
              <div>
                <small>Im Entwurf</small>
                <strong>
                  {alternative ? 'Diktat ein' : 'Taste ausgeblendet'}
                </strong>
              </div>
            </div>
          </div>
        )}
        {!!turns.length && (
          <Disclosure className='auThread'>
            <CollapsibleTrigger>Fragen und Antworten ({turns.length})</CollapsibleTrigger><CollapsibleContent keepMounted>
            {turns.map(([q, a, id]) => (
              <div key={id}>
                <p>Du · {q}</p>
                <p>Auditor · {a}</p>
              </div>
            ))}
          </CollapsibleContent></Disclosure>
        )}
      </div>
      <div className='auQuestions'>
        {button(
          'ask',
          ask ? 'Frage schließen' : 'Rückfrage',
          () => setAsk(!ask),
          'auLink',
          <MessageCircle />,
        )}
        {!ask &&
          !alternative &&
          button(
            'alt',
            'Andere Lösung',
            () => propose(true),
            'auLink',
            <Repeat />,
          )}
        {!ask &&
          (alternative || reject || hold) &&
          button('original', 'Erster Vorschlag', () => propose(false))}
      </div>
      {ask ? (
        <div className='auDecision input11'>
          <div className='auInput'>
            <Input
              data-q10=''
              data-r9-control='Audit10.question'
              aria-label='Rückfrage zum Vorschlag'
              maxLength={300}
              value={question}
              placeholder='Kann ich das Diktat behalten?'
              onChange={(e) => setQuestion(e.target.value)}
            />
            {button('send', 'Fragen', answer, 'auPrimary', <ArrowRight />)}
          </div>
        </div>
      ) : (
        <div className='auDecision'>
          {!ready || reject || hold ? (
            <div>
              <b>{reject ? 'Nichts geändert' : 'Entscheidung erforderlich'}</b>
              <small>Der Punkt bleibt offen.</small>
            </div>
          ) : (
            <>
              <div>
                <b>Du speicherst selbst.</b>
                <small>Bis dahin bleibt es ein Entwurf.</small>
              </div>
              <div>
                {button('reject', 'Ablehnen', () => setReject(true), 'auNo')}
                <Button variant='ghost' type='button' data-office-action=''
                  className='auYes'
                  data-audit10='apply'
                  data-r9-control='Audit10.apply'
                  onClick={() => {
                    if (used.current) return;
                    used.current = true;
                    inspect(alternative, true);
                  }}
                >
                  <BadgeCheck />
                  In Entwurf übernehmen
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </article>
  );
}
