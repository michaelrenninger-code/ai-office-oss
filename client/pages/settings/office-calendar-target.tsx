import { ApiClientError } from '@nocobase/app-client';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { useCrmApi, useCrmText } from '../../components/crm/api.js';
import { calendarTargetText } from '../../locales/office-calendar-target.js';
import {
  calendarTargetResult,
  officeCalendarTargetPath,
  type CalendarTrialReference,
  type CalendarTargetResult,
} from '../../../server/providers/crm/office-calendar-target-contract.js';
import { CalendarReservationPanel } from './office-calendar-reservation.js';
import { useTrialAccess } from './office-trial-access.js';

type Props = { trial: CalendarTrialReference; displayZone?: string };
export function OfficeCalendarTarget(props: Props) {
  const { profileId, flowId, revision, eventId } = props.trial;
  return (
    <CalendarTargetPanel
      key={JSON.stringify([
        profileId,
        flowId,
        revision,
        eventId,
        props.displayZone,
      ])}
      {...props}
    />
  );
}

function CalendarTargetPanel(props: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    // Trial history keeps its collapsible panels mounted even when closed.
    const ancestors: Element[] = [];
    let parent = panel.current?.parentElement;
    while (parent) {
      if (parent.matches('[data-slot="collapsible-content"]'))
        ancestors.push(parent);
      parent = parent.parentElement;
    }
    const sync = () =>
      setOpen(ancestors.every((item) => item.hasAttribute('data-open')));
    const observer = new MutationObserver(sync);
    for (const item of ancestors) {
      observer.observe(item, {
        attributes: true,
        attributeFilter: ['data-open'],
      });
    }
    sync();
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={panel} className='office-calendar-results min-w-0 space-y-4'>
      <CalendarReservationPanel active={open} trial={props.trial} />
      {open && <TaskCalendarPanel {...props} />}
    </div>
  );
}

function TaskCalendarPanel({ trial, displayZone }: Props) {
  const api = useCrmApi();
  const { language } = useCrmText();
  const text = calendarTargetText(language);
  const [result, setResult] = useState<CalendarTargetResult>();
  const [error, setError] = useState<'changed' | 'error'>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const clear = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setResult(undefined);
    setError(undefined);
    setBusy(false);
  }, []);
  const access = useTrialAccess(trial.profileId, clear);

  useLayoutEffect(() => () => pending.current?.abort(), []);

  async function check(readback?: CalendarTargetResult) {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    const started = access.current;
    const action = readback ? 'readback' : 'check';
    setError(undefined);
    setResult(undefined);
    setBusy(true);
    try {
      const { data } = await api<{ data: unknown }>(
        officeCalendarTargetPath.slice(1),
        'POST',
        {
          trial,
          displayZone,
          target: 'own-crm-tasks',
          action,
          ...(readback && { snapshot: readback.snapshot }),
        },
        undefined,
        request.signal,
      );
      if (started !== access.current || request.signal.aborted) return;
      const reading = calendarTargetResult.parse(data);
      if (
        reading.action !== action ||
        (displayZone && reading.slot.zone !== displayZone) ||
        Date.parse(reading.slot.endAt) - Date.parse(reading.slot.startAt) !==
          reading.slot.minutes * 60_000
      ) {
        setError('error');
      } else if (readback && reading.snapshot !== readback.snapshot) {
        setError('changed');
      } else {
        setResult(reading);
      }
    } catch (fault) {
      if (started === access.current && !request.signal.aborted)
        setError(
          fault instanceof ApiClientError && fault.status === 409
            ? 'changed'
            : 'error',
        );
    } finally {
      if (pending.current === request) {
        pending.current = null;
        if (!request.signal.aborted) setBusy(false);
      }
    }
  }
  return (
    <section
      aria-label={text('title')}
      className='min-w-0 space-y-2 rounded-lg border bg-card p-3 text-card-foreground'
    >
      <h4 className='font-semibold'>{text('title')}</h4>
      <p>{text('blocked')}</p>
      {busy && <p role='status'>{text('pending')}</p>}
      {error && <p role='alert'>{text(error)}</p>}
      {result && (
        <div role='status' className='office-calendar-window wrap-anywhere'>
          <p>
            {text(result.taskPoints)} {text('unknown')}
          </p>
          <p>
            {text('window')} · {result.slot.localStart} – {result.slot.localEnd}{' '}
            · {result.slot.zone}
          </p>
          <p>
            {text('utc')} · {result.slot.startAt} – {result.slot.endAt} ·{' '}
            {result.slot.minutes} {text('minutes')}
          </p>
          {result.action === 'readback' && <p>{text('matched')}</p>}
        </div>
      )}
      <Button
        type='button'
        variant='outline'
        data-office-action=''
        className='h-auto min-h-11 max-w-full whitespace-normal text-start'
        aria-disabled={busy || undefined}
        onClick={() => void check(result)}
      >
        {text(result ? 'readback' : error ? 'again' : 'check')}
      </Button>
    </section>
  );
}
