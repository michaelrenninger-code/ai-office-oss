import { useEffect, useState } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '#components/ui/button';
import { useProfileDesk } from '#components/crm/profile-desk';
import { useCrmText } from '#components/crm/api';
import type { Catalog } from '../../c-contract.js';
import { editorText } from '../../locales/c-editor.js';
import { ProfileTile } from '../profile-preview/EditorDesign.js';
import { useOfficeDialogText } from './office-b-editor.js';
import type { Entry } from './office-directory.js';

export function FlowProfileChoice({
  entries,
  choose,
  outdated = false,
}: {
  entries: Entry[];
  outdated?: boolean;
  choose: (id: string) => void;
}) {
  const { client, stamp, error } = useProfileDesk();
  const { language } = useCrmText();
  const officeText = useOfficeDialogText();
  const [loaded, setLoaded] = useState<{ scope: string; catalog?: Catalog }>();
  const scope = stamp?.scope;
  useEffect(() => {
    if (!scope) return;
    let active = true;
    void client.catalog().then(
      (catalog) => {
        if (active) setLoaded({ scope, catalog });
      },
      () => {
        if (active) setLoaded({ scope });
      },
    );
    return () => {
      active = false;
    };
  }, [client, scope]);
  const catalog = scope && loaded?.scope === scope ? loaded.catalog : undefined;
  const waiting = !error && (!scope || loaded?.scope !== scope);
  return (
    <main className='office-island profile-desk w-full overflow-auto p-5'>
      <h1 className='desk-title'>
        {officeText('Für welches Profil?', 'Which profile?')}
      </h1>
      <p className='my-3 text-sm text-muted-foreground'>
        {officeText(
          'Der Agent arbeitet nur im ausgewählten Profil.',
          'The agent works only in the selected profile.',
        )}
      </p>
      {outdated && (
        <p role='alert' className='mb-4 rounded-lg border bg-muted p-3 text-sm'>
          {officeText(
            'Diese Profilfassung ist nicht mehr verfügbar. Wähle das Profil erneut, um mit der aktuellen Fassung zu arbeiten.',
            'This profile version is unavailable. Select a profile again to work with the current version.',
          )}
        </p>
      )}
      {waiting ? (
        <p role='status'>
          {officeText('Profile werden geladen …', 'Loading profiles…')}
        </p>
      ) : (
        <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-3'>
          {entries.map((entry) => {
            const match = catalog?.profiles.find(
              (p) => p.id === entry.profileId && p.revision === entry.revision,
            );
            const inactive = entry.inactive || match?.draft;
            const profile = match ?? {
              id: entry.profileId,
              name: entry.name,
              scope: '',
              draft: false,
              icon: entry.private
                ? 'private'
                : (['sales', 'law', 'industry', 'neutral'][entry.kind] ??
                  'neutral'),
              color: 'copper',
            };
            const label = match
              ? catalog?.scopes.find((s) => s.id === match.scope)?.name
              : entry.bound
                ? officeText('Arbeitsprofil', 'Work profile')
                : officeText('Lokales Einstellungsprofil', 'Local settings profile');
            return (
              <Button
                key={entry.profileId}
                disabled={inactive}
                variant='ghost'
                type='button'
                className='h-auto min-w-0 flex-col items-stretch gap-0 overflow-hidden rounded-2xl border bg-card p-0 whitespace-normal shadow-sm hover:shadow-md focus-visible:ring-inset [&>span:first-child]:border-none [&>span:first-child]:shadow-none'
                onClick={() => choose(entry.profileId)}
                onPointerMove={(event) => {
                  if (event.pointerType !== 'mouse') return;
                  const tile =
                    event.currentTarget.querySelector<HTMLElement>(
                      '.desk-tile',
                    );
                  if (!tile) return;
                  const rect = tile.getBoundingClientRect();
                  tile.style.setProperty(
                    '--mx',
                    event.clientX - rect.left + 'px',
                  );
                  tile.style.setProperty(
                    '--my',
                    event.clientY - rect.top + 'px',
                  );
                }}
              >
                <ProfileTile
                  profile={profile}
                  scope={label ?? ''}
                  t={editorText(language)}
                  compact
                />
                <span className='mx-4 flex items-center justify-between border-t py-3 text-sm text-primary'>
                  {inactive
                    ? officeText(
                        'Inaktiv · in Arbeitsprofilen bearbeiten',
                        'Inactive · edit in work profiles',
                      )
                    : officeText('Auswählen', 'Select')}
                  {!inactive && <ArrowRight aria-hidden='true' />}
                </span>
              </Button>
            );
          })}
          <Link
            className='flex min-h-32 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-primary/50 text-primary hover:bg-accent'
            to='/arbeitsprofile'
          >
            <Plus />
            {officeText('Arbeitsprofile öffnen', 'Open work profiles')}
          </Link>
        </div>
      )}
    </main>
  );
}
