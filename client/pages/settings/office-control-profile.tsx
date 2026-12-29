import { useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { Disclosure } from '#components/office/disclosure';
import { StatusBadge } from '#components/status-badge';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import type { Catalog, Profile } from '../../c-contract.js';
import { editorText } from '../../locales/c-editor.js';
import { controlProfileText } from '../../locales/office-control-profile.js';
import { developmentText } from '../../locales/office-development.js';
import {
  colors,
  motifs,
  symbols,
} from '../profile-preview/profile-design-options.js';

// The parent supplies the profile matched to the authorized directory revision.
export function ControlProfileFields({
  profile,
  catalog,
  language,
  open,
  onOpenChange,
}: {
  profile: Profile;
  catalog: Catalog;
  language?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const labelText = editorText(language);
  const profileText = controlProfileText(language);
  const officeText = developmentText(language);
  const unavailable = officeText('unavailable');
  const none = officeText('none');
  const labelById = new Map(profile.labels.map((label) => [label.id, label]));
  const link = catalog.templateLinks?.[profile.id];
  const source =
    link &&
    catalog.profiles.find(
      (entry) =>
        entry.id === link.sourceId &&
        entry.id !== profile.id &&
        entry.scope === profile.scope,
    );
  const mappedLabels = new Map<string, string>();
  if (source && link) {
    const sourceLabels = new Map(
      source.labels.map((label) => [label.id, label]),
    );
    const snapshotLabels = new Map(link.base.map((label) => [label.id, label]));
    for (const [sourceId, targetId] of Object.entries(link.labelMap)) {
      const target = labelById.get(targetId);
      if (!target) continue;
      const current = sourceLabels.get(sourceId);
      const snapshot = snapshotLabels.get(sourceId);
      const label =
        snapshot ??
        (source.revision === link.sourceRevision ? current : undefined);
      mappedLabels.set(
        targetId,
        current?.kind === target.kind && label?.kind === target.kind
          ? label.name
          : unavailable,
      );
    }
  }
  const symbol = symbols[profile.icon];
  const color = colors[profile.color];
  const motifIndex = profile.motif ?? symbol?.scene;
  const motif = motifIndex === undefined ? undefined : motifs[motifIndex];
  const design = [
    [
      profileText('symbol'),
      symbol?.label ? labelText(symbol.label) : unavailable,
    ],
    [profileText('color'), color?.label ? labelText(color.label) : unavailable],
    [labelText('motif'), motif ? labelText(motif) : unavailable],
    [
      labelText('logo'),
      profile.logo
        ? profileText(profile.logo.hidden ? 'hidden' : 'visible')
        : none,
    ],
  ];
  return (
    <Disclosure
      key={profile.id + ':' + profile.revision}
      className='mt-3 border-t'
      open={open}
      onOpenChange={onOpenChange}
      onKeyDown={(event) => {
        if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onOpenChange(false);
        trigger.current?.focus();
      }}
    >
      <CollapsibleTrigger
        ref={trigger}
        data-control-return='profile-details'
        data-office-cluster='control'
        className='group flex min-h-(--office-touch-target) w-full items-center justify-between gap-2 rounded-md py-2 text-start font-semibold focus-visible:ring-2 focus-visible:ring-ring'
      >
        <span>{profileText('title')}</span>
        <ChevronDown
          aria-hidden='true'
          className='size-4 shrink-0 group-aria-expanded:rotate-180'
        />
      </CollapsibleTrigger>
      <CollapsibleContent className='space-y-3 pb-2'>
        <dl className='grid gap-2 sm:grid-cols-2 lg:grid-cols-4'>
          {design.map(([label, value]) => (
            <div className='min-w-0' key={label}>
              <dt className='text-sm text-muted-foreground'>{label}</dt>
              <dd className='wrap-anywhere'>{value}</dd>
            </div>
          ))}
        </dl>
        <dl>
          <dt className='font-medium'>{officeText('origin')}</dt>
          {source && link ? (
            <>
              <dd className='wrap-anywhere'>
                {profileText('catalogSource')} · {source.name}
              </dd>
              <dd>
                {profileText('sourceRevision')} · V{link.sourceRevision}
              </dd>
            </>
          ) : (
            <dd className='text-muted-foreground'>
              {profileText('noVisibleSource')}
            </dd>
          )}
        </dl>
        {profile.labels.length > 0 && (
          <>
            {profile.labels.some((label) => label.kind === 'field') && (
              <p className='text-sm text-muted-foreground'>
                {profileText('fieldTypesUnavailable')}
              </p>
            )}
            <ol
              className='grid gap-2 sm:grid-cols-2'
              aria-label={officeText('labels')}
            >
              {profile.labels.map((label) => {
                const related = label.related.map(
                  (id) => labelById.get(id)?.name || unavailable,
                );
                const templateLabel = mappedLabels.get(label.id);
                return (
                  <li
                    key={label.id}
                    className='min-w-0 space-y-1 rounded-md border p-2'
                  >
                    <div className='flex flex-wrap items-baseline gap-x-2 gap-y-1'>
                      <span className='font-medium wrap-anywhere'>
                        {label.name}
                      </span>
                      <StatusBadge tone='neutral'>
                        {labelText(label.active ? 'active' : 'inactive')}
                      </StatusBadge>
                    </div>
                    <p className='text-sm wrap-anywhere'>
                      {[
                        labelText(label.kind),
                        symbols[label.icon]?.label
                          ? labelText(symbols[label.icon].label)
                          : unavailable,
                        colors[label.color]?.label
                          ? labelText(colors[label.color].label)
                          : unavailable,
                      ].join(' · ')}
                    </p>
                    <dl className='text-sm wrap-anywhere'>
                      <dt className='text-muted-foreground'>
                        {labelText('related')}
                      </dt>
                      <dd>{related.join(' · ') || none}</dd>
                      {templateLabel !== undefined && (
                        <>
                          <dt className='text-muted-foreground'>
                            {profileText('sourceLabel')}
                          </dt>
                          <dd>{templateLabel}</dd>
                        </>
                      )}
                    </dl>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </CollapsibleContent>
    </Disclosure>
  );
}
