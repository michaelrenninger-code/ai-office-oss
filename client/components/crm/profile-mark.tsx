import { industryKey } from '#components/crm/industry-key';
import {
  BriefcaseBusiness,
  Network,
  Crown,
  UserRoundCheck,
  UserRound,
  Earth,
  Globe,
  ChartPie,
} from 'lucide-react';
import { useState } from 'react';
import { locationInfo } from '../../../server/providers/crm/profile.js';
import { facetValues } from '../../../server/providers/crm/reach.js';
import type { Directory } from '../../../server/providers/crm/next-directory.js';
import { countedValues } from './counted-values.js';
import { Button } from '../ui/button.js';
import { profileFacetLabel, useCrmText } from './api.js';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover.js';
const icons: Record<string, typeof Globe> = {
  Geschäftsführung: Crown,
  Leitung: Network,
  Senior: UserRoundCheck,
  Fachkraft: BriefcaseBusiness,
  Assistenz: UserRound,
};
export function ProfileMark({
  field,
  value,
}: {
  field: string;
  value?: string;
}) {
  const { text } = useCrmText();
  if (!value) return null;
  if (value === 'desk_unknown')
    return <span className='desk-unassigned'>{text(value)}</span>;
  if (field === 'sector')
    return (
      <span className='act-tag' data-industry={industryKey(value)}>
        {value}
      </span>
    );
  const Icon = field === 'continent' ? Earth : (icons[value] ?? Globe);
  const country = field === 'region' ? locationInfo(value) : undefined;
  return (
    <span className='desk-profile' data-profile={value}>
      {country ? (
        <span aria-hidden>{country.flag}</span>
      ) : (
        <Icon size={17} aria-hidden />
      )}
      <small>{value}</small>
    </span>
  );
}
type Props = {
  directory: Directory;
  entity: string;
  ids: string[];
  choose: (field: string, value: string) => void;
};
export function ProfileChart({ directory, entity, ids, choose }: Props) {
  const { text } = useCrmText();
  const [field, setField] = useState('continent');
  const groups = countedValues(
    ids.map((id) => {
      const value =
        facetValues(directory, entity, id, field)[0] || 'desk_unknown';
      return [value, value] as const;
    }),
  );
  const covered =
    ids.length - (groups.find((x) => x.value === 'desk_unknown')?.count ?? 0);
  const percent = ids.length ? Math.round((100 * covered) / ids.length) : 0;
  return (
    <section className='desk-profile-chart'>
      <div className='flex items-center gap-2 flex-wrap'>
        {[
          'continent',
          'region',
          'sector',
          ...(entity === 'contacts' ? ['level'] : []),
        ].map((key) => (
          <Button
            size='sm'
            key={key}
            variant={key === field ? 'default' : 'secondary'}
            aria-pressed={field === key}
            onClick={() => setField(key)}
          >
            {profileFacetLabel(key, text)}
          </Button>
        ))}
      </div>
      <div className='flex gap-3 items-center'>
        <span
          className='desk-coverage'
          style={{
            background:
              'conic-gradient(var(--status-success) ' +
              percent +
              '%, var(--muted) 0)',
          }}
        >
          <b>{percent}%</b>
        </span>
        <strong>
          {profileFacetLabel(field, text)} · {covered} / {ids.length}
        </strong>
      </div>
      <div className='desk-profile-groups'>
        {groups.map((o) => (
          <Button
            key={o.value}
            variant='ghost'
            onClick={() => choose(field, o.value)}
          >
            <ProfileMark field={field} value={o.value} />
            <span className='desk-profile-track'>
              <i
                data-missing={o.value === 'desk_unknown'}
                style={{ width: (100 * o.count) / ids.length + '%' }}
              />
            </span>
            <b>{o.count}</b>
          </Button>
        ))}
      </div>
    </section>
  );
}
export function ProfileMenu(props: Props) {
  const [open, setOpen] = useState(false);
  const { text } = useCrmText();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className='desk-profile-trigger'
        title={text('desk_profile')}
        aria-label={text('desk_profile')}
      >
        <ChartPie size={17} />
      </PopoverTrigger>
      <PopoverContent align='end' className='desk-profile-popover'>
        {open && (
          <ProfileChart
            {...props}
            choose={(key, value) => {
              setOpen(false);
              props.choose(key, value);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}
