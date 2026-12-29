import { Trans } from 'react-i18next';
import { useClientApplication } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { Info } from 'lucide-react';
import type { ReactElement } from 'react';

import { Button } from '#components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '#components/ui/popover';
import { SidebarFooter, useSidebar } from '#components/ui/sidebar';
// Studio hosts may omit public build metadata. Vite inlines these fields.
import {
  displayName as builtName,
  version as builtVersion,
} from '../../../package.json';
import { switchText } from '../../locales/office-switch.js';

export function AppSidebarFooter(): ReactElement {
  const { t, i18n } = useTranslation();
  const copy = switchText(i18n.language);
  const { isMobile, state } = useSidebar();
  const iconOnly = state === 'collapsed' && !isMobile;
  const publicConfig = useClientApplication().config.public;
  const templateName = publicConfig.get('app.displayName', builtName);
  const templateVersion = publicConfig.get('app.version', builtVersion);

  const brandLink = (
    <a
      className='rounded-sm font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-sidebar-ring'
      href='https://www.nocobase.com'
      rel='noopener noreferrer'
      target='_blank'
    >
      NocoBase
    </a>
  );
  const attribution = (
    <Trans
      t={t}
      i18nKey='shell.brandPartnership'
      defaults='AI + <brand>NocoBase</brand>'
      components={{ brand: brandLink }}
    />
  );

  return (
    <SidebarFooter className='shrink-0 border-t border-sidebar-border px-2 py-1'>
      <div className='flex min-w-0 items-center justify-between gap-1 group-data-[collapsible=icon]:justify-center'>
        {!iconOnly && (
          <span className='min-w-0 px-1 text-xs text-sidebar-foreground wrap-anywhere'>
            {attribution}
          </span>
        )}
        <Popover>
          <PopoverTrigger
            render={
              <Button
                type='button'
                variant='ghost'
                size='icon'
                aria-label={copy('applicationDetails')}
                className='size-10 text-sidebar-foreground/80 md:size-8'
              />
            }
          >
            <Info aria-hidden='true' className='size-4' />
          </PopoverTrigger>
          <PopoverContent
            side={iconOnly ? 'right' : 'top'}
            align={iconOnly ? 'end' : 'start'}
            className='w-56 max-w-[calc(100vw-2rem)] wrap-anywhere'
          >
            <PopoverTitle>{templateName}</PopoverTitle>
            <dl className='text-sm text-muted-foreground'>
              <dt>{copy('applicationVersion')}</dt>
              <dd>{templateVersion}</dd>
            </dl>
            <p>{attribution}</p>
          </PopoverContent>
        </Popover>
      </div>
    </SidebarFooter>
  );
}
