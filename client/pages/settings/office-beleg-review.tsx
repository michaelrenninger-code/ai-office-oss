import { ApiClientError } from '@nocobase/app-client';
import { CommercialPolicyReview } from './office-commercial-policy.js';
import { AppliedRules, type RuleContext } from './office-flow-rules.js';
import { ValidatedInput } from '#components/office/validated-input';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { OfficeDate } from '#components/office/office-date';
import { Checkbox } from '#components/ui/checkbox';
import { ForwardSelection } from './office-modul-selection.js';
import { OrderChat } from './office-modul-chat.js';
import { ContextPanel, type ContextView } from './office-vorgang-context.js';
import { Input } from '#components/ui/input';
import { DossierReview, type DossierView } from './office-vorgang-dossier.js';
import { CaseProgress } from './office-fall-progress.js';
import type { inspectCases } from '../../../server/providers/crm/office-fall-operations.js';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTrialAccess } from './office-trial-access.js';
import { Button } from '#components/ui/button';
import {
  BelegPriceIssue,
  PriceProposal,
  type PriceReview,
} from './office-beleg-price-review.js';
import type { CommercialOrigin } from '../../../server/providers/crm/office-beleg-service.js';
import type { PriceIssue } from '../../../server/providers/crm/office-beleg-target.js';
import { BelegOrigin, type PositionEvidence } from './office-beleg-origin.js';
import { belegText } from '../../locales/office-beleg.js';
import { evidenceText } from '../../locales/office-evidence.js';
import { useCrmApi, useCrmText } from '../../components/crm/api.js';
import type { Version } from './office-draft.js';
type Choice = {
  messages?: string[];
  id: string;
  operation: string;
  target: string;
  detail: Record<string, unknown>;
};
type Identity = {
  company: string;
  reference: string;
  source: string;
  numberRange: string;
  address: string;
  role: string;
  validFrom: number;
  validUntil?: number;
};
type View = {
  version?: string;
  ruleContext?: RuleContext;
  knowledge?: {
    documentId: string;
    version: string;
    location: string;
    text: string;
  };
  clarifyDates?: boolean;
  tables?: {
    id: string;
    name: string;
    fields: { id: string; type: string; name: string }[];
  }[];
  context?: ContextView;
  archive?: {
    id: string;
    folder: string;
    name: string;
    version: string;
    reviewReceipt?: string;
    digest?: string;
  }[];
  positionFiles?: {
    id: string;
    name: string;
    version: string;
    orderId?: string;
  }[];
  positionEvidence?: PositionEvidence;
  changes?: {
    lineId: string;
    fieldId: string;
    before: string | null;
    after: string;
    at: number;
  }[];
  draftIssues?: string[];
  balances?: {
    lineId: string;
    unit: string;
    open: number | null;
    excess: number | null;
  }[];
  delivery?: { orderId: string; state: string }[];
  savedWork?: {
    operation: string;
    targetId: string;
    messageId: string;
    status?: string;
  }[];
  dossier?: DossierView;
  identity?: Identity;
  orderIssues?: { lineId: string; kind: 'clarify' | 'deviation' }[];
  priceReviews?: PriceReview[];
  priceIssues?: PriceIssue[];
  questions?: {
    reason?: string;
    fileId: string;
    name: string;
    version: string;
    pages?: number[];
    location?: {
      position: string;
      page: number;
      line: number;
      column: number;
      pagination: 'pages' | 'sections';
    };
  }[];
  facts: {
    messageId?: string;
    lineId: string;
    kind: string;
    quantity: number;
    unit: string;
    documentId: string;
    version: string;
    location: string;
  }[];
  invitations: {
    externalId: string;
    at: number;
    role: string;
    visited: boolean;
  }[];
  labels: { messageId: string; labelId: string; inbox: boolean }[];
  caseView: Awaited<ReturnType<typeof inspectCases>>['caseView'];
  mail: {
    hits: { messageId: string; offset: number }[];
    limit: boolean;
    missing: string;
  };
  rows: {
    orderId: string;
    lineId: string;
    revision?: number;
    values: Record<string, string | null>;
  }[];
  choices: Choice[];
};
type Original = {
  historical?: { address: string; role: string; contactId: string };
  id: string;
  subject?: string;
  text: string;
  at: number;
  attachment?: { name: string; digest: string };
  citation?: CommercialOrigin;
};
function confirmedOriginal(original: Original | undefined, expected: unknown) {
  return Boolean(
    original &&
    typeof expected === 'string' &&
    original.id === expected &&
    typeof original.text === 'string' &&
    (original.subject === undefined || typeof original.subject === 'string') &&
    Number.isFinite(original.at) &&
    Math.abs(original.at) <= 8.64e15 &&
    (original.historical === undefined ||
      (original.historical &&
        typeof original.historical.contactId === 'string' &&
        typeof original.historical.address === 'string' &&
        typeof original.historical.role === 'string')) &&
    (original.attachment === undefined ||
      (original.attachment &&
        typeof original.attachment.name === 'string' &&
        original.attachment.name.trim() &&
        typeof original.attachment.digest === 'string' &&
        /^[0-9a-f]{64}$/u.test(original.attachment.digest))),
  );
}
function interruptedEvidenceRead(error: unknown) {
  return (
    error instanceof TypeError ||
    (error instanceof ApiClientError &&
      (error.status === 0 || error.status >= 500))
  );
}
async function saveVerifiedOriginal(
  file: { name: string; base64: string; digest: string },
  stillCurrent: () => boolean,
) {
  const bytes = Uint8Array.from(atob(file.base64), (char) =>
    char.charCodeAt(0),
  );
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (!stillCurrent()) return;
  if (
    Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('') !==
    file.digest
  )
    throw Error('Original bytes changed');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([bytes], { type: 'application/octet-stream' }),
  );
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
type Review = {
  id: string;
  revision: number;
  status: string;
  receipts: string[];
  pendingChoices?: string[];
};
const names: Record<string, string> = {
  plan: 'Wiedervorlage',
  resume: 'Fortsetzung',
  research: 'Recherche',
  visit: 'Besuch',
  answer: 'Terminantwort',
  series: 'Serie',
  file: 'Original ablegen',
  draft: 'Entwurf anlegen',
  label: 'Nachricht zuordnen',
  field: 'Wunsch ändern',
  task: 'Aufgabe anlegen',
  reservation: 'Vorläufig reservieren',
  note: 'Kundenvermerk ergänzen',
};
const labels: Record<string, string> = {
  target: 'Zielfeld',
  fieldId: 'Feld',
  rowId: 'Zeile',
  tableId: 'Tabelle',
  value: 'Wert',
  before: 'Vorher',
  history: 'Quellen',
  messageId: 'Nachricht',
  documentId: 'Dokument',
  location: 'Fundstelle',
  version: 'Fassung',
  requestedDate: 'Wunsch',
  orderId: 'Auftrag',
  name: 'Name',
  folderId: 'Ordner',
  fileId: 'Datei',
  digest: 'Prüfsumme',
  status: 'Status',
  accountId: 'Konto',
  signature: 'Signatur',
  recipientId: 'Empfänger',
  recipientAddress: 'Empfängeradresse',
  packetId: 'Unterlage',
  packetVersion: 'Unterlagenfassung',
  body: 'Entwurfsinhalt',
  relationshipId: 'Beziehung',
  lines: 'Positionen',
  attachments: 'Originale',
  from: 'Absender',
  labelId: 'Markierung',
  removeInbox: 'Aus Posteingang entfernen',
  owner: 'Zuständig',
  title: 'Aufgabe',
  zone: 'Zeitzone',
  dueAt: 'Fällig',
  start: 'Beginn',
  end: 'Ende',
  guests: 'Gäste',
  request: 'Anfrage',
  replyId: 'Antwort',
  reviewed: 'Fachprüfung',
  question: 'Frage',
  answer: 'Antwort',
  internal: 'Interner Vermerk',
  audience: 'Empfängerkreis',
  correctedSubject: 'Neue Zuordnung',
  reason: 'Grund',
  calendar: 'Kalender',
  companyId: 'Firma',
  reservationId: 'Reservierung',
  visitId: 'Besuch',
  reportId: 'Protokoll',
  reportVersion: 'Protokollfassung',
  id: 'Kennung',
};
function describe(v: unknown): string {
  if (Array.isArray(v)) return v.map(describe).join(' · ') || 'keine';
  if (v && typeof v === 'object')
    return Object.entries(v)
      .filter(([k]) => k !== 'key')
      .map(
        ([k, value]) =>
          (labels[k] ?? k) +
          ' ' +
          (typeof value === 'number' && ['start', 'end'].includes(k)
            ? new Date(value).toLocaleString('de-DE', { timeZone: 'UTC' }) +
              ' UTC'
            : describe(value)),
      )
      .join(' · ');
  if (typeof v === 'boolean') return v ? 'ja' : 'nein';
  return v == null
    ? 'offen'
    : v === 'tentative'
      ? 'vorläufig'
      : v === 'proposal'
        ? 'Vorschlag'
        : v === 'draft'
          ? 'Entwurf'
          : typeof v === 'string'
            ? v
            : typeof v === 'number'
              ? v.toString()
              : '–';
}
export function EvidenceReview({ version }: { version: Version }) {
  if (version.launchBlocked || version.knowledgeReview)
    return (
      <p role='alert'>Zugriff oder Wissensstand geändert. Ablauf neu prüfen.</p>
    );
  return (
    <BoundEvidenceReview
      key={JSON.stringify([
        version.flowId,
        version.revision,
        version.sequence,
        version.definition.profileId,
      ])}
      version={version}
    />
  );
}
function BoundEvidenceReview({ version }: { version: Version }) {
  const api = useCrmApi();
  const { language = 'de-DE' } = useCrmText();
  const labels = evidenceText(language);
  const beleg = belegText(language);
  const [pending, setPending] = useState<{
    messageId: string;
    recordInCrm?: boolean;
    token: string;
    identity?: Identity;
  }>();
  const [relationshipId, setRelationshipId] = useState(''),
    [documentId, setDocumentId] = useState(''),
    [positionFile, setPositionFile] = useState<{
      id: string;
      version: string;
    }>(),
    [asOf, setAsOf] = useState(''),
    [phrase, setPhrase] = useState(''),
    [days, setDays] = useState(''),
    [party, setParty] = useState(''),
    [incoming, setIncoming] = useState(false),
    [answers, setAnswers] = useState<Record<string, string>>({}),
    [priority, setPriority] = useState(''),
    [instruction, setInstruction] = useState(''),
    [original, setOriginal] = useState<Original>(),
    [sourceUpdate, setSourceUpdate] = useState<{
      sourceRevision: number;
      revoked: boolean;
    }>(),
    [view, setView] = useState<View>(),
    [selection, setSelection] = useState<string[]>([]),
    [review, setReview] = useState<Review>(),
    [reviewingPosition, setReviewingPosition] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const {
    flowId,
    revision,
    sequence,
    definition: { profileId },
  } = version;
  const inFlight = useRef(false);
  const lastHit = useRef<HTMLButtonElement>(null);
  const closeOriginal = useRef<HTMLButtonElement>(null);
  const errorNotice = useRef<HTMLParagraphElement>(null);
  const focusOriginalFailure = useRef(false);
  const cancelReturn = useRef<HTMLButtonElement>(null);
  const cancelOriginal = useRef<HTMLButtonElement>(null);
  const pendingOriginal = useRef<AbortController | null>(null);
  const downloadReturn = useRef<HTMLButtonElement | null>(null);
  const [openingOriginal, setOpeningOriginal] = useState(false);
  const [returnRetry, setReturnRetry] = useState<'interrupted' | 'cancelled'>();
  const [returnChecking, setReturnChecking] = useState(false);
  useLayoutEffect(() => {
    if (!error || !focusOriginalFailure.current) return;
    focusOriginalFailure.current = false;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        errorNotice.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [error]);
  useLayoutEffect(() => {
    if (original) closeOriginal.current?.focus();
  }, [original]);
  useLayoutEffect(() => {
    if (!returnRetry && !returnChecking) return;
    const frame = requestAnimationFrame(() =>
      (returnChecking ? cancelReturn : closeOriginal).current?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [returnRetry, returnChecking]);
  useLayoutEffect(() => {
    if (!openingOriginal) return;
    const frame = requestAnimationFrame(() => cancelOriginal.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [openingOriginal]);
  useLayoutEffect(() => () => pendingOriginal.current?.abort(), []);
  const abandonOriginal = useCallback(() => {
    if (!pendingOriginal.current) return;
    pendingOriginal.current.abort();
    pendingOriginal.current = null;
    downloadReturn.current = null;
    inFlight.current = false;
    setOpeningOriginal(false);
    setBusy(false);
  }, []);
  function closeOrigin() {
    if (returnChecking) {
      abandonOriginal();
      setReturnChecking(false);
      setReturnRetry('cancelled');
    } else {
      void run('view', undefined, false, true);
    }
  }
  function cancelOpening() {
    const trigger = downloadReturn.current ?? lastHit.current;
    abandonOriginal();
    requestAnimationFrame(() => trigger?.focus());
  }
  const clear = useCallback(() => {
    abandonOriginal();
    setPending(undefined);
    setAnswers({});
    setPriority('');
    setInstruction('');
    setOriginal(undefined);
    setPositionFile(undefined);
    setView(undefined);
    setReview(undefined);
    setReviewingPosition(false);
    setSelection([]);
    setError('');
    setReturnRetry(undefined);
    setReturnChecking(false);
    setSourceUpdate(undefined);
  }, [abandonOriginal]);
  const accessRef = useTrialAccess(profileId, clear);
  const reset = () => {
    accessRef.current++;
    clear();
  };
  function startOriginalDownload(trigger: HTMLButtonElement) {
    const request = new AbortController();
    pendingOriginal.current = request;
    downloadReturn.current = trigger;
    inFlight.current = true;
    setOpeningOriginal(true);
    setBusy(true);
    setError('');
    return request;
  }
  function currentDownload(request: AbortController) {
    const generation = accessRef.current;
    return () => !request.signal.aborted && generation === accessRef.current;
  }
  function finishOriginalDownload(request: AbortController) {
    if (pendingOriginal.current !== request) return;
    pendingOriginal.current = null;
    downloadReturn.current = null;
    inFlight.current = false;
    setOpeningOriginal(false);
    setBusy(false);
  }
  async function downloadCitation(trigger: HTMLButtonElement) {
    if (inFlight.current || !original?.attachment || !original.citation) return;
    const { attachment, citation, id: messageId } = original;
    const request = startOriginalDownload(trigger);
    const current = currentDownload(request);
    let received = false;
    try {
      const {
        data: { originFile },
      } = await api<{
        data: { originFile: { name: string; base64: string; digest: string } };
      }>(
        'systemSettings/officeEvidence',
        'POST',
        {
          profileId,
          relationshipId,
          action: 'originFile',
          messageId,
          commercialOrigin: citation,
        },
        undefined,
        request.signal,
      );
      received = true;
      if (!current()) return;
      if (
        originFile.name !== attachment.name ||
        originFile.digest !== attachment.digest
      )
        throw Error('Original attachment changed');
      await saveVerifiedOriginal(originFile, current);
    } catch (reason) {
      if (!current()) return;
      if (!received && interruptedEvidenceRead(reason)) {
        setError(beleg.originalReadInterrupted);
        requestAnimationFrame(() => trigger.focus());
      } else {
        clear();
        focusOriginalFailure.current = true;
        setError(beleg.citationBlocked);
      }
    } finally {
      finishOriginalDownload(request);
    }
  }
  async function downloadOriginal(
    file: NonNullable<View['archive']>[number],
    trigger: HTMLButtonElement,
  ) {
    if (inFlight.current || !file.reviewReceipt || !file.digest) return;
    const request = startOriginalDownload(trigger);
    const current = currentDownload(request);
    let received = false;
    try {
      const {
        data: { archived },
      } = await api<{
        data: {
          archived: {
            name: string;
            base64: string;
            version: string;
            digest: string;
            reviewReceipt: string;
          };
        };
      }>(
        'systemSettings/officeEvidence',
        'POST',
        {
          action: 'archive',
          profileId,
          relationshipId,
          fileId: file.id,
          version: file.version,
        },
        undefined,
        request.signal,
      );
      received = true;
      if (!current()) return;
      if (
        archived.name !== file.name ||
        archived.version !== file.version ||
        archived.digest !== file.digest ||
        archived.reviewReceipt !== file.reviewReceipt
      )
        throw Error('Review record changed');
      await saveVerifiedOriginal(archived, current);
    } catch (reason) {
      if (!current()) return;
      if (!received && interruptedEvidenceRead(reason)) {
        setError(beleg.originalReadInterrupted);
        requestAnimationFrame(() => trigger.focus());
      } else {
        clear();
        focusOriginalFailure.current = true;
        setError(beleg.downloadBlocked);
      }
    } finally {
      finishOriginalDownload(request);
    }
  }
  async function run(
    action:
      | 'choose'
      | 'case'
      | 'view'
      | 'position'
      | 'propose'
      | 'confirm'
      | 'cancel'
      | 'execute'
      | 'supply'
      | 'origin',
    target?:
      | string
      | { id: string; version: string }
      | { messageId: string; commercialOrigin: CommercialOrigin },
    recordInCrm = false,
    returning = false,
  ) {
    if (inFlight.current) return;
    inFlight.current = true;
    const readingOriginal =
      action === 'origin' || returning ? new AbortController() : undefined;
    if (readingOriginal) {
      pendingOriginal.current = readingOriginal;
      if (!returning) setOpeningOriginal(true);
    }
    const generation = accessRef.current;
    const token = typeof target === 'string' ? target : undefined;
    const selectedFile =
      typeof target === 'object' && 'id' in target ? target : positionFile;
    const commercial =
      typeof target === 'object' && 'commercialOrigin' in target
        ? target
        : undefined;
    setBusy(true);
    if (returning) setReturnChecking(true);
    setError('');
    let receivedEvidence = false;
    try {
      const input =
        action === 'origin'
          ? {
              action,
              messageId: token,
              profileId,
              relationshipId,
              ...commercial,
            }
          : action === 'supply'
            ? { action, profileId, relationshipId, confirmed: true }
            : action === 'case' || action === 'choose'
              ? {
                  action,
                  token,
                  profileId,
                  relationshipId,
                  confirmed: true,
                  ...(recordInCrm ? { recordInCrm } : {}),
                }
              : action === 'view' || action === 'position'
                ? {
                    profileId,
                    relationshipId,
                    action: 'view',
                    filter: {
                      phrase,
                      ...(selectedFile
                        ? {
                            positionFileId: selectedFile.id,
                            positionVersion: selectedFile.version,
                          }
                        : {}),
                      ...(documentId.trim()
                        ? {
                            documentId: documentId.trim(),
                            ...(asOf
                              ? { at: Date.parse(asOf + 'T00:00:00Z') }
                              : {}),
                          }
                        : {}),
                      party,
                      ...(days ? { days: Number(days) } : {}),
                      ...(incoming ? { direction: 'in' } : {}),
                    },
                  }
                : action === 'propose'
                  ? {
                      action,
                      flowId,
                      profileId,
                      relationshipId,
                      revision,
                      sequence,
                      choices: selection,
                      ...(view?.clarifyDates
                        ? {
                            answers: Object.fromEntries(
                              Object.entries(answers).filter(([, v]) => v),
                            ),
                          }
                        : {}),
                      ...(selection.includes(priority)
                        ? { priorityChoice: priority }
                        : {}),
                    }
                  : {
                      action: 'review',
                      profileId,
                      relationshipId,
                      command: {
                        id: review?.id,
                        revision: review?.revision,
                        action,
                      },
                    };
      const { data } = await api<{
        data:
          | View
          | Review
          | {
              pending: { messageId: string; token: string };
              identity?: Identity;
            }
          | { sourceRevision: number; revoked: boolean }
          | { original: Original };
      }>(
        'systemSettings/officeEvidence',
        'POST',
        input,
        undefined,
        readingOriginal?.signal,
      );
      receivedEvidence = true;
      if (readingOriginal?.signal.aborted || generation !== accessRef.current)
        return;
      if (
        action === 'origin' &&
        (!('original' in data) ||
          !confirmedOriginal(data.original, commercial?.messageId ?? token))
      )
        throw Error('Unconfirmed original');
      setPending(undefined);
      if (returning) {
        // Recheck the same filter before exposing a previously rendered result.
        if (
          !view ||
          !('choices' in data) ||
          JSON.stringify(data) !== JSON.stringify(view)
        ) {
          clear();
          focusOriginalFailure.current = true;
          setError('Zugriff oder Stand geändert. Quelle erneut prüfen.');
          return;
        }
        setOriginal(undefined);
        setReturnRetry(undefined);
        requestAnimationFrame(() => lastHit.current?.focus());
        return;
      }
      if ('original' in data) {
        setOriginal({
          ...data.original,
          citation: commercial?.commercialOrigin,
        });
        return;
      }
      if ('sourceRevision' in data) {
        clear();
        setSourceUpdate(data);
        return;
      }
      if ('pending' in data) {
        clear();
        setPending({ ...data.pending, identity: data.identity });
        return;
      }
      if ('choices' in data) {
        clear();
        setPositionFile(selectedFile);
        setView(data);
      } else {
        if (data.status === 'proposed' && data.pendingChoices) {
          const pending = data.pendingChoices;
          if (
            !pending.length ||
            new Set(pending).size !== pending.length ||
            pending.some((id) => !selection.includes(id))
          )
            throw new Error('Invalid review projection');
          setSelection(pending);
        }
        if (data.status === 'proposed')
          setReviewingPosition(
            Boolean(
              view?.choices.some(
                (choice) =>
                  choice.detail.positionReview &&
                  (data.pendingChoices ?? selection).includes(choice.id),
              ),
            ),
          );
        setReview(data);
        if (
          ['completed', 'cancelled', 'unchanged', 'staged'].includes(
            data.status,
          )
        ) {
          setView(undefined);
          setSelection([]);
        }
      }
    } catch (reason) {
      if (readingOriginal?.signal.aborted || generation !== accessRef.current)
        return;
      if (
        action === 'origin' &&
        !receivedEvidence &&
        interruptedEvidenceRead(reason)
      ) {
        const trigger = lastHit.current;
        setError(beleg.originalLookupInterrupted);
        requestAnimationFrame(() => trigger?.focus());
        return;
      }
      if (returning && interruptedEvidenceRead(reason)) {
        setReturnRetry('interrupted');
        return;
      }
      if (returning) clear();
      if (returning || action === 'origin') focusOriginalFailure.current = true;
      setOriginal(undefined);
      setView(undefined);
      setSelection([]);
      if (action !== 'execute') setReview(undefined);
      setError(
        action === 'supply'
          ? 'Bereitstellung fehlgeschlagen. Quellenpaket, Profilrechte und Quellstand prüfen.'
          : action === 'execute'
            ? beleg.lostResponse
            : 'Zugriff oder Stand geändert. Quelle erneut prüfen.',
      );
    } finally {
      if (!readingOriginal || pendingOriginal.current === readingOriginal) {
        if (returning) setReturnChecking(false);
        if (readingOriginal) {
          pendingOriginal.current = null;
          setOpeningOriginal(false);
        }
        inFlight.current = false;
        setBusy(false);
      }
    }
  }
  const orders = new Map<string, Set<string>>();
  for (const { orderId, lineId } of view?.rows ?? []) {
    const lines = orders.get(orderId) ?? new Set<string>();
    lines.add(lineId);
    orders.set(orderId, lines);
  }
  const verifyingReturn = returnChecking || Boolean(returnRetry);
  const identity = verifyingReturn
    ? undefined
    : (pending?.identity ?? view?.identity);
  return (
    <Disclosure
      data-evidence-review=''
      onOpenChange={(expandedNow) => {
        if (!expandedNow) reset();
      }}
    >
      <CollapsibleTrigger>Belege und Freigabe prüfen</CollapsibleTrigger>
      <CollapsibleContent keepMounted>
        {openingOriginal && (
          <div className='flex min-w-0 flex-wrap items-center gap-2'>
            <p role='status'>{beleg.openingOriginal}</p>
            <Button
              ref={cancelOriginal}
              type='button'
              variant='outline'
              className='min-h-11'
              onClick={cancelOpening}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  cancelOpening();
                }
              }}
            >
              {beleg.cancelOriginal}
            </Button>
          </div>
        )}
        {returnChecking && (
          <Button
            ref={cancelReturn}
            type='button'
            variant='outline'
            className='min-h-11'
            onClick={closeOrigin}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeOrigin();
              }
            }}
          >
            {beleg.cancelReturn}
          </Button>
        )}
        <fieldset disabled={busy} className='min-w-0 space-y-3 break-words'>
          <p>Isolierte Probe · keine Zustellung</p>
          <label>
            Kundenbeziehung
            <Input
              value={relationshipId}
              onChange={(e) => {
                reset();
                setRelationshipId(e.target.value);
              }}
            />
          </label>
          <label>
            Suchtext
            <Input
              value={phrase}
              onChange={(e) => {
                reset();
                setPhrase(e.target.value);
              }}
            />
          </label>
          <Disclosure>
            <CollapsibleTrigger>Suchbereich</CollapsibleTrigger>
            <CollapsibleContent keepMounted>
              <label>
                Wissensdokument-ID
                <Input
                  value={documentId}
                  maxLength={128}
                  onChange={(e) => {
                    reset();
                    setDocumentId(e.target.value);
                  }}
                />
              </label>
              <label>
                Wissensstand am Tagesbeginn (UTC)
                <OfficeDate
                  value={asOf}
                  disabled={!documentId.trim()}
                  onChange={(nextDate) => {
                    reset();
                    setAsOf(nextDate);
                  }}
                />
              </label>
              <label>
                Kontakt oder Firma
                <Input
                  value={party}
                  onChange={(e) => {
                    reset();
                    setParty(e.target.value);
                  }}
                />
              </label>
              <label>
                Letzte Tage
                <ValidatedInput
                  type='number'
                  lower={1}
                  upper={3650}
                  value={days}
                  onChange={(e) => {
                    reset();
                    setDays(e.target.value);
                  }}
                />
              </label>
              <Button
                type='button'
                variant='outline'
                onClick={() => {
                  reset();
                  setIncoming(!incoming);
                }}
              >
                {incoming ? 'Gesendet erweitern' : 'Nur eingehende Nachrichten'}
              </Button>
            </CollapsibleContent>
          </Disclosure>
          <div className='flex min-w-0 flex-wrap gap-2 pb-2'>
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              disabled={!relationshipId.trim()}
              onClick={() => void run('view')}
            >
              {review?.status === 'completed' && reviewingPosition
                ? beleg.verifyTarget
                : 'Quellen prüfen'}
            </Button>
            <Button
              type='button'
              variant='outline'
              className='h-auto min-h-9 max-w-full whitespace-normal text-left'
              disabled={
                !relationshipId.trim() ||
                Boolean(
                  review && ['proposed', 'confirmed'].includes(review.status),
                )
              }
              onClick={() => void run('supply')}
            >
              Bereitgestellten Quellenstand anwenden
            </Button>
          </div>
          {sourceUpdate && (
            <p role='status'>
              Quellenstand {sourceUpdate.sourceRevision}{' '}
              {sourceUpdate.revoked ? 'widerrufen' : 'übernommen'}.
            </p>
          )}
          {view &&
            !verifyingReturn &&
            documentId.trim() &&
            !review &&
            !pending &&
            (view.knowledge &&
            !version.knowledgeReview &&
            !version.launchBlocked ? (
              <p>
                {view.knowledge.documentId} · V{view.knowledge.version} ·{' '}
                {view.knowledge.location} · {view.knowledge.text}
              </p>
            ) : (
              <p>Kein freigegebener Wissensstand verfügbar.</p>
            ))}
          {identity &&
            !pending &&
            !version.launchBlocked &&
            !version.knowledgeReview && (
              <OrderChat
                key={JSON.stringify([profileId, relationshipId, phrase])}
                version={version}
                profileId={profileId}
                relationshipId={relationshipId}
                messageId={original?.id}
              />
            )}
          {identity && (
            <Disclosure>
              <CollapsibleTrigger>
                Warum diese Kundenbeziehung?
              </CollapsibleTrigger>
              <CollapsibleContent keepMounted>
                <dl>
                  <dt>Firma</dt>
                  <dd>{identity.company}</dd>
                  <dt>Kundennummer</dt>
                  <dd>{identity.reference}</dd>
                  <dt>Quelle und Nummernkreis</dt>
                  <dd>
                    {identity.source} · {identity.numberRange}
                  </dd>
                  <dt>Kontakt und Rolle</dt>
                  <dd>
                    {identity.address} · {identity.role}
                  </dd>
                  <dt>Gültigkeit</dt>
                  <dd>
                    {new Date(identity.validFrom).toLocaleDateString('de-DE')}
                    {identity.validUntil !== undefined &&
                      ' bis ' +
                        new Date(identity.validUntil).toLocaleDateString(
                          'de-DE',
                        )}
                  </dd>
                </dl>
              </CollapsibleContent>
            </Disclosure>
          )}
          {pending?.recordInCrm && (
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              disabled={busy}
              onClick={() => void run('choose', pending.token, true)}
            >
              Nachricht {pending.messageId} zuordnen und bei{' '}
              {pending.identity?.company} im CRM vermerken
            </Button>
          )}
          {pending && (
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              onClick={() => void run('choose', pending.token)}
            >
              Nachricht {pending.messageId} der Kundenbeziehung {relationshipId}{' '}
              zuordnen
            </Button>
          )}
          {error && (
            <p ref={errorNotice} role='alert' tabIndex={-1}>
              {error}
            </p>
          )}
          {original && (
            <section
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  closeOrigin();
                }
              }}
            >
              {!returnChecking && (
                <Button
                  ref={closeOriginal}
                  type='button'
                  variant='outline'
                  className='min-h-11'
                  focusableWhenDisabled
                  disabled={busy}
                  onClick={closeOrigin}
                >
                  {returnRetry
                    ? beleg.retryReturn
                    : 'Zurück zu den Fundstellen'}
                </Button>
              )}
              {returnRetry === 'interrupted' && !returnChecking && (
                <p role='alert'>{beleg.returnInterrupted}</p>
              )}
              <div hidden={verifyingReturn}>
                <p>
                  {original.subject || original.id} ·{' '}
                  {new Date(original.at).toLocaleString('de-DE')}
                </p>
                {original.historical && (
                  <p>
                    Historischer Kontakt · {original.historical.contactId} ·{' '}
                    {original.historical.address} · {original.historical.role}
                  </p>
                )}
                <div className='whitespace-pre-wrap break-words'>
                  {original.text}
                </div>
                {original.attachment && original.citation && (
                  <Button
                    type='button'
                    variant='outline'
                    className='h-auto min-h-11 max-w-full whitespace-normal text-start'
                    focusableWhenDisabled
                    disabled={busy}
                    onClick={(event) =>
                      void downloadCitation(event.currentTarget)
                    }
                  >
                    {beleg.downloadCitation} · {original.attachment.name}
                  </Button>
                )}
              </div>
            </section>
          )}
          {view && (
            <div hidden={Boolean(original)} className='min-w-0 space-y-3'>
              {view.ruleContext && (
                <AppliedRules context={view.ruleContext} language={language} />
              )}
              {view.context && (
                <ContextPanel
                  key={JSON.stringify([
                    profileId,
                    relationshipId,
                    view.context,
                  ])}
                  value={view.context}
                  pick={
                    review
                      ? undefined
                      : (ids, operation) => {
                          if (!ids.length) {
                            setSelection([]);
                            setPriority('');
                            setAnswers({});
                            setError('');
                            return;
                          }
                          const matching = view.choices
                            .filter(
                              (c) =>
                                c.operation === operation &&
                                c.messages?.length &&
                                c.messages.every((id) => ids.includes(id)),
                            )
                            .map((c) => c.id);
                          setSelection(matching);
                          setPriority('');
                          setAnswers({});
                          setError(
                            matching.length
                              ? ''
                              : 'Keine passende freigegebene Aktion für diese Auswahl.',
                          );
                        }
                  }
                  archive={
                    view.archive?.filter((file) => !file.reviewReceipt) ?? []
                  }
                  profileId={profileId}
                  relationshipId={relationshipId}
                  open={(id, button) => {
                    lastHit.current = button;
                    void run('origin', id);
                  }}
                />
              )}
              {view.mail.hits.map((h) => (
                <Button
                  key={h.messageId}
                  type='button'
                  variant='outline'
                  onClick={(event) => {
                    lastHit.current = event.currentTarget;
                    void run('origin', h.messageId);
                  }}
                >
                  Nachricht {h.messageId} öffnen · Zeichen {h.offset + 1}
                </Button>
              ))}
              {view.mail.missing && <p>{view.mail.missing}</p>}
              {view.mail.limit && (
                <p>Nur der freigegebene Bereich wurde geprüft.</p>
              )}
              {view.dossier && (
                <DossierReview
                  value={view.dossier}
                  open={(id, button) => {
                    lastHit.current = button;
                    void run('origin', id);
                  }}
                />
              )}
              {view.changes?.map((change) => (
                <p key={JSON.stringify(change)}>
                  Position {change.lineId} · {change.before ?? 'offen'} →{' '}
                  {change.after} · {new Date(change.at).toLocaleString('de-DE')}
                </p>
              ))}
              {view.tables?.map((t) => (
                <Disclosure key={t.id}>
                  <CollapsibleTrigger>{t.name}</CollapsibleTrigger>
                  <CollapsibleContent keepMounted>
                    {t.fields.map((f) => (
                      <p key={f.id}>
                        {f.name} · {f.type} · {f.id}
                      </p>
                    ))}
                  </CollapsibleContent>
                </Disclosure>
              ))}
              {view.clarifyDates &&
                !review &&
                view.choices
                  .filter(
                    (c) => c.operation === 'field' && selection.includes(c.id),
                  )
                  .map((c) => (
                    <label key={c.id}>
                      Welcher belegte Wunschtermin gilt für Position {c.target}?
                      <OfficeDate
                        value={answers[c.target] ?? ''}
                        onChange={(nextDate) =>
                          setAnswers({ ...answers, [c.target]: nextDate })
                        }
                      />
                    </label>
                  ))}
              {view.rows.map((r) => (
                <div
                  key={JSON.stringify([r.orderId, r.lineId])}
                  className='min-w-0 space-y-2'
                >
                  <p className='break-words'>
                    {r.orderId} · {r.lineId} ·{' '}
                    {Object.entries(r.values)
                      .map(([field, value]) => field + ' ' + (value ?? 'offen'))
                      .join(' · ')}
                  </p>
                  {!busy &&
                    view.priceReviews
                      ?.filter(
                        (item) =>
                          item.orderId === r.orderId &&
                          item.lineId === r.lineId &&
                          (r.revision === undefined ||
                            item.revision === r.revision),
                      )
                      .map((item) => (
                        <PriceProposal
                          key={item.fingerprint}
                          item={item}
                          language={language}
                          rules={view.ruleContext?.rules}
                        />
                      ))}
                  {!busy &&
                    view.priceIssues
                      ?.filter(
                        (item) =>
                          item.orderId === r.orderId &&
                          item.lineId === r.lineId,
                      )
                      .map((item) => (
                        <BelegPriceIssue
                          key={JSON.stringify(item)}
                          item={item}
                          language={language}
                        />
                      ))}
                </div>
              ))}
              {orders.size > 0 && !review && (
                <CommercialPolicyReview
                  key={JSON.stringify([
                    relationshipId,
                    view.version,
                    view.rows,
                  ])}
                  profileId={profileId}
                  relationshipId={relationshipId}
                  orders={orders}
                  sourceVersion={view.version}
                  language={language}
                  disabled={busy || Boolean(original)}
                  openOriginal={(entry, button) => {
                    if (!view.version) return;
                    lastHit.current = button;
                    void run('origin', {
                      messageId: entry.messageId,
                      commercialOrigin: {
                        fileId: entry.documentId,
                        version: entry.version,
                        sourceVersion: view.version,
                      },
                    });
                  }}
                />
              )}
              {view.draftIssues?.map((id) => (
                <p key={id}>
                  Auftrag {id} · Original, Signatur oder Empfänger klären. Nur
                  dieser Entwurf wartet.
                </p>
              ))}
              {view.delivery?.map((item) => (
                <p key={item.orderId}>
                  {item.orderId} ·{' '}
                  {item.state === 'sent'
                    ? 'Gesendet belegt'
                    : item.state === 'unknown'
                      ? 'Versand ungeklärt. Gesendet abgleichen.'
                      : 'Kein Versand festgestellt'}
                </p>
              ))}
              {view.balances?.map((item) => (
                <Disclosure key={item.lineId}>
                  <CollapsibleTrigger>
                    {item.lineId} ·{' '}
                    {item.open === null
                      ? 'Menge klären'
                      : 'Offen ' +
                        item.open +
                        ' ' +
                        item.unit +
                        ' · Übermenge ' +
                        item.excess}
                  </CollapsibleTrigger>
                  <CollapsibleContent keepMounted>
                    {view.facts
                      .filter(
                        (f) =>
                          f.lineId === item.lineId && f.kind === 'Lieferung',
                      )
                      .map((f) => (
                        <p
                          key={JSON.stringify([
                            f.documentId,
                            f.version,
                            f.location,
                          ])}
                        >
                          {f.documentId} · {f.version} · {f.location} ·{' '}
                          {f.quantity} {f.unit}
                          {f.messageId && (
                            <Button
                              type='button'
                              variant='outline'
                              onClick={(event) => {
                                lastHit.current = event.currentTarget;
                                void run('origin', f.messageId);
                              }}
                            >
                              Quellmail öffnen
                            </Button>
                          )}
                        </p>
                      ))}
                  </CollapsibleContent>
                </Disclosure>
              ))}
              {view.orderIssues?.map((issue) => (
                <p key={issue.lineId}>
                  Position {issue.lineId} ·{' '}
                  {issue.kind === 'deviation'
                    ? 'Wunsch und bestätigter Termin weichen ab.'
                    : 'Quellen und Zuordnung klären.'}
                </p>
              ))}
              {!review &&
                view.positionFiles?.map((file) => (
                  <Button
                    key={JSON.stringify([file.id, file.version])}
                    type='button'
                    variant='outline'
                    className='h-auto min-h-9 max-w-full break-all whitespace-normal text-left'
                    disabled={
                      positionFile?.id === file.id &&
                      positionFile.version === file.version
                    }
                    onClick={() => void run('position', file)}
                  >
                    {beleg.source} ·{' '}
                    {file.orderId && beleg.order + ' ' + file.orderId + ' · '}
                    {file.name} · {labels.version} {file.version}
                  </Button>
                ))}
              {view.positionEvidence ? (
                <BelegOrigin
                  evidence={view.positionEvidence}
                  language={language}
                  open={(id, button) => {
                    lastHit.current = button;
                    void run('origin', id);
                  }}
                />
              ) : (
                positionFile && <p role='status'>{beleg.sourceUnavailable}</p>
              )}
              {view.questions
                ?.filter(
                  (file) =>
                    ['superseded', 'testTarget', 'unavailable'].includes(
                      file.reason ?? '',
                    ) ||
                    !(
                      (view.priceIssues?.some(
                        (item) =>
                          item.fileId === file.fileId &&
                          item.version === file.version,
                      ) ??
                        false) ||
                      (file.reason === 'pricing' &&
                        view.priceReviews?.some(
                          (item) =>
                            item.fileId === file.fileId &&
                            item.version === file.version,
                        ))
                    ),
                )
                .map((file) => {
                  const reason = file.reason as
                    keyof typeof beleg.issues | undefined;
                  return (
                    <div key={JSON.stringify([file.fileId, file.version])}>
                      <p className='break-all'>
                        {file.name} · {labels.version} {file.version}
                      </p>
                      <p>
                        {(reason && Object.hasOwn(beleg.issues, reason)
                          ? beleg.issues[reason]
                          : undefined) ??
                          (file.reason === 'pricing' ||
                          file.reason === 'assignment' ||
                          file.reason === 'deviation'
                            ? labels[file.reason]
                            : file.reason
                              ? labels.other
                              : file.pages?.length
                                ? labels.unreadable
                                : labels.unknown)}
                        {!file.location && file.pages?.length
                          ? ' · ' + labels.page + ' ' + file.pages.join(', ')
                          : ''}
                      </p>
                      {file.location && (
                        <p className='text-muted-foreground'>
                          {beleg.position} {file.location.position} ·{' '}
                          {file.location.pagination === 'sections'
                            ? beleg.section
                            : labels.page}{' '}
                          {file.location.page} · {labels.line}{' '}
                          {file.location.line} · {labels.column}{' '}
                          {file.location.column}
                        </p>
                      )}
                      {!['testTarget', 'unavailable'].includes(
                        file.reason ?? '',
                      ) && <p>{beleg.correction}</p>}
                    </div>
                  );
                })}
              {view.archive
                ?.filter((file) => file.reviewReceipt)
                .map((file) => (
                  <section
                    key={file.reviewReceipt}
                    className='space-y-1 rounded-md border p-3'
                  >
                    <h3 className='font-medium'>{beleg.targetReadback}</h3>
                    <p className='break-all'>
                      {file.name} · {labels.version} {file.version} ·{' '}
                      {file.folder}
                    </p>
                    <p className='break-all'>
                      {beleg.receipt} {file.reviewReceipt}
                    </p>
                    {file.digest && (
                      <>
                        <p className='break-all'>
                          {beleg.checksum} {file.digest}
                        </p>
                        <Button
                          type='button'
                          variant='outline'
                          onClick={(event) =>
                            void downloadOriginal(file, event.currentTarget)
                          }
                        >
                          {beleg.downloadOriginal}
                        </Button>
                      </>
                    )}
                  </section>
                ))}
              {!busy &&
                view.priceIssues
                  ?.filter((item) => !item.lineId)
                  .map((item) => (
                    <BelegPriceIssue
                      key={JSON.stringify(item)}
                      item={item}
                      language={language}
                    />
                  ))}
              {view.facts.map((f) => (
                <p key={[f.lineId, f.documentId, f.location].join('.')}>
                  {f.lineId} · {f.kind} · {f.quantity} {f.unit} · {f.documentId}{' '}
                  · {f.version} · {f.location}
                </p>
              ))}
              {view.invitations.map((i) => (
                <p key={i.externalId}>
                  {new Date(i.at).toLocaleString('de-DE')} · {i.role} ·{' '}
                  {i.visited ? 'Besuch bestätigt' : 'Termin'}
                </p>
              ))}
              {view.labels.map((l) => (
                <p key={l.messageId}>
                  {l.messageId} · {l.labelId}
                  {l.inbox ? ' · Posteingang' : ''}
                </p>
              ))}
              {view.savedWork?.map((item) => (
                <Button
                  type='button'
                  variant='outline'
                  key={item.operation + item.targetId}
                  onClick={(event) => {
                    lastHit.current = event.currentTarget;
                    void run('origin', item.messageId);
                  }}
                >
                  {item.operation === 'task'
                    ? 'Aufgabe'
                    : item.operation === 'note'
                      ? 'Vermerk'
                      : 'Termin'}{' '}
                  ·{' '}
                  {item.status === 'released'
                    ? 'freigegeben'
                    : item.status === 'confirmed'
                      ? 'bestätigt'
                      : item.status === 'tentative'
                        ? 'vorläufig'
                        : 'gespeichert'}{' '}
                  · Original {item.messageId}
                </Button>
              ))}
              <CaseProgress value={view.caseView} />
              {!review &&
                view.caseView.choices.map((c) => (
                  <Button
                    variant='ghost'
                    data-office-action=''
                    type='button'
                    key={c.token}
                    onClick={() => void run('case', c.token)}
                  >
                    {names[c.kind]} · {c.detail} · {c.id} · Stand {c.revision}{' '}
                    bestätigen
                  </Button>
                ))}
              {!review && view.choices.some((c) => c.operation === 'task') && (
                <div>
                  <label>
                    Priorität per Text oder Diktat
                    <Input
                      value={instruction}
                      placeholder='Aufgabe 2 hoch'
                      onChange={(e) => setInstruction(e.target.value)}
                    />
                  </label>
                  <Button
                    type='button'
                    variant='outline'
                    onClick={() => {
                      const match = instruction
                        .trim()
                        .match(
                          /^(?:aufgabe )?(\d+)\.? (?:hoch|priorisieren)$/iu,
                        );
                      const task =
                        match &&
                        view.choices.filter((c) => c.operation === 'task')[
                          Number(match[1]) - 1
                        ];
                      if (!task) {
                        setError('Aufgabennummer und Priorität prüfen.');
                        return;
                      }
                      setError('');
                      setPriority(task.id);
                    }}
                  >
                    Priorität übermitteln
                  </Button>
                  {priority && (
                    <Button
                      type='button'
                      variant='outline'
                      onClick={() => setPriority('')}
                    >
                      Priorität zurücksetzen
                    </Button>
                  )}
                </div>
              )}
              {!review && version.definition.goals?.includes('O4') && (
                <ForwardSelection
                  profileId={profileId}
                  choices={view.choices}
                  select={(ids) => {
                    setPriority('');
                    setSelection(ids);
                  }}
                />
              )}
              {view.choices
                .filter((c) => !review || selection.includes(c.id))
                .map((c) => (
                  <label
                    key={c.id}
                    className='flex min-w-0 items-start gap-2 py-2'
                  >
                    <Checkbox
                      disabled={!!review}
                      checked={selection.includes(c.id)}
                      onCheckedChange={(checkedNow) =>
                        setSelection(
                          checkedNow
                            ? [...selection, c.id]
                            : selection.filter((x) => x !== c.id),
                        )
                      }
                    />
                    <span className='min-w-0 [overflow-wrap:anywhere]'>
                      {c.detail.positionReview
                        ? beleg.target
                        : names[c.operation]}{' '}
                      ·{' '}
                      {describe(
                        Object.fromEntries(
                          Object.entries(c.detail).filter(
                            ([key]) => key !== 'positionReview',
                          ),
                        ),
                      )}
                      {priority === c.id && ' · Priorität hoch'}
                    </span>
                  </label>
                ))}
              {!review && (
                <Button
                  variant='ghost'
                  data-office-action=''
                  type='button'
                  disabled={
                    !selection.length ||
                    Boolean(
                      view.clarifyDates &&
                      view.choices.some(
                        (c) =>
                          selection.includes(c.id) &&
                          c.operation === 'field' &&
                          answers[c.target] !==
                            (c.detail.target as { value: string }).value,
                      ),
                    )
                  }
                  onClick={() => void run('propose')}
                >
                  Auswahl vorlegen
                </Button>
              )}
            </div>
          )}
          {review?.status === 'proposed' && review.pendingChoices && (
            <p role='status'>{labels.recovered}</p>
          )}
          {review?.status === 'proposed' && (
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              onClick={() => void run('confirm')}
            >
              Persönlich bestätigen
            </Button>
          )}
          {review?.status === 'confirmed' && (
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              onClick={() => void run('execute')}
            >
              {error ? beleg.recheck : 'Auswahl übernehmen'}
            </Button>
          )}
          {review && ['proposed', 'confirmed'].includes(review.status) && (
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              onClick={() => void run('cancel')}
            >
              Abbrechen
            </Button>
          )}
          {review?.status === 'completed' && (
            <p role='status'>
              {review.receipts.length}{' '}
              {review.receipts.length === 1 ? 'Wirkung' : 'Wirkungen'} belegt
            </p>
          )}
          {review?.status === 'staged' && (
            <p role='status'>
              Zwischenstand gespeichert. Verfügbare Ziele unter „Quellen prüfen“
              öffnen.
            </p>
          )}
          {review?.status === 'unchanged' && (
            <p role='status'>Zwischenstand unverändert.</p>
          )}
          {review?.status === 'cancelled' && <p role='status'>Abgebrochen</p>}
        </fieldset>
      </CollapsibleContent>
    </Disclosure>
  );
}
