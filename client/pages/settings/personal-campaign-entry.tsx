import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { campaignText } from '../../locales/office-campaign.js';
import { OfficeCampaignPanel } from './office-campaign.js';

export function PersonalCampaignEntry({
  userId,
  projectId,
  profileId,
  onOpenChange,
}: {
  userId: string;
  projectId?: string;
  profileId?: string;
  onOpenChange?: (open: boolean) => void;
}) {
  const { can } = useCan({
    resource: { type: 'page', id: 'mail.workspace' },
    action: 'access',
  });
  const { i18n } = useTranslation('crm');
  const t = campaignText(i18n.language);
  if (!userId || !can) return null;
  return (
    <Disclosure className='acq-panel' onOpenChange={onOpenChange}>
      <CollapsibleTrigger className='r-row'>{t('title')}</CollapsibleTrigger>
      <CollapsibleContent>
        <p className='text-sm text-muted-foreground'>{t('boundary')}</p>
        <OfficeCampaignPanel
          key={JSON.stringify([userId, projectId])}
          userId={userId}
          projectId={projectId}
          profileId={profileId}
        />
      </CollapsibleContent>
    </Disclosure>
  );
}
