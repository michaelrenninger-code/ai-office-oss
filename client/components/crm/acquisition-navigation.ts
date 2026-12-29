import { useLocation } from 'react-router';

export const acquisitionPath = '/kaltakquise';
const acquisitionAreas = [
  'overview',
  'reports',
  'analysis',
  'list',
  'contacts',
  'pipeline',
  'timeline',
  'registers',
  'sample',
] as const;
export type AcquisitionArea = (typeof acquisitionAreas)[number];

export function acquisitionArea(value: string | null): AcquisitionArea {
  return acquisitionAreas.find((area) => area === value) ?? 'overview';
}

export type AcquisitionSelection = {
  projectId?: string;
  profileId?: string;
  mandate?: string;
};

export function acquisitionSelection(
  params: URLSearchParams,
  activeProfile?: string,
): AcquisitionSelection {
  // A plain sidebar destination follows the desk. A project bookmark is
  // resolved by its own authorized catalog, never by the last selected desk.
  const inherit =
    !params.has('projectId') &&
    !params.has('mandate') &&
    !params.has('profileId');
  return {
    projectId: params.get('projectId') || undefined,
    profileId: inherit ? activeProfile : params.get('profileId') || undefined,
    mandate: params.get('mandate') ?? undefined,
  };
}

export function acquisitionScopeSearch(
  search: URLSearchParams,
  { projectId, profileId, mandate }: AcquisitionSelection,
) {
  if (projectId) search.set('projectId', projectId);
  if (profileId) search.set('profileId', profileId);
  if (mandate !== undefined) search.set('mandate', mandate);
  return search;
}

export function acquisitionHref(
  selection: AcquisitionSelection,
  area: AcquisitionArea,
) {
  const params = acquisitionScopeSearch(new URLSearchParams(), selection);
  if (area !== 'overview') params.set('acquisitionView', area);
  return acquisitionPath + (params.size ? '?' + params.toString() : '');
}

export function validatedAcquisitionReturn(search: string): string | undefined {
  const target = new URLSearchParams(search).get('acquisitionReturn');
  if (!target || !/^\/kaltakquise(?:\?|$)/u.test(target)) return undefined;
  const params = new URLSearchParams(target.slice(acquisitionPath.length));
  return acquisitionHref(
    acquisitionSelection(params),
    acquisitionArea(params.get('acquisitionView')),
  );
}

export function useAcquisitionSelection() {
  const { pathname, search } = useLocation();
  const origin = validatedAcquisitionReturn(search);
  return acquisitionSelection(
    new URLSearchParams(
      pathname === acquisitionPath
        ? search
        : origin?.slice(acquisitionPath.length),
    ),
  );
}
