import {
  ImpactList,
  type PreferenceImpact,
} from './office-preference-impact.js';
import { Button } from '#components/ui/button';
import { OfficeDialog } from '#components/office/office-dialog';
import { ArrowRight, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useCrmApi } from '../../components/crm/api.js';
import { settingLabel } from '../../locales/office-setting-details.js';

type Evidence = {
  impact?: PreferenceImpact;
  reminder?:
    | 'notSelected'
    | 'archived'
    | 'otherEvent'
    | 'invalidRule'
    | 'channelConflict'
    | 'channelDenied'
    | 'quiet'
    | 'allowed';
  key: string;
  updatedAt: string | null;
  usedAt: string | null;
};
export type SettingRow = {
  id: string;
  field: string;
  purpose: string;
  stored?: string;
  shown: string;
  live?: string;
  protected: boolean;
};
export function SettingDetails({
  owner,
  ownerName,
  setting,
  scope,
  rows,
  draft,
  language,
  close,
  edit,
}: {
  owner: string;
  ownerName?: string;
  setting: string;
  scope?: string;
  rows: SettingRow[];
  draft: boolean;
  language: string;
  close: () => void;
  edit: (field: string) => void;
}) {
  const officeText = settingLabel(language);
  const api = useCrmApi();
  const [evidence, setEvidence] = useState<Evidence | null>();
  useEffect(() => {
    const controller = new AbortController();
    const path =
      'officePreferences/inspect?' +
      new URLSearchParams({ expectedUserId: owner, key: setting }).toString();
    void api<{ data: Evidence }>(
      path,
      'GET',
      undefined,
      undefined,
      controller.signal,
    )
      .then(({ data }) => {
        if (!controller.signal.aborted)
          setEvidence(data?.key === setting ? data : null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setEvidence(null);
      });
    return () => controller.abort();
  }, [api, owner, setting]);
  function date(value: string | null | undefined, missing: string) {
    if (evidence === undefined) return officeText('loading');
    if (!evidence || value === undefined) return officeText('failed');
    if (value === null) return missing;
    const at = new Date(value);
    return Number.isNaN(at.valueOf())
      ? officeText('failed')
      : at.toLocaleString(language);
  }
  return (
    <OfficeDialog
      data-office-setting-details=''
      aria-label={officeText('title')}
      close={close}
      className='w-[min(42rem,94vw)] max-h-[85dvh] overflow-y-auto'
    >
      <div className='flex items-center justify-between gap-2'>
        <h2 className='text-lg font-semibold'>{officeText('title')}</h2>
        <Button
          variant='ghost'
          size='icon'
          aria-label={officeText('close')}
          onClick={close}
        >
          <X />
        </Button>
      </div>
      <dl className='mt-3 grid grid-cols-1 gap-3 rounded-lg bg-muted p-3 text-sm sm:grid-cols-2'>
        {[
          [officeText('owner'), ownerName || owner],
          [officeText('scope'), scope || officeText('personal')],
          [officeText('edited'), date(evidence?.updatedAt, officeText('missing'))],
          [officeText('used'), date(evidence?.usedAt, officeText('unknown'))],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className='text-muted-foreground'>{label}</dt>
            <dd className='break-words font-medium'>{value}</dd>
          </div>
        ))}
      </dl>
      <p className='my-3 text-sm text-muted-foreground'>{officeText('note')}</p>
      {evidence?.reminder && (
        <section className='my-3 rounded-lg border p-3 text-sm'>
          <h3 className='font-semibold'>{officeText('reminder')}</h3>
          <p>{officeText(evidence.reminder)}</p>
        </section>
      )}
      {evidence?.impact && (
        <ImpactList impact={evidence.impact} language={language} />
      )}
      <div className='divide-y'>
        {rows.map((row) => {
          const show = (v: string | undefined, missing: string) =>
            v === undefined
              ? missing
              : row.protected
                ? officeText('protected')
                : v || officeText('empty');
          return (
            <section key={row.id} className='space-y-2 py-3'>
              <div className='flex items-center justify-between gap-2'>
                <h3 className='font-semibold'>{row.field}</h3>
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  aria-label={officeText('edit') + ' · ' + row.field}
                  onClick={() => edit(row.field)}
                >
                  {officeText('edit')}
                  <ArrowRight />
                </Button>
              </div>
              <p className='text-sm'>{row.purpose}</p>
              <dl className='grid grid-cols-1 gap-2 text-sm sm:grid-cols-2'>
                {[
                  [
                    officeText('source'),
                    row.stored === undefined ? officeText('defaults') : officeText('account'),
                  ],
                  [officeText('stored'), show(row.stored, officeText('missing'))],
                  [
                    draft ? officeText('draft') : officeText('shown'),
                    show(row.shown, officeText('empty')),
                  ],
                  [officeText('live'), show(row.live, officeText('unknown'))],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className='text-muted-foreground'>{label}</dt>
                    <dd className='whitespace-pre-wrap [overflow-wrap:anywhere]'>
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
              <code className='text-xs text-muted-foreground [overflow-wrap:anywhere]'>
                {setting}/{row.id}
              </code>
            </section>
          );
        })}
      </div>
    </OfficeDialog>
  );
}
