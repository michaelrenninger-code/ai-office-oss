import { useContext, useLayoutEffect, useRef } from 'react';
import { CrmReadAccess } from '../../components/crm/api.js';
import type { Version } from './office-draft.js';

export function trialHistoryPath({ flowId, revision, definition }: Version) {
  const query = new URLSearchParams({
    flowId,
    revision: String(revision),
    profileId: definition.profileId,
  });
  return 'systemSettings/officeFlows/trial?' + query.toString();
}

// Only an invalidation signal crosses tabs. A new read always needs server access.
const signal = 'office-r14-access-change';
export function withdrawTrialAccess(profileId: string) {
  window.dispatchEvent(new CustomEvent(signal, { detail: profileId }));
  try {
    const channel = new BroadcastChannel(signal);
    channel.postMessage(profileId);
    channel.close();
  } catch {
    /* Background tabs also discard results on hide. */
  }
}
export function useTrialAccess(profileId: string | null, clear: () => void) {
  const generation = useRef(0);
  const access = useContext(CrmReadAccess);
  const user = access?.user,
    scope = access?.stamp?.scope;
  const previous = useRef({ user, scope });
  useLayoutEffect(() => {
    const prior = previous.current;
    previous.current = { user, scope };
    if (prior.user !== user || (prior.scope && prior.scope !== scope)) {
      generation.current++;
      clear();
    }
  }, [user, scope, clear]);
  useLayoutEffect(() => {
    const invalidate = () => {
      generation.current++;
    };
    const withdraw = () => {
      invalidate();
      clear();
    };
    const matches = (changed: unknown) =>
      typeof changed === 'string' &&
      (profileId === null || changed === profileId);
    const local = (event: Event) => {
      if (matches((event as CustomEvent<unknown>).detail)) withdraw();
    };
    const visibility = () => {
      if (document.hidden) withdraw();
    };
    window.addEventListener(signal, local);
    window.addEventListener('pagehide', withdraw);
    document.addEventListener('visibilitychange', visibility);
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(signal);
      channel.onmessage = (event: MessageEvent<unknown>) => {
        if (matches(event.data)) withdraw();
      };
    } catch {
      /* Storage restrictions can disable inter-tab messages. */
    }
    return () => {
      invalidate();
      channel?.close();
      window.removeEventListener(signal, local);
      window.removeEventListener('pagehide', withdraw);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [profileId, clear]);
  return generation;
}
