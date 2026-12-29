import { FeedbackForm } from '#components/feedback-form';
import { createUuid } from '@nocobase/app-client';
import { useState } from 'react';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { PendingButton } from '#components/pending-button';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { useCrmText } from '../../components/crm/api.js';
import { ruleText } from '../../locales/office-profile-rules.js';
import {
  ruleKinds,
  scopes,
  formats,
  previewRules,
  profileRules,
  type ProfileRule,
} from '../../../server/providers/crm/office-profile-rules.js';
import type { useOfficeProfile } from './use-office-profile.js';

type Profile = ReturnType<typeof useOfficeProfile>;
export function ProfileRules({
  data,
  busy,
  save,
  uncertain,
}: Pick<Profile, 'busy' | 'save' | 'uncertain'> & {
  data: NonNullable<Profile['data']>;
}) {
  const officeText = ruleText(useCrmText().language);
  const [draft, setDraft] = useState<{
    revision: number;
    rows: ProfileRule[];
  }>();
  const [saved, setSaved] = useState<number>();
  const [today, setToday] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [customer, setCustomer] = useState('');
  const rows = draft?.rows ?? data.model.rules ?? [];
  const revision = draft?.revision ?? data.revision;
  const stale = revision !== data.revision;
  const parsed = profileRules.safeParse(rows);
  const customers = new Set(rows.map((r) => r.customerId).filter(Boolean));
  const selected = customers.has(customer) ? customer : '';
  const preview = parsed.success
    ? previewRules(parsed.data, selected || null, today, true)
    : [];
  function edit(next: ProfileRule[]) {
    setSaved(undefined);
    setDraft({ revision, rows: next });
  }
  async function submit() {
    if (!parsed.success || stale || !draft) return;
    if (await save({ action: 'rules', rules: parsed.data }, revision)) {
      setDraft(undefined);
      setSaved(revision + 1);
    }
  }
  return (
    <Disclosure
      onOpenChange={(open) => {
        if (open) setToday(new Date().toISOString().slice(0, 10));
      }}
      className='mb-4 min-w-0 rounded-lg border p-3 text-sm'
    >
      <CollapsibleTrigger className='w-full cursor-pointer text-start font-semibold'>
        {officeText('title')} · {rows.length} · {officeText('revision')}{' '}
        {revision}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <FeedbackForm
          className='mt-3 space-y-3'
          values={() => rows}
          savedValues={data.model.rules ?? []}
          submitting={busy}
          onSubmit={async (e) => {
            e.preventDefault();
            await submit();
          }}
        >
          <p className='text-muted-foreground'>{officeText('help')}</p>
          <fieldset
            disabled={busy || uncertain || stale}
            className='min-w-0 space-y-3'
          >
            {rows.map((r, i) => {
              function patch(change: Partial<ProfileRule>) {
                edit(
                  rows.map((row) =>
                    row === r ? { ...row, approved: false, ...change } : row,
                  ),
                );
              }
              function invalid(field: keyof ProfileRule) {
                return parsed.error?.issues.some(
                  (issue) => issue.path[0] === i && issue.path[1] === field,
                );
              }
              function input(
                field:
                  | 'key'
                  | 'value'
                  | 'customerId'
                  | 'source'
                  | 'until'
                  | 'priority',
              ) {
                const label =
                  field === 'value' && r.kind === 'language'
                    ? 'languageHint'
                    : field === 'value' && r.kind === 'currency'
                      ? 'currencyHint'
                      : field;
                return (
                  <label className='min-w-0'>
                    {officeText(label)}
                    <Input
                      type={
                        field === 'until'
                          ? 'date'
                          : field === 'priority'
                            ? 'number'
                            : 'text'
                      }
                      aria-invalid={invalid(field)}
                      value={
                        field === 'priority' && Number.isNaN(r.priority)
                          ? ''
                          : r[field]
                      }
                      onChange={(e) =>
                        patch({
                          [field]:
                            field === 'priority'
                              ? e.target.valueAsNumber
                              : e.target.value,
                        })
                      }
                    />
                  </label>
                );
              }
              return (
                <fieldset
                  key={r.id}
                  className='grid min-w-0 gap-3 rounded-lg bg-muted/40 p-3 sm:grid-cols-2 lg:grid-cols-3'
                >
                  <legend>
                    {i + 1} · {officeText(r.kind)}
                  </legend>
                  <OfficeSelect
                    label={officeText('kind')}
                    clearable={false}
                    options={ruleKinds.map((id) => ({
                      id,
                      name: officeText(id),
                    }))}
                    placeholder={''}
                    value={r.kind}
                    onChange={(next) =>
                      patch({
                        kind: next as ProfileRule['kind'],
                        value: next === 'number' ? formats[0] : '',
                      })
                    }
                  />
                  {input('key')}
                  {r.kind === 'number' ? (
                    <OfficeSelect
                      label={officeText('value')}
                      clearable={false}
                      options={formats.map((id) => ({ id, name: id }))}
                      placeholder={''}
                      value={r.value}
                      onChange={(next) => patch({ value: next })}
                    />
                  ) : (
                    input('value')
                  )}
                  {r.kind === 'number' && (
                    <p className='text-muted-foreground'>
                      {officeText('numberHelp')}
                    </p>
                  )}
                  {input('source')}
                  <OfficeSelect
                    label={officeText('scope')}
                    clearable={false}
                    options={scopes.map((id) => ({ id, name: officeText(id) }))}
                    placeholder={''}
                    value={r.scope}
                    onChange={(next) =>
                      patch({
                        scope: next as ProfileRule['scope'],
                        customerId: '',
                      })
                    }
                  />
                  {r.scope === 'customer' && input('customerId')}
                  {input('priority')}
                  {input('until')}
                  <label className='flex items-center gap-2'>
                    <Checkbox
                      checked={r.approved}
                      disabled={busy || stale || uncertain}
                      onCheckedChange={(approved) => patch({ approved })}
                    />
                    {officeText('approved')}
                  </label>
                  <Button
                    type='button'
                    variant='ghost'
                    onClick={() => edit(rows.filter((row) => row !== r))}
                  >
                    {officeText('remove')}
                  </Button>
                </fieldset>
              );
            })}
            <Button
              type='button'
              variant='outline'
              disabled={rows.length >= 100}
              onClick={() =>
                edit([
                  ...rows,
                  {
                    id: createUuid(),
                    kind: 'term',
                    scope: 'general',
                    customerId: '',
                    key: '',
                    value: '',
                    priority: 0,
                    source: '',
                    until: '',
                    approved: false,
                  },
                ])
              }
            >
              {officeText('add')}
            </Button>
          </fieldset>
          {!parsed.success ? (
            <p role='alert'>{officeText('invalid')}</p>
          ) : (
            <div className='space-y-2'>
              <OfficeSelect
                label={officeText('preview')}
                options={Array.from(customers, (id) => ({ id, name: id }))}
                placeholder={officeText('unknown')}
                value={selected}
                onChange={(next) => setCustomer(next)}
              />
              {preview.length ? (
                preview.map((r) => (
                  <p key={r.id} className='break-words'>
                    {officeText(r.kind)} · {r.key} → <strong>{r.value}</strong>{' '}
                    · {officeText(r.scope)} · {r.source}
                  </p>
                ))
              ) : (
                <p>{officeText('empty')}</p>
              )}
            </div>
          )}
          {stale && <p role='alert'>{officeText('conflict')}</p>}
          {saved === data.revision && (
            <p role='status'>{officeText('saved')}</p>
          )}
          <div className='flex flex-wrap gap-2'>
            <PendingButton
              type='submit'
              busy={busy}
              disabled={!draft || stale || !parsed.success}
            >
              {officeText('save')}
            </PendingButton>
            {draft && (
              <Button
                type='button'
                variant='ghost'
                disabled={busy || uncertain}
                onClick={() => setDraft(undefined)}
              >
                {officeText('reset')}
              </Button>
            )}
          </div>
        </FeedbackForm>
      </CollapsibleContent>
    </Disclosure>
  );
}
