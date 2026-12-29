import { useLayoutEffect, useRef, useState } from 'react';

export type AcquisitionProject = {
  id: string;
  profileId: string;
  name: string;
  mandate: string;
  revision: number;
  logo?: string;
  protectsMandate?: boolean;
  status: 'active' | 'draft' | 'archived';
};

export type AcquisitionCatalog = {
  profiles: {
    id: string;
    name: string;
    mandate: string;
    profileOnly?: boolean;
    logo?: string;
  }[];
  projects: AcquisitionProject[];
  canManage: boolean;
  profileRequired?: boolean;
  needsReview?: boolean;
};

type Selection = { projectId?: string; profileId?: string; mandate?: string };

// Project-only bookmarks may recover their owning profile. Never infer a
// different profile from a label or from a conflicting URL parameter.
export function acquisitionPicker(
  catalog: AcquisitionCatalog,
  request: Selection,
) {
  const available = catalog.profiles.filter((item) => Boolean(item.mandate));
  const owner = catalog.projects.find(
    (item) => item.status === 'active' && item.id === request.projectId,
  )?.profileId;
  const profileId =
    request.profileId ?? (request.projectId ? owner : undefined);
  const profile = available.find((entry) => entry.id === profileId);
  const projects = profile
    ? catalog.projects.filter(
        (item) =>
          item.status === 'active' &&
          item.profileId === profile.id &&
          item.mandate === profile.mandate,
      )
    : [];
  const needsReview =
    projects.length > 1 ||
    (!profile && !!catalog.needsReview && !available.length);
  const selected = projects.length === 1 ? projects[0] : undefined;
  const invalid = Boolean(
    (request.profileId && !profile) ||
    (request.projectId && !needsReview && selected?.id !== request.projectId) ||
    (profile &&
      request.mandate !== undefined &&
      request.mandate !== profile.mandate),
  );
  return {
    available,
    profile,
    needsReview,
    project: invalid || needsReview ? undefined : selected,
    invalid,
  };
}

// Keep only working controls for this tab. The server always provides hit
// rows and permissions afresh. A changed access revision gets a fresh scope.
const controls = new Map<string, Map<string, unknown>>();

export function useAcquisitionControl<T>(
  scope: string | undefined,
  field: string,
  initial: T,
) {
  const [value, setValue] = useState<T>(() => {
    const existing = scope ? controls.get(scope) : undefined;
    return existing?.has(field) ? (existing.get(field) as T) : initial;
  });
  useLayoutEffect(() => {
    if (!scope) return;
    if (!controls.has(scope)) {
      if (controls.size >= 24) {
        const first = controls.keys().next().value;
        if (first) controls.delete(first);
      }
      controls.set(scope, new Map());
    }
    controls.get(scope)?.set(field, value);
  }, [scope, field, value]);
  return [value, setValue] as const;
}

type ViewPosition = {
  scrollTop: number;
  tableTop: number;
  tableLeft: number;
  focus?: string;
};
const positions = new Map<string, ViewPosition>();

export function useAcquisitionPosition(
  scope: string | undefined,
  ready: boolean,
) {
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = container.current;
    if (!scope || !ready || !node) return;
    const table = node.querySelector<HTMLElement>('.acq-table-scroll');
    const previous = positions.get(scope);
    if (previous) {
      node.scrollTop = previous.scrollTop;
      if (table) {
        table.scrollTop = previous.tableTop;
        table.scrollLeft = previous.tableLeft;
      }
      const focus = [
        ...node.querySelectorAll<HTMLElement>('[data-acq-focus]'),
      ].find((element) => element.dataset.acqFocus === previous.focus);
      // Do not steal focus from the project picker or a pressed view tab.
      if (node.ownerDocument.activeElement === node.ownerDocument.body)
        focus?.focus({ preventScroll: true });
    }
    const remember = () => {
      if (!positions.has(scope) && positions.size >= 72) {
        const first = positions.keys().next().value;
        if (first) positions.delete(first);
      }
      const active = node.ownerDocument.activeElement as HTMLElement | null;
      positions.set(scope, {
        scrollTop: node.scrollTop,
        tableTop: table?.scrollTop ?? 0,
        tableLeft: table?.scrollLeft ?? 0,
        focus: active?.dataset.acqFocus ?? positions.get(scope)?.focus,
      });
    };
    node.addEventListener('scroll', remember, true);
    node.addEventListener('focusin', remember);
    return () => {
      remember();
      node.removeEventListener('scroll', remember, true);
      node.removeEventListener('focusin', remember);
    };
  }, [scope, ready]);
  return container;
}
