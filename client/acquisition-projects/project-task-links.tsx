import { AcquisitionLink } from '#components/crm/acquisition-link';
import { useTranslation } from '@nocobase/i18n/client';
import { acquisitionProjectText } from '../locales/crm/acquisition-projects.js';
export function ProjectTaskLinks({
  tasks,
}: {
  tasks: { id: string; name: string; calendarDay?: string }[];
}) {
  const { i18n } = useTranslation();
  const projectText = acquisitionProjectText(i18n.language);
  return (
    <>
      {tasks.length > 0 && (
        <div className='grid gap-1'>
          <strong>{projectText.relatedTasks}</strong>
          <ul className='grid gap-1'>
            {tasks.map(({ id, name, calendarDay }) => (
              <li key={id} className='flex flex-wrap gap-2'>
                <AcquisitionLink
                  className='acq-link'
                  to={'/tasks/' + encodeURIComponent(id)}
                >
                  {name}
                </AcquisitionLink>
                {calendarDay && /^\d{4}-\d{2}-\d{2}$/u.test(calendarDay) && (
                  <AcquisitionLink
                    className='acq-link'
                    aria-label={projectText.openCalendar + ' · ' + name}
                    to={
                      '/tasks?' +
                      new URLSearchParams({
                        view: 'calendar',
                        scope: 'all',
                        ids: id,
                        month: calendarDay.slice(0, 7),
                        day: calendarDay,
                      }).toString()
                    }
                  >
                    {projectText.openCalendar}
                  </AcquisitionLink>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
