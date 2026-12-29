import { OfficeDate } from '#components/office/office-date';
import { Button } from '#components/ui/button';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { ValidatedInput } from '#components/office/validated-input';
import { Input } from '#components/ui/input';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import {
  businessDay,
  localInstants,
} from '../../../server/providers/crm/office-fall-time.js';
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useCrmText } from '#components/crm/api';
import { calendarControlText } from '../../locales/office-calendar-target.js';
import { ChevronLeft, ChevronRight } from 'lucide-react';
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (date: Date) => date.toISOString().slice(0, 10);
function add(day: string, n: number) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
function today(zone: string) {
  try {
    const fmt = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return fmt.format(new Date());
  } catch {
    return '';
  }
}
const lower = '1900-01-01';
const upper = '2200-12-31';
const weekStart = (date: Date) => (date.getUTCDay() + 6) % 7;

function monthShift(day: string, delta: number) {
  const [year, month, date] = day.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + delta, 0)).getUTCDate();
  return iso(new Date(Date.UTC(year, month + delta - 1, Math.min(date, last))));
}

type Picker = { value: string; change: (v: string) => void };
export function CalendarPicker({
  value,
  change,
  zone = 'Europe/Berlin',
  cell = false,
  clock = false,
  clearProbe,
}: {
  zone?: string;
  cell?: boolean;
  clock?: boolean;
  clearProbe: () => void;
} & Picker) {
  const { language } = useCrmText();
  const text = calendarControlText(language);
  const day = value.slice(0, 10);
  const now = today(zone);
  const model = JSON.stringify([value, zone]);
  const [cursor, setCursor] = useState<{ model: string; date: string }>();
  const [yearDraft, setYearDraft] = useState<{
    model: string;
    value: string;
  }>();
  const grid = useRef<HTMLDivElement>(null);
  const focusDay = useRef<string>(null);
  const direct = new Date(day + 'T00:00:00Z');
  const validDay =
    day >= lower &&
    day <= upper &&
    !Number.isNaN(direct.getTime()) &&
    iso(direct) === day;
  const active =
    cursor?.model === model ? cursor.date : validDay ? day : now || lower;
  const [y, m] = active.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const skip = weekStart(first);
  const stamp = value.includes('T') ? value.slice(11) : '09:00';
  const monthFormat = new Intl.DateTimeFormat(language, {
    month: 'long',
    timeZone: 'UTC',
  });
  const weekdayFormat = new Intl.DateTimeFormat(language, {
    weekday: 'short',
    timeZone: 'UTC',
  });
  const months = Array.from({ length: 12 }, (_, i) =>
    monthFormat.format(new Date(Date.UTC(2024, i, 1))),
  );
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    Date.UTC(2024, 0, i + 1),
  );
  const fullDate = new Intl.DateTimeFormat(language, {
    dateStyle: 'full',
    timeZone: 'UTC',
  });

  useLayoutEffect(() => {
    if (focusDay.current === active) {
      focusDay.current = null;
      grid.current
        ?.querySelector<HTMLButtonElement>(`[data-id="${active}"]`)
        ?.focus();
    }
  }, [active]);

  if (!now) return <p role='alert'>{text('badZone')}</p>;
  const work = businessDay(now, 1);

  function navigate(date: string, focus = false) {
    if (date < lower || date > upper || date === active) return;
    if (focus) focusDay.current = date;
    setCursor({ model, date });
    if (date.slice(0, 7) !== active.slice(0, 7)) clearProbe();
  }
  function browse(year: number, month: number) {
    navigate(iso(new Date(Date.UTC(year, month - 1, 1))));
  }
  function move(event: KeyboardEvent<HTMLButtonElement>, date: string) {
    const weekday = weekStart(new Date(date + 'T00:00:00Z'));
    const motions: Record<string, () => string> = {
      ArrowLeft: () => add(date, -1),
      ArrowRight: () => add(date, 1),
      ArrowUp: () => add(date, -7),
      ArrowDown: () => add(date, 7),
      Home: () => add(date, -weekday),
      End: () => add(date, 6 - weekday),
      PageUp: () => monthShift(date, event.shiftKey ? -12 : -1),
      PageDown: () => monthShift(date, event.shiftKey ? 12 : 1),
    };
    const next = motions[event.key];
    if (!next) return;
    event.preventDefault();
    navigate(next(), true);
  }
  function commitYear() {
    const n = Number(yearDraft?.model === model ? yearDraft.value : y);
    if (Number.isInteger(n) && n >= 1900 && n <= 2200 && n !== y) browse(n, m);
    setYearDraft(undefined);
  }
  function choose(date: string) {
    setCursor(undefined);
    const next = date && clock ? date + 'T' + stamp : date;
    if (value !== next) {
      clearProbe();
      change(next);
    }
  }
  return (
    <div data-calendar='' className='office-calendar-picker'>
      <label className='office-date-direct'>
        {text('date')}
        <OfficeDate
          aria-label={text('date')}
          lower={lower}
          upper={upper}
          value={day}
          onChange={(nextDate) => choose(nextDate)}
        />
      </label>
      <div className='calendar-nav office-calendar-month'>
        <Button
          variant='ghost'
          data-office-action=''
          type='button'
          aria-label={text('previousMonth')}
          disabled={y === 1900 && m === 1}
          data-control-id={cell ? 'cellMonth' : 'monthBack'}
          data-id='-1'
          onClick={() => browse(y, m - 1)}
        >
          <ChevronLeft aria-hidden='true' />
        </Button>
        {cell ? (
          <b className='min-w-0 wrap-anywhere'>
            {months[m - 1]} {y}
          </b>
        ) : (
          <div className='office-calendar-month-controls'>
            <OfficeSelect
              clearable={false}
              options={months.map((name, i) => ({ id: String(i + 1), name }))}
              placeholder={''}
              data-control-id='monthSelect'
              hideLabel
              className='min-w-0 flex-1'
              label={text('month')}
              value={String(m)}
              onChange={(next) => browse(y, Number(next))}
            />
            <ValidatedInput
              type='number'
              className='min-w-0 w-full'
              lower={1900}
              upper={2200}
              data-control-id='year'
              aria-label={text('year')}
              value={yearDraft?.model === model ? yearDraft.value : y}
              onChange={(e) => setYearDraft({ model, value: e.target.value })}
              onBlur={commitYear}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitYear();
                }
              }}
            />
          </div>
        )}
        <Button
          variant='ghost'
          data-office-action=''
          type='button'
          aria-label={text('nextMonth')}
          disabled={y === 2200 && m === 12}
          data-control-id={cell ? 'cellMonth' : 'monthNext'}
          data-id='1'
          onClick={() => browse(y, m + 1)}
        >
          <ChevronRight aria-hidden='true' />
        </Button>
      </div>
      <div
        ref={grid}
        className='calendar'
        role='group'
        aria-label={`${months[m - 1]} ${y}`}
      >
        {weekdays.map((weekday) => (
          <small key={weekday} aria-hidden='true'>
            {weekdayFormat.format(weekday).replace(/\.$/, '')}
          </small>
        ))}
        {Array.from({ length: 42 }, (_, i) => {
          const date = add(iso(first), i - skip);
          return date.slice(5, 7) === pad(m) ? (
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              key={date}
              data-control-id={cell ? 'cellDay' : 'day'}
              data-id={date}
              aria-label={fullDate.format(new Date(date + 'T00:00:00Z'))}
              className='focus-visible:ring-inset'
              tabIndex={active === date ? 0 : -1}
              onKeyDown={(event) => move(event, date)}
              aria-current={date === now ? 'date' : undefined}
              aria-pressed={date === day}
              onClick={() => choose(date)}
            >
              {Number(date.slice(8))}
            </Button>
          ) : (
            <span className='other' key={date} aria-hidden='true'>
              {Number(date.slice(8))}
            </span>
          );
        })}
      </div>
      {cell ? (
        <Button
          variant='ghost'
          data-office-action=''
          type='button'
          data-control-id='clearCell'
          onClick={() => choose('')}
        >
          {text('clear')}
        </Button>
      ) : (
        <div className='recipe-picks'>
          {(['today', 'tomorrow', 'nextBusinessDay'] as const).map((t, i) => (
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              key={t}
              data-control-id='quickDay'
              onClick={() => choose([now, add(now, 1), work][i])}
            >
              {text(t)}
            </Button>
          ))}
        </div>
      )}
      {clock && validDay && localInstants(day, stamp, zone).length !== 1 && (
        <p role='alert'>{text('badLocalTime')}</p>
      )}
      {clock && validDay && (
        <ClockPicker
          cell
          value={stamp}
          change={(v) => {
            if (v !== stamp) {
              clearProbe();
              change(day + 'T' + v);
            }
          }}
        />
      )}
    </div>
  );
}
export function TimeChoices({ value, change }: Picker) {
  const { language } = useCrmText();
  const text = calendarControlText(language);
  return (
    <div className='office-times' role='group' aria-label={text('chooseTime')}>
      {['08:00', '09:00', '12:00', '15:00', '17:00'].map((t) => (
        <Button
          variant='ghost'
          data-office-action=''
          type='button'
          key={t}
          data-control-id='clock'
          aria-pressed={value === t}
          onClick={() => change(t)}
        >
          {t}
        </Button>
      ))}
    </div>
  );
}
export function ClockPicker({
  value,
  change,
  cell = false,
}: Picker & { cell?: boolean }) {
  const { language } = useCrmText();
  const text = calendarControlText(language);
  const parts = /^\d\d:\d\d$/.test(value) ? value.split(':') : ['00', '00'];
  function nudge(delta: number) {
    const total =
      (1440 + Number(parts[0]) * 60 + Number(parts[1]) + delta) % 1440;
    change(pad(Math.floor(total / 60)) + ':' + pad(total % 60));
  }
  return (
    <div data-clock='' className='office-clock-picker'>
      <label className='office-date-direct'>
        {text('time24')}
        <Input
          type='time'
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <TimeChoices value={value} change={change} />
      {!cell && (
        <div className='recipe-picks'>
          {[-5, 5].map((n) => (
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              key={n}
              data-control-id='minute'
              data-id={n}
              onClick={() => nudge(n)}
            >
              {n > 0 ? '+' : ''}
              {n} {text('minuteAbbreviation')}
            </Button>
          ))}
        </div>
      )}
      <Disclosure className='office-fine'>
        <CollapsibleTrigger>{text('fineTime')}</CollapsibleTrigger>
        <CollapsibleContent keepMounted>
          <div className='wheels'>
            {(['hour', 'minute'] as const).map((title, i) => (
              <TimeWheel
                key={title}
                label={text(title)}
                field={title}
                cell={cell}
                value={parts[i]}
                change={(t) =>
                  change(i ? parts[0] + ':' + t : t + ':' + parts[1])
                }
              />
            ))}
          </div>
        </CollapsibleContent>
      </Disclosure>
    </div>
  );
}

function TimeWheel({
  label,
  field,
  cell,
  value,
  change,
}: Picker & { label: string; field: 'hour' | 'minute'; cell: boolean }) {
  const steps = field === 'minute' ? 60 : 24;
  const [roving, setRoving] = useState<number>();
  const selected = Math.min(steps - 1, Number(value));
  return (
    <div className='min-w-0'>
      <b className='wrap-anywhere'>{label}</b>
      <div
        className='wheel'
        role='group'
        aria-label={label}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setRoving(undefined);
        }}
      >
        {Array.from({ length: steps }, (_, index) => {
          const time = pad(index);
          return (
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              key={time}
              tabIndex={(roving ?? selected) === index ? 0 : -1}
              aria-pressed={time === value}
              data-control-id={
                cell
                  ? field === 'minute'
                    ? 'cellMinute'
                    : 'cellHour'
                  : 'wheel'
              }
              data-id={cell ? time : (field === 'minute' ? '1|' : '0|') + time}
              onFocus={() => setRoving(index)}
              onKeyDown={(event) => {
                const movements: Record<string, number | undefined> = {
                  ArrowUp: index - 1,
                  ArrowDown: index + 1,
                  Home: 0,
                  End: steps - 1,
                };
                const target = movements[event.key];
                if (target === undefined) return;
                event.preventDefault();
                const next = Math.max(0, Math.min(steps - 1, target));
                (
                  event.currentTarget.parentElement?.children[next] as
                    HTMLButtonElement | undefined
                )?.focus();
              }}
              onClick={() => change(time)}
            >
              {time}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
