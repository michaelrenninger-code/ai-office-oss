import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { Button } from '#components/ui/button';
import type { RecordDrawerApi } from '#components/crm/record-drawer';
import { officeOriginalText } from '../../locales/office-original.js';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import { isObject, readEvidenceSource } from './office-evidence-source.js';
import { OfficeOriginalExcerpt } from './office-original-excerpt.js';
import { useOriginalReturnFocus } from './office-original-focus.js';
import type { OfficeOriginal } from './office-original-picker.js';

const RecordDrawer = lazy(() =>
  import('../crm-detail.js').then((module) => ({
    default: module.RecordDrawer,
  })),
);
const recordContext = z.strictObject({
  entity: z.enum(['companies', 'contacts']),
  id: z.uuid(),
});

const calendarSource = z.strictObject({
  taskId: z.uuid(),
  start: z.iso.datetime(),
});

function calendarPoint(original: OfficeOriginal, language: string) {
  const identity = calendarSource.safeParse(original.calendar).data;
  const evidence = readEvidenceSource(original.source);
  const event = evidence?.confirmed;
  const time = isObject(event) && event.start;
  if (
    !identity ||
    !isObject(event) ||
    event.id !== identity.taskId ||
    !isObject(time) ||
    typeof time.zone !== 'string'
  )
    return;
  try {
    const display = new Intl.DateTimeFormat(language, {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: time.zone,
    }).format(Date.parse(identity.start));
    return { taskId: identity.taskId, time: display + ' (' + time.zone + ')' };
  } catch {
    return;
  }
}

type RecordProps = {
  original: OfficeOriginal;
  language: string;
  potential: boolean;
  disabled: boolean;
  verify: (original: OfficeOriginal) => Promise<boolean | undefined>;
};

export function OfficeOriginalRecord(props: RecordProps) {
  const { original, language, disabled, verify, potential } = props;
  const copy = officeOriginalText(language);
  const routes = useRouteTree();
  const access = useRouteAccess();
  const context = recordContext.safeParse(original.context).data;
  const mail =
    (original.kind === 'mail' || original.kind === 'document') &&
    original.mail?.accountId &&
    original.mail.messageId &&
    typeof original.mail.excerpt === 'string'
      ? original.mail
      : undefined;
  const target =
    context && original.kind === 'crm' && context.entity + '/' + context.id;
  const allowed = (record: string) =>
    !!navigationDestination('/' + record, routes, access);
  const mailAllowed = !!mail && allowed('mail');
  const calendar =
    original.kind === 'calendar' &&
    original.calendar &&
    allowed('tasks') &&
    calendarPoint(original, language);
  if (calendar) {
    return (
      <OfficeOriginalExcerpt
        data-office-cluster='control'
        original={original}
        language={language}
        title={calendar.time}
        excerpt={copy('calendarTask') + ' · ' + calendar.taskId}
        kind='calendar'
        disabled={disabled}
        verify={verify}
      />
    );
  }
  if (mailAllowed && typeof mail.excerpt === 'string') {
    return (
      <OfficeOriginalExcerpt
        data-office-cluster='control'
        original={original}
        language={language}
        title={original.label}
        excerpt={mail.excerpt}
        kind='mail'
        disabled={disabled}
        verify={verify}
      />
    );
  }
  if (!target || !allowed(target)) return null;
  const originTab =
    potential && context?.entity === 'companies' ? 'research' : undefined;

  return (
    <OriginalDrawer
      key={JSON.stringify([original.token, target, originTab])}
      original={original}
      language={language}
      disabled={disabled}
      verify={verify}
      target={target}
      originTab={originTab}
      allowed={allowed}
    />
  );
}

function OriginalDrawer({
  original,
  language,
  disabled,
  verify,
  target,
  originTab,
  allowed,
}: Omit<RecordProps, 'potential'> & {
  target: string;
  originTab?: string;
  allowed: (target: string) => boolean;
}) {
  const copy = officeOriginalText(language);
  const [shown, setShown] = useState<{ target: string; tab?: string }>();
  const { trigger, begin, cancel } = useOriginalReturnFocus(
    !disabled && !shown,
  );
  const checking = useRef(false);
  const showing = shown && allowed(shown.target) ? shown : undefined;
  useLayoutEffect(() => {
    if (!shown || showing) return;
    const frame = requestAnimationFrame(() => setShown(undefined));
    return () => cancelAnimationFrame(frame);
  }, [shown, showing]);

  const open: RecordDrawerApi['open'] = (entity, id, tab) => {
    if (!z.uuid().safeParse(id).success) return;
    const destination = entity + '/' + id;
    if (allowed(destination)) setShown({ target: destination, tab });
  };

  async function check(next: 'open' | 'close') {
    const control = trigger.current;
    if (checking.current || !control) return;
    checking.current = true;
    const finish = next === 'close' ? begin() : undefined;
    if (next === 'close') setShown(undefined);
    else cancel();
    try {
      const verified = await verify(original).catch(() => false);
      finish?.(verified);
      if (verified && control.isConnected && next === 'open')
        setShown({ target, tab: originTab });
    } finally {
      checking.current = false;
    }
  }

  return (
    <div data-office-cluster='control' data-office-record-anchor=''>
      <Button
        type='button'
        ref={trigger}
        variant='outline'
        className='min-h-11'
        disabled={disabled}
        aria-haspopup='dialog'
        onClick={() => void check('open')}
      >
        {copy('openRecord')}
      </Button>
      {showing && (
        <Suspense fallback={<p role='status'>{copy('loading')}</p>}>
          <RecordDrawer
            target={showing.target}
            initialTab={showing.tab}
            open={open}
            close={() => void check('close')}
            finalFocus={false}
            back={
              showing.target === target
                ? undefined
                : {
                    label: copy('backRecord'),
                    onClick: () => setShown({ target, tab: originTab }),
                  }
            }
          />
        </Suspense>
      )}
    </div>
  );
}
