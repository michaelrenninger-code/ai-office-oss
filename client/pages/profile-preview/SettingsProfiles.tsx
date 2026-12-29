import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '#components/ui/button';
import { useProfileTrail } from './profile-trail.js';
import { useNavigate } from 'react-router';
import {
  useCrmQuery,
  useCrmText,
  useLiveSessionUserId,
} from '#components/crm/api';
import type { OfficeClient, Catalog, Profile } from '../../c-contract.js';
import { ProfileSheet } from './Editor.js';
import { createProfileFromPreset, profilePresets } from './profile-presets.js';
import { blankProfile } from '../../c-transfer.js';
import { editorText } from '../../locales/c-editor.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import { buildSettingsNavigation } from '../../routing/route-navigation.js';
import { officeAreas } from '../settings/office-areas.js';
import { useOfficeDialogText } from '../settings/office-b-editor.js';
import type { Entry } from '../settings/office-directory.js';
import { ProfileTile } from './EditorDesign.js';

function useLocalProfiles() {
  const routes = useRouteTree();
  const { denied, loading } = useRouteAccess();
  const allowed =
    !loading &&
    !!officeAreas(buildSettingsNavigation(routes, denied))[6]?.some(
      (e) => e.route.name === 'crm-settings',
    );
  const query = useCrmQuery<Entry[]>('systemSettings/officeDirectory', allowed);
  return { query, allowed, loading };
}
export function SettingsProfiles({ catalog }: { catalog: Catalog }) {
  const { language } = useCrmText();
  const officeText = useOfficeDialogText();
  const navigate = useNavigate();
  const copy = editorText(language);
  const { query, allowed } = useLocalProfiles();
  const rows = query.data?.filter(
    (e) =>
      !e.bound &&
      !e.inactive &&
      !catalog.profiles.some((p) => p.id === e.profileId),
  );
  if (!allowed || query.isError || !rows?.length) return null;
  return (
    <section className='grid min-w-0 gap-3' aria-label={copy('localActive')}>
      <h2 className='text-lg font-bold'>{copy('localActive')}</h2>
      <div className='grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3'>
        {rows.map((e) => (
          <Button
            type='button'
            key={e.profileId}
            variant='ghost'
            className='h-auto min-w-0 justify-start overflow-hidden rounded-2xl p-0 whitespace-normal hover:shadow-md focus-visible:ring-inset'
            onClick={() =>
              void navigate(
                '/arbeitsprofile?local=' + encodeURIComponent(e.profileId),
              )
            }
          >
            <ProfileTile
              profile={{
                id: e.profileId,
                scope: '',
                draft: false,
                name: e.name,
                revision: e.revision,
                ...appearance(e),
              }}
              scope={officeText(
                'Lokales Einstellungsprofil',
                'Local settings profile',
              )}
              t={copy}
            />
          </Button>
        ))}
      </div>
    </section>
  );
}
function preset(e: Entry) {
  return (['representative', 'private', 'workshop'] as const)[e.kind];
}
function appearance(e: Entry) {
  const item = profilePresets.find((p) => p.key === preset(e));
  return (
    e.appearance ?? {
      icon: item?.icon ?? 'neutral',
      color: item?.color ?? 'navy',
    }
  );
}
export function LocalProfile({ id, api }: { id: string; api: OfficeClient }) {
  const { language } = useCrmText();
  const copy = editorText(language);
  const navigate = useNavigate();
  const owner = useLiveSessionUserId();
  const { allowed, loading } = useLocalProfiles();
  const [recent, setRecent] = useState<string[]>([]);
  const query = useQuery({
    queryKey: ['localProfile', owner, id, language],
    enabled: !!owner && allowed && !!api.localProfile,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async () => {
      const [catalog, { entry, current, tables }] = await Promise.all([
        api.catalog(),
        api.localProfile!(id),
      ]);
      if (entry.profileId !== id) throw Error();
      const template = preset(entry);
      const base: Profile = current ?? {
        ...(template
          ? createProfileFromPreset(template, language)
          : structuredClone(blankProfile)),
        ...appearance(entry),
        name: entry.name,
        id,
        revision: entry.revision,
        draft: false,
      };
      return {
        base,
        catalog,
        local: {
          owner: owner!,
          private: entry.private,
          initial: !current,
          tables,
        },
      };
    },
  });
  const close = () => void navigate('/arbeitsprofile', { replace: true });
  useProfileTrail(!query.data ? copy('edit') : undefined, close);
  if (!allowed || !owner || query.isError || !query.data)
    return (
      <p role='status' className='p-4'>
        {copy(loading || query.isLoading ? 'load' : 'localUnavailable')}
      </p>
    );
  return (
    <div className='profile-desk grid min-w-0 gap-4 p-4'>
      <ProfileSheet
        {...query.data}
        api={api}
        t={copy}
        recent={recent}
        rememberIcon={(icon) =>
          setRecent((r) => [icon, ...r.filter((i) => i !== icon)].slice(0, 5))
        }
        saved={() => {}}
        close={close}
        writable
        guidedStart
        language={language}
        initialStep={0}
      />
    </div>
  );
}
