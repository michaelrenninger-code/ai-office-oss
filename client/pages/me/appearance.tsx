import { useAppLocale } from '@nocobase/app-plugin-i18n/client';
import { useTranslation } from '@nocobase/i18n/client';
import type { ReactElement } from 'react';

import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { labelOf } from '#lib/language-label';

import {
  AppearanceChoices,
  AppearanceSettings,
} from '../../components/appearance-settings.js';
import { useLocaleChange } from '../../layouts/components/use-locale-change.js';

export default function AppearancePage(): ReactElement {
  const { t } = useTranslation();
  const { locale, locales, switching } = useAppLocale();
  const handleLocaleChange = useLocaleChange();
  return (
    <PageContainer>
      <PageHeader
        titleInBreadcrumb
        title={t('settings.personal.appearance.title')}
      />
      <p className='text-sm text-muted-foreground'>
        {t('settings.personal.appearance.description')}
      </p>
      <AppearanceSettings
        data-office-cluster='panel'
        locale={locale}
        before={
          locales.length > 1 ? (
            <AppearanceChoices
              data-office-cluster='field'
              legend={t('actions.language', { defaultValue: 'Language' })}
              value={locale}
              disabled={switching}
              onChange={handleLocaleChange}
              options={locales.map((definition) => ({
                value: definition.locale,
                label: labelOf(definition),
              }))}
            />
          ) : null
        }
      />
    </PageContainer>
  );
}
