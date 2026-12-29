import { useContext, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { Check, CircleDashed, ChevronRight } from 'lucide-react';
import { Button } from '#components/ui/button';
import { useOfficeDialogText } from './office-b-editor.js';
import type { PlanRow } from './office-process-plan.js';

import { PlanTarget } from './office-plan-target.js';
export function PlanTracker({
  rows,
  reviewing,
  busy,
  reveal,
  prefix,
}: {
  rows: { row: PlanRow; pending: string; agent?: string }[];
  reviewing?: boolean;
  busy: boolean;
  reveal: () => void;
  prefix: string;
}) {
  const provider = useContext(PlanTarget);
  const host = provider?.host;
  const track = provider?.track;
  useLayoutEffect(() => {
    track?.(true);
    return () => track?.(false);
  }, [track]);
  const officeText = useOfficeDialogText();
  const current = rows.findIndex((r) => r.pending);
  useLayoutEffect(() => {
    const list = host?.closest('ol');
    const line =
      host?.querySelector('[data-ready=false]') ??
      host?.querySelector('.plan-line:last-child');
    if (!list || !line) return;
    const rect = line.getBoundingClientRect();
    const container = list.getBoundingClientRect();
    if (rect.top < container.top || rect.bottom > container.bottom)
      list.scrollTop += rect.top - container.top - list.clientHeight / 3;
  }, [host, current, reviewing]);
  if (!host) return null;
  const completed = rows.filter((r) => !r.pending).length;
  return createPortal(
    <div className='plan-tracker'>
      <div role='status'>
        <b>
          {reviewing
            ? officeText('Im Vergleich', 'Comparing')
            : officeText('In Vorbereitung', 'Preparing')}
        </b>
        <span>
          {completed} / {rows.length} {officeText('vorbereitet', 'prepared')}
        </span>
      </div>
      {rows.map(({ row, pending, agent }, i) => {
        const title = row.path
          ? {
              yes: officeText('Ein Treffer', 'One match'),
              no: officeText('Kein Treffer', 'No matches'),
              many: officeText('Mehrere Treffer', 'Multiple matches'),
            }[row.path]
          : row.skill || row.type;
        const Status = pending ? CircleDashed : Check;
        const body = (
          <>
            <Status aria-hidden='true' />
            <span>
              <b>
                {i + 1} · {title}
              </b>
              <small>{pending || agent || row.task}</small>
            </span>
          </>
        );
        if (reviewing)
          return (
            <div key={row.id} className='plan-line' data-ready={!pending}>
              {body}
            </div>
          );
        return (
          <Button
            key={row.id}
            className='plan-line'
            data-ready={!pending}
            type='button'
            disabled={busy}
            variant='ghost'
            aria-controls={prefix + i}
            onClick={() => {
              reveal();
              requestAnimationFrame(() => {
                const field = document.getElementById(prefix + i);
                const control =
                  field?.querySelector<HTMLElement>('[aria-invalid=true]') ??
                  field?.querySelector<HTMLElement>(
                    !row.task.trim()
                      ? 'textarea'
                      : row.type === 'Agent' && !agent
                        ? '[role=combobox][data-plan-agent]:not(:disabled)'
                        : row.type === 'Warten'
                          ? 'input'
                          : 'textarea',
                  ) ??
                  field?.querySelector<HTMLElement>('textarea');
                control?.focus({ preventScroll: true });
                control?.scrollIntoView({
                  block: 'center',
                  behavior: 'instant',
                });
              });
            }}
          >
            {body}
            <ChevronRight aria-hidden='true' />
          </Button>
        );
      })}
    </div>,
    host,
  );
}
