import { ChevronRight } from 'lucide-react';
import { useId } from 'react';
import type { OfficeHomeEntry } from './office-desk.js';

function EntryArt({ kind }: { kind: OfficeHomeEntry['kind'] }) {
  const id = useId();
  if (kind === 'flows')
    return <span aria-hidden='true' className='sprite flow-art' />;
  const metal = 'url(#' + id + '-metal)',
    cream = 'url(#' + id + '-cream)';
  return (
    <span className='sprite entry-art' aria-hidden='true'>
      <svg viewBox='0 0 100 100' fill='none'>
        <defs>
          <linearGradient id={id + '-metal'} x1='0' y1='0' x2='.28' y2='1'>
            <stop stopColor='var(--office-art-base-pale)' />
            <stop offset='.18' stopColor='var(--office-art-base-gold)' />
            <stop offset='.7' stopColor='var(--office-art-base-red)' />
            <stop offset='1' stopColor='var(--office-art-base-deep)' />
          </linearGradient>
          <linearGradient id={id + '-cream'} x1='0' y1='0' x2='.45' y2='1'>
            <stop stopColor='var(--office-art-base-pale)' />
            <stop offset='.72' stopColor='var(--office-art-base-mist)' />
            <stop offset='1' stopColor='var(--office-art-base-mid)' />
          </linearGradient>
        </defs>
        {kind === 'profiles' ? (
          <>
            <rect
              x='36'
              y='21'
              width='28'
              height='21'
              rx='6'
              stroke='var(--office-art-base-deep)'
              strokeWidth='7'
            />
            <rect
              x='36'
              y='20'
              width='28'
              height='21'
              rx='6'
              stroke={metal}
              strokeWidth='4'
            />
            <rect x='13' y='32' width='74' height='51' rx='10' fill={metal} />
            <rect x='13' y='31' width='74' height='31' rx='9' fill={metal} />
            <rect
              x='43'
              y='53'
              width='14'
              height='16'
              rx='4'
              fill={cream}
              stroke='var(--office-art-base-deep)'
              strokeWidth='2'
            />
          </>
        ) : (
          <>
            <rect x='17' y='17' width='66' height='68' rx='14' fill={metal} />
            <rect x='19' y='18' width='62' height='63' rx='12' fill={cream} />
            {[34, 50, 66].map((y, i) => (
              <g key={y}>
                <path
                  d={'M31 ' + y + 'h38'}
                  stroke='var(--office-art-base-deep)'
                  strokeWidth='5'
                  strokeLinecap='round'
                />
                <circle
                  cx={[43, 61, 37][i]}
                  cy={y}
                  r='7'
                  stroke='var(--office-art-base-deep)'
                  fill={metal}
                />
              </g>
            ))}
          </>
        )}
      </svg>
    </span>
  );
}

export function OfficeHomeContent({
  title,
  description,
  art,
}: {
  title: string;
  description?: string;
  art: number | OfficeHomeEntry['kind'];
}) {
  return (
    <>
      {typeof art === 'number' ? (
        art < 9 && (
          <span
            aria-hidden='true'
            className='sprite'
            style={{
              backgroundPosition:
                (art % 3) * 50 + '% ' + Math.floor(art / 3) * 50 + '%',
            }}
          />
        )
      ) : (
        <EntryArt kind={art} />
      )}
      <span className='grow'>
        <h3>{title}</h3>
        {description && <p>{description}</p>}
      </span>
      <ChevronRight aria-hidden='true' />
    </>
  );
}
