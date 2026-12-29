import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Label } from '#components/ui/label';
import { useCrmApi, useCrmText } from '../../components/crm/api.js';
import { calendarReservationText } from '../../locales/office-calendar-target.js';
import {
  calendarReservationResult,
  officeCalendarReservationPath,
  type CalendarInterval,
  type CalendarReservationCommand,
  type CalendarReservationResult,
} from '../../../server/providers/crm/office-calendar-reservation-contract.js';
import type { CalendarTrialReference } from '../../../server/providers/crm/office-calendar-target-contract.js';
import { useTrialAccess } from './office-trial-access.js';

type Action = CalendarReservationCommand['action'];
type State =
  | { status: 'unverified' | 'readError' | 'uncertain' | 'checkError' }
  | { status: 'pending'; action: Action }
  | CalendarReservationResult;

export function CalendarReservationPanel({
  trial,
  active = true,
}: {
  active?: boolean;
  trial: CalendarTrialReference;
}) {
  const api = useCrmApi();
  const { language } = useCrmText();
  const text = calendarReservationText(language);
  const confirmationId = useId();
  const intervalId = useId();
  const [state, setState] = useState<State>({ status: 'unverified' });
  const [confirmed, setConfirmed] = useState(false);
  const reads = useRef<AbortController | null>(null);
  const write = useRef(false);
  const [writing, setWriting] = useState(false);
  const status = useRef<HTMLDivElement>(null);
  const focusStatus = useRef(false);
  const cancelRead = useCallback(() => {
    reads.current?.abort();
    reads.current = null;
  }, []);
  const clear = useCallback(() => {
    cancelRead();
    setState({ status: 'unverified' });
    setConfirmed(false);
  }, [cancelRead]);
  const visibility = useRef(0);
  const access = useTrialAccess(trial.profileId, clear);

  useLayoutEffect(() => {
    visibility.current++;
    return cancelRead;
  }, [active, cancelRead]);

  useEffect(() => {
    if (!active) queueMicrotask(clear);
  }, [active, clear]);

  useLayoutEffect(() => {
    if (focusStatus.current) {
      focusStatus.current = false;
      status.current?.focus();
    }
  }, [state]);

  async function run(action: Action, invoked = false) {
    if (!active || reads.current || write.current) return;
    const checked = state.status === 'available' ? state : undefined;
    if (action === 'reserve' && (!checked || !confirmed)) return;
    const command: CalendarReservationCommand =
      checked && action === 'reserve'
        ? { action, trial, confirmation: checked.confirmation }
        : { action: action === 'check' ? 'check' : 'readback', trial };
    const request = action === 'reserve' ? null : new AbortController();
    if (request) {
      reads.current = request;
    } else {
      write.current = true;
      setWriting(true);
    }
    const started = access.current;
    const opened = visibility.current;
    const stillCurrent = () =>
      started === access.current &&
      opened === visibility.current &&
      !request?.signal.aborted;
    focusStatus.current = invoked;
    setConfirmed(false);
    setState({ status: 'pending', action });
    try {
      const response = await api<{ data: unknown }>(
        officeCalendarReservationPath.slice(1),
        'POST',
        command,
        undefined,
        request?.signal,
      );
      if (!stillCurrent()) return;
      const result = calendarReservationResult.parse(response.data);
      const common =
        result.status === 'blocked' || result.status === 'reserved';
      const valid =
        common ||
        (action === 'readback' && result.status === 'missing') ||
        (action === 'check' && result.status === 'available') ||
        (action !== 'readback' && result.status === 'occupied');
      if (
        !valid ||
        ('startAt' in result &&
          Date.parse(result.startAt) >= Date.parse(result.endAt)) ||
        (action === 'reserve' &&
          'startAt' in result &&
          checked &&
          (result.startAt !== checked.startAt ||
            result.endAt !== checked.endAt))
      ) {
        throw new Error('Unexpected calendar reservation response');
      }
      setState(result);
    } catch {
      if (stillCurrent()) {
        setState({
          status:
            action === 'reserve'
              ? 'uncertain'
              : action === 'readback'
                ? 'readError'
                : 'checkError',
        });
      }
    } finally {
      if (!request) {
        write.current = false;
        setWriting(false);
      } else if (reads.current === request) {
        reads.current = null;
      }
    }
  }

  const readOnOpen = useEffectEvent(() => void run('readback'));
  useEffect(() => {
    let closed = false;
    queueMicrotask(() => {
      if (active && !closed) readOnOpen();
    });
    return () => {
      closed = true;
    };
  }, [active]);

  if (!active) return null;

  const canCheck =
    state.status === 'missing' ||
    state.status === 'occupied' ||
    state.status === 'blocked' ||
    state.status === 'checkError';
  const canRead =
    state.status === 'reserved' ||
    state.status === 'unverified' ||
    state.status === 'readError' ||
    state.status === 'uncertain';
  const error =
    state.status === 'readError' ||
    state.status === 'checkError' ||
    state.status === 'uncertain';
  const interval: CalendarInterval | undefined =
    'startAt' in state ? state : undefined;

  return (
    <section
      aria-label={text('title')}
      className='min-w-0 space-y-2 rounded-lg border bg-card p-3 text-card-foreground'
    >
      <h4 className='font-semibold'>{text('title')}</h4>
      <div
        ref={status}
        tabIndex={-1}
        role={error ? 'alert' : 'status'}
        className='rounded-sm wrap-anywhere focus-visible:outline-ring'
      >
        <p>
          {writing
            ? text('reserving')
            : state.status === 'pending'
              ? text('reading')
              : text(state.status)}
        </p>
        {interval && (
          <p id={intervalId}>
            {text('utc')} ·{' '}
            <time dateTime={interval.startAt}>{interval.startAt}</time> –{' '}
            <time dateTime={interval.endAt}>{interval.endAt}</time>
          </p>
        )}
        {state.status === 'reserved' && (
          <p>
            {text('receipt')} · {state.reservationId}
          </p>
        )}
      </div>
      {state.status === 'available' && (
        <div className='space-y-2'>
          <div className='flex min-h-11 items-center gap-2'>
            <Checkbox
              id={confirmationId}
              checked={confirmed}
              onCheckedChange={setConfirmed}
              aria-describedby={intervalId}
            />
            <Label
              htmlFor={confirmationId}
              className='min-h-11 cursor-pointer wrap-anywhere'
            >
              {text('confirm')}
            </Label>
          </div>
          <div className='flex flex-wrap gap-2'>
            <Button
              type='button'
              data-office-action=''
              className='h-auto min-h-11 max-w-full whitespace-normal text-start'
              disabled={!confirmed}
              aria-describedby={intervalId}
              onClick={() => void run('reserve', true)}
            >
              {text('reserve')}
            </Button>
            <Button
              type='button'
              variant='outline'
              data-office-action=''
              className='h-auto min-h-11 max-w-full whitespace-normal text-start'
              onClick={() => void run('readback', true)}
            >
              {text('cancel')}
            </Button>
          </div>
        </div>
      )}
      {canCheck && !writing && (
        <Button
          type='button'
          variant='outline'
          data-office-action=''
          className='h-auto min-h-11 max-w-full whitespace-normal text-start'
          onClick={() => void run('check', true)}
        >
          {text('check')}
        </Button>
      )}
      {canRead && !writing && (
        <Button
          type='button'
          variant='outline'
          data-office-action=''
          className='h-auto min-h-11 max-w-full whitespace-normal text-start'
          onClick={() => void run('readback', true)}
        >
          {text('readback')}
        </Button>
      )}
    </section>
  );
}
