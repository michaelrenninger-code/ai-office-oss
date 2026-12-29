import { useTranslation } from '@nocobase/i18n/client';
import { useState } from 'react';
import { Button } from '#components/ui/button';
import { useMetadata } from '../api.js';
import { companyProposalText } from '../../../locales/office-company-proposal.js';
import { CompanyProposal } from '../../../pages/settings/office-company-proposal.js';

// A company task is never inferred from ordinary conversation text or files.
export function CompanyChatEntry({
  companyId,
  name,
}: {
  companyId: string;
  name?: string;
}) {
  const { data: meta } = useMetadata();
  const [open, setOpen] = useState<boolean>();
  const { i18n } = useTranslation();
  const officeText = companyProposalText(i18n.language);
  if (!meta?.settingsAccess || !meta.userId) return null;
  return (
    <div className='min-w-0'>
      <Button
        type='button'
        variant='outline'
        size='sm'
        className='max-w-full'
        aria-expanded={!!open}
        onClick={() => setOpen(!open)}
      >
        <span className='truncate'>
          {officeText('chatStart')}
          {name ? ' · ' + name : ''}
        </span>
      </Button>
      {open !== undefined && (
        <div hidden={!open} className='mt-2 max-h-[45dvh] overflow-y-auto'>
          <CompanyProposal
            userId={meta.userId}
            companyId={companyId}
            assistant
          />
        </div>
      )}
    </div>
  );
}
