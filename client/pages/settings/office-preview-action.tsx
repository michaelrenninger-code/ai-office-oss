import { ValidatedInput } from '#components/office/validated-input';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { ReadingDisclosure } from './office-reading-disclosure.js';
import { OfficeDate } from '#components/office/office-date';
import { actionPreviewText } from '../../locales/office-preview-action.js';
import {
  actionGoals,
  previewMinutes,
  type ActionPreviewInput,
  type ActionPreviewResult,
  type PreviewAction,
} from '../../../server/providers/crm/office-preview-action-schema.js';
import type { TriggerFacts } from '../../../server/providers/crm/office-trigger.js';

type Draft = ActionPreviewInput;

export function ActionPreviewFields({
  value,
  onChange,
  goals,
  language,
  facts,
  updateFacts,
  calendar,
}: {
  value?: Draft;
  onChange: (value: Draft | undefined) => void;
  goals: string[];
  language: string;
  facts: TriggerFacts;
  updateFacts: (facts: TriggerFacts) => void;
  calendar?: { day?: string; time: string; zone?: string };
}) {
  const text = actionPreviewText(language);
  const actions = (Object.keys(actionGoals) as PreviewAction[]).filter(
    (action) => goals.includes(actionGoals[action]),
  );
  if (!actions.length) return null;
  function select(action: PreviewAction | '') {
    if (!action) return onChange(undefined);
    const control = { readback: 'missing', targetAccess: 'allowed' } as const;
    if (action === 'order')
      return onChange({
        ...control,
        action,
        orderId: 'TEST-PO',
        position: '02',
      });
    if (action === 'reserve')
      return onChange({
        ...control,
        action,
        day: calendar?.day ?? '2026-03-30',
        time: calendar?.time ?? '09:00',
        zone: calendar?.zone ?? 'Europe/Berlin',
        minutes: 30,
        availability: 'available',
      });
    onChange({ ...control, action });
  }
  const object =
    facts.kind === 'mail'
      ? facts.messageId
      : facts.kind === 'file'
        ? facts.fileId
        : facts.kind === 'record'
          ? facts.recordId
          : undefined;
  function setObject(id: string) {
    if (facts.kind === 'mail') updateFacts({ ...facts, messageId: id });
    if (facts.kind === 'file') updateFacts({ ...facts, fileId: id });
    if (facts.kind === 'record') updateFacts({ ...facts, recordId: id });
  }
  return (
    <section
      className='grid min-w-0 gap-3 rounded-lg border border-border bg-card p-3 wrap-anywhere'
      aria-label={text('action')}
    >
      <OfficeSelect
        label={text('action')}
        placeholder={text('triggerOnly')}
        value={value?.action ?? ''}
        options={actions.map((id) => ({ id, name: text(id) }))}
        onChange={(id) => select(actions.find((option) => option === id) ?? '')}
      />
      {value && (
        <div className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3'>
          <p className='col-span-full rounded-md bg-muted/40 p-3 text-sm text-muted-foreground'>
            {text('scope')}
          </p>
          {(facts.kind === 'mail' ||
            facts.kind === 'file' ||
            facts.kind === 'record') && (
            <label className='grid min-w-0 gap-1 wrap-anywhere'>
              {text('objectId')}
              <Input
                className='min-h-11 min-w-0'
                maxLength={140}
                value={object ?? ''}
                onChange={(e) => setObject(e.target.value)}
              />
            </label>
          )}
          {facts.kind === 'mail' && (
            <label className='grid min-w-0 gap-1 wrap-anywhere'>
              {text('version')}
              <Input
                className='min-h-11 min-w-0'
                maxLength={140}
                value={facts.version ?? ''}
                onChange={(e) =>
                  updateFacts({ ...facts, version: e.target.value })
                }
              />
            </label>
          )}
          <OfficeSelect
            label={text('readback')}
            placeholder='—'
            value={value.readback}
            options={(
              ['matching', 'missing', 'changedSource', 'wrongTarget'] as const
            ).map((id) => ({ id, name: text(id) }))}
            onChange={(id) => {
              const readback = (
                ['matching', 'missing', 'changedSource', 'wrongTarget'] as const
              ).find((option) => option === id);
              if (readback) onChange({ ...value, readback });
            }}
            required
          />
          <OfficeSelect
            label={text('targetAccess')}
            placeholder='—'
            value={value.targetAccess}
            options={(['allowed', 'denied'] as const).map((id) => ({
              id,
              name: text(id),
            }))}
            onChange={(id) =>
              onChange({
                ...value,
                targetAccess: id === 'allowed' ? 'allowed' : 'denied',
              })
            }
            required
          />
          {value.action === 'order' && (
            <>
              <label className='grid min-w-0 gap-1 wrap-anywhere'>
                {text('orderId')}
                <Input
                  className='min-h-11 min-w-0'
                  maxLength={140}
                  value={value.orderId}
                  onChange={(e) =>
                    onChange({ ...value, orderId: e.target.value })
                  }
                />
              </label>
              <label className='grid min-w-0 gap-1 wrap-anywhere'>
                {text('position')}
                <Input
                  className='min-h-11 min-w-0'
                  maxLength={140}
                  value={value.position}
                  onChange={(e) =>
                    onChange({ ...value, position: e.target.value })
                  }
                />
              </label>
            </>
          )}
          {value.action === 'reserve' && (
            <>
              <div className='grid min-w-0 gap-1'>
                {text('date')}
                <OfficeDate
                  aria-label={text('date')}
                  value={value.day}
                  onChange={(day) => onChange({ ...value, day })}
                />
              </div>
              <label className='grid min-w-0 gap-1 wrap-anywhere'>
                {text('time')}
                <Input
                  className='min-h-11 min-w-0'
                  type='time'
                  value={value.time}
                  onChange={(e) => onChange({ ...value, time: e.target.value })}
                />
              </label>
              <label className='grid min-w-0 gap-1 wrap-anywhere'>
                {text('zone')}
                <Input
                  className='min-h-11 min-w-0'
                  maxLength={140}
                  value={value.zone}
                  onChange={(e) => onChange({ ...value, zone: e.target.value })}
                />
              </label>
              <label className='grid min-w-0 gap-1 wrap-anywhere'>
                {text('duration')}
                <ValidatedInput
                  type='number'
                  mandatory
                  lower={previewMinutes.minValue ?? undefined}
                  upper={previewMinutes.maxValue ?? undefined}
                  value={value.minutes}
                  onChange={(e) =>
                    onChange({ ...value, minutes: Number(e.target.value) })
                  }
                />
              </label>
              <OfficeSelect
                label={text('availability')}
                placeholder='—'
                value={value.availability}
                options={(['available', 'busy', 'absent'] as const).map(
                  (id) => ({ id, name: text(id) }),
                )}
                onChange={(id) => {
                  const availability = (
                    ['available', 'busy', 'absent'] as const
                  ).find((option) => option === id);
                  if (availability) onChange({ ...value, availability });
                }}
                required
              />
            </>
          )}
        </div>
      )}
    </section>
  );
}

export function ActionPreviewDetails({
  value,
  language,
}: {
  value?: ActionPreviewResult;
  language: string;
}) {
  if (!value) return null;
  const text = actionPreviewText(language);
  return (
    <section
      data-action-preview={value.action}
      aria-label={text('action')}
      className='grid min-w-0 gap-3 rounded-lg border border-border bg-card p-3 wrap-anywhere'
    >
      <dl className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3'>
        <div className='min-w-0 rounded-md bg-muted/40 p-3'>
          <dt className='text-sm text-muted-foreground'>{text('action')}</dt>
          <dd className='font-medium'>
            {text(value.action)} · {text(value.effect)}
          </dd>
        </div>
        <div className='min-w-0 rounded-md bg-muted/40 p-3'>
          <dt className='text-sm text-muted-foreground'>{text('readback')}</dt>
          <dd className='font-medium'>{text(value.readback)}</dd>
        </div>
        <div className='min-w-0 border-t border-border pt-3'>
          <dt className='font-medium'>{text('source')}</dt>
          <dd>
            {value.source.object} · {value.source.revision} · {text('flow')}{' '}
            {value.flowRevision}
          </dd>
        </div>
        <div className='min-w-0 border-t border-border pt-3'>
          <dt className='font-medium'>{text('target')}</dt>
          <dd>
            {text(value.target.adapter)} · {value.target.reference}
          </dd>
        </div>
      </dl>
      <ReadingDisclosure
        data-office-cluster='info'
        label={text('sourceDetails')}
      >
        <code className='text-sm wrap-anywhere'>{value.source.id}</code>
      </ReadingDisclosure>
      <p className='text-sm text-muted-foreground'>{text('scope')}</p>
    </section>
  );
}
