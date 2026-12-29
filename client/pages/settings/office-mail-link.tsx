import { Button } from '#components/ui/button';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { Input } from '#components/ui/input';
import { Switch } from '#components/ui/switch';
import { Textarea } from '#components/ui/textarea';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { mailPreviewText } from '../../locales/office-mail-preview.js';
import { Building2, ChevronDown, Search, Mic, MoveRight } from 'lucide-react';
export type Company = 'B-17' | 'B-42';
export function Clarify(
  props: React.ComponentProps<typeof BoundClarification>,
) {
  const { address, sent, sample, problem } = props;
  const scope = JSON.stringify([
    sample.profile,
    sample.account,
    sample.scope,
    sample.revision,
    address,
    sent,
    problem,
    sample.access,
    sample.read,
    sample.crm,
    sample.link,
    sample.role,
    sample.write,
    sample.allowRules,
    sample.approve,
  ]);
  return (
    <BoundClarification data-office-cluster='control' key={scope} {...props} />
  );
}

function BoundClarification({
  sample,
  suggest,
  address,
  sent,
  save,
  close,
  problem,
}: {
  suggest: (email: string) => void;
  sample: Record<string, string>;
  address: string;
  sent: boolean;
  save: (value: Company, rule: boolean) => void;
  close: () => void;
  problem: string;
}) {
  const [choice, setChoice] = useState<Company>();
  const [find, setFind] = useState('');
  const [hits, setHits] = useState<string>();
  const [rule, setRule] = useState(false);
  const [confirm, setConfirm] = useState<Company>();
  const [voice, setVoice] = useState(false);
  const [response, setResponse] = useState('');
  const [error, setError] = useState('');
  const { i18n } = useTranslation();
  const copy = mailPreviewText(i18n.language);
  const canRead =
    sample.access === '1' &&
    sample.read === '1' &&
    sample.crm === '1' &&
    sample.link === '1';
  const canChoose =
    canRead &&
    sample.role === 'Eigentümer' &&
    sample.write === '1' &&
    sample.approve === '1';
  const canRule = canChoose && sample.allowRules === '1';
  const submitted = useRef(false);
  const suggested = useRef(new Set<string>());
  const question = useRef<HTMLHeadingElement>(null);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const returning = useRef(false);
  useLayoutEffect(() => {
    if (confirm) confirmation.current?.focus();
    else if (returning.current) {
      returning.current = false;
      question.current?.focus();
    }
  }, [confirm]);

  function finish(pick: Company, remember: boolean) {
    if (!canChoose || (remember && !canRule) || submitted.current) return;
    submitted.current = true;
    save(pick, remember);
  }

  function submit() {
    if (!canChoose || submitted.current) return;
    const t = response.toLocaleLowerCase('de');
    const north = /\b(?:ulm|nord|k-17)\b/u.test(t);
    const south = /(?:köln|süd|k-42)/u.test(t);
    const pick =
      choice ?? (north === south ? undefined : north ? 'B-17' : 'B-42');
    if (
      !pick ||
      (north && south) ||
      (north && pick === 'B-42') ||
      (south && pick === 'B-17')
    ) {
      setError('Firma, Nummer und Werk unterscheiden.');
      return;
    }
    if (rule) setConfirm(pick);
    else finish(pick, false);
  }
  if (!canRead)
    return (
      <>
        <p role='alert'>{copy.blocked}</p>
        <Button
          variant='ghost'
          type='button'
          data-office-action=''
          data-ak='later'
          data-r9-control='AK9.later'
          onClick={close}
        >
          Später klären
        </Button>
      </>
    );
  if (confirm && canRule)
    return (
      <>
        <h2 ref={confirmation} tabIndex={-1}>
          Regel künftig anwenden?
        </h2>
        {Object.entries({
          'Genaue Adresse': address,
          'Profil & Richtung': sample.brand + ' · ' + (sent ? 'An' : 'Von'),
          Ziel: confirm === 'B-42' ? sample.second : sample.primary,
        }).map(([label, value]) => (
          <div key={label} className='aLine'>
            <span>{label}</span>
            <b>{value}</b>
          </div>
        ))}
        <small>
          Zuordnung für dieses Konto bei der nächsten Prüfung verwenden.
        </small>
        <div className='aRow'>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-ak='saveRule'
            data-r9-control='AK9.saveRule'
            onClick={() => finish(confirm, true)}
          >
            Regel bestätigen
          </Button>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-ak='noRule'
            data-r9-control='AK9.noRule'
            onClick={() => finish(confirm, false)}
          >
            Nur dieses Mal
          </Button>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            onClick={() => {
              returning.current = true;
              setConfirm(undefined);
            }}
          >
            {copy.back}
          </Button>
        </div>
      </>
    );
  return (
    <>
      <h2 ref={question} tabIndex={-1}>
        Welche Firma gehört zum Beleg?
      </h2>
      <div className='aNote bad' data-r9-part='message13'>
        {problem}
      </div>
      <div className='aRow'>
        {(['B-17', 'B-42'] as const).map((id) => (
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            key={id}
            data-ak='candidate'
            data-r9-control='AK9.candidate'
            data-v={id}
            aria-pressed={choice === id}
            disabled={!canChoose}
            onClick={() => {
              setChoice(id);
              setError('');
            }}
          >
            <Building2 />
            <span>
              {id === 'B-42'
                ? sample.second + ' · K-42 · Köln'
                : sample.primary + ' · ' + sample.num + ' · ' + sample.site}
            </span>
          </Button>
        ))}
      </div>
      <Disclosure>
        <CollapsibleTrigger>
          Andere suchen
          <ChevronDown />
        </CollapsibleTrigger>
        <CollapsibleContent keepMounted>
          <div>
            <label className='aField'>
              <span>Bestehenden Kontakt suchen</span>
              <Input
                value={find}
                data-r9-control='AK9.field.s.find'
                maxLength={220}
                onChange={(e) => {
                  setFind(e.target.value);
                  setHits(undefined);
                }}
              />
            </label>
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              data-ak='find'
              data-r9-control='AK9.find'
              onClick={() =>
                setHits(
                  [sample.addr, sample.addrB]
                    .filter(
                      (mail) =>
                        find.trim() &&
                        mail.toLowerCase().includes(find.trim().toLowerCase()),
                    )
                    .join(' · ') ||
                    'Kein eindeutiger Treffer. Adresse und Dubletten prüfen.',
                )
              }
            >
              <Search />
              <span>Dubletten prüfen</span>
            </Button>
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              data-ak='newContact'
              data-r9-control='AK9.newContact'
              disabled={!canRule}
              onClick={() => {
                const email = find.trim().toLowerCase();
                if (
                  !/^[^@\s]+@[^@\s]+[.][^@\s]+$/.test(email) ||
                  [sample.addr, sample.addrB].some(
                    (v) => v.toLowerCase() === email,
                  )
                ) {
                  setHits('Vollständige neue Musteradresse eingeben.');
                  return;
                }
                if (suggested.current.has(email)) return;
                suggested.current.add(email);
                suggest(email);
                setHits('Kontakt zur Prüfung vorgemerkt.');
              }}
            >
              Kontakt vorschlagen
            </Button>
            {hits && <p>{hits}</p>}
          </div>
        </CollapsibleContent>
      </Disclosure>
      <label className='aField'>
        <span>Zuordnung künftig speichern</span>
        <Switch
          disabled={!canRule}
          checked={rule}
          data-r9-control='AK9.field.s.rule'
          onCheckedChange={(checkedNow) => setRule(checkedNow)}
        />
      </label>
      <p>
        {rule ? 'Regel benötigt eine eigene Bestätigung.' : 'Nur dieses Mal'}
      </p>
      <div className='aTalk'>
        <label className='aField'>
          <span>Antwort zur Rückfrage</span>
          <Textarea
            rows={3}
            data-r9-control='AK9.field.s.response'
            value={response}
            onChange={(e) => {
              setResponse(e.target.value);
              setError('');
            }}
          />
        </label>
        <div className='aRow'>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            disabled={
              !canChoose ||
              sample.allowVoice !== '1' ||
              sample.voiceGranted !== '1'
            }
            data-ak='mic'
            data-r9-control='AK9.mic'
            aria-pressed={voice}
            onClick={() => {
              if (voice) setResponse(sample.primary + ' · ' + sample.num);
              setVoice(!voice);
            }}
          >
            <Mic />
            <span>{voice ? 'Diktat stoppen' : 'Diktat'}</span>
          </Button>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-ak='discard'
            data-r9-control='AK9.discard'
            onClick={() => {
              setResponse('');
              setVoice(false);
              setChoice(undefined);
              setError('');
            }}
          >
            Verwerfen
          </Button>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            className='strong'
            data-ak='submit'
            data-r9-control='AK9.submit'
            disabled={!canChoose}
            onClick={submit}
          >
            <MoveRight />
            <span>Übermitteln</span>
          </Button>
        </div>
        {voice ? (
          <div className='aNote'>
            Diktat läuft · nur Simulation, kein Audiosignal
          </div>
        ) : (
          <p>Diktat mit Mustertext · keine Aufnahme</p>
        )}
      </div>
      {error && (
        <div className='aNote bad' role='alert'>
          {error}
        </div>
      )}
      <Button
        variant='ghost'
        type='button'
        data-office-action=''
        data-ak='later'
        data-r9-control='AK9.later'
        onClick={close}
      >
        Später klären
      </Button>
    </>
  );
}
