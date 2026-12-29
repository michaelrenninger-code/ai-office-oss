import { OfficeSwitch } from './office-switch.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ReactElement } from 'react';
import { Link } from 'react-router';

import { AiOfficeLogo, AiOfficeMark } from '#components/brand-logo';

export interface AppBrandProps {
  readonly compact?: boolean;
  readonly switchProfiles?: boolean;
  /** A size smaller on a phone (below `sm`), as the header draws it there; NocoITAM's header matches. */
  readonly small?: boolean;
}

// The signed-in shell owns the profile picker. Standalone branding keeps
// the template's accessible home destination.
export function AppBrand(inputProps: AppBrandProps): ReactElement {
  const { t } = useTranslation();
  const { compact = false, small = false } = inputProps;

  // The shared trigger sizes SVG icons automatically. An explicit size keeps
  // the existing wordmark at its own aspect ratio inside that button.
  const mark = compact ? (
    <AiOfficeMark aria-hidden='true' className='size-6 w-auto shrink-0' />
  ) : (
    <AiOfficeLogo
      aria-hidden='true'
      className={`${small ? 'size-4 sm:size-5' : inputProps.switchProfiles ? 'size-6' : 'size-5'} w-auto max-w-full`}
    />
  );
  if (inputProps.switchProfiles)
    return <OfficeSwitch compact={compact}>{mark}</OfficeSwitch>;
  return (
    <Link
      aria-label={t('navigation.brandHome', { defaultValue: 'AI OFFICE home' })}
      className='flex min-w-0 items-center text-foreground'
      to='/'
    >
      {mark}
    </Link>
  );
}
