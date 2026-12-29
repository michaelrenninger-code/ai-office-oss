import { ReadingDisclosure } from './office-reading-disclosure.js';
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
import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Textarea } from '../../components/ui/textarea.js';
import {
  useCrmApi,
  useCrmText,
  useLiveSessionUserId,
  useEvidenceQuery,
  useRefresh,
} from '../../components/crm/api.js';
import {
  editableNextField,
  nextFieldType,
  type WorkingCopy,
} from '../../../server/providers/crm/next-fields.js';

type RecordData = {
  id: string;
  sheet: string;
  headers: string[];
  values: unknown[];
  work: WorkingCopy;
};
export function NextEditor({ row }: { row: RecordData }) {
  const api = useCrmApi(),
    refresh = useRefresh();
  const reader = useLiveSessionUserId();
  const { text } = useCrmText();
  const scope = JSON.stringify([reader, 'next.edit', row.id]);
  const submission = useSubmission({ scope: reader ? scope : undefined });
  const revisionKey = scope + '.revision';
  const uncertain = submission.pending && !submission.submitting;
  const [draft, setDraft] = useState<WorkingCopy>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [history, setHistory] = useState(false),
    [search, setSearch] = useState('');
  const editButton = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLTextAreaElement>(null);
  const returnToEdit = useRef(false);
  const editing = Boolean(draft);
  useLayoutEffect(() => {
    if (editing) note.current?.focus();
    else if (returnToEdit.current) {
      returnToEdit.current = false;
      editButton.current?.focus();
    }
  }, [editing]);
  const versions = useEvidenceQuery<WorkingCopy[]>(
    'workspace/next/history?id=' + row.id,
    history,
  );
  const work = draft ?? row.work;
  const original = (i: number) => cellText(row.values[i] ?? '');
  function update(i: number, text: string) {
    const changes = { ...work.changes };
    if (text === original(i)) delete changes[i];
    else changes[i] = text;
    setDraft({ ...work, changes });
  }
  async function save() {
    if (
      !reader ||
      !draft ||
      busy ||
      (!uncertain && draft.revision !== row.work.revision)
    )
      return;
    setBusy(true);
    setError('');
    try {
      // A committed response may be lost before a reload. Only the base
      // revision is needed to reconstruct the request from version history.
      let revision = draft.revision;
      try {
        if (uncertain) {
          const base = sessionStorage.getItem(revisionKey);
          if (base !== null) revision = Number(base);
        } else {
          sessionStorage.setItem(revisionKey, String(revision));
        }
      } catch {
        // The mounted draft still holds its revision without browser storage.
      }
      const saved = await submission.run(
        {
          id: row.id,
          revision,
          changes: draft.changes,
          note: draft.note,
        },
        (key, signal, snapshot) =>
          api<{ data: WorkingCopy }>(
            'workspace/next/edit',
            'POST',
            snapshot,
            key,
            signal,
          ),
      );
      if (!saved) return;
      try {
        sessionStorage.removeItem(revisionKey);
      } catch {
        // A stale locator is ignored unless the controller is pending.
      }
      returnToEdit.current = true;
      setDraft(undefined);
      setSearch('');
      setHistory(false);
      await refresh();
    } catch {
      setError(
        'Speichern nicht bestätigt. Bitte Eingaben und aktuellen Versionsstand prüfen. Die Eingaben bleiben im Formular.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className='next-edit'>
      <div className='next-actions' data-office-region='actions'>
        {!draft && (
          <Button
            ref={editButton}
            type='button'
            className='min-h-11'
            size='sm'
            onClick={() => setDraft(row.work)}
          >
            Bearbeiten
          </Button>
        )}
        <small>
          {row.work.revision
            ? 'Bearbeitet am ' +
              new Date(row.work.changedAt).toLocaleString('de-DE')
            : 'Originalstand'}
        </small>
      </div>
      {uncertain && <p role='alert'>{text('nextSaveUnknown')}</p>}
      {row.work.revision > 0 && (
        <ReadingDisclosure
          data-office-cluster='info'
          label={'Verlauf · ' + row.work.revision}
          open={history}
          onOpenChange={setHistory}
        >
          {versions.isError ? (
            <p role='alert'>Verlauf nicht verfügbar.</p>
          ) : versions.isPending || !versions.data ? (
            <p role='status'>Verlauf wird geladen …</p>
          ) : (
            versions.data.map((version) => (
              <ReadingDisclosure
                key={version.revision}
                data-office-cluster='info'
                label={
                  'Version ' +
                  version.revision +
                  ' · ' +
                  new Date(version.changedAt).toLocaleString('de-DE')
                }
              >
                <p className='whitespace-pre-wrap'>{version.note}</p>
                <dl>
                  {Object.entries(version.changes).map(([field, value]) => (
                    <div key={field}>
                      <dt>{row.headers[Number(field)]}</dt>
                      <dd>{value || 'Entfernt'}</dd>
                    </div>
                  ))}
                </dl>
                {!draft && (
                  <Button
                    type='button'
                    variant='outline'
                    className='min-h-11 max-w-full justify-self-start whitespace-normal'
                    onClick={() => {
                      setSearch('');
                      setDraft({ ...version, revision: row.work.revision });
                      setHistory(false);
                    }}
                  >
                    Als Arbeitsfassung öffnen
                  </Button>
                )}
              </ReadingDisclosure>
            ))
          )}
        </ReadingDisclosure>
      )}
      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <p>
            Änderungen bleiben in AI OFFICE. Stammdaten werden über die
            verknüpfte CRM-Akte gepflegt. Es erfolgt kein Versand.
          </p>
          <label>
            Arbeitsnotiz
            <Textarea
              ref={note}
              disabled={busy}
              maxLength={8000}
              value={work.note}
              onChange={(e) => setDraft({ ...work, note: e.target.value })}
            />
          </label>
          <Input
            type='search'
            className='min-h-11'
            aria-label='Feld suchen'
            placeholder='Feld suchen'
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <fieldset disabled={busy}>
            {row.headers.map((header, i) => {
              if (
                !editableNextField(row.sheet, header, i) ||
                !header.toLowerCase().includes(search.toLowerCase())
              )
                return null;
              const value = work.changes[i] ?? original(i),
                type = nextFieldType(header, row.values[i]);
              return (
                <div key={fieldKey(row.headers, i)} className='next-field'>
                  {type === 'boolean' ? (
                    <OfficeSelect
                      label={header}
                      placeholder='Offen'
                      value={value}
                      options={[
                        { id: 'true', name: 'Ja' },
                        { id: 'false', name: 'Nein' },
                      ]}
                      onChange={(next) => update(i, next)}
                    />
                  ) : (
                    <label>
                      {header}
                      {type === 'text' ? (
                        <Textarea
                          rows={2}
                          maxLength={80000}
                          value={value}
                          onChange={(e) => update(i, e.target.value)}
                        />
                      ) : (
                        <Input
                          type={type === 'date' ? 'date' : 'text'}
                          inputMode={type === 'number' ? 'decimal' : undefined}
                          value={value}
                          onChange={(e) => update(i, e.target.value)}
                        />
                      )}
                    </label>
                  )}
                  {work.changes[i] !== undefined && (
                    <Button
                      size='sm'
                      variant='link'
                      type='button'
                      onClick={() => update(i, original(i))}
                    >
                      Original übernehmen
                    </Button>
                  )}
                </div>
              );
            })}
          </fieldset>
          {error && !uncertain && <p role='alert'>{error}</p>}
          {draft.revision !== row.work.revision && (
            <p role='alert'>
              Inzwischen wurde eine neuere Fassung gespeichert. Bitte zuerst die
              Versionen vergleichen.
            </p>
          )}
          <div className='next-actions next-save' data-office-region='actions'>
            <Button
              type='submit'
              disabled={
                !reader ||
                busy ||
                (!uncertain && draft.revision !== row.work.revision)
              }
            >
              {busy
                ? 'Speichert …'
                : uncertain
                  ? text('globalSearch.retry')
                  : 'Speichern'}
            </Button>
            <Button
              type='button'
              variant='outline'
              disabled={busy}
              onClick={() => {
                returnToEdit.current = true;
                setDraft(undefined);
                setSearch('');
                setError('');
              }}
            >
              Abbrechen
            </Button>
            {row.work.revision > 0 && (
              <Button
                type='button'
                variant='link'
                disabled={busy}
                onClick={() => setDraft({ ...work, changes: {}, note: '' })}
              >
                Original laden
              </Button>
            )}
          </div>
        </form>
      ) : (
        <>
          {work.note && <p className='next-person'>{work.note}</p>}
          <dl>
            {row.headers.map((header, i) => {
              const change = work.changes[i],
                v = change ?? original(i);
              return !v && change === undefined ? null : (
                <div key={fieldKey(row.headers, i)}>
                  <dt>{header || 'Spalte ' + (i + 1)}</dt>
                  <dd>
                    {v || 'Entfernt'}
                    {change !== undefined && (
                      <ReadingDisclosure
                        data-office-cluster='info'
                        label='Originalwert'
                      >
                        <p className='whitespace-pre-wrap'>
                          {original(i) || 'Leer'}
                        </p>
                      </ReadingDisclosure>
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        </>
      )}
    </div>
  );
}
