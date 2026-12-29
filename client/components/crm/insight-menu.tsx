import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.js';
import { ChartNoAxesCombined, ArrowRight, ArrowLeft } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '../ui/button.js';
import { useCrmText } from './api.js';
export function InsightMenu({
  focus,
  onFocusChange,
  total,
  unit,
  reasons,
  counts,
  note,
  onOpen,
  feedback,
}: {
  focus?: string;
  onFocusChange?: (value: string) => void;
  total: number;
  unit: string;
  reasons: string[];
  counts: Map<string, number>;
  note?: string;
  onOpen?: (value: boolean) => void;
  feedback?: ReactNode;
}) {
  const { text } = useCrmText();
  const [open, setOpen] = useState(false);
  const title = text('focusTitle');
  if (focus)
    return (
      <div className='desk-insight-action'>
        <Button
          variant='ghost'
          title={text('focusBack')}
          aria-label={text('focusBack')}
          onClick={() => onFocusChange?.('')}
        >
          <ArrowLeft />
          {text(focus)}
        </Button>
      </div>
    );
  return (
    <div className='desk-insight-action'>
      <Popover
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          onOpen?.(value);
        }}
      >
        <PopoverTrigger className='desk-open-insights'>
          <ChartNoAxesCombined />
          {title}
          <ArrowRight />
        </PopoverTrigger>
        <PopoverContent align='end' className='desk-insights'>
          <header>
            <strong>{title}</strong>
            <span>
              {feedback ? null : total} {unit}
            </span>
          </header>
          {feedback}
          <div className='desk-insight-items'>
            {reasons.map((key) => {
              const count = counts.get(key);
              if (!count) return null;
              return (
                <Button
                  key={key}
                  variant='ghost'
                  data-reason={key}
                  onClick={() => {
                    setOpen(false);
                    onFocusChange?.(key);
                  }}
                >
                  <span>
                    <strong>{text(key)}</strong>
                    <small>{text(key + 'Why')}</small>
                    <span className='desk-insight-bar'>
                      <i style={{ width: (100 * count) / total + '%' }} />
                    </span>
                  </span>
                  <b>{count}</b>
                  <ArrowRight />
                </Button>
              );
            })}
          </div>
          {note && <small>{note}</small>}
        </PopoverContent>
      </Popover>
    </div>
  );
}
