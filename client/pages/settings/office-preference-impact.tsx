import { Button } from '#components/ui/button';
import { OfficeDialog } from '#components/office/office-dialog';
import { settingLabel } from '../../locales/office-setting-details.js';
export type PreferenceImpact = {
  coverage: 'unknown' | 'partial' | 'complete';
  items: { id: string; title: string }[];
  stamp: string;
};
export function ImpactList({
  impact,
  language,
}: {
  impact: PreferenceImpact;
  language: string;
}) {
  const officeText = settingLabel(language);
  return (
    <section className='my-3 space-y-2 rounded-lg border p-3 text-sm'>
      <h3 className='font-semibold'>{officeText('pending')}</h3>
      {impact.items.length > 0 && (
        <ul className='max-h-48 list-disc space-y-1 overflow-y-auto pl-5'>
          {impact.items.map((item) => (
            <li className='[overflow-wrap:anywhere]' key={item.id}>
              {item.title}
            </li>
          ))}
        </ul>
      )}
      {impact.coverage !== 'complete' ? (
        <p>{officeText('partial')}</p>
      ) : impact.items.length === 0 ? (
        <p>{officeText('none')}</p>
      ) : null}
    </section>
  );
}
export function PreferenceImpactReview({
  impact,
  language,
  close,
  confirm,
  busy,
}: {
  impact: PreferenceImpact;
  language: string;
  close: () => void;
  confirm: () => void;
  busy: boolean;
}) {
  const officeText = settingLabel(language);
  return (
    <OfficeDialog
      aria-label={officeText('review')}
      close={busy ? () => {} : close}
      className='w-[min(32rem,94vw)] max-h-[85dvh] overflow-y-auto'
    >
      <h2 className='mb-2 text-lg font-semibold'>{officeText('review')}</h2>
      <p className='text-sm'>{officeText('consequences')}</p>
      <ImpactList language={language} impact={impact} />
      <div className='flex flex-wrap justify-end gap-2'>
        <Button type='button' variant='outline' onClick={close} disabled={busy}>
          {officeText('cancel')}
        </Button>
        <Button type='button' onClick={confirm} disabled={busy}>
          {officeText('apply')}
        </Button>
      </div>
    </OfficeDialog>
  );
}
