import { useLocale } from '@nocobase/i18n/client';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { OfficeSelect } from '#components/office/OfficeSelect';
import type { Profile } from '../../c-contract.js';
import type { ImportTable } from '../../c-import.js';
import { readProfileFile } from '../../c-import-source.js';
import { contactListText } from '../../locales/contact-list.js';
import { SmallerContactBatch } from './ContactListStorage.js';
import { mailAddress } from '../../../server/providers/crm/mail-target.js';

type ContactRow = {
  key: string;
  name: string;
  email: string;
  contactType: string;
};
export type ContactListIssue = {
  source: string;
  row: ContactRow;
  status: 'error' | 'unclear';
};

type Props = {
  profile: Profile;
  onRows: (source: string, rows: ContactRow[], total?: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSourceChange?: () => void;
  previousIssues?: readonly ContactListIssue[];
};
type Column = 'name' | 'email' | 'key' | 'contactType';
type Mapping = Record<Column, string>;
type Copy = ReturnType<typeof contactListText>;
type Issue =
  'invalidKey' | 'invalidName' | 'invalidEmail' | 'invalidType' | 'extraCells';
const blankMapping: Mapping = { name: '', email: '', key: '', contactType: '' };
const rowLimit = 100;
const sourceLimit = 160;
const nameLimit = 140;
const emailSchema = z.email();
const lineNumber = 'line';
const manualContactType = 'manual';

function bounded(value: string, limit: number) {
  return !!value.trim() && value.length <= limit && !/[\p{Cc}]/u.test(value);
}

export function ContactList(props: Props) {
  const { profile } = props;
  return (
    <ContactListDraft
      key={JSON.stringify([profile.id, profile.scope, profile.revision])}
      {...props}
    />
  );
}

export default ContactList;

function ContactListDraft({
  profile,
  onRows,
  onDirtyChange,
  onSourceChange,
  previousIssues,
}: Props) {
  const { locale } = useLocale();
  const t = contactListText(locale);
  const id = useId();
  const request = useRef(0);
  const [file, setFile] = useState<File>();
  const dirty = !!file;
  useLayoutEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  const [separator, setSeparator] = useState<'comma' | 'semicolon'>('comma');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<
    'invalidFile' | 'tooMany' | 'invalidSource'
  >();
  const [table, setTable] = useState<ImportTable>();
  const [mapping, setMapping] = useState<Mapping>(blankMapping);
  const [common, setCommon] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [edits, setEdits] = useState<Record<number, Partial<ContactRow>>>({});
  const [editing, setEditing] = useState<number>();
  const [chooseSubset, setChooseSubset] = useState(false);
  const subsetButton = useRef<HTMLButtonElement>(null);
  const contactTypes = profile.labels.filter(
    ({ kind, active, id }) => kind === 'contact' && active && !!id,
  );
  const typeNames = new Map(contactTypes.map(({ id, name }) => [id, name]));
  const csv = /\.csv$/iu.test(file?.name ?? '');
  const columns = table?.columns.map((name, index) => ({
    position: String(index),
    label: `${index + 1} · ${name}`,
  }));
  const fromTypeColumn = Boolean(
    mapping.contactType && mapping.contactType !== manualContactType,
  );
  const mappedColumns = [
    mapping.name,
    mapping.email,
    mapping.key,
    fromTypeColumn ? mapping.contactType : '',
  ].filter(Boolean);
  const distinct = new Set(mappedColumns).size === mappedColumns.length;
  const ready = mapping.name && mapping.email && mapping.key && distinct;
  function lookupType(value: string) {
    const matches = contactTypes.filter(
      ({ id, name }) => value === id || value === name.trim(),
    );
    return matches.length === 1 ? matches[0].id : '';
  }
  const rows =
    table && ready
      ? table.rows.map(({ values, number }) => {
          const edit = edits[number];
          const row: ContactRow = {
            key: (mapping.key === lineNumber
              ? String(number)
              : (edit?.key ?? values[Number(mapping.key)] ?? '')
            ).trim(),
            name: (edit?.name ?? values[Number(mapping.name)] ?? '').trim(),
            email: (edit?.email ?? values[Number(mapping.email)] ?? '').trim(),
            contactType:
              edit?.contactType ||
              (fromTypeColumn
                ? lookupType(values[Number(mapping.contactType)]?.trim() ?? '')
                : confirmed
                  ? common
                  : ''),
          };
          return {
            number,
            row,
            extraCells: values.length > table.columns.length,
          };
        })
      : [];
  const keyCounts = new Map<string, number>();
  for (const { row } of rows)
    keyCounts.set(row.key, (keyCounts.get(row.key) ?? 0) + 1);
  const previous = new Map(
    previousIssues
      ?.filter(({ source }) => source === file?.name)
      .map((issue) => [issue.row.key, issue]),
  );
  const review = rows.map(({ number, row, extraCells }) => {
    const issues: Issue[] = [];
    if (extraCells) issues.push('extraCells');
    if (!bounded(row.key, sourceLimit) || keyCounts.get(row.key) !== 1)
      issues.push('invalidKey');
    if (!bounded(row.name, nameLimit)) issues.push('invalidName');
    const email = mailAddress(row.email);
    if (!emailSchema.safeParse(email).success) issues.push('invalidEmail');
    if (!typeNames.has(row.contactType)) issues.push('invalidType');
    const prior = previous.get(row.key);
    const previousIssue =
      prior &&
      prior.row.name === row.name &&
      prior.row.email === email &&
      prior.row.contactType === row.contactType
        ? prior.status
        : undefined;
    return { number, row, email, issues, previousIssue };
  });
  const canCheck =
    !!file && !!review.length && review.every(({ issues }) => !issues.length);

  const eligible = review.flatMap(({ row, email, issues }) =>
    issues.length ? [] : [{ ...row, email }],
  );
  const canChooseSubset = Boolean(file && !canCheck && eligible.length);

  function discardReading() {
    request.current++;
    setReading(false);
    setTable(undefined);
    setError(undefined);
    setMapping(blankMapping);
    setCommon('');
    setConfirmed(false);
    setEdits({});
    setEditing(undefined);
    setChooseSubset(false);
  }

  async function read() {
    if (!file || reading) return;
    discardReading();
    if (!bounded(file.name, sourceLimit) || file.name !== file.name.trim()) {
      setError('invalidSource');
      return;
    }
    if (!/\.(csv|tsv)$/iu.test(file.name)) {
      setError('invalidFile');
      return;
    }
    const current = request.current;
    setReading(true);
    try {
      const parsed = await readProfileFile(
        file,
        'utf-8',
        csv ? separator : 'tab',
      );
      if (current !== request.current) return;
      const rows = parsed.rows.filter(({ values }) =>
        values.some((value) => value.trim()),
      );
      if (rows.length > rowLimit) setError('tooMany');
      else if (!rows.length) setError('invalidFile');
      else setTable({ ...parsed, rows });
    } catch {
      if (current === request.current) setError('invalidFile');
    } finally {
      if (current === request.current) setReading(false);
    }
  }

  function mapColumn(field: Column, column: string) {
    setMapping({ ...mapping, [field]: column });
    setConfirmed(false);
    setEditing(undefined);
    setEdits((old) =>
      Object.fromEntries(
        Object.entries(old).map(([number, edit]) => [
          number,
          { ...edit, [field]: undefined },
        ]),
      ),
    );
  }

  function editRow(number: number, patch: Partial<ContactRow>) {
    setEdits((old) => ({ ...old, [number]: { ...old[number], ...patch } }));
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className='office-contact-list-import grid min-w-0 gap-4'
    >
      <h3 id={`${id}-title`} className='text-sm font-semibold'>
        {t('title')}
      </h3>
      <div className='grid min-w-0 gap-2'>
        <Label htmlFor={`${id}-file`}>{t('file')}</Label>
        <Input
          id={`${id}-file`}
          type='file'
          accept='.csv,.tsv,text/csv,text/tab-separated-values'
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            onSourceChange?.();
            discardReading();
            setFile(event.currentTarget.files?.[0]);
          }}
        />
        <p id={`${id}-hint`} className='text-sm text-muted-foreground'>
          {t('local')}
        </p>
        {csv && (
          <OfficeSelect
            label={t('delimiter')}
            placeholder={t('delimiter')}
            required
            value={separator}
            options={(['comma', 'semicolon'] as const).map((id) => ({
              id,
              name: t(id),
            }))}
            onChange={(value) => {
              const next = value === 'semicolon' ? 'semicolon' : 'comma';
              if (next === separator) return;
              onSourceChange?.();
              discardReading();
              setSeparator(next);
            }}
          />
        )}
        <div>
          <Button
            type='button'
            variant='outline'
            disabled={!file || reading}
            onClick={() => void read()}
          >
            {t(reading ? 'reading' : 'read')}
          </Button>
        </div>
        {error && (
          <p role='alert' className='text-sm text-destructive'>
            {t(error)}
          </p>
        )}
      </div>
      {file && table && (
        <>
          <p className='wrap-anywhere'>
            {t('source')} · {file.name}
          </p>
          <fieldset className='office-contact-list-map grid min-w-0 gap-2'>
            <legend className='mb-2 text-sm font-medium'>{t('mapping')}</legend>
            {(['name', 'email', 'key', 'contactType'] as const).map((field) => (
              <OfficeSelect
                key={field}
                label={t(`${field}Column`)}
                placeholder={t('chooseColumn')}
                value={mapping[field]}
                options={[
                  ...(field === 'key'
                    ? [{ id: lineNumber, name: t('useLine') }]
                    : []),
                  ...(field === 'contactType'
                    ? [{ id: manualContactType, name: t('enterContactType') }]
                    : []),
                  ...(columns ?? []).map(({ position, label }) => ({
                    id: position,
                    name: label,
                  })),
                ]}
                onChange={(value) => mapColumn(field, value)}
              />
            ))}
            {!distinct && (
              <p role='alert' className='text-sm text-destructive'>
                {t('separateColumns')}
              </p>
            )}
          </fieldset>
        </>
      )}
      {!!review.length && (
        <>
          {!fromTypeColumn && (
            <fieldset className='office-contact-list-map grid min-w-0 gap-2'>
              <legend className='mb-2 text-sm font-medium'>
                {t('commonType')}
              </legend>
              {contactTypes.length ? (
                <>
                  <OfficeSelect
                    label={t('chooseType')}
                    placeholder={t('chooseType')}
                    value={typeNames.has(common) ? common : ''}
                    options={contactTypes}
                    onChange={(value) => {
                      setCommon(value);
                      setConfirmed(false);
                    }}
                  />
                  <Label
                    htmlFor={`${id}-confirmed`}
                    className='flex min-w-0 items-start gap-2'
                  >
                    <Checkbox
                      id={`${id}-confirmed`}
                      disabled={!typeNames.has(common)}
                      checked={confirmed && typeNames.has(common)}
                      onCheckedChange={(checked) =>
                        setConfirmed(checked === true)
                      }
                    />
                    {t('confirmType')}
                  </Label>
                  <p className='text-sm text-muted-foreground'>
                    {t('confirmHint')}
                  </p>
                </>
              ) : (
                <p>{t('noTypes')}</p>
              )}
            </fieldset>
          )}
          <ol aria-label={t('preview')} className='grid min-w-0 gap-2'>
            {review.map(({ number, row, issues, previousIssue }) => (
              <ContactListRow
                key={number}
                t={t}
                number={number}
                row={row}
                issues={issues}
                previousIssue={previousIssue}
                contactTypes={contactTypes}
                contactTypeName={typeNames.get(row.contactType)}
                fromTypeColumn={fromTypeColumn}
                manualType={edits[number]?.contactType ?? ''}
                canEditKey={mapping.key !== lineNumber}
                editing={editing === number}
                onEdit={() =>
                  setEditing(editing === number ? undefined : number)
                }
                onChange={(patch) => editRow(number, patch)}
              />
            ))}
          </ol>
          <div className='flex flex-wrap gap-2'>
            <Button
              type='button'
              disabled={!canCheck}
              onClick={() => {
                if (canCheck && file)
                  onRows(
                    file.name,
                    review.map(({ row, email }) => ({ ...row, email })),
                  );
              }}
            >
              {t('check')}
            </Button>
            {canChooseSubset && (
              <Button
                type='button'
                variant='outline'
                ref={subsetButton}
                onClick={() => setChooseSubset(true)}
              >
                {t('chooseValidRows')}
              </Button>
            )}
          </div>
          {file && chooseSubset && canChooseSubset && (
            <SmallerContactBatch
              data-office-cluster='dialog'
              rows={eligible}
              total={review.length}
              maximum={review.length - 1}
              locale={locale}
              dismiss={() => {
                setChooseSubset(false);
                requestAnimationFrame(() =>
                  subsetButton.current?.focus({ preventScroll: true }),
                );
              }}
              check={(picked) => {
                setChooseSubset(false);
                onRows(file.name, picked, review.length);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

function ContactListRow({
  t,
  number,
  row,
  issues,
  previousIssue,
  contactTypes,
  contactTypeName,
  manualType,
  fromTypeColumn,
  canEditKey,
  editing,
  onEdit,
  onChange,
}: {
  t: Copy;
  number: number;
  row: ContactRow;
  issues: Issue[];
  previousIssue?: ContactListIssue['status'];
  contactTypes: { id: string; name: string }[];
  contactTypeName?: string;
  manualType: string;
  fromTypeColumn: boolean;
  canEditKey: boolean;
  editing: boolean;
  onEdit: () => void;
  onChange: (patch: Partial<ContactRow>) => void;
}) {
  const id = useId();
  const editButton = useRef<HTMLButtonElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  const keyboardOpen = useRef(false);
  useLayoutEffect(() => {
    if (!editing || !keyboardOpen.current) return;
    keyboardOpen.current = false;
    const field =
      fields.current?.querySelector<HTMLElement>('[aria-invalid=true]') ??
      fields.current?.querySelector<HTMLElement>('input, [role=combobox]');
    field?.focus({ preventScroll: true });
    field?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [editing]);
  return (
    <li className='office-contact-list-row grid min-w-0 gap-2 rounded-md border p-3'>
      <p className='text-sm font-medium'>{t('line', number)}</p>
      <dl className='office-contact-list-facts grid min-w-0 gap-x-3 gap-y-1 text-sm'>
        <dt>{t('key')}</dt>
        <dd className='wrap-anywhere'>{row.key || t('empty')}</dd>
        <dt>{t('name')}</dt>
        <dd className='wrap-anywhere'>{row.name || t('empty')}</dd>
        <dt>{t('email')}</dt>
        <dd className='wrap-anywhere'>{row.email || t('empty')}</dd>
        <dt>{t('type')}</dt>
        <dd className='wrap-anywhere'>{contactTypeName ?? t('empty')}</dd>
      </dl>
      {!!issues.length && (
        <ul className='grid gap-1 text-sm text-destructive'>
          {issues.map((issue) => (
            <li key={issue} id={id + '-' + issue}>
              {t(issue)}
            </li>
          ))}
        </ul>
      )}
      {previousIssue && (
        <p className='text-sm text-destructive'>
          {t(previousIssue === 'unclear' ? 'lastUnclear' : 'lastError')}
        </p>
      )}
      <div>
        <Button
          type='button'
          variant='outline'
          ref={editButton}
          aria-expanded={editing}
          data-contact-conflict={previousIssue ? '' : undefined}
          aria-controls={editing ? id + '-correction' : undefined}
          onClick={(event) => {
            keyboardOpen.current = !editing && event.detail === 0;
            onEdit();
          }}
        >
          {editing ? t('edited') : t('edit', number)}
        </Button>
      </div>
      {editing && (
        <div
          id={id + '-correction'}
          ref={fields}
          className='grid min-w-0 gap-2'
          onKeyDown={(event) => {
            if (
              event.key !== 'Escape' ||
              event.defaultPrevented ||
              event.nativeEvent.isComposing ||
              !fields.current?.contains(event.target as Node)
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            onEdit();
            editButton.current?.focus({ preventScroll: true });
          }}
        >
          {(['key', 'name', 'email'] as const)
            .filter((field) => field !== 'key' || canEditKey)
            .map((field) => (
              <div key={field} className='grid min-w-0 gap-1'>
                <Label htmlFor={`${id}-${field}`}>{t(field)}</Label>
                <Input
                  id={`${id}-${field}`}
                  type={field === 'email' ? 'email' : 'text'}
                  defaultValue={row[field]}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing)
                      event.preventDefault();
                  }}
                  aria-invalid={issues.includes(
                    (
                      {
                        key: 'invalidKey',
                        name: 'invalidName',
                        email: 'invalidEmail',
                      } as const
                    )[field],
                  )}
                  onChange={(event) =>
                    onChange({ [field]: event.currentTarget.value })
                  }
                />
              </div>
            ))}
          <OfficeSelect
            label={t('type')}
            aria-invalid={issues.includes('invalidType')}
            aria-describedby={
              issues.includes('invalidType') ? id + '-invalidType' : undefined
            }
            placeholder={t(fromTypeColumn ? 'sourceContactType' : 'useCommon')}
            value={manualType}
            options={contactTypes}
            onChange={(value) => onChange({ contactType: value })}
          />
        </div>
      )}
    </li>
  );
}
