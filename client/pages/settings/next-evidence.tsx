import { useImportLifetime } from './use-import-lifetime.js';
import { ReadingDisclosure } from './office-reading-disclosure.js';
import { ArrowLeft } from 'lucide-react';
import { OfficeSelect } from '#components/office/OfficeSelect';
function cellText(v: unknown) {
  return typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'boolean'
      ? String(v)
      : v == null
        ? ''
        : JSON.stringify(v);
}
function fieldKey(headers: string[], column: number) {
  return (headers[column] || 'field') + '-' + column;
}
import { useSubmission } from '@nocobase/app-client';
import { useDirectory } from '#components/crm/directory-data';
import { ContactReach, CompanyInfo } from '#components/crm/demometal-directory';
import { WorkspaceChoice } from './workspace-choice.js';
import { NextEditor } from './next-editor.js';
import type { WorkingCopy } from '../../../server/providers/crm/next-fields.js';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import {
  useCrmText,
  useCrmApi,
  useEvidenceQuery,
  useLiveSessionUserId,
} from '../../components/crm/api.js';
import './next-evidence.css';
type Evidence = {
  archiveKey?: string;
  archiveName?: string;
  domain: string;
  work: WorkingCopy;
  id: string;
  sheet: string;
  sourceKey: string;
  headers: string[];
  values: unknown[];
  line: number;
  stamp: string;
  companyId: string;
  contactId: string;
  nativeId: string;
  otherCompanyId: string;
  otherContactId: string;
  mailKey: string;
  taskKey: string;
  caseKey: string;
  trackingKey: string;
  eventKey: string;
};
type Receipt = {
  token: string;
  inserted: number;
  updates: number;
  creates: number;
  archived: number;
  unresolved: number;
  committed: boolean;
  before: { free: number };
  after: { free: number };
};
const names =
  'FIRMEN|KONTAKTE|VORGÄNGE|ENTWÜRFE|EINZELPRÜFUNG|PRÜFHINWEISE|WETTBEWERB|ALTQUELLEN|RECHERCHEPLAN|AKQUISE_NACHWEISE|BAUTEILE|CLUSTER|PRÜFSTAND|KORRESPONDENZ|MAILJOURNAL 2027|VERSANDTRACKING 2027|DIALOG|THEMEN|WEGE|KONTAKTWECHSEL|DEMOMETAL TEAM|ANFRAGEN|DOKUMENTE|BELEGE|CHANCEN|POSITIONEN|ANGEBOTE|ABRECHNUNG|EREIGNISSE|ABGLEICH|AUFGABEN|NEXT Verlauf|NEXT Personen|NEXT Hinweise|NEXT Termine|NEXT Quellen'.split(
    '|',
  );
const referenceNames = [
  'VERTRIEB ↗',
  'POTENZIAL',
  'README',
  'BRANCHEN',
  'FORMATBELEGE',
  'DATENVERTRAG',
  'VERTRIEB',
  'EINGANG',
  'ÜBERBLICK',
  'MEIN TAG',
  'COCKPIT',
  'FIRMENBLICK',
  'ANALYSE',
  'KUNDEN',
  'ASSISTENT',
  'TEXTPRÜFUNG',
  'LEITFADEN',
  'VERBINDUNG',
  'KLASSEN',
  'GRÜNDE',
  'ZUORDNUNG',
  'AUSWAHL',
  'BRIEFING',
  'NEXT Codes',
  'NEXT Prüfplan',
  'Quellregister',
];
export function PrivateImport() {
  const reader = useLiveSessionUserId();
  return reader ? <ReaderImport key={reader} reader={reader} /> : null;
}

function ReaderImport({ reader }: { reader: string }) {
  const api = useCrmApi();
  const { text } = useCrmText();
  const scope = JSON.stringify([reader, 'next.import']);
  const lifetime = useImportLifetime(scope);
  const submission = useSubmission({ scope });
  const uncertain = submission.pending && !submission.submitting;
  const storageKey = scope + '.confirmation';
  const lock = useRef(false);
  const [file, setFile] = useState<File>(),
    [receipt, setReceipt] = useState<Receipt>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  async function send(f: File, commit = false) {
    const signal = lifetime.current;
    if (!signal || signal.aborted || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      const input = {
        domain: f.name.replace(/\.json$/, ''),
        raw: await f.text(),
      };
      if (signal.aborted) return;
      const path = 'workspace/next/import';
      if (!commit) {
        const response = await api<{ data: Receipt }>(
          path,
          'POST',
          input,
          undefined,
          signal,
        );
        setReceipt(response.data);
        return;
      }
      const confirmation = receipt?.token ?? sessionStorage.getItem(storageKey);
      if (!confirmation) throw new Error('Missing preview');
      if (!uncertain) sessionStorage.setItem(storageKey, confirmation);
      const result = await submission.run(
        { ...input, confirmation },
        (key, signal, snapshot) =>
          api<{ data: Receipt }>(path, 'POST', snapshot, key, signal),
      );
      if (!result) return;
      setReceipt(result.data);
      sessionStorage.removeItem(storageKey);
    } catch {
      setError(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <ReadingDisclosure
      data-office-cluster='info'
      label='Geprüften Datenbereich übernehmen'
      keepMounted
    >
      <p>Nur unveränderte V15-Dateien. Die Vorschau schreibt keine Daten.</p>
      <Input
        type='file'
        accept='.json'
        disabled={busy}
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          setFile(f);
          setReceipt(undefined);
          setError(false);
          if (f && !submission.pending) void send(f);
          e.currentTarget.value = '';
        }}
      />
      <div aria-live='polite'>
        {busy ? (
          'Prüfung läuft …'
        ) : uncertain ? (
          <>
            <p role='alert'>
              {text(error ? 'importOriginal' : 'importUnknown')}
            </p>
            {file && (
              <Button onClick={() => void send(file, true)}>
                {text('importRetry')}
              </Button>
            )}
          </>
        ) : error ? (
          'Import nicht bestätigt. Quellenstand, Zuordnung und Speicher prüfen.'
        ) : (
          receipt &&
          file && (
            <>
              <strong>
                {receipt.committed ? 'Übernahme geprüft' : 'Vorschau'} ·{' '}
                {file.name}
              </strong>
              <p>
                {receipt.inserted} Belege · {receipt.updates}{' '}
                Stammdatenänderungen · {receipt.creates} neue CRM-Einträge
              </p>
              <p>
                {receipt.archived} historisch zugeordnet · {receipt.unresolved}{' '}
                ungeklärte Zuordnungen · frei{' '}
                {Math.floor(receipt.before.free / 1048576)} →{' '}
                {Math.floor(receipt.after.free / 1048576)} MiB
              </p>
              {!receipt.committed && (
                <Button onClick={() => void send(file, true)}>
                  Diesen Bereich übernehmen
                </Button>
              )}
            </>
          )
        )}
      </div>
    </ReadingDisclosure>
  );
}
export function NextEvidence(props: Parameters<typeof EvidenceView>[0]) {
  const user = useLiveSessionUserId();
  return user ? (
    <EvidenceView
      key={JSON.stringify([user, props.field, props.value])}
      {...props}
    />
  ) : null;
}
function EvidenceView({
  field,
  value,
  archive = false,
  showImport = false,
}: {
  field: string;
  value: string;
  archive?: boolean;
  showImport?: boolean;
}) {
  const directory = useDirectory().data;
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const surface = useRef<HTMLElement>(null);
  const [filter, setFilter] = useState({ field, value, page: 0 });
  const [key, setKey] = useState('');
  const [trail, setTrail] = useState<
    { filter: typeof filter; row: string; action: string }[]
  >([]);
  const [resume, setResume] = useState<{ row: string; action: string }>();
  const restore = useRef(false);
  const select = (
    nextField: string,
    nextValue: string,
    opener?: { row: string; action: string },
  ) => {
    if (
      filter.field === nextField &&
      filter.value === nextValue &&
      filter.page === 0
    )
      return;
    if (opener) {
      setTrail((previous) => [...previous.slice(-7), { filter, ...opener }]);
      restore.current = true;
    } else setTrail([]);
    setResume(undefined);
    setFilter({ field: nextField, value: nextValue, page: 0 });
  };
  function back() {
    const previous = trail.at(-1);
    setTrail((steps) => steps.slice(0, -1));
    setResume(previous);
    restore.current = true;
    setFilter(previous?.filter ?? { field, value, page: 0 });
  }
  function changePage(page: number) {
    setResume(undefined);
    restore.current = true;
    setFilter({ ...filter, page });
  }
  const contact = useEvidenceQuery<{ rows: Evidence[] }>(
    'workspace/next?field=contactId&profile=1&value=' +
      encodeURIComponent(value),
    field === 'contactId',
  );
  const q = useEvidenceQuery<{
    rows: Evidence[];
    more: boolean;
    archive?: { key: string; name: string; count: number }[];
  }>(
    'workspace/next?' +
      new URLSearchParams({
        field: filter.field,
        value: filter.value,
        offset: String(filter.page * 25),
      }).toString(),
  );
  useLayoutEffect(() => {
    if (!restore.current || (!q.data && !q.isError)) return;
    restore.current = false;
    const opener =
      resume &&
      Array.from(
        surface.current?.querySelectorAll<HTMLButtonElement>(
          '[data-evidence-action]',
        ) ?? [],
      ).find(
        (button) =>
          button.dataset.evidenceRow === resume.row &&
          button.dataset.evidenceAction === resume.action,
      );
    (opener || heading.current)?.focus();
  }, [q.data, q.isError, resume]);
  if (
    !archive &&
    !q.data?.rows.length &&
    !contact.data?.rows.length &&
    filter.field === field
  )
    return null;
  return (
    <section ref={surface} className='next-record' aria-labelledby={titleId}>
      <div className='next-heading'>
        <h3
          ref={heading}
          id={titleId}
          tabIndex={-1}
          className='min-w-0 font-semibold wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring'
        >
          {filter.field === 'sheet' ? filter.value : 'DEMOMETAL'}
        </h3>
        <span>Versand gesperrt</span>
      </div>
      {contact.data?.rows.map((r) => (
        <div key={r.id} className='next-person'>
          <strong>
            {String(
              (r.work.changes[8] ?? r.values[8]) || 'Keine Originaladresse',
            )}
          </strong>
          {!!(r.work.changes[9] ?? r.values[9]) && (
            <p>Kandidat · {String(r.work.changes[9] ?? r.values[9])}</p>
          )}
          <p>{String(r.work.changes[10] ?? r.values[10])}</p>
          <p>
            {String(r.work.changes[13] ?? r.values[13])} ·{' '}
            {cellText(r.values[30] || '')}
          </p>
        </div>
      ))}
      {archive && (
        <>
          {showImport && q.data && <PrivateImport />}
          <div className='next-actions'>
            <WorkspaceChoice
              label='Register'
              value={filter.field === 'sheet' ? filter.value : ''}
              change={(v) => select('sheet', v)}
              options={[...names, ...referenceNames].map(
                (n) => [n, n] as const,
              )}
            />
            <Button
              type='button'
              variant='outline'
              onClick={() => select('archiveKey', 'all')}
            >
              Historische Firmen
            </Button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (key.trim())
                  select(
                    'sourceKey',
                    /^f-\d+$/i.test(key.trim())
                      ? key.trim().toUpperCase()
                      : key.trim(),
                  );
              }}
            >
              <Input
                aria-label='Quell-ID'
                placeholder='Quell-ID'
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
              <Button type='submit' variant='outline'>
                Suchen
              </Button>
            </form>
          </div>
        </>
      )}
      {(trail.length > 0 ||
        filter.field !== field ||
        filter.value !== value) && (
        <Button
          type='button'
          className='min-h-11 max-w-full whitespace-normal'
          variant='outline'
          onClick={back}
        >
          <ArrowLeft aria-hidden='true' />
          {trail.length ? 'Zurück' : 'Zurück · ' + value}
        </Button>
      )}
      {q.data?.archive && (
        <div className='next-person'>
          <strong>Historische Firmen · {q.data.archive.length}</strong>
          <p>
            Nur als Quelle belegt. Keine bestätigte Nachfolge im aktiven CRM.
            Keine Ansprache.
          </p>
          <div className='next-actions'>
            <OfficeSelect
              label='Firma und Belege'
              placeholder='Firma auswählen'
              value={filter.value}
              clearable={false}
              options={[
                { id: 'all', name: 'Firma auswählen' },
                ...q.data.archive.map((g) => ({
                  id: g.key,
                  name: g.name + ' · ' + g.key + ' (' + g.count + ')',
                })),
              ]}
              onChange={(next) => select('archiveKey', next)}
            />
          </div>
          {filter.value === 'all' && (
            <div className='next-archive-grid'>
              {q.data.archive.map((g) => (
                <Button
                  variant='ghost'
                  data-office-action=''
                  type='button'
                  key={g.key}
                  data-evidence-row={g.key}
                  data-evidence-action='company'
                  onClick={() =>
                    select('archiveKey', g.key, {
                      row: g.key,
                      action: 'company',
                    })
                  }
                >
                  <strong>{g.name}</strong>
                  <small>
                    {g.key} · {g.count} {g.count === 1 ? 'Beleg' : 'Belege'}
                  </small>
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
      {q.isPending ? (
        <p role='status'>Belege werden geladen …</p>
      ) : q.isError || !q.data ? (
        <p role='alert'>Fachregister nicht verfügbar.</p>
      ) : q.data.archive && filter.value === 'all' ? null : !q.data.rows
          .length ? (
        <p role='status'>Keine Belege für diese Auswahl.</p>
      ) : (
        q.data.rows.map((r) => {
          const labelIndex =
            (
              {
                FIRMEN: 1,
                KONTAKTE: 3,
                AUFGABEN: 4,
                KORRESPONDENZ: 5,
                'MAILJOURNAL 2027': 18,
                VORGÄNGE: 5,
                BAUTEILE: 4,
                ENTWÜRFE: 6,
              } as Record<string, number>
            )[r.sheet] ?? -1;
          const label = String(
            r.domain === 'reference'
              ? cellText(r.values.find(Boolean) ?? '').slice(0, 100)
              : (r.work.changes[labelIndex] ?? r.values[labelIndex] ?? ''),
          );
          return (
            <article key={r.id}>
              {r.archiveKey && (
                <Button
                  variant='outline'
                  size='sm'
                  data-evidence-row={r.id}
                  data-evidence-action='archive'
                  onClick={() => {
                    if (r.archiveKey)
                      select('archiveKey', r.archiveKey, {
                        row: r.id,
                        action: 'archive',
                      });
                  }}
                >
                  Firmenarchiv · {r.archiveKey}
                </Button>
              )}
              <ReadingDisclosure
                data-office-cluster='info'
                initiallyOpen={resume?.row === r.id}
                keepMounted
                label={
                  <span className='grid min-w-0 gap-1'>
                    <span className='demometal-preview'>{label || r.sheet}</span>
                    <small>
                      {r.sheet} · {r.sourceKey}
                      {r.work.revision > 0 && ' · Version ' + r.work.revision}
                    </small>
                  </span>
                }
              >
                <small>
                  Zeile {r.line} · Stand {r.stamp.slice(0, 10)}
                </small>
                <nav
                  className='next-actions'
                  data-office-region='actions'
                  aria-label='Verknüpfte Belege und Originale'
                >
                  {[r.companyId, r.otherCompanyId].map(
                    (id, i) =>
                      id && (
                        <Link
                          key={i ? 'otherCompany' : 'company'}
                          to={'/companies/' + id}
                        >
                          {i ? 'Zweite Firma' : 'Firma'}
                        </Link>
                      ),
                  )}
                  {[r.contactId, r.otherContactId].map(
                    (id, i) =>
                      id && (
                        <Link
                          key={i ? 'otherContact' : 'contact'}
                          to={'/contacts/' + id}
                        >
                          {directory?.contacts[id]?.name ||
                            (i ? 'Nachfolge' : 'Kontakt')}
                        </Link>
                      ),
                  )}
                  {r.nativeId && (
                    <Link
                      to={
                        (r.sheet === 'AUFGABEN'
                          ? '/tasks/'
                          : '/opportunities/') + r.nativeId
                      }
                    >
                      Im CRM öffnen
                    </Link>
                  )}
                  {Object.entries({
                    taskKey: 'Aufgabenbelege',
                    caseKey: 'Vorgang',
                    trackingKey: 'Tracking',
                    eventKey: 'Verlauf',
                    mailKey: 'Mailbelege',
                  }).map(([k, v]) => {
                    const id = cellText(r[k as keyof Evidence] || '');
                    return (
                      id && (
                        <Button
                          key={k}
                          size='sm'
                          variant='outline'
                          data-evidence-row={r.id}
                          data-evidence-action={k}
                          onClick={() =>
                            select(k, id, { row: r.id, action: k })
                          }
                        >
                          {v}
                        </Button>
                      )
                    );
                  })}
                </nav>
                {archive && (
                  <div className='desk-linked'>
                    {r.companyId && (
                      <CompanyInfo
                        company={directory?.companies[r.companyId]}
                        compact
                      />
                    )}
                    {r.contactId && (
                      <ContactReach
                        person={directory?.contacts[r.contactId]}
                        phone
                      />
                    )}
                  </div>
                )}
                {r.domain === 'reference' ? (
                  <>
                    {r.sheet === 'Quellregister' &&
                      cellText(r.values[2]).startsWith(
                        'https://example.invalid/private-resource-removed',
                      ) && (
                        <a
                          target='_blank'
                          rel='noopener noreferrer'
                          href={cellText(r.values[2])}
                        >
                          Originalregister in Google Sheets öffnen
                        </a>
                      )}
                    <dl>
                      {r.values.map(
                        (v, i) =>
                          v != null &&
                          v !== '' && (
                            <div key={fieldKey(r.headers, i)}>
                              <dt>{r.headers[i]}</dt>
                              <dd>{cellText(v)}</dd>
                            </div>
                          ),
                      )}
                    </dl>
                  </>
                ) : (
                  <NextEditor row={r} />
                )}
              </ReadingDisclosure>
            </article>
          );
        })
      )}
      <div className='next-actions' data-office-region='actions'>
        {filter.page > 0 && (
          <Button variant='outline' onClick={() => changePage(filter.page - 1)}>
            Zurück
          </Button>
        )}
        {q.data?.more && (
          <Button variant='outline' onClick={() => changePage(filter.page + 1)}>
            Weitere 25
          </Button>
        )}
      </div>
    </section>
  );
}
