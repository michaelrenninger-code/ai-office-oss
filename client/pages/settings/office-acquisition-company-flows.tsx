import { useId, useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '#components/ui/button';
import { officeOriginalText } from '../../locales/office-original.js';
import { Workplace } from './office-workplace.js';

export function AcquisitionCompanyFlows({
  companyId,
  companyName,
  profileId,
  projectId,
  expanded,
  toggle,
  language,
}: {
  companyId: string;
  companyName: string;
  profileId?: string;
  projectId?: string;
  expanded: boolean;
  toggle: () => void;
  language: string;
}) {
  const panel = useId();
  const heading = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const copy = officeOriginalText(language);
  return (
    <div
      data-office-cluster='control'
      className='grid w-full min-w-0 max-w-64 justify-items-start gap-1'
      onKeyDown={(event) => {
        if (
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          !expanded ||
          !event.currentTarget.contains(event.target as Node)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        toggle();
        trigger.current?.focus({ preventScroll: true });
      }}
    >
      <Button
        type='button'
        size='sm'
        variant='ghost'
        ref={trigger}
        className='h-auto min-h-11 max-w-full gap-2 whitespace-normal text-start md:min-h-8'
        aria-expanded={expanded}
        aria-controls={panel}
        onClick={toggle}
      >
        <span className='min-w-0 wrap-anywhere'>
          {copy(expanded ? 'closeCompanyFlows' : 'companyFlows')}
        </span>
        <ChevronDown
          aria-hidden='true'
          className={expanded ? 'rotate-180' : ''}
        />
      </Button>
      <div
        id={panel}
        hidden={!expanded}
        role='region'
        data-office-cluster='panel'
        aria-labelledby={heading}
        className='w-full min-w-0 rounded-lg border bg-card p-2 wrap-anywhere'
      >
        <p
          id={heading}
          data-office-cluster='heading'
          className='mb-2 font-semibold'
        >
          <bdi>{companyName}</bdi>
        </p>
        {expanded && (
          <Workplace
            place='acquisition'
            profileId={profileId}
            anchor={{
              ...(projectId ? { projectId } : {}),
              context: { entity: 'companies', id: companyId },
            }}
          />
        )}
      </div>
    </div>
  );
}
