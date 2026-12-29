import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Input } from '#components/ui/input';
import { Button } from '#components/ui/button';
import { useCallback, useRef, useState } from 'react';
import { CompanyArchiveReader } from '../../components/crm/company-document-archive.js';
import { useCrmApi } from '../../components/crm/api.js';
import type { Version } from './office-draft.js';
import { useTrialAccess } from './office-trial-access.js';

interface Result {
  status: string;
  reason: string;
  ticket?: string;
  folder?: string;
  items?: { position: string; sku: string; quantity: number; cents?: number }[];
}
export function DocumentProbe({ version: v }: { version: Version }) {
  return (
    <ScopedDocumentProbe
      key={JSON.stringify([v.definition.profileId, v.flowId, v.revision])}
      version={v}
    />
  );
}

function ScopedDocumentProbe({ version: v }: { version: Version }) {
  const api = useCrmApi();
  const [open, setOpen] = useState(false);
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>(
    [],
  );
  const [companyId, setCompanyId] = useState('');
  const [archive, setArchive] = useState(false);
  const [subject, setSubject] = useState('');
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>();
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const archiveButton = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const focusArchive = useCallback(() => {
    if (archiveButton.current && !archiveButton.current.disabled)
      archiveButton.current.focus();
    else trigger.current?.focus();
  }, []);
  const clear = useCallback(() => {
    if (panel.current?.contains(document.activeElement))
      trigger.current?.focus();
    setOpen(false);
    setArchive(false);
    setCompanies([]);
    setCompanyId('');
    setSubject('');
    setFile(undefined);
    if (fileInput.current) fileInput.current.value = '';
    setResult(undefined);
    setBusy(false);
  }, []);
  const generation = useTrialAccess(v.definition.profileId, clear);
  async function load() {
    const active = generation.current;
    setBusy(true);
    try {
      const { data } = await api<{ data: typeof companies }>(
        'companies?pageSize=100',
      );
      if (active === generation.current) setCompanies(data);
    } catch {
      if (active === generation.current)
        setResult({ status: 'error', reason: 'Firmen nicht verfügbar.' });
    } finally {
      if (active === generation.current) setBusy(false);
    }
  }
  async function run() {
    if (!file) return;
    const active = generation.current;
    setBusy(true);
    try {
      if (file.size > 512000 || !file.size) {
        setResult({ status: 'error', reason: 'Text-PDF bis 500 KB wählen.' });
        return;
      }
      const pdf = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve(
            (typeof reader.result === 'string' ? reader.result : '').split(
              ',',
            )[1],
          );
        reader.onerror = () => reject(Error('Read failed'));
        reader.readAsDataURL(file);
      });
      if (active !== generation.current) return;
      const { data } = await api<{ data: Result }>(
        'systemSettings/officeFlows/document',
        'POST',
        {
          flowId: v.flowId,
          profileId: v.definition.profileId,
          revision: v.revision,
          companyId,
          subject,
          pdf,
          confirm: result?.ticket,
        },
      );
      if (active !== generation.current) return;
      setResult(data);
      if (data.status === 'saved') setArchive(false);
    } catch {
      if (active === generation.current)
        setResult({
          status: 'error',
          reason: 'Übernahme nicht bestätigt. Version und Archiv prüfen.',
        });
    } finally {
      if (active === generation.current) setBusy(false);
    }
  }
  const category =
    v.definition.kind === 'automation' ? 'Rechnung' : 'Bestellung';
  return (
    <Disclosure
      data-document=''
      open={open}
      onOpenChange={(expandedNow) => {
        setOpen(expandedNow);
        if (expandedNow && !companies.length && !busy) void load();
        if (!expandedNow) setArchive(false);
      }}
    >
      <CollapsibleTrigger ref={trigger}>
        PDF-Anhang prüfen · {category}
      </CollapsibleTrigger>
      <CollapsibleContent ref={panel} keepMounted>
        <fieldset disabled={busy} onChange={() => setResult(undefined)}>
          <p>
            Simulierter Posteingang · nur Musterbelege. Das private Archiv
            speichert die PDF-Datei und Positionen mit Firmenbezug.
          </p>
          <OfficeSelect
            label='CRM-Firma'
            options={companies}
            placeholder={'Firma wählen'}
            value={companyId}
            onChange={(next) => {
              setCompanyId(next);
              setResult(undefined);
              setArchive(false);
            }}
          />
          <label>
            Betreff der Probe
            <Input
              value={subject}
              placeholder={category + ' A-123'}
              onChange={(e) => setSubject(e.target.value)}
            />
          </label>
          <Disclosure>
            <CollapsibleTrigger>Belegformat anzeigen</CollapsibleTrigger>
            <CollapsibleContent keepMounted>
              <p>
                {category}: A-123
                <br />
                Firma:{' '}
                {companies.find((c) => c.id === companyId)?.name ??
                  'Firmenname'}
                <br />
                Firmen-ID: {companyId || 'Kennung'}
                <br />
                Position 01 | ART-100 | 2 | 4,95 EUR
              </p>
            </CollapsibleContent>
          </Disclosure>
          <label>
            PDF-Datei
            <Input
              ref={fileInput}
              type='file'
              accept='application/pdf'
              onChange={(e) => setFile(e.target.files?.[0])}
            />
          </label>
          {result && (
            <div role='status' data-document-status={result.status}>
              <p>{result.reason}</p>
              <small>{result.folder}</small>
              {result.items?.map((i) => (
                <p key={i.position}>
                  {i.position} · {i.sku} · {i.quantity} ×{' '}
                  {i.cents === undefined
                    ? 'Preis ausgeblendet'
                    : (i.cents / 100).toLocaleString('de-DE', {
                        style: 'currency',
                        currency: 'EUR',
                      })}
                </p>
              ))}
            </div>
          )}
          <Button
            variant='ghost'
            data-office-action=''
            type='button'
            className='r-violet'
            disabled={!companyId || !subject.trim() || !file}
            onClick={() => void run()}
          >
            {result?.ticket ? 'Im Testarchiv ablegen' : 'Beleg prüfen'}
          </Button>
          <Button
            ref={archiveButton}
            variant='ghost'
            data-office-action=''
            type='button'
            disabled={!companyId}
            aria-expanded={archive}
            onClick={() => setArchive((visible) => !visible)}
          >
            Testarchiv anzeigen
          </Button>
        </fieldset>
        {archive && (
          <div data-archive='' className='min-w-0'>
            <strong>Letzte Belege dieser Firma</strong>
            <CompanyArchiveReader
              profileId={v.definition.profileId}
              companyId={companyId}
              focusArchive={focusArchive}
            />
          </div>
        )}
      </CollapsibleContent>
    </Disclosure>
  );
}
