import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from '@nocobase/i18n/client';

import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { OfficeSelect } from '#components/office/OfficeSelect';

import type { Catalog, Profile } from '../../c-contract.js';
import {
  importFields,
  importTargets,
  type ImportTarget,
  mapImportColumns,
  type ImportField,
  type ImportMapping,
  type ImportTable,
  reviewImport,
} from '../../c-import.js';
import {
  encodings,
  type ImportEncoding,
  type ImportSeparator,
  readProfileFile,
  separators,
} from '../../c-import-source.js';
import { profileImportText } from '../../locales/c-import.js';
import { InvalidRows } from '../settings/acquisition-sources.js';
import { ImportReview } from './ImportReview.js';

type Props = {
  profile: Profile;
  catalog: Catalog;
  disabled: boolean;
  patch: (change: Partial<Profile>) => void;
};

export default function ImportPanel(props: Props) {
  const { profile } = props;
  const scope = props.catalog.scopes.find((item) => item.id === profile.scope);
  const locked = props.disabled || !scope;
  return (
    <ImportSource
      key={JSON.stringify([
        profile.id,
        profile.scope,
        profile.revision,
        locked,
        profile.personalOnly,
      ])}
      {...props}
      locked={locked}
      scopeName={scope?.name}
    />
  );
}

function ImportSource({
  profile,
  catalog,
  patch,
  locked,
  scopeName,
}: Props & { locked: boolean; scopeName?: string }) {
  const { locale } = useLocale();
  const copy = profileImportText(locale);
  const titleId = useId();
  const fileId = useId();
  const hintId = useId();
  const pending = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const inspectButton = useRef<HTMLButtonElement>(null);
  const mappingStart = useRef<HTMLLegendElement>(null);
  const [choice, setChoice] = useState<ImportTarget>();
  const [omitted, setOmitted] = useState(new Set<number>());
  const [file, setFile] = useState<File>();
  const [encoding, setEncoding] = useState<ImportEncoding>('utf-8');
  const [separator, setSeparator] = useState<ImportSeparator>('comma');
  const [table, setTable] = useState<ImportTable>();
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string>();
  const [previewRevision, setPreviewRevision] = useState(0);
  const workbook = /\.xlsx$/iu.test(file?.name ?? '');
  const [answers, setAnswers] = useState(new Map<number, string>());

  // A contact can retain its ID while its address, employer or visible details
  // change. An earlier decision must not carry over to that new directory view.
  const directory = useMemo(() => {
    const { companies, contacts } = catalog;
    return JSON.stringify([
      companies
        .filter((entry) => entry.scope === profile.scope)
        .map(({ id, name }) => JSON.stringify([id, name]))
        .sort(),
      contacts
        .filter((entry) => entry.scope === profile.scope)
        .map(({ id, name, email, companyId }) =>
          JSON.stringify([id, name, email, companyId]),
        )
        .sort(),
    ]);
  }, [catalog, profile.scope]);
  const [reviewedDirectory, setReviewedDirectory] = useState(directory);
  if (reviewedDirectory !== directory) {
    setReviewedDirectory(directory);
    setAnswers(new Map());
    setPreviewRevision((revision) => revision + 1);
  }

  useLayoutEffect(
    () => () => {
      pending.current++;
    },
    [],
  );
  useLayoutEffect(() => {
    const trigger = inspectButton.current;
    if (table && trigger?.ownerDocument.activeElement === trigger)
      mappingStart.current?.focus();
  }, [table]);
  const { targets, clearMapping, target, rows } = useMemo(() => {
    const targets = importTargets(mapping, profile, catalog);
    const clearMapping =
      table && Object.keys(mapping).length === table.columns.length;
    const target =
      choice && targets.includes(choice)
        ? choice
        : !choice && targets.length === 1 && clearMapping
          ? targets[0]
          : undefined;
    const rows =
      table && target
        ? reviewImport(
            table,
            mapping,
            profile,
            catalog,
            answers,
            target,
            omitted,
          )
        : [];
    return { targets, clearMapping, target, rows };
  }, [mapping, profile, catalog, table, choice, answers, omitted]);

  function changeTarget(next?: ImportTarget) {
    setChoice(next);
    setAnswers(new Map());
    setPreviewRevision((revision) => revision + 1);
  }

  function clearTable() {
    changeTarget();
    setOmitted(new Set());
    pending.current++;
    setReading(false);
    setError(undefined);
    setTable(undefined);
    setMapping({});
  }

  async function inspect() {
    if (!file || locked || reading) return;
    clearTable();
    const request = pending.current;
    setReading(true);
    try {
      const result = await readProfileFile(file, encoding, separator);
      if (request !== pending.current) return;
      setMapping(mapImportColumns(result.columns));
      setTable(result);
    } catch (issue) {
      if (request === pending.current)
        setError(issue instanceof InvalidRows ? issue.message : '');
    } finally {
      if (request === pending.current) setReading(false);
    }
  }

  function mapColumn(field: ImportField, index: string) {
    const next = { ...mapping };
    if (index === '') delete next[field];
    else next[field] = Number(index);
    changeTarget();
    setMapping(next);
  }

  return (
    <section
      aria-labelledby={titleId}
      className='office-profile-import min-w-0 space-y-3 rounded-xl border p-4'
    >
      <h3 id={titleId} className='office-profile-import-heading font-semibold'>
        {copy.title}
      </h3>
      <p className='text-sm text-muted-foreground'>{copy.description}</p>
      {locked && (
        <p role='status' className='text-sm text-muted-foreground'>
          {copy.locked}
        </p>
      )}
      <fieldset disabled={locked} className='min-w-0 space-y-3'>
        <div className='grid min-w-0 gap-2'>
          <Label htmlFor={fileId}>{copy.file}</Label>
          <Input
            ref={input}
            id={fileId}
            type='file'
            className='h-auto min-h-[var(--office-touch-target,2.75rem)]'
            accept='.csv,.tsv,.xlsx'
            aria-describedby={hintId}
            onChange={(event) => {
              clearTable();
              const selected = event.currentTarget.files?.[0];
              setFile(selected);
              setSeparator(
                /\.tsv$/iu.test(selected?.name ?? '') ? 'tab' : 'comma',
              );
            }}
          />
          <p id={hintId} className='text-xs text-muted-foreground'>
            {copy.format}
          </p>
        </div>
        {!workbook && (
          <div className='office-profile-import-fields grid min-w-0 gap-3'>
            <OfficeSelect
              label={copy.encoding}
              placeholder={copy.encoding}
              required
              disabled={locked}
              value={encoding}
              options={encodings.map((id) => ({ id, name: id.toUpperCase() }))}
              onChange={(value) => {
                clearTable();
                setEncoding(value as ImportEncoding);
              }}
            />
            <OfficeSelect
              label={copy.separator}
              placeholder={copy.separator}
              required
              disabled={locked}
              value={separator}
              options={(Object.keys(separators) as ImportSeparator[]).map(
                (id) => ({ id, name: copy[id] }),
              )}
              onChange={(value) => {
                clearTable();
                setSeparator(value as ImportSeparator);
              }}
            />
          </div>
        )}
        <div className='flex flex-wrap gap-2'>
          <Button
            ref={inspectButton}
            type='button'
            variant='outline'
            className='h-auto max-w-full py-2 whitespace-normal'
            onClick={() => void inspect()}
            disabled={!file || locked}
            aria-disabled={reading || undefined}
          >
            {reading ? copy.recheck : copy.inspect}
          </Button>
          {file && (
            <Button
              type='button'
              variant='ghost'
              className='h-auto max-w-full py-2 whitespace-normal'
              onClick={() => {
                clearTable();
                setFile(undefined);
                if (input.current) {
                  input.current.value = '';
                  input.current.focus();
                }
              }}
            >
              {copy.cancelPreview}
            </Button>
          )}
        </div>
        {reading && (
          <p role='status' className='sr-only'>
            {copy.recheck}
          </p>
        )}
        {error !== undefined && (
          <p role='alert' className='break-words text-sm text-destructive'>
            {copy.failed}
            {error && (
              <>
                {' '}
                {copy.invalidLines}
                {error}.
              </>
            )}
          </p>
        )}
        {table && (
          <>
            <p className='text-sm text-muted-foreground wrap-anywhere'>
              {table.sheet && (
                <>
                  {copy.sheet} {table.sheet} ·{' '}
                </>
              )}
              {copy.header} {table.header}
            </p>
            <fieldset className='office-profile-import-mapping min-w-0 space-y-2'>
              <legend
                ref={mappingStart}
                tabIndex={-1}
                className='scroll-mt-4 rounded-sm text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring'
              >
                {copy.map}
              </legend>
              <p className='text-xs text-muted-foreground'>
                {copy.mappingHint}
              </p>
              <div className='office-profile-import-fields grid min-w-0 gap-3'>
                {importFields.map((field) => (
                  <OfficeSelect
                    key={field}
                    label={copy[field]}
                    placeholder={copy.ignore}
                    disabled={locked}
                    value={mapping[field]?.toString() ?? ''}
                    options={table.columns.map((name, index) => ({
                      id: String(index),
                      name: `${index + 1} · ${name}`,
                      disabled: importFields.some(
                        (other) => field !== other && mapping[other] === index,
                      ),
                    }))}
                    onChange={(value) => mapColumn(field, value)}
                  />
                ))}
              </div>
            </fieldset>
            {targets.length ? (
              <div className='office-profile-import-target grid min-w-0 gap-2'>
                <OfficeSelect
                  label={copy.target}
                  placeholder={copy.chooseTarget}
                  clearable={!target || !clearMapping || targets.length > 1}
                  disabled={locked}
                  value={target ?? ''}
                  options={targets.map((id) => ({ id, name: copy[id] }))}
                  onChange={(value) =>
                    changeTarget(targets.find((option) => option === value))
                  }
                />
                {targets.includes('companies') &&
                  targets.includes('contacts') && (
                    <p className='text-sm text-muted-foreground'>
                      {copy.targetHelp}
                    </p>
                  )}
                <p role='status' className='text-sm wrap-anywhere'>
                  {copy.previewFor} {profile.name || copy.untitled} ·{' '}
                  {scopeName} · {target ? copy[target] : copy.chooseTarget}
                </p>
              </div>
            ) : (
              <p role='status'>{copy.mapFirst}</p>
            )}
            {target && (
              <ImportReview
                key={previewRevision}
                copy={copy}
                rows={rows}
                backToMapping={() => mappingStart.current?.focus()}
                omit={(number) => {
                  setOmitted((previous) => {
                    const next = new Set(previous);
                    if (!next.delete(number)) next.add(number);
                    return next;
                  });
                  setAnswers((previous) => {
                    const next = new Map(previous);
                    next.delete(number);
                    return next;
                  });
                }}
                clarify={(number, id) =>
                  setAnswers((previous) => new Map(previous).set(number, id))
                }
                profile={profile}
                patch={patch}
                disabled={locked}
              />
            )}
          </>
        )}
      </fieldset>
    </section>
  );
}
