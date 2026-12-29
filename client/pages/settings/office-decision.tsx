import {
  Check,
  TriangleAlert,
  Clock,
  CalendarClock,
  ListChecks,
  Bell,
} from 'lucide-react';

export function DecisionLabel({
  label,
  state,
  compact = false,
}: {
  label: string;
  compact?: boolean;
  state:
    | 'recommended'
    | 'alternative'
    | 'conflict'
    | 'pending'
    | 'chosen'
    | 'verified';
}) {
  const Icon =
    state === 'conflict'
      ? TriangleAlert
      : state === 'pending'
        ? Clock
        : state === 'chosen' || state === 'verified'
          ? Check
          : label === 'Kalender'
            ? CalendarClock
            : label === 'Aufgabe'
              ? ListChecks
              : label === 'Hinweis'
                ? Bell
                : undefined;
  if (compact)
    return (
      <>
        {Icon && <Icon aria-hidden size={15} />}
        {label}
      </>
    );
  return (
    <span className='office-decision' data-decision={state}>
      {Icon && <Icon aria-hidden size={16} />}
      <span>
        {label}
        <small>
          {
            {
              recommended: 'Empfohlen',
              alternative: 'Alternative',
              conflict: 'Konflikt',
              pending: 'Zu prüfen',
              chosen: 'Gewählt',
              verified: 'Geprüft',
            }[state]
          }
        </small>
      </span>
    </span>
  );
}
