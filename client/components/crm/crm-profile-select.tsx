import { useContext } from 'react';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { CrmReadAccess, useCrmText, type Metadata } from './api.js';

export function CrmProfileSelect({
  profiles,
}: {
  profiles: Metadata['recordProfiles'];
}) {
  const access = useContext(CrmReadAccess);
  const { language } = useCrmText();
  const text = officeBusinessRecordText(language);
  if (!profiles || !access) return null;
  const chosen = access.workProfile;
  const valid = profiles.find((p) => (chosen ? p.id === chosen : p.selected));
  return (
    <OfficeSelect
      label={text('recordProfile')}
      hideLabel
      className='min-w-0 max-w-48'
      options={profiles}
      placeholder={
        profiles.length ? text('chooseRecordProfile') : text('noRecordProfile')
      }
      disabled={!access.chooseWorkProfile || !profiles.length}
      value={valid?.id ?? ''}
      required
      onChange={(id) => {
        if (profiles.some((profile) => profile.id === id))
          access.chooseWorkProfile?.(id);
      }}
    />
  );
}
