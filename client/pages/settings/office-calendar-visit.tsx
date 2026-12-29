import { useId, useRef } from 'react';
import { CalendarClock, ChevronDown } from 'lucide-react';
import { Button } from '#components/ui/button';
import { officeCalendarVisitText } from '../../locales/office-calendar-visit.js';
import { officeOriginalText } from '../../locales/office-original.js';
import type { OfficeOriginalAnchor } from './office-original-picker.js';
import { Workplace } from './office-workplace.js';

export function CalendarVisitAction({
  visit,
  title,
  zone,
  language,
  open,
  toggle,
}: {
  visit: NonNullable<OfficeOriginalAnchor['calendar']>;
  title: string;
  zone: string;
  language: string;
  open: boolean;
  toggle: () => void;
}) {
  const id = useId();
  const heading = useId();
  const disclosure = useRef<HTMLButtonElement>(null);
  const copy = officeCalendarVisitText(language);
  const action = officeOriginalText(language);
  const storedTime =
    open &&
    new Intl.DateTimeFormat(language, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: zone,
    }).format(new Date(visit.start));
  return (
    <div
      className='relative z-10 mt-2 grid min-w-0 justify-items-start gap-1 border-t pt-1'
      onKeyDown={(event) => {
        if (
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          !open ||
          !event.currentTarget.contains(event.target as Node)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        toggle();
        disclosure.current?.focus({ preventScroll: true });
      }}
    >
      <Button
        type='button'
        size='sm'
        variant='ghost'
        ref={disclosure}
        className='h-auto min-h-11 max-w-full gap-1 px-1 text-start text-xs whitespace-normal lg:min-h-8'
        aria-expanded={open}
        aria-controls={id}
        aria-describedby={title ? heading : undefined}
        onClick={toggle}
      >
        <CalendarClock aria-hidden='true' className='lg:hidden' />
        <span className='min-w-0 wrap-anywhere'>
          {action(open ? 'visitClose' : 'visitOpen')}
        </span>
        <ChevronDown aria-hidden='true' className={open ? 'rotate-180' : ''} />
      </Button>
      <span id={heading} className='sr-only'>
        {title}
      </span>
      <div
        id={id}
        hidden={!open}
        role='region'
        aria-label={title || action('visitOpen')}
        className='w-full min-w-0 space-y-2 rounded-lg border bg-card p-2 text-xs wrap-anywhere'
      >
        {open && (
          <>
            <dl className='min-w-0 space-y-1'>
              <dt className='font-medium'>{copy('calendarTime')}</dt>
              <dd>
                <time
                  dateTime={visit.start}
                  className='font-semibold tabular-nums'
                >
                  {storedTime}
                </time>
                <bdi className='block text-muted-foreground'>{zone}</bdi>
              </dd>
            </dl>
            <p className='text-muted-foreground'>{copy('reviewScope')}</p>
            <Workplace
              place='calendar'
              check='np-visit-change'
              anchor={{ calendar: visit }}
            />
          </>
        )}
      </div>
    </div>
  );
}
