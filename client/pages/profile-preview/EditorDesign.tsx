import { Check } from 'lucide-react';
import {
  symbols,
  colors,
  motifs,
  type DesignValue,
} from './profile-design-options.js';
import { useId, useState } from 'react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import type { Choice, Profile } from '../../c-contract.js';
import type { EditorText } from '../../locales/c-editor.js';
import { Scene } from './EditorScene.js';
import { logoSource } from './profile-logo.js';

type CardValue = DesignValue &
  Pick<Profile, 'name' | 'scope' | 'id' | 'draft' | 'logo'> &
  Partial<Pick<Profile, 'revision'>>;

export function ProfileMark({
  item,
  t: officeText,
}: {
  item: Choice & DesignValue;
  t: EditorText;
}) {
  const { icon: Icon } = symbols[item.icon] ?? symbols.neutral;
  const color = colors[item.color] ?? colors.copper;
  return (
    <span
      className={
        'inline-flex max-w-full items-center gap-2 rounded-md border border-l-4 bg-card px-2 py-1 text-start text-card-foreground ' +
        color.style
      }
    >
      <Icon aria-hidden='true' className='size-4 shrink-0' />
      <span className='min-w-0 wrap-anywhere' title={item.name}>
        {item.name.trim() || officeText('labelName')}
      </span>
    </span>
  );
}

export function ProfileTile({
  profile,
  scope,
  t: officeText,
  compact,
}: {
  profile: CardValue;
  scope: string;
  t: EditorText;
  compact?: boolean;
}) {
  const { scene, icon: Icon } = symbols[profile.icon] ?? symbols.neutral;
  const logo = logoSource(profile.logo);
  const [failedLogo, setFailedLogo] = useState<string>();
  return (
    <span
      data-tone={profile.color}
      data-compact={!!compact}
      className={
        'desk-tile relative flex w-full min-w-0 flex-1 flex-col items-start overflow-hidden rounded-2xl border bg-card text-start text-card-foreground shadow-sm ' +
        (compact ? 'min-h-28 gap-1 p-3' : 'min-h-44 gap-2 p-4')
      }
    >
      <span
        className={
          'desk-art pointer-events-none absolute top-1 right-0 w-[56%] ' +
          (compact ? 'h-14' : 'h-24')
        }
      >
        <Scene n={profile.motif ?? scene} />
      </span>
      <span
        className={
          'desk-mark relative inline-grid size-9 place-items-center rounded-xl border-l-4 bg-primary/10 text-primary ' +
          (colors[profile.color] ?? colors.copper).style
        }
      >
        {logo && failedLogo !== logo ? (
          <img
            alt={officeText('logo')}
            data-logo-id={profile.logo?.id ?? profile.id}
            src={logo}
            className='size-7 object-contain'
            onError={() => setFailedLogo(logo)}
          />
        ) : (
          <Icon className='size-5' aria-hidden='true' />
        )}
      </span>
      <span
        className={
          'desk-name relative mt-auto max-w-full wrap-anywhere font-bold tracking-tight ' +
          (compact ? 'pt-1 text-base' : 'pt-7 text-xl')
        }
      >
        {profile.name.trim() || officeText('newProfile')}
      </span>
      <span
        className={
          'desk-caption relative max-w-full wrap-anywhere text-xs font-normal text-muted-foreground' +
          (compact && !profile.subtitle && scope.length > 65
            ? ' line-clamp-2'
            : '')
        }
        title={scope + ' · ' + profile.id}
      >
        {profile.subtitle || scope || officeText('scope')}
        {Boolean(profile.revision) &&
          ' · ' + officeText(profile.draft ? 'inactiveDraft' : 'active')}
      </span>
    </span>
  );
}

export function EditorDesign({
  value,
  change,
  recent,
  t: officeText,
  disabled,
  showMotifs = false,
}: {
  showMotifs?: boolean;
  value: DesignValue;
  change: (patch: Partial<DesignValue>) => void;
  recent: string[];
  t: EditorText;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState<'icon' | 'color'>();
  const [query, setQuery] = useState('');
  const panel = useId();
  const search = useId();
  const availableIcons = Object.entries(symbols).filter(([id, value]) => {
    const needle = query.trim().toLocaleLowerCase();
    return (
      id.includes(needle) ||
      officeText(value.label).toLocaleLowerCase().includes(needle)
    );
  });

  function select(kind: 'icon' | 'color') {
    setOpen(open === kind ? undefined : kind);
  }

  return (
    <div className='grid min-w-0 gap-3'>
      <div className='flex flex-wrap gap-2'>
        <Button
          type='button'
          variant='outline'
          className='h-auto min-h-9 whitespace-normal'
          aria-expanded={open === 'icon'}
          aria-controls={open === 'icon' ? panel : undefined}
          onClick={() => select('icon')}
        >
          {officeText('icon')} ·{' '}
          {officeText((symbols[value.icon] ?? symbols.neutral).label)}
        </Button>
        <Button
          type='button'
          variant='outline'
          className='h-auto min-h-9 whitespace-normal'
          aria-expanded={open === 'color'}
          aria-controls={open === 'color' ? panel : undefined}
          onClick={() => select('color')}
        >
          {officeText('color')} ·{' '}
          {officeText((colors[value.color] ?? colors.copper).label)}
        </Button>
      </div>
      {showMotifs && !open && (
        <>
          <div className='flex flex-wrap gap-2'>
            {Object.entries(symbols)
              .slice(1, 10)
              .map(([id, { icon: Icon, label }]) => (
                <Button
                  key={id}
                  type='button'
                  variant='outline'
                  size='icon'
                  title={officeText(label)}
                  aria-label={officeText(label)}
                  aria-pressed={value.icon === id}
                  disabled={disabled}
                  onClick={() => change({ icon: id })}
                >
                  <Icon aria-hidden='true' />
                </Button>
              ))}
          </div>
          <div className='flex flex-wrap gap-2'>
            {Object.entries(colors).map(([id, { label }]) => (
              <Button
                key={id}
                type='button'
                data-tone={id}
                className='desk-swatch'
                variant='ghost'
                size='icon'
                title={officeText(label)}
                aria-label={officeText(label)}
                aria-pressed={value.color === id}
                disabled={disabled}
                onClick={() => change({ color: id })}
              >
                {value.color === id && <Check aria-hidden='true' />}
              </Button>
            ))}
          </div>
          <h3 className='text-sm font-semibold'>{officeText('motif')}</h3>
          <div className='grid grid-cols-2 gap-2 sm:grid-cols-5'>
            {motifs.map((key, i) => (
              <Button
                type='button'
                key={key}
                variant='outline'
                className='desk-motif'
                disabled={disabled}
                aria-pressed={
                  (value.motif ??
                    (symbols[value.icon] ?? symbols.neutral).scene) === i
                }
                onClick={() => change({ motif: i })}
              >
                <Scene n={i} />
                <span>{officeText(key)}</span>
              </Button>
            ))}
          </div>
        </>
      )}
      {open === 'icon' && (
        <div id={panel} className='grid gap-3 rounded-lg border p-3'>
          <Label htmlFor={search}>{officeText('iconSearch')}</Label>
          <Input
            id={search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {(
            [
              {
                title: 'recent',
                models: availableIcons.filter(([id]) => recent.includes(id)),
              },
              {
                title: 'industries',
                models: availableIcons.filter(([, entry]) => entry.industry),
              },
              {
                title: 'general',
                models: availableIcons.filter(([, entry]) => !entry.industry),
              },
            ] as const
          ).map(
            ({ title, models }) =>
              models.length > 0 && (
                <section
                  key={title}
                  aria-label={officeText(title)}
                  className='grid gap-2'
                >
                  <h4 className='text-xs font-medium text-muted-foreground'>
                    {officeText(title)}
                  </h4>
                  <div className='flex flex-wrap gap-2'>
                    {models.map(([id, { icon: Icon, label }]) => (
                      <Button
                        key={id}
                        type='button'
                        variant={value.icon === id ? 'secondary' : 'outline'}
                        className='min-h-9'
                        aria-pressed={value.icon === id}
                        disabled={disabled}
                        onClick={() => change({ icon: id })}
                      >
                        <Icon aria-hidden='true' />
                        {officeText(label)}
                        {value.icon === id && <Check aria-hidden='true' />}
                      </Button>
                    ))}
                  </div>
                </section>
              ),
          )}
          {availableIcons.length === 0 && (
            <p role='status' className='text-sm text-muted-foreground'>
              {officeText('emptyResults')}
            </p>
          )}
        </div>
      )}
      {open === 'color' && (
        <div id={panel} className='flex flex-wrap gap-2 rounded-lg border p-3'>
          {Object.entries(colors).map(([id, { label, style }]) => (
            <Button
              key={id}
              type='button'
              variant={value.color === id ? 'secondary' : 'outline'}
              className={'min-h-9 border border-l-4 ' + style}
              aria-pressed={value.color === id}
              disabled={disabled}
              onClick={() => change({ color: id })}
            >
              {officeText(label)}
              {value.color === id && <Check aria-hidden='true' />}
            </Button>
          ))}
          <Button
            type='button'
            variant='ghost'
            className='min-h-9'
            disabled={disabled}
            onClick={() => change({ color: 'copper' })}
          >
            {officeText('restore')}
          </Button>
        </div>
      )}
    </div>
  );
}
