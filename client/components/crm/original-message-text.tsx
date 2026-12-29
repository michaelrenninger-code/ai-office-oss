import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '#components/ui/button';
import { moduleMailText } from '../../locales/c-module-mail.js';

// An explicit excerpt keeps controls reachable without losing access to
// original spacing or letting a previously opened message expand the next.
export function OriginalMessageText({
  body,
  language,
}: {
  body: string;
  language: string;
}) {
  const text = moduleMailText(language);
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const content = body.trim() ? body : text('emptyBody');
  const line = content.match(/^(?:[^\n]*\n){4}/u)?.[0].length ?? content.length;
  let end = Math.min(line, 320);
  if (end < content.length && /[\uD800-\uDBFF]/u.test(content[end - 1])) end--;
  const long = end < content.trimEnd().length;
  return (
    <div className='grid min-w-0 gap-1'>
      <p
        id={id}
        dir='auto'
        className='min-w-0 max-w-prose text-start text-base leading-relaxed whitespace-pre-wrap wrap-anywhere'
      >
        {long && !expanded ? content.slice(0, end).trimEnd() + '…' : content}
      </p>
      {long && (
        <Button
          type='button'
          variant='ghost'
          className='h-auto min-h-11 max-w-full justify-self-start whitespace-normal'
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
        >
          {text(expanded ? 'shorten' : 'showAll')}
          <ChevronDown
            aria-hidden='true'
            className={expanded ? 'rotate-180' : undefined}
          />
        </Button>
      )}
    </div>
  );
}

export function ReviewValue({ value }: { value: string }) {
  const [expanded, setExpanded] = useState(false);
  if (value.length <= 65) return <>{value}</>;
  return (
    <Button
      type='button'
      variant='ghost'
      aria-expanded={expanded}
      className='h-auto min-h-11 w-full min-w-0 justify-between gap-2 px-0 text-start font-medium whitespace-normal'
      onClick={() => setExpanded(!expanded)}
    >
      <span
        className={
          expanded
            ? 'min-w-0 wrap-anywhere'
            : 'line-clamp-2 min-w-0 wrap-anywhere'
        }
      >
        {value}
      </span>
      <ChevronDown
        aria-hidden='true'
        className={expanded ? 'rotate-180' : undefined}
      />
    </Button>
  );
}
