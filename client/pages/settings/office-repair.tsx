import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import { OfficeSelect } from '#components/office/OfficeSelect';
import {Textarea} from '#components/ui/textarea';
import {Button} from '#components/ui/button';
import {Input} from '#components/ui/input';
import { outsideReview } from './office-settings-review.js';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import type { AuditResult } from './office-tools.js';
import type { Version } from './office-draft.js';

import {
  diagnose,
  reviewRules,
  fixesFor,
  type ProfileReview,
  type SettingFix,
} from './office-diagnosis.js';
export function Repair({
  profile,
  results,
  open,
}: {
  profile: ProfileReview;
  results: AuditResult[];
  open: (v: Version) => void;
}) {
  const [problem, setProblem] = useState('');
  const [selected, setSelected] = useState('');
  const [show, setShow] = useState(false);
  const result = results.find((r) => r.version.flowId === selected);
  const v = result?.version;
  const fixes = show && !v ? fixesFor(problem, profile.fields) : [];
  const rules = show && v ? reviewRules(problem, v) : [];
  const answer = v && diagnose(problem, v);
  return (
    <Disclosure className='r-trial' data-repair=''>
      <CollapsibleTrigger>Problem beschreiben</CollapsibleTrigger><CollapsibleContent keepMounted>
      <OfficeSelect
        label='Bereich oder Ablauf'
        placeholder='Aktives Fachprofil'
        value={selected}
        options={results.map(({ version }) => ({ id: version.flowId, name: `${version.definition.name} · V${version.revision}` }))}
        onChange={(id) => {
          setSelected(id);
          setShow(false);
        }}
      />
      <label>
        Was ist passiert?
        <Textarea
          maxLength={1500}
          placeholder='Zum Beispiel wird dieselbe Rechnung zweimal abgelegt.'
          value={problem}
          onChange={(e) => {
            setProblem(e.target.value);
            setShow(false);
          }}
        />
      </label>
      <Button variant='ghost' type='button' data-office-action=''
        className='r-violet'
        disabled={!problem.trim()}
        onClick={() => setShow(true)}
      >
        Korrektur vorschlagen
      </Button>
      {show &&
        fixes.map((f) => (
          <Correction
            key={JSON.stringify(f)}
            fix={f}
            inspect={(candidate, apply) => {
              if (apply) {
                const k = candidate.area + '.0';
                const fields = {
                  ...profile.fields,
                  [k]: {
                    ...profile.fields[k],
                    [candidate.field]: candidate.after ?? '',
                  },
                };
                if (
                  !candidate.after ||
                  fixesFor(problem, fields).some(
                    (next) =>
                      next.field === candidate.field &&
                      next.after !== undefined,
                  )
                )
                  return;
              }
              profile.inspect(candidate, apply);
            }}
          />
        ))}
      {show && !v && !fixes.length && (
        <p role='status'>
          Kein passender Befund im Fachprofil. Wähle den betroffenen Ablauf für
          eine gezielte Prüfung.
        </p>
      )}
      {show && v && (
        <div className='r-advice' role='status'>
          <strong>{answer?.field ?? 'Ursache offen'}</strong>
          <p>
            Gespeichert ·{' '}
            {v.definition.event ||
              (v.definition.kind === 'chat' ? 'Dialog' : 'Manuell')}{' '}
            · {v.definition.agent || 'Kein Fachagent'} ·{' '}
            {result.findings.length} Prüfpunkte
          </p>
          <p>
            {answer?.proposal ??
              'Keine passende Prüfregel. Beschreibe Auslöser, erwartetes Ergebnis und tatsächliche Abweichung. Prüfe unten die Feldbefunde.'}
          </p>
          {answer && (
            <p>
              <b>Gegenprobe</b> · {answer.test}
            </p>
          )}
          <Disclosure>
            <CollapsibleTrigger>Passende Prüfregeln · {rules.length}</CollapsibleTrigger><CollapsibleContent keepMounted>
            <p>Diese Anforderungen sind noch kein Prüfnachweis.</p>
            {rules.map((r) => (
              <Disclosure key={r.id}>
                <CollapsibleTrigger>{r.require}</CollapsibleTrigger><CollapsibleContent keepMounted>
                <p>{r.suggest}</p>
                <small>{r.tests.join(' · ')}</small>
              </CollapsibleContent></Disclosure>
            ))}
          </CollapsibleContent></Disclosure>
          <small>Regelbasierter Hinweis. Keine Änderung gespeichert.</small>
          <Button variant='ghost' type='button' data-office-action='' onClick={() => open(v)}>Im Editor prüfen</Button>
        </div>
      )}
    </CollapsibleContent></Disclosure>
  );
}

export function Correction({
  fix,
  inspect,
}: {
  fix: SettingFix;
  inspect: ProfileReview['inspect'];
}) {
  const [mode, setMode] = useState<
    'original' | 'alternative' | 'rejected' | 'hold'
  >('original');
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState('');
  const alternative =
    fix.field === 'Name je Version'
      ? '{version}_{id}'
      : fix.field === 'Ablage'
        ? '{id}/Originale'
        : undefined;
  const after = mode === 'alternative' ? alternative : fix.after;
  const rejected = mode === 'rejected';
  function choose(next: typeof mode, answer = '') {
    setMode(next);
    setAsking(false);
    setQuestion('');
    setReply(answer);
  }
  function respond() {
    const q = question.trim();
    if (!q) return;
    if (outsideReview(q))
      return choose(
        'hold',
        'Keine Rechteänderung und kein Versand durch den Auditor.',
      );
    if (alternative && /alternativ|andere lösung|umkehr|vorn|zuerst/i.test(q))
      choose(
        'alternative',
        fix.field === 'Ablage'
          ? 'Die Belegkennung kann vor dem Ordnernamen stehen.'
          : 'Die Version kann vor der Kennung stehen. Beide Angaben bleiben im Dateinamen.',
      );
    else if (/warum|weshalb|wieso|wirkung|prüfen|testen/i.test(q))
      choose(rejected ? 'hold' : mode, fix.note + ' ' + fix.test);
    else if (
      fix.field === 'Diktat anbieten' &&
      /behalten|einschalten/i.test(q) &&
      fix.after === 'Ja'
    )
      choose(
        'original',
        'Ja. Das Angebot lässt sich im Fachprofil aktivieren. Den Mikrofonzugriff bestätigst du separat.',
      );
    else
      choose(
        'hold',
        'Diese Frage kann ich für das Feld „' +
          fix.field +
          '“ nicht sicher beantworten. Prüfe den Wert selbst oder wähle den ersten Vorschlag erneut.',
      );
  }
  return (
    <article className='auCard' data-fix={fix.field}>
      <div className='detailScroll11'>
        <div className='auTrail'>
          <strong>
            {
              [
                'Abläufe',
                'KI & Modelle',
                'Konten & Originale',
                'Mein Profil',
                'Mitteilungen',
                'Team & Rechte',
                'CRM & Daten',
                'Regeln & Freigaben',
                'System & Sicherheit',
              ][fix.area]
            }{' '}
            › {fix.field}
          </strong>
          <Button variant='ghost' type='button' data-office-action=''
            className='auLink'
            data-audit10='go'
            onClick={() => inspect(fix, false)}
          >
            Feld ansehen
          </Button>
        </div>
        {reply && (
          <p className='auResponse' role='status'>
            {reply}
          </p>
        )}
        {rejected ? (
          <div className='auFeedback' role='status'>
            Vorschlag abgelehnt. Dein Wert bleibt erhalten. Der Punkt bleibt
            offen.
          </div>
        ) : (
          mode !== 'hold' && (
            <div className='auProposal'>
              <p>{fix.note}</p>
              <div className='auDiff'>
                <div>
                  <small>Aktuell</small>
                  <strong>{fix.before || 'leer'}</strong>
                </div>
                {after && (
                  <>
                    <ArrowRight aria-hidden />
                    <div>
                      <strong>Vorschlag · {after}</strong>
                    </div>
                  </>
                )}
              </div>
              <p>
                <b>Gegenprobe</b> · {fix.test}
              </p>
            </div>
          )
        )}
      </div>
      <div className='auQuestions'>
        <Button variant='ghost' type='button' data-office-action=''
          className='auLink'
          data-audit10='ask'
          onClick={() => {
            setAsking(!asking);
            setQuestion('');
          }}
        >
          {asking ? 'Frage schließen' : 'Rückfrage'}
        </Button>
        {!asking && alternative && mode !== 'alternative' && (
          <Button variant='ghost' type='button' data-office-action=''
            className='auLink'
            data-audit10='alt'
            onClick={() => choose('alternative')}
          >
            Andere Lösung
          </Button>
        )}
        {!asking && mode !== 'original' && (
          <Button variant='ghost' type='button' data-office-action=''
            className='auLink'
            data-audit10='original'
            onClick={() => choose('original')}
          >
            Erster Vorschlag
          </Button>
        )}
      </div>
      {asking ? (
        <div className='auDecision input11'>
          <div className='auInput'>
            <Input
              aria-label='Rückfrage zum Vorschlag'
              data-audit10='question'
              maxLength={300}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  respond();
                }
              }}
            />
            <Button variant='ghost' type='button' data-office-action=''
              className='auPrimary'
              data-audit10='send'
              disabled={!question.trim()}
              onClick={respond}
            >
              Fragen
            </Button>
          </div>
        </div>
      ) : (
        after &&
        !rejected &&
        mode !== 'hold' && (
          <div className='auDecision'>
            <div>
              <b>Du speicherst selbst.</b>
              <small>Bis dahin bleibt es ein Entwurf.</small>
            </div>
            <div>
              <Button variant='ghost' type='button' data-office-action=''
                className='auNo'
                data-audit10='reject'
                onClick={() => choose('rejected')}
              >
                Ablehnen
              </Button>
              <Button variant='ghost' type='button' data-office-action=''
                className='auYes'
                data-audit10='apply'
                onClick={() => inspect({ ...fix, after }, true)}
              >
                In Entwurf übernehmen
              </Button>
            </div>
          </div>
        )
      )}
    </article>
  );
}
