import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';

export interface ControlView {
  profile: string;
  profileRevision?: number;
  query: string;
  kind: string;
  priority: string;
  profileDetails: boolean;
  openFlows: string[];
  flowAnchor?: string;
  focus?: string;
  source?: import('./office-source-list.js').SourceView;
}

export const emptyControlView: ControlView = {
  profile: '',
  source: undefined,
  query: '',
  kind: '',
  priority: '',
  profileDetails: false,
  openFlows: [],
  flowAnchor: undefined,
};

// Keep one return point per tab and verified access scope. Browser history
// carries neither matching terms nor record references.
const lastView = new WeakMap<
  QueryClient,
  { scope: string; locationKey: string; view: ControlView }
>();

export function useControlView(scope: string) {
  const client = useQueryClient();
  const { key: locationKey } = useLocation();
  const [view, setView] = useState(() => {
    const saved = lastView.get(client);
    return saved?.scope === scope && saved.locationKey === locationKey
      ? saved.view
      : emptyControlView;
  });
  const current = useRef(view);
  useLayoutEffect(() => {
    if (lastView.get(client)?.scope !== scope) lastView.delete(client);
  }, [client, scope]);
  const change = useCallback(
    (patch: Partial<ControlView>) => {
      const next = { ...current.current, ...patch };
      if ('query' in patch || 'kind' in patch || 'priority' in patch)
        next.flowAnchor = undefined;
      current.current = next;
      lastView.set(client, { scope, locationKey, view: next });
      setView(next);
    },
    [client, scope, locationKey],
  );
  return { view, change };
}

export function controlFlowKey(flowId: string, revision: number) {
  return JSON.stringify([flowId, revision]);
}
