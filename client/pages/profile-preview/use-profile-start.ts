import { useState } from 'react';
import { useHref } from 'react-router';
import { useLiveSessionUserId } from '#components/crm/api';
import { availableSection, type ModuleName } from '../../c-modules.js';

// A local preference is a module name only. The catalog still authorizes each visit.
export function useProfileStart(
  profile: { id: string; personalOnly?: boolean } | undefined,
  requested: string | null,
) {
  const user = useLiveSessionUserId();
  const base = useHref('/');
  const key =
    user && profile
      ? 'ai-office:start:' + JSON.stringify([base, user, profile.id])
      : '';
  function read() {
    try {
      return {
        key,
        saved: key ? localStorage.getItem(key) : null,
        failed: false,
      };
    } catch {
      return { key, saved: null, failed: true };
    }
  }
  const [stored, setStored] = useState(read);
  const state = stored.key === key ? stored : read();
  if (state !== stored) setStored(state);
  const saved = availableSection(state.saved, profile?.personalOnly);
  const section: ModuleName =
    availableSection(requested ?? saved ?? null, profile?.personalOnly) ??
    'tasks';
  const active = saved === section;
  function toggle() {
    if (!key) return;
    try {
      if (active) localStorage.removeItem(key);
      else localStorage.setItem(key, section);
      setStored({ key, saved: active ? null : section, failed: false });
    } catch {
      setStored({ ...state, failed: true });
    }
  }
  return { section, active, toggle, enabled: !!key, failed: state.failed };
}
