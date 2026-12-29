import { useTranslation } from '@nocobase/i18n/client';
import { CircleHelp, Info } from 'lucide-react';
import type { ReactElement } from 'react';
import { Button } from '#components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '#components/ui/popover';
import { useRouteAccess, useRouteTrail } from '../../routing/route-context.js';
import { routeKey } from '../../routing/route-navigation.js';
import { settingsHelpFor, settingsHelpLabelsFor } from './settings-help-copy.js';

// A presentation-only explanation of the currently authorized settings page.
// Keep it out of the page's scrolling area and leave the native page intact.
export function SettingsContextHelp(): ReactElement | null {
  const { i18n } = useTranslation();
  const trail = useRouteTrail();
  const { loading, denied } = useRouteAccess();
  const active = trail.findLast(({ route }) => Boolean(route.componentLoader));
  if (loading || !active || trail.some(({ route }) => denied.has(routeKey(route)))) {
    return null;
  }
  const language = i18n.language ?? '';
  const help = settingsHelpFor(active.route.path, language);
  const labels = settingsHelpLabelsFor(language);
  if (!help || !labels) return null;
  const [label, shortLabel, stepsLabel, exampleLabel, limitsLabel] = labels;
  const [title, purpose, example, caution] = help;
  return (
    <Popover key={active.route.id}>
      <PopoverTrigger
        render={
          <Button
            variant='ghost'
            size='sm'
            className='shrink-0 gap-1 border border-border px-2 text-foreground hover:bg-hover'
            aria-label={label}
            title={label}
            data-testid='ai-office-settings-help'
            data-office-context-help=''
          />
        }
      >
        <CircleHelp aria-hidden className='size-4' />
        <span className='hidden md:inline'>{shortLabel}</span>
      </PopoverTrigger>
      <PopoverContent
        align='end'
        className='w-96 max-h-[min(70dvh,32rem)] max-w-[calc(100vw-2rem)] gap-3 overflow-y-auto p-3'
      >
        <PopoverTitle className='flex items-center gap-2 text-sm font-semibold'>
          <Info aria-hidden className='size-4 shrink-0 text-primary' />
          {title}
        </PopoverTitle>
        <div className='grid gap-1'>
          <p className='text-xs font-semibold text-foreground'>{stepsLabel}</p>
          <PopoverDescription className='leading-relaxed'>{purpose}</PopoverDescription>
        </div>
        <div className='grid gap-1 rounded-md border border-border bg-card p-2 text-xs leading-relaxed'>
          <p className='font-semibold'>{exampleLabel}</p>
          <p>{example}</p>
        </div>
        <div className='grid gap-1 border-t border-border pt-2 text-xs leading-relaxed'>
          <p className='font-semibold text-foreground'>{limitsLabel}</p>
          <p className='text-muted-foreground'>{caution}</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
