import { useTranslation } from '@nocobase/i18n/client';
import { Palette } from 'lucide-react';
import type { ReactElement } from 'react';
import { DropdownMenuItem } from '#components/ui/dropdown-menu';
import { appearanceMessages } from '../../locales/office-appearance.js';
import {
  useAppearance,
  useAppearanceDialog,
} from '../../theme/theme-context.js';

export function AppearanceMenu(): ReactElement {
  const { t, i18n } = useTranslation();
  const copy = appearanceMessages(i18n.language);
  const { preferences } = useAppearance();
  const open = useAppearanceDialog();
  return (
    <DropdownMenuItem
      className='gap-2'
      onClick={(event) => {
        const triggerId = event.currentTarget
          .closest('[role="menu"]')
          ?.getAttribute('aria-labelledby');
        open?.(triggerId ? document.getElementById(triggerId) : null);
      }}
    >
      <Palette aria-hidden='true' className='size-4' />
      <span className='flex-1'>
        {t('appearance.title', { defaultValue: copy.title })}
      </span>
      <span className='text-muted-foreground'>
        {t('appearance.' + preferences.mode, {
          defaultValue: copy[preferences.mode],
        })}
      </span>
    </DropdownMenuItem>
  );
}
