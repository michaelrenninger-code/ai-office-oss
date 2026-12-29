import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';
import { Button } from '#components/ui/button';
import type { officeBusinessRecordText } from '../../locales/office-business-records.js';
type PageWord = Extract<
  Parameters<ReturnType<typeof officeBusinessRecordText>>[0],
  | 'mappingFirst'
  | 'mappingPrevious'
  | 'mappingNext'
  | 'mappingLast'
  | 'mappingRange'
  | 'mappingPageKeys'
>;
type Text = (key: PageWord) => string;

export function PageControls({
  current,
  last,
  size,
  count,
  onPage,
  text,
  inPicker = false,
  compact = false,
}: {
  current: number;
  last: number;
  size: number;
  count: number;
  onPage: (page: number) => void;
  text: Text;
  inPicker?: boolean;
  compact?: boolean;
}) {
  const range = text('mappingRange')
    .replace('{first}', String(current * size + 1))
    .replace('{last}', String(Math.min((current + 1) * size, count)))
    .replace('{count}', String(count));
  return (
    <div
      className={
        inPicker
          ? 'flex shrink-0 flex-wrap gap-1 border-t p-2'
          : 'flex flex-wrap gap-2'
      }
    >
      <p role='status' className='w-full text-sm text-muted-foreground'>
        {range}
      </p>
      {(['first', 'previous', 'next', 'last'] as const).map((action) => {
        const edge = action === 'first' || action === 'last';
        if (edge && last < 3) return null;
        const target = {
          first: 0,
          previous: current - 1,
          next: current + 1,
          last,
        }[action];
        const label = text(
          (
            {
              first: 'mappingFirst',
              previous: 'mappingPrevious',
              next: 'mappingNext',
              last: 'mappingLast',
            } as const
          )[action],
        );
        const Icon = {
          first: ChevronsLeft,
          previous: ChevronLeft,
          next: ChevronRight,
          last: ChevronsRight,
        }[action];
        const iconOnly = edge || compact;
        return (
          <Button
            key={action}
            type='button'
            variant='outline'
            className={iconOnly ? 'size-11' : 'min-h-11 px-2'}
            disabled={target < 0 || target > last || target === current}
            aria-label={iconOnly ? label : undefined}
            title={edge ? label : undefined}
            aria-keyshortcuts='Home End PageUp PageDown'
            onPointerDown={(event) => {
              if (inPicker) event.preventDefault();
            }}
            onKeyDown={(event) => {
              if (
                event.altKey ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.defaultPrevented
              )
                return;
              const page = new Map([
                ['Home', 0],
                ['End', last],
                ['PageUp', current - 1],
                ['PageDown', current + 1],
              ]).get(event.key);
              if (page === undefined) return;
              event.preventDefault();
              event.stopPropagation();
              if (page >= 0 && page <= last && page !== current) onPage(page);
            }}
            onClick={() => onPage(target)}
          >
            {iconOnly ? <Icon aria-hidden='true' /> : label}
          </Button>
        );
      })}
      {inPicker && (
        <p className='w-full text-xs text-muted-foreground'>
          {text('mappingPageKeys')}
        </p>
      )}
    </div>
  );
}
