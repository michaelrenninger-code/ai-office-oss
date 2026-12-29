import {
  quietWindow,
  threshold,
} from '../../../server/providers/crm/office-fall-time.js';
import { Moon } from 'lucide-react';
function clock(value: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/u.test(value)) return NaN;
  const [hours, minutes] = value.split(':').map(Number);
  return (100 * (hours * 60 + minutes)) / 1440;
}
export function QuietHours({ from, to }: { from: string; to: string }) {
  const start = clock(from),
    end = clock(to);
  const invalid = !quietWindow(from, to);
  const segments =
    start > end
      ? [
          [0, end],
          [start, 100],
        ]
      : [[start, end]];
  return (
    <div className='quiet8' data-r9-part='preview'>
      <small>
        <Moon />
        Ruhezeit
      </small>
      <strong>
        {from} – {to}
      </strong>
      <p>
        {invalid
          ? 'Beginn und Ende prüfen'
          : start > end
            ? 'Bis zum nächsten Morgen'
            : 'Am selben Tag'}
      </p>
      {!invalid && (
        <>
          <div className='track8'>
            {segments.map(([a, b]) => (
              <i key={a} style={{ left: a + '%', width: b - a + '%' }} />
            ))}
          </div>
          <div className='axis8'>
            <span>0</span>
            <span>6</span>
            <span>12</span>
            <span>18</span>
            <span>24 Uhr</span>
          </div>
        </>
      )}
    </div>
  );
}
export function ApprovalBoundary({
  limit,
  approver,
}: {
  limit: string;
  approver: string;
}) {
  const point = threshold(limit);
  if (point === null)
    return <p role='alert'>Schwelle zwischen 0 und 100 % angeben.</p>;

  const tests = [point - 1, point, point + 1].filter(
    (t) => t >= 0 && t <= 10000,
  );
  return (
    <p className='r-boundary'>
      Muster ab {limit} %<br />
      {tests
        .map(
          (t) =>
            (t / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 }) +
            ' % → ' +
            (t < point ? 'frei' : approver || 'Blockieren'),
        )
        .join(' · ')}
    </p>
  );
}
