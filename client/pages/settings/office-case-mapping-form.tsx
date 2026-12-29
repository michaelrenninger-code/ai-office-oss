import { useCrmApi } from '../../components/crm/api.js';
import type { ModuleView } from '../../c-modules.js';
import { useLayoutEffect, useRef, useState } from 'react';
import { createUuid } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { OfficeDate } from '#components/office/office-date';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import {
  caseMappingText,
  type MappingKey,
} from '../../locales/office-case-mapping.js';
import {
  caseColumns,
  caseInputs,
  optionalCaseInputs,
  deadlineChoices,
  type CaseInput,
} from './office-case-mapping.js';
import type { Table, Column } from './use-office-profile.js';

const deadlineOrigins = [
  ['court', 'deadlineCourt'],
  ['authority', 'deadlineAuthority'],
  ['agreement', 'deadlineAgreement'],
  ['lawyer', 'deadlineLawyer'],
  ['other', 'deadlineOther'],
] as const;
const deadlineGaps = [
  ['delivery', 'deadlineDelivery'],
  ['uncertain', 'deadlineUncertain'],
  ['attachment', 'deadlineAttachment'],
] as const;

function choicesForDeadline(key: string) {
  if (key === 'deadlineOrigin') return deadlineOrigins;
  if (key === 'deadlineGap') return deadlineGaps;
  return undefined;
}

type MappingProps = {
  profileId: string;
  revision: number;
  table: Table;
  prepare: (fields?: Column[]) => void;
  prepared: boolean;
  stale: boolean;
};

export function CaseMappingForm(props: MappingProps) {
  return (
    <MappingDraft
      key={JSON.stringify([
        props.profileId,
        props.revision,
        props.table.id,
        props.stale,
      ])}
      {...props}
      data-office-cluster='panel'
    />
  );
}

function MappingDraft({
  profileId,
  revision,
  table,
  prepare,
  prepared,
  stale,
  ...surface
}: MappingProps & { 'data-office-cluster': 'panel' }) {
  const { t, i18n } = useTranslation('crm');
  const copy = caseMappingText(i18n.language);
  const label = (key: MappingKey) =>
    i18n.exists?.('crm.caseMapping.' + key, { ns: 'crm' })
      ? t('crm.caseMapping.' + key, { ns: 'crm' })
      : copy(key);
  const [id, setId] = useState('');
  const [input, setInput] = useState<CaseInput>({
    subject: '',
    purpose: '',
    source: '',
    section: '',
    version: '',
    day: '',
    expires: '',
  });
  const api = useCrmApi();
  const [files, setFiles] = useState<ModuleView['caseFiles']>();
  const [busy, setBusy] = useState(false);
  const [fileId, setFileId] = useState('');
  const [copyChanged, setCopyChanged] = useState(false);
  const review = useRef<HTMLElement>(null);
  const deadlineTrigger = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<'review' | 'deadline'>(undefined);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    const node = prepared ? review.current : deadlineTrigger.current;
    if (node && focusNext.current === (prepared ? 'review' : 'deadline')) {
      focusNext.current = undefined;
      node.focus();
    }
  }, [prepared]);
  const chosen = files?.find((f) => f.id === fileId);
  const values = chosen
    ? { ...input, source: 'archive:' + chosen.id, version: chosen.version }
    : input;
  async function readCopies() {
    const result = await api<{ data: ModuleView }>(
      'workspace/profileDesk',
      'POST',
      {
        action: 'profileModules',
        module: 'cases',
        profileId,
        profileRevision: revision,
        caseFiles: true,
      },
    );
    const options = result.data.caseFiles ?? [];
    const counts = new Map<string, number>();
    for (const file of options)
      counts.set(file.id, (counts.get(file.id) ?? 0) + 1);
    return options.filter((file) => counts.get(file.id) === 1);
  }
  async function loadCopies() {
    setBusy(true);
    try {
      const options = await readCopies();
      if (active.current) setFiles(options);
    } catch {
      if (active.current) setFiles([]);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  const [invalid, setInvalid] = useState(false);
  const choices = deadlineChoices(table);
  const selected = id || choices[0]?.id || '';
  const selectedDeadline = choices.find((field) => field.id === selected);
  const urgent =
    deadlineOrigins.some(
      ([reason]) => reason !== 'other' && reason === values.deadlineOrigin,
    ) || deadlineGaps.some(([reason]) => reason === values.deadlineGap);
  async function handlePrepare() {
    if (busy || stale || copyChanged || (fileId && !chosen)) return;
    const fields = caseColumns(
      profileId,
      table,
      selected,
      values,
      createUuid,
      (k) => label('binding') + ' · ' + label(k as MappingKey),
    );
    if (!fields.length) {
      setInvalid(true);
      return;
    }
    if (chosen) {
      setBusy(true);
      let latest: typeof files;
      try {
        latest = await readCopies();
      } catch {
        latest = [];
      }
      if (!active.current) return;
      setBusy(false);
      if (
        !latest.some(
          (file) => file.id === chosen.id && file.version === chosen.version,
        )
      ) {
        setFiles(latest);
        setFileId('');
        setCopyChanged(true);
        setInput((old) => ({ ...old, source: '', version: '', section: '' }));
        return;
      }
    }
    focusNext.current = 'review';
    prepare(fields);
  }
  return (
    <Disclosure
      data-office-desk=''
      {...surface}
      defaultOpen={stale}
      className='min-w-0 wrap-anywhere'
    >
      <CollapsibleTrigger>{label('title')}</CollapsibleTrigger>
      <CollapsibleContent>
        {stale ? (
          <p role='alert'>{label('stale')}</p>
        ) : prepared ? (
          <div
            className='grid min-w-0 gap-2 p-2 wrap-anywhere'
            data-office-cluster='selected'
          >
            <strong tabIndex={-1} ref={review}>
              {label('review')}
            </strong>
            {urgent && <p role='status'>{label('deadlineUrgent')}</p>}
            <dl className='grid gap-1'>
              <dt>{label('deadlineField')}</dt>
              <dd>
                {selectedDeadline?.name}
                {!urgent && <> · {selectedDeadline?.options?.recordValue}</>}
              </dd>
              {urgent && selectedDeadline?.options?.recordValue && (
                <>
                  <dt>{label('deadlineStatedDate')}</dt>
                  <dd>{selectedDeadline.options.recordValue}</dd>
                </>
              )}
              {[
                ...caseInputs,
                ...optionalCaseInputs.filter((key) => values[key]?.trim()),
              ].map((key) => {
                const option = choicesForDeadline(key)?.find(
                  ([value]) => value === values[key],
                );
                return (
                  <div key={key} className='grid gap-1 sm:grid-cols-2'>
                    <dt>{label(key)}</dt>
                    <dd>{option ? label(option[1]) : values[key]}</dd>
                  </div>
                );
              })}
            </dl>
            <Button
              type='button'
              variant='outline'
              onClick={() => {
                focusNext.current = 'deadline';
                prepare();
              }}
            >
              {label('amend')}
            </Button>
          </div>
        ) : !choices.length ? (
          <p>{label('empty')}</p>
        ) : (
          <fieldset
            disabled={busy}
            className='grid min-w-0 gap-3 p-2'
            data-office-cluster='panel'
          >
            <p data-office-cluster='muted'>{label('note')}</p>
            <OfficeSelect
              label={label('deadlineField')}
              clearable={false}
              options={choices.map((f) => ({
                id: f.id,
                name: f.name + ' · ' + (f.options?.recordValue ?? ''),
              }))}
              placeholder={''}

              value={selected}
              triggerRef={deadlineTrigger}
              onChange={(next) => {
                setId(next);
                setInvalid(false);
              }}
            />
            {files?.length ? (
              <OfficeSelect
                label={label('copy')}
                options={files.map((file) => ({
                  id: file.id,
                  name: file.name + ' · ' + file.version.slice(0, 10),
                }))}
                placeholder={label('manual')}

                value={fileId}
                onChange={(next) => {
                  setFileId(next);
                  setCopyChanged(false);
                  setInvalid(false);
                }}
              />
            ) : (
              <>
                <Button
                  type='button'
                  variant='outline'
                  disabled={busy}
                  onClick={() => void loadCopies()}
                >
                  {label('copy')}
                </Button>
                {files && <p role='status'>{label('noCopies')}</p>}
              </>
            )}
            {copyChanged && <p role='alert'>{label('copyChanged')}</p>}
            <p data-office-cluster='muted'>
              {chosen ? label('page') : label('manual')}
            </p>
            {[...caseInputs, ...optionalCaseInputs].map((key) => {
              const update = (value: string) => {
                setInput((old) => ({ ...old, [key]: value }));
                setInvalid(false);
                if (key === 'source' || key === 'version')
                  setCopyChanged(false);
              };
              const deadlineOptions = choicesForDeadline(key);
              if (deadlineOptions)
                return (
                  <OfficeSelect
                    key={key}
                    label={label(key)}
                    options={deadlineOptions.map(([id, name]) => ({
                      id,
                      name: label(name),
                    }))}
                    placeholder={label('deadlineBlank')}

                    value={values[key] ?? ''}
                    onChange={(next) => update(next)}
                  />
                );
              return (
                <label key={key}>
                  {label(key)}{' '}
                  {key === 'day' || key === 'expires' ? (
                    <OfficeDate
                      aria-label={label(key)}
                      value={input[key]}
                      onChange={update}
                    />
                  ) : (
                    <Input
                      maxLength={key === 'deadlineZone' ? 100 : 500}
                      readOnly={
                        !!chosen && (key === 'source' || key === 'version')
                      }
                      value={values[key] ?? ''}
                      onChange={(e) => update(e.target.value)}
                    />
                  )}
                </label>
              );
            })}
            <p data-office-cluster='muted'>{label('optionalHint')}</p>
            {urgent && <p role='status'>{label('deadlineUrgent')}</p>}
            {invalid && <p role='alert'>{label('invalid')}</p>}
            <Button
              type='button'
              variant='outline'
              disabled={busy || copyChanged}
              onClick={() => void handlePrepare()}
            >
              {label('prepare')}
            </Button>
          </fieldset>
        )}
      </CollapsibleContent>
    </Disclosure>
  );
}
