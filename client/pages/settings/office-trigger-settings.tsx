import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { OfficeDate } from '#components/office/office-date';
import { triggerText } from '../../locales/office-trigger.js';
import {
  triggerConfig,
  triggerIssue,
  type TriggerConfig,
} from '../../../server/providers/crm/office-trigger.js';
import type { Definition } from './office-draft.js';

export type TriggerSource = NonNullable<Definition['sourceSettings']> & {
  trigger?: TriggerConfig;
};

function initialConfig(
  event: string,
  fileSource: string,
): TriggerConfig | undefined {
  switch (event) {
    case 'Zeitplan':
      return {
        event,
        date: '',
        zone: 'Europe/Berlin',
        owner: '',
        dst: 'Auslassen',
      };
    case 'Antwort fehlt':
      return { event, sourceId: '', owner: '', zone: 'Europe/Berlin' };
    case 'Datei':
      return { event, sourceId: fileSource };
    case 'E-Mail eingegangen':
    case 'E-Mail erhalten':
    case 'E-Mail gesendet':
    case 'CRM-Änderung':
      return { event, sourceId: '' };
  }
}

export function TriggerSettings({
  event,
  source,
  onChange,
  language,
}: {
  event: string;
  source: TriggerSource;
  onChange: (value: Partial<TriggerSource>) => void;
  language: string;
}) {
  const config = source.trigger?.event === event ? source.trigger : undefined;
  const initial = initialConfig(event, source.fileSource ?? '');
  if (!initial) return null;
  const text = triggerText(language);
  function update(value: TriggerConfig | undefined) {
    onChange({
      trigger: value,
      ...(!config &&
        value?.event === 'Datei' && {
          fileSource: value.sourceId,
          origin: 'Dokument',
        }),
      ...(!config &&
        value &&
        (value.event.startsWith('E-Mail') ||
          value.event === 'Antwort fehlt') && { origin: 'E-Mail' }),
    });
  }
  if (!config)
    return (
      <Button
        type='button'
        variant='outline'
        data-office-action=''
        onClick={() => update(initial)}
      >
        {text('configure')}
      </Button>
    );
  const parsed = triggerConfig.safeParse(config);
  const issue = parsed.success ? triggerIssue(parsed.data, source) : 'invalid';
  return (
    <fieldset className='space-y-2'>
      <legend>{text('scope')}</legend>
      <label>
        {text('tenantId')}
        <Input
          maxLength={140}
          value={config.tenantId ?? ''}
          onChange={(e) =>
            update({
              ...config,
              tenantId: e.target.value.trim() ? e.target.value : undefined,
            })
          }
        />
      </label>
      {'sourceId' in config && config.event !== 'Datei' && (
        <label>
          {text('sourceId')}
          <Input
            maxLength={140}
            value={config.sourceId}
            onChange={(e) => update({ ...config, sourceId: e.target.value })}
          />
        </label>
      )}
      <label>
        {text('owner')}
        <Input
          maxLength={140}
          value={config.owner ?? ''}
          onChange={(e) => {
            const owner = e.target.value;
            update(
              config.event === 'Zeitplan' || config.event === 'Antwort fehlt'
                ? { ...config, owner }
                : { ...config, owner: owner.trim() ? owner : undefined },
            );
          }}
        />
      </label>
      {'zone' in config && (
        <label>
          {text('zone')}
          <Input
            maxLength={140}
            value={config.zone}
            onChange={(e) =>
              onChange({ trigger: { ...config, zone: e.target.value } })
            }
          />
        </label>
      )}
      {config.event === 'Zeitplan' && (
        <>
          <div>
            {text('date')}
            <OfficeDate
              aria-label={text('date')}
              value={config.date}
              onChange={(date) => update({ ...config, date })}
            />
          </div>
          <OfficeSelect
            label={text('dst')}
            placeholder='—'
            value={config.dst}
            options={(
              [
                ['Auslassen', text('skip')],
                ['Verschieben', text('move')],
              ] as const
            ).map(([id, name]) => ({ id, name }))}
            onChange={(id) =>
              update({
                ...config,
                dst: id === 'Verschieben' ? 'Verschieben' : 'Auslassen',
              })
            }
            required
          />
        </>
      )}
      {issue && <p role='alert'>{text(issue)}</p>}
      <Button
        type='button'
        variant='ghost'
        data-office-action=''
        onClick={() => update(undefined)}
      >
        {text('remove')}
      </Button>
    </fieldset>
  );
}
