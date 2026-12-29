import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { Button } from '#components/ui/button';
import { Textarea } from '#components/ui/textarea';
import { OfficeDialog } from '#components/office/office-dialog';
import {
  Repeat,
  Building2,
  ChevronDown,
  Package,
  FileText,
} from 'lucide-react';
import { useState, useRef, useLayoutEffect } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { mailPreviewText } from '../../locales/office-mail-preview.js';
import { blocked } from './office-preview-config.js';
import { ArrowLeft, MessagesSquare, Mic, MoveRight, X } from 'lucide-react';
import type { useOfficeProfile } from './use-office-profile.js';

type Mail = { id: string; subject: string; address: string };
type Draft = {
  source: Mail;
  recipient: string;
  instructions: string;
  attachment: 'included' | 'source-only' | 'none';
};
type Detail = {
  mode: 'proof' | 'order' | 'mail';
  mail: Mail;
  fromProof?: boolean;
};
export function MailChat(props: React.ComponentProps<typeof BoundMailChat>) {
  const { sample, selection, profile, sourceBlocked } = props;
  const key = JSON.stringify([
    profile.data?.profileId,
    profile.data?.revision,
    props.question,
    sample.access,
    selection,
    sourceBlocked,
    sample.account,
    sample.scope,
    sample.revision,
    sample.read,
    sample.crm,
    sample.link,
    sample.attachments,
    sample.allowPrice,
    sample.level,
    sample.role,
    sample.write,
    sample.approve,
    sample.price,
    sample.recipient,
    sample.primary,
    sample.second,
    sample.period,
    sample.model,
    sample.allowVoice,
    sample.voiceGranted,
    sample.forward,
    sample.signature,
    sample.sender,
    ...['a3.', 'a5.'].flatMap((prefix) =>
      ['denied', 'enabled', 'mode', 'chat'].map((k) => sample[prefix + k]),
    ),
    props.letters.map((m) => [m.id, m.address, m.subject]),
  ]);
  return <BoundMailChat key={key} {...props} />;
}
function BoundMailChat({
  launch,
  profileName,
  question,
  sourceBlocked,
  navigate,
  letters,
  sample,
  selection,
  profile,
  close,
}: {
  launch: React.ReactNode;
  profileName: string;
  question: boolean;
  sourceBlocked: boolean;
  navigate: (target: 'correct' | 'customer' | 'order') => void;
  letters: Mail[];
  sample: Record<string, string>;
  selection: string[];
  profile: ReturnType<typeof useOfficeProfile>;
  close: () => void;
}) {
  const { i18n } = useTranslation();
  const copy = mailPreviewText(i18n.language);
  const showPrices = sample.allowPrice === '1' && sample.level === '2';
  const subject = (mail?: Mail) =>
    showPrices ? mail?.subject : 'Nachricht ' + (mail?.id ?? '');
  const mailAllowed =
    sample.access === '1' && sample.read === '1' && sample.link === '1';
  const mailOnly = sample.crm !== '1';
  const auto =
    question &&
    mailAllowed &&
    !sourceBlocked &&
    sample.model === '1' &&
    profile.data &&
    selection.filter(Boolean).length === 1 &&
    ['M-82', 'M-83'].includes(selection[0]) &&
    letters.some((m) => m.id === selection[0]);
  const [query, setQuery] = useState(
    question ? 'Was brauche ich für diese Aufgabe?' : '',
  );
  const [detail, setDetail] = useState<Detail>();
  function back() {
    if (!detail) return close();
    if (detail.fromProof) {
      setDetail({ mode: 'proof', mail: detail.mail });
      return;
    }
    setDetail(undefined);
  }
  const [mic, setMic] = useState(false);
  const [off, setOff] = useState<string[]>([]);
  const [error, setError] = useState(
    question && !auto ? 'Profil oder Quelle fehlt.' : '',
  );
  const [results, setResults] = useState<string[]>(auto ? [selection[0]] : []);
  const [choice, setChoice] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft>();
  const proof =
    mailAllowed &&
    !mailOnly &&
    !sourceBlocked &&
    sample.attachments === '1' &&
    sample.revision === '1' &&
    profile.data?.proof?.original?.messageId === 'M-82' &&
    profile.data?.proof?.original?.accountId === sample.account &&
    profile.data.proof.original.numberRangeId === sample.scope
      ? profile.data?.proof
      : undefined;
  const marked = mailAllowed ? selection.filter(Boolean) : [];
  const attached = off.includes('mail') ? [] : marked;
  const file =
    mailAllowed &&
    sample.attachments === '1' &&
    attached.length === 1 &&
    ['M-82', 'M-83', 'M-84'].includes(attached[0]);
  const chips = [
    ['profile', mailAllowed ? sample.brand : ''],
    ['mail', marked.length ? 'Mail ' + marked.join(', ') : ''],
    ['file', file ? 'Anhang' : ''],
  ];
  function clear() {
    setError('');
    setResults([]);
    setChoice([]);
    setDraft(undefined);
  }
  function edit(text: string) {
    if (
      results.length &&
      document.activeElement === host.current?.querySelector('textarea')
    ) {
      const cursor =
        host.current?.querySelector('textarea')?.selectionStart ?? text.length;
      requestAnimationFrame(() => {
        const input = host.current?.querySelector('textarea');
        input?.focus();
        input?.setSelectionRange(cursor, cursor);
      });
    }
    clear();
    setQuery(text);
    setMic(false);
  }
  function ask() {
    clear();
    setMic(false);
    const q = query.toLowerCase().trim();
    if (!mailAllowed)
      return setError('Quelle gesperrt. Keine Auskunft verfügbar.');
    if (sample.model !== '1') return setError('Modellverbindung fehlt.');
    if (!q) return setError('Bitte eine Frage eingeben.');
    if (off.includes('profile') || !profile.data)
      return setError('Profil oder Quelle fehlt.');
    if (attached.length > 1)
      return setError('Bitte eine einzelne Nachricht auswählen.');
    const id = attached[0];
    if (sourceBlocked && id)
      return setError('Zuordnung offen. Bitte zuerst die Firma klären.');
    if (mailOnly) {
      if (!id || !letters.some((m) => m.id === id))
        return setError('Nur die ausgewählte Nachricht ist verfügbar.');
      if (/weiter|antwort|entwurf/.test(q))
        return setError('Aktion oder Quelle nicht freigegeben.');
      return setResults([id]);
    }
    if (id && !['M-82', 'M-83'].includes(id))
      return setError('Zuordnung offen. Bitte zuerst die Firma klären.');
    if (/weiter|ricardo|antwort|entwurf/.test(q)) {
      const action = /weiter|ricardo/.test(q) ? 3 : 5;
      const prefix = 'a' + action + '.';
      if (
        blocked(sample, action) ||
        sample[prefix + 'enabled'] !== '1' ||
        sample[prefix + 'chat'] !== '1' ||
        sample[prefix + 'mode'] === '1'
      )
        return setError(copy.blocked);
      if (!id) return setError('Für einen Entwurf die Nachricht auswählen.');
      const mail = letters.find((m) => m.id === id);
      if (!mail)
        return setError('Nur die ausgewählte Nachricht ist verfügbar.');
      const recipient = (action === 3 ? sample.forward : mail.address)?.trim();
      if (!recipient || /[,;\n\r]/.test(recipient))
        return setError(copy.missingRecipient);
      const hasEvidence =
        file &&
        !off.includes('file') &&
        proof?.kind === 'proposal' &&
        proof.original.messageId === id;
      setDraft({
        source: mail,
        recipient,
        instructions: /nur.*(zweite|02)/.test(q)
          ? 'Nur Position 02'
          : 'Liefertermine prüfen',
        attachment: hasEvidence
          ? showPrices
            ? 'included'
            : 'source-only'
          : 'none',
      });
      return;
    }
    const primary =
      q.includes(sample.primary.toLowerCase()) ||
      q.includes(sample.num.toLowerCase());
    const second = q.includes(sample.second.toLowerCase()) || /k-42\b/.test(q);
    if (primary && second) return setError('Bitte zuerst eine Firma nennen.');
    if (
      !primary &&
      !second &&
      !/stand|preis|auftrag|aufgabe|termin|zweit|muster|offen|liefer/.test(q)
    )
      return setError('Keine passende Auskunft im Musterbestand.');
    const target = primary ? 'M-82' : second ? 'M-83' : id;
    if (!target)
      return setError('Bitte eine Firma nennen oder eine Nachricht auswählen.');
    if (id && target !== id) return setChoice([target, id]);
    if (!letters.some((mail) => mail.id === target))
      return setError('Keine passende Auskunft im Musterbestand.');
    setResults([target]);
  }
  const customer = (id: string) =>
    id === 'M-82' ? sample.primary : sample.second;
  const host = useRef<HTMLDivElement>(null);
  const chatPane = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!detail && !draft) return;
    const pane = host.current?.querySelector<HTMLElement>(
      detail ? '.chatPane12' : '[data-mail-preparation]',
    );
    if (pane) {
      pane.scrollTop = 0;
      pane.focus({ preventScroll: true });
    }
  }, [detail, draft]);
  useLayoutEffect(() => {
    const node = host.current;
    if (!node || node.parentElement?.id !== 'ak9') return;
    const siblings = Array.from(node.parentElement.children).filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el !== node && !el.inert,
    );
    for (const sibling of siblings) sibling.inert = true;
    node
      .querySelector<HTMLElement>('.chatPane12')
      ?.focus({ preventScroll: true });
    return () => {
      for (const sibling of siblings) sibling.inert = false;
    };
  }, []);
  const date = (v: string) => v.split('-').reverse().join('.');
  const context =
    proof?.kind === 'proposal' ? (
      <>
        <div className='aPath' data-r9-part='link'>
          <Building2 />
          <b>
            {[
              sample.brand,
              sample.primary + ' (' + sample.num + ')',
              sample.site,
              sample.code,
              'Pos. 02',
            ].join(' › ')}
          </b>
        </div>
        <p>Von {sample.nameA}</p>
        <Disclosure data-fold='why'>
          <CollapsibleTrigger>
            Warum dieser Kunde?
            <ChevronDown />
          </CollapsibleTrigger>
          <CollapsibleContent keepMounted>
            <div>
              {Object.entries({
                'Gültige Zuordnung': 'Exakte Adresse · 2026-12-18',
                Von: proof.original.sender,
                Nummernkreis: proof.original.numberRangeId,
                Beleg: 'Original · Seite 2, Zeile 2',
                'Genaues Ziel': [
                  'Bestellpositionen',
                  sample.code + ' / 02',
                  'Wunsch',
                ].join(' · '),
                Ausgeschlossen: sample.second + ' · anderes Werk',
              }).map(([k, v]) => (
                <div key={k} className='aLine'>
                  <span>{k}</span>
                  <b>{v}</b>
                </div>
              ))}
              <Disclosure data-fold='Details'>
                <CollapsibleTrigger>
                  Details
                  <ChevronDown />
                </CollapsibleTrigger>
                <CollapsibleContent keepMounted>
                  <div>
                    {Object.entries({
                      tenant: proof.original.tenantId,
                      profile: sample.profile,
                      account: proof.original.accountId,
                      message: proof.original.messageId,
                      attachment: proof.original.documentId,
                      contact: proof.contactId,
                      company: proof.companyId,
                      rel: proof.relationshipId,
                      numberScope: proof.original.numberRangeId,
                      no: proof.original.customerNumber,
                      name: sample.primary,
                      site: proof.original.plantId,
                      place: sample.site,
                      order: proof.orderId,
                      po: sample.code,
                      line: proof.target.rowId,
                      folder:
                        'FD-' + sample.profile + '-' + proof.relationshipId,
                      table: proof.target.tableId,
                      field: proof.target.fieldId,
                      from: proof.original.sender,
                      when: new Date(proof.original.receivedAt)
                        .toISOString()
                        .slice(0, 10),
                      direction: 'Von',
                      path: 'Exakte Adresse',
                      request: 'Q-9',
                      'Weiterleitung separat': 'C-90 · U-90',
                    }).map(([k, v]) => (
                      <div key={k} className='aLine'>
                        <span>{k}</span>
                        <b>{v}</b>
                      </div>
                    ))}
                  </div>
                </CollapsibleContent>
              </Disclosure>
              <div className='aRow'>
                <Button
                  variant='ghost'
                  type='button'
                  data-office-action=''
                  data-ak='wrong'
                  data-r9-control='AK9.wrong'
                  onClick={() => navigate('correct')}
                >
                  <Repeat />
                  <span>Falscher Kunde</span>
                </Button>
                <Button
                  variant='ghost'
                  type='button'
                  data-office-action=''
                  data-ak='view'
                  data-v='9'
                  data-r9-control='AK9.view'
                  onClick={() => navigate('customer')}
                >
                  <span>Firma öffnen</span>
                </Button>
                <Button
                  variant='ghost'
                  type='button'
                  data-office-action=''
                  data-ak='view'
                  data-v='17'
                  data-r9-control='AK9.view'
                  onClick={() => navigate('order')}
                >
                  <span>Auftrag</span>
                </Button>
              </div>
            </div>
          </CollapsibleContent>
        </Disclosure>
      </>
    ) : null;
  useLayoutEffect(() => {
    if (results.length && !detail) {
      const pane = host.current?.querySelector<HTMLElement>('.chatPane12');
      if (pane) {
        pane.scrollTop = 0;
        pane.focus({ preventScroll: true });
      }
    }
  }, [results, detail]);
  const composer = (
    <>
      {' '}
      <h2>Fachchat</h2>
      <p>
        {sample.brand} · {sample.period || 30} Tage · Musterbestand
      </p>
      <div className='aRow'>
        {chips.map(
          ([key, text]) =>
            text &&
            !off.includes(key) && (
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                className='chip'
                data-ak='detach'
                data-r9-control='AK9.detach'
                data-v={key}
                key={key}
                onClick={() => {
                  clear();
                  setOff([...off, key]);
                }}
              >
                <X />
                <span>{text}</span>
              </Button>
            ),
        )}
        {off.length > 0 && (
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-ak='restore'
            data-r9-control='AK9.restore'
            onClick={() => {
              clear();
              setOff([]);
            }}
          >
            Bezüge zurück
          </Button>
        )}
      </div>
      <div className='aTalk'>
        <label className='aField' data-r9-part='chatInput13'>
          <span>Im Fachchat fragen</span>
          <Textarea
            rows={3}
            data-ak-field='s.query'
            data-r9-control='AK9.field.s.query'
            value={query}
            onChange={(e) => edit(e.target.value)}
          />
        </label>
        <div className='aRow'>
          {sample.allowVoice === '1' && (
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              disabled={sample.voiceGranted !== '1'}
              data-ak='mic'
              data-r9-control='AK9.mic'
              aria-pressed={mic}
              onClick={() => {
                if (mic)
                  edit(
                    'Leite diese Bestellung an ' +
                      sample.forward +
                      ' weiter. Schreib die Liefertermine und die Bestellnummern auf.',
                  );
                else {
                  clear();
                  setMic(true);
                }
              }}
            >
              <Mic />
              <span>{mic ? 'Diktat stoppen' : 'Diktat'}</span>
            </Button>
          )}
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-ak='discard'
            data-r9-control='AK9.discard'
            onClick={() => edit('')}
          >
            <span>Verwerfen</span>
          </Button>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-ak='ask'
            data-r9-control='AK9.ask'
            className='strong'
            onClick={ask}
          >
            <MoveRight />
            <span>Frage stellen</span>
          </Button>
        </div>
        <p>
          {mic
            ? 'Diktat läuft · nur Simulation, kein Audiosignal'
            : 'Diktat mit Mustertext · keine Aufnahme'}
        </p>
      </div>
      <div className='aRow'>
        {!mailOnly &&
          [
            [
              'stand',
              'Auftragsstand',
              'Wie ist der Auftragsstand von ' + sample.primary + '?',
            ],
            [
              'brief',
              'An ' + sample.forward,
              'Leite diese Bestellung an ' + sample.forward + ' weiter.',
            ],
            ['task', 'Nur zweite Position', 'Nur die zweite Position anfragen'],
          ].map(([key, title, text]) => (
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              key={key}
              data-ak='tip'
              data-r9-control='AK9.tip'
              data-v={key}
              onClick={() => edit(text)}
            >
              <span>{title}</span>
            </Button>
          ))}
      </div>
      <div aria-live='polite'>
        {error && <p className='aNote'>{error}</p>}
        {choice.length > 0 && (
          <>
            <p>Der Markierung ist eine andere Firma zugeordnet.</p>
            <div className='aRow'>
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                data-ak='only'
                data-r9-control='AK9.only'
                onClick={() => {
                  setResults([choice[0]]);
                  setChoice([]);
                }}
              >
                Nur {customer(choice[0])}
              </Button>
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                data-ak='compare'
                data-r9-control='AK9.compare'
                onClick={() => {
                  setResults(choice);
                  setChoice([]);
                }}
              >
                Mit markierter Mail vergleichen
              </Button>
            </div>
          </>
        )}
        {draft && (
          <div
            className='aResult min-w-0 break-words'
            data-mail-preparation=''
            tabIndex={-1}
          >
            <strong>Entwurf · kein Versand</strong>
            <p>
              {copy.preview} · {draft.source.id} · {subject(draft.source)}
            </p>
            <p>{draft.instructions}</p>
            {[
              [copy.recipient, draft.recipient],
              [copy.account, sample.account || copy.notSet],
              [copy.sender, sample.sender || copy.notSet],
              [copy.signature, sample.signature || copy.noSignature],
            ].map(([label, value]) => (
              <div key={label} className='aLine'>
                <span>{label}</span>
                <b className='min-w-0 break-all'>{value}</b>
              </div>
            ))}
            <div className='aRow'>
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                onClick={() => setDetail({ mode: 'mail', mail: draft.source })}
              >
                {copy.source}
              </Button>
              {draft.attachment !== 'included' && (
                <span>{copy.withoutAttachment}</span>
              )}
              {draft.attachment !== 'none' && (
                <Button
                  variant='ghost'
                  type='button'
                  data-office-action=''
                  onClick={() =>
                    setDetail({ mode: 'proof', mail: draft.source })
                  }
                >
                  {copy.attachment}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
  return (
    <OfficeDialog
      close={back}
      ref={host}
      initialFocus={chatPane}

      aria-label='Fachchat'
      className='bubble12'
      data-r9-part='chatOverlay'
      data-mail-chat=''
    >
      <div className='floatBox12'>
        <div className='chatHead12'>
          <div className='aRow'>
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              data-ak='return'
              data-r9-control='AK9.return'
              onClick={back}
            >
              <ArrowLeft />
              <span>Zurück</span>
            </Button>
            <strong>
              <MessagesSquare />
              {profileName}
            </strong>
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              data-ak='collapse12'
              data-r9-control='AK9.collapse12'
              onClick={close}
            >
              <X />
              <span>Schließen</span>
            </Button>
          </div>
        </div>
        <div
          ref={chatPane}
          className='chatPane12'
          data-r9-part='chatPanel'
          tabIndex={-1}
        >
          {!detail && mailAllowed && launch}
          {detail && (
            <>
              <h2>
                {detail.mode === 'order'
                  ? 'Auftrag · ' + sample.code
                  : detail.mode === 'proof'
                    ? 'Originalbeleg'
                    : copy.source + ' · ' + detail.mail.id}
              </h2>
              <p>
                {detail.mail.id} ·{' '}
                <span className='break-all'>{detail.mail.address}</span>
              </p>
              {detail.mode === 'mail' && (
                <p className='break-words'>{subject(detail.mail)}</p>
              )}
              {proof?.kind === 'proposal' &&
                proof.original.messageId === detail.mail.id &&
                !off.includes('file') && (
                  <>
                    {context}
                    <p>
                      Bitte sende die Bestätigung und kläre den Liefertermin.
                      Nur für Position 02 wünschen wir den 12.01. Das Original
                      nennt für 03 den 19.01.
                    </p>
                    <div className='aLine'>
                      <span>PDF · Seite 2</span>
                      <b>02 · {date(proof.target.value)} angefragt</b>
                    </div>
                    <div className='aLine'>
                      <span>Zuvor bestätigt</span>
                      <b>{date(proof.confirmedDate)}</b>
                    </div>
                    {detail.mode === 'order' && (
                      <strong>6 t offen · Zeile 02</strong>
                    )}
                  </>
                )}
              <div className='aRow'>
                <Button
                  variant='ghost'
                  type='button'
                  data-office-action=''
                  data-ak='return'
                  data-r9-control='AK9.return'
                  onClick={back}
                >
                  Zurück
                </Button>
                {detail.mode === 'proof' && (
                  <Button
                    variant='ghost'
                    type='button'
                    data-office-action=''
                    data-ak='source'
                    data-r9-control='AK9.source'
                    onClick={() =>
                      setDetail({
                        mode: 'mail',
                        mail: detail.mail,
                        fromProof: true,
                      })
                    }
                  >
                    Zur Mail
                  </Button>
                )}
              </div>
            </>
          )}
          {!mailAllowed && <p role='alert'>{copy.blocked}</p>}
          {mailAllowed && (
            <div hidden={!!detail}>
              {results.length > 0 && <div className='qPreview12'>{query}</div>}
              {results.map((id) => {
                const mail = letters.find((m) => m.id === id);
                if (!mail) return null;
                return (
                  <div key={id} className='aResult' data-r9-part='proposal'>
                    {id === 'M-82' && !off.includes('file') && proof ? (
                      context
                    ) : (
                      <>
                        <strong>
                          {mailOnly ? 'Nur E-Mail' : customer(id)} ·{' '}
                          {subject(mail)}
                        </strong>
                        <p>
                          {id} · {mail.address}
                        </p>
                      </>
                    )}
                    {/preis/i.test(query) && (
                      <p>
                        {id === proof?.original?.messageId &&
                        showPrices &&
                        sample.price
                          ? 'Preis · ' + sample.price
                          : 'Preis ausgeblendet'}
                      </p>
                    )}
                    {id === 'M-82' &&
                    proof?.kind === 'proposal' &&
                    !off.includes('file') ? (
                      <>
                        <h2>
                          {(showPrices && sample.subject) || 'Bestellung'} ·{' '}
                          {sample.code}
                        </h2>
                        <p>Stand 18.12.2026 · 13 Uhr</p>
                        <strong>6 t offen</strong>
                        {Object.entries({
                          'Lieferbeleg LFS-2': '18 von 24 t geliefert',
                          'Rechnung R-4': '18 t berechnet',
                          'Bestätigung · 02': date(proof.confirmedDate),
                          'Anfrage · Nachricht': date(proof.target.value),
                          'Nächster Schritt': 'Termin zu 02 klären',
                        }).map(([k, v]) => (
                          <div key={k} className='aLine'>
                            <span>{k}</span>
                            <b>{v}</b>
                          </div>
                        ))}
                        <p>
                          Geprüft bis Ebene {sample.level} ·{' '}
                          {sample.period || 30} Tage. Ältere Quellen offen.
                        </p>
                        <div className='aRow'>
                          <Button
                            variant='ghost'
                            type='button'
                            data-office-action=''
                            data-ak='focus'
                            data-r9-control='AK9.focus'
                            onClick={() => setDetail({ mode: 'order', mail })}
                          >
                            <Package />
                            <span>Auftrag öffnen</span>
                          </Button>
                          <Button
                            variant='ghost'
                            type='button'
                            data-office-action=''
                            data-ak='proof'
                            data-r9-control='AK9.proof'
                            onClick={() => setDetail({ mode: 'proof', mail })}
                          >
                            <FileText />
                            <span>Bestätigung zeigen</span>
                          </Button>
                          <Button
                            variant='ghost'
                            type='button'
                            data-office-action=''
                            data-ak='proof'
                            data-r9-control='AK9.proof'
                            onClick={() => setDetail({ mode: 'proof', mail })}
                          >
                            PDF, Seite 2
                          </Button>
                          <Button
                            variant='ghost'
                            type='button'
                            data-office-action=''
                            data-ak='question'
                            data-r9-control='AK9.question'
                            onClick={() => {
                              edit('Was brauche ich für diese Aufgabe?');
                              requestAnimationFrame(() =>
                                host.current
                                  ?.querySelector('textarea')
                                  ?.focus(),
                              );
                            }}
                          >
                            Rückfrage vorbereiten
                          </Button>
                        </div>
                      </>
                    ) : (
                      <p>{copy.attachmentMissing}</p>
                    )}
                    <Button
                      variant='ghost'
                      type='button'
                      data-office-action=''
                      onClick={() => setDetail({ mode: 'mail', mail })}
                    >
                      {copy.source}
                    </Button>
                  </div>
                );
              })}
              {results.length > 0 ? (
                <Disclosure data-fold='Weitere Frage stellen'>
                  <CollapsibleTrigger>
                    Weitere Frage stellen
                    <ChevronDown />
                  </CollapsibleTrigger>
                  <CollapsibleContent keepMounted>
                    <div>{composer}</div>
                  </CollapsibleContent>
                </Disclosure>
              ) : (
                composer
              )}
            </div>
          )}
        </div>
        <div className='chatFoot12' role='status'>
          Lokale Vorschau · deine Ansicht bleibt erhalten
        </div>
      </div>
    </OfficeDialog>
  );
}
