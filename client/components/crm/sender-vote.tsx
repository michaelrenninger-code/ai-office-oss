import { useState } from 'react';
import { Check, LockKeyhole } from 'lucide-react';
import { Button } from '#components/ui/button';
import type { mailReviewCopy } from '../../locales/crm/mail-review.js';

type Text = (key: keyof typeof mailReviewCopy.en) => string;
type Vote = 'spam' | 'keep';

export function SenderVote({
  text,
  value,
  locked,
  suggestion = false,
  busy,
  change,
}: {
  text: Text;
  value?: string;
  locked: boolean;
  suggestion?: boolean;
  busy?: boolean;
  change: (vote: Vote | '') => void;
}) {
  const manual = value === 'spam' || value === 'keep';
  const proposed = !value && suggestion && !locked;
  return (
    <div className='grid gap-1.5 min-w-0'>
      <span
        className={
          'text-xs font-semibold ' +
          (manual || locked
            ? 'text-muted-foreground'
            : proposed
              ? 'text-destructive'
              : 'rounded bg-warning/15 px-2 py-1 text-warning')
        }
      >
        {manual
          ? text('voted')
          : locked
            ? text('protected')
            : proposed
              ? text('suggested')
              : text('decide')}
      </span>
      <div className='grid grid-cols-2 gap-2'>
        {(['spam', 'keep'] as const).map((v) => {
          const selected = value === v;
          return (
            <Button
              key={v}
              type='button'
              variant={v === 'spam' ? 'destructive' : 'secondary'}
              aria-pressed={selected}
              data-suggested={proposed && v === 'spam'}
              disabled={busy || (locked && v === 'spam' && !selected)}
              className={
                'h-auto min-h-(--office-touch-target) min-w-0 px-1 whitespace-normal aria-pressed:font-semibold aria-pressed:bg-muted sm:min-w-28 ' +
                (v === 'spam'
                  ? proposed
                    ? 'bg-destructive/15 border-destructive/40'
                    : 'bg-transparent border-destructive/30 aria-pressed:bg-destructive/15'
                  : 'bg-success/10 text-success hover:bg-success/20')
              }
              onClick={() => change(selected ? '' : v)}
            >
              {selected && <Check aria-hidden />}
              {text(v === 'spam' ? 'voteSpam' : 'voteKeep')}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

const samples = [
  ['E', 'streit', 'conflict'],
  ['G', 'unbekannt', 'missing'],
  ['B', 'gemischt', 'mixedHint'],
  ['A', 'angebote', 'advertising'],
  ['F', 'jackpot', 'spam'],
  ['C', 'sicher', 'securityHint'],
  ['D', 'ausnahme', 'manual'],
] as const;
export function SenderTrial({ text }: { text: Text }) {
  const [votes, setVotes] = useState<Record<string, Vote>>({});
  const [done, setDone] = useState(false);
  const count = Object.keys(votes).length;
  if (done)
    return (
      <section className='grid gap-3'>
        <h3 role='status' className='font-semibold'>
          {text('summary')} · {count} / 5
        </h3>
        <ul className='divide-y max-h-[50dvh] overflow-auto'>
          {samples.map(
            ([id, name]) =>
              votes[id] && (
                <li
                  className='flex flex-wrap justify-between gap-2 py-2 text-sm'
                  key={id}
                >
                  <span className='wrap-anywhere'>{name}@example.test</span>
                  <strong
                    className={
                      votes[id] === 'spam' ? 'text-destructive' : 'text-success'
                    }
                  >
                    {text(votes[id] === 'spam' ? 'voteSpam' : 'voteKeep')}
                  </strong>
                </li>
              ),
          )}
        </ul>
        <Button type='button' onClick={() => setDone(false)}>
          {text('correct')}
        </Button>
      </section>
    );
  return (
    <div className='grid min-w-0 gap-2'>
      <div className='max-h-[min(60dvh,38rem,calc(100dvh-14rem))] divide-y overflow-y-auto overscroll-contain px-1'>
        {samples.map(([id, name, hint]) => {
          const locked = id === 'C' || id === 'D';
          const address = name + '@example.test';
          return (
            <article
              aria-label={address}
              key={id}
              className='grid items-center gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_auto]'
            >
              <div className='min-w-0'>
                <strong className='block text-sm wrap-anywhere'>
                  {address}
                </strong>
                <p className='text-xs text-muted-foreground'>{text(hint)}</p>
              </div>
              {locked ? (
                <span className='inline-flex items-center gap-1 text-sm text-muted-foreground'>
                  <LockKeyhole className='size-4' aria-hidden />
                  {text('protected')}
                </span>
              ) : (
                <SenderVote
                  text={text}
                  locked={false}
                  suggestion={id === 'F'}
                  value={votes[id]}
                  change={(vote) => {
                    const next = { ...votes };
                    if (vote) next[id] = vote;
                    else delete next[id];
                    setVotes(next);
                    setDone(false);
                  }}
                />
              )}
            </article>
          );
        })}
      </div>
      <div className='flex flex-wrap items-center justify-between gap-2 border-t pt-3'>
        <span role='status' className='text-sm'>
          {count + ' / 5'}
        </span>
        <Button type='button' disabled={!count} onClick={() => setDone(true)}>
          {text('sendVotes')}
        </Button>
      </div>
    </div>
  );
}
