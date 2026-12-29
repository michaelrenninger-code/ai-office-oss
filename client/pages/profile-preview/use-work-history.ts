import { createUuid } from '@nocobase/app-client';
import { useCallback, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import type { WorkFilters } from './Modules.js';
import { useTrialAccess } from '../settings/office-trial-access.js';

function depth(filters: WorkFilters) {
  return (
    (filters.taskId || filters.entryId ? 1 : 0) +
    (filters.trail?.length ?? 0) +
    (filters.phoneId ? 1 : 0)
  );
}
function selectionPath(filters: WorkFilters) {
  return JSON.stringify([
    filters.taskId,
    filters.entryId,
    filters.kind,
    filters.mailSource?.account,
    filters.mailSource?.revision,
    filters.trail?.map((link) =>
      link.kind === 'mail'
        ? [link.kind, link.id, link.account, link.revision]
        : [link.kind, link.id],
    ) ?? [],
    filters.phoneId,
  ]);
}

function canResume(filters: WorkFilters) {
  const level = depth(filters);
  return level === 0 || (level === 1 && !!filters.taskId);
}

type Entry = { filters: WorkFilters; parent?: string };
type Memory = {
  visits: Record<string, Entry>;
  recent: Record<string, WorkFilters>;
};
const empty = { company: '', search: '' };
const initialMemory: Memory = { visits: {}, recent: {} };
// Lifetime is the current access scope. Browser history receives only an
// opaque key, never a search term, contact, task or document.
export function useWorkHistory(context: string, profileId: string) {
  const location = useLocation();
  const navigate = useNavigate();
  const [memory, setMemory] = useState<Memory>(initialMemory);
  const clear = useCallback(() => setMemory(initialMemory), []);
  useTrialAccess(profileId, clear);
  const state: unknown = location.state;
  const marker =
    state && typeof state === 'object' && 'officeTask' in state
      ? state.officeTask
      : undefined;
  const key = JSON.stringify([
    context,
    typeof marker === 'string' ? marker : location.key,
  ]);
  const entry = memory.visits[key];
  const filters = entry?.filters ?? memory.recent[context] ?? empty;
  // Explicit profile changes may resume the root task. Related records and
  // telephone panels still require revisiting their own browser entry.
  const rememberWork = canResume(filters) && memory.recent[context] !== filters;
  if (!entry || rememberWork) {
    setMemory((old) => ({
      visits: entry ? old.visits : { ...old.visits, [key]: { filters } },
      recent: rememberWork ? { ...old.recent, [context]: filters } : old.recent,
    }));
  }
  function change(next: WorkFilters) {
    if (depth(next) > depth(filters)) {
      const token = createUuid();
      const destination = JSON.stringify([context, token]);
      setMemory((old) => ({
        ...old,
        visits: {
          ...old.visits,
          ...(next.phoneId && {
            [key]: {
              ...old.visits[key],
              filters: { ...filters, phoneReturnId: next.phoneId },
            },
          }),
          [destination]: { filters: next, parent: key },
        },
      }));
      void navigate(
        {
          pathname: location.pathname,
          search: location.search,
          hash: location.hash,
        },
        { state: { officeTask: token }, preventScrollReset: true },
      );
      return;
    }
    if (depth(next) < depth(filters)) {
      // Only step back to a known ancestor for this selection. The ancestor
      // already holds its own list filters, page and return anchor.
      const requestedPath = selectionPath(next);
      let parent = entry?.parent;
      let distance = 1;
      while (parent) {
        const ancestor = memory.visits[parent];
        if (!ancestor) break;
        if (selectionPath(ancestor.filters) === requestedPath) {
          void navigate(-distance);
          return;
        }
        parent = ancestor.parent;
        distance++;
      }
    }
    setMemory((old) => ({
      visits: { ...old.visits, [key]: { ...old.visits[key], filters: next } },
      recent: canResume(next) ? { ...old.recent, [context]: next } : old.recent,
    }));
  }
  return { filters, change };
}
