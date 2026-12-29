import { useAcquisitionSelection } from './acquisition-navigation.js';
import {
  Fragment,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useHref, useInRouterContext, useLocation } from 'react-router';
import {
  ClientApplicationContext,
  useApiClient,
  type Submission,
} from '@nocobase/app-client';
import { authorizationClientToken } from '@nocobase/app-plugin-authorization/client';
import {
  CrmReadAccess,
  isNativeCrmPath,
  useCrmAccessRevision,
  useEvidenceQuery,
} from './api.js';
import {
  FieldLabels,
  type LabelChange,
  type PersonalLabels,
} from './field-label-state.js';

const path = 'workspace/fieldLabels';
export function FieldLabelProvider({ children }: PropsWithChildren) {
  const routed = useInRouterContext();
  return routed ? (
    <RoutedLabels>{children}</RoutedLabels>
  ) : (
    <Labels nativeRoute={false}>{children}</Labels>
  );
}

function RoutedLabels({ children }: PropsWithChildren) {
  const { pathname, search } = useLocation();
  const origin = useAcquisitionSelection();
  const base = useHref('/');
  const params = new URLSearchParams(search);
  const desk = pathname === '/arbeitsprofile' && params.has('work');
  const ids = [
    ...(desk ? params.getAll('work') : []),
    ...(desk || origin.profileId || isNativeCrmPath(pathname)
      ? params.getAll('profileId')
      : []),
    ...(origin.profileId ? [origin.profileId] : []),
  ];
  // An ambiguous link must never reuse the previous profile.
  const requested = ids.some((id) => !id || id !== ids[0]) ? 'invalid' : ids[0];
  // The WhatsApp conversation keeps confirmation dialogs and drafts in local
  // state. A new access scope must retire them even if the page stays readable.
  const nativeRoute =
    isNativeCrmPath(pathname) || /^\/whatsapp(?:\/|$)/.test(pathname);
  return (
    <Labels
      nativeRoute={nativeRoute}
      requested={requested}
      base={base}
      refreshAccess={
        nativeRoute || /^\/(?:(?:reports|settings|inbox)\/?)?$/.test(pathname)
      }
    >
      {children}
    </Labels>
  );
}

function Labels({
  children,
  nativeRoute,
  refreshAccess = false,
  requested,
  base,
}: PropsWithChildren<{
  nativeRoute: boolean;
  refreshAccess?: boolean;
  requested?: string;
  base?: string;
}>) {
  const access = useCrmAccessRevision();
  const { refetch } = access;
  const services = useContext(ClientApplicationContext)?.services;
  useLayoutEffect(() => {
    if (!refreshAccess || !services?.has(authorizationClientToken)) return;
    // Page authorization can stay allowed when an action or field grant changes.
    return services.resolve(authorizationClientToken).onInvalidated(() => {
      void refetch();
    });
  }, [refreshAccess, services, refetch]);
  const client = useQueryClient();
  const { user, stamp } = access;
  // Keep the shell and native lists on the same ID across navigation and
  // reloads. Storage only supplies a preference. The server verifies each read.
  const key = user ? JSON.stringify(['office-tab', base, user]) : undefined;
  const [picked, setPicked] = useState<{ key: string; id?: string }>();
  if (key && (picked?.key !== key || (requested && requested !== picked.id))) {
    let id = requested;
    if (!id) {
      try {
        id = sessionStorage.getItem(key) || undefined;
      } catch {
        // In-memory selection still works when storage is disabled.
      }
    }
    setPicked({ key, id });
  } else if (!key && picked) setPicked(undefined);
  const workProfile = key && picked?.key === key ? picked.id : undefined;
  useLayoutEffect(() => {
    if (!base || !key || !workProfile) return;
    try {
      sessionStorage.setItem(key, workProfile);
    } catch {
      // The current tab retains its React state.
    }
  }, [base, key, workProfile]);
  const chooseWorkProfile = useCallback(
    (id: string) => {
      if (key && !requested) setPicked({ key, id });
    },
    [key, requested, setPicked],
  );
  const query = useEvidenceQuery<PersonalLabels>(path, Boolean(user));
  const api = useApiClient();
  const scope = stamp?.scope;
  // The router can reconnect list observers before React has rendered the
  // new grants. Wait for the shared revision check before reusing URL filters.
  const verifyListRead = useCallback(async () => {
    const key = ['crm', user, 'accessRevision'];
    if (client.getQueryState(key)?.fetchStatus === 'fetching')
      await refetch({ cancelRefetch: false });
    const current = client.getQueryState<{ scope: string }>(key);
    if (
      !scope ||
      current?.status !== 'success' ||
      current.data?.scope !== scope
    )
      throw new DOMException('Retired CRM list access', 'AbortError');
  }, [client, refetch, scope, user]);
  const lifetime = useRef<
    { user: typeof user; scope: typeof scope; signal: AbortSignal } | undefined
  >(undefined);
  const [recordFence, setRecordFence] = useState({
    user,
    scope,
    workProfile,
    generation: 0,
  });
  if (
    recordFence.user !== user ||
    recordFence.scope !== scope ||
    recordFence.workProfile !== workProfile
  ) {
    // Native CRM editors copy initial values into local state. Give their
    // subtree a new identity before any previously rendered draft can return.
    setRecordFence({
      user,
      scope,
      workProfile,
      generation:
        recordFence.generation + (nativeRoute && recordFence.scope ? 1 : 0),
    });
  }
  const previousScope = useRef(scope);
  useLayoutEffect(() => {
    const retired = previousScope.current;
    previousScope.current = scope;
    // React can replay effect cleanup while the grant is still current.
    if (retired && retired !== scope)
      client.removeQueries({
        predicate: ({ queryKey }) =>
          queryKey[0] === 'crm' && queryKey[3] === retired,
      });
  }, [client, scope]);

  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = { user, scope, signal: controller.signal };
    return () => controller.abort();
  }, [user, scope]);

  const update = async (input: LabelChange, submission: Submission) => {
    const verified = lifetime.current;
    if (
      !scope ||
      !verified ||
      verified.scope !== scope ||
      verified.user !== user ||
      verified.signal.aborted
    )
      throw new Error('Unverified field access');
    const current = verified.signal;
    try {
      const result = await submission.run(input, async (key, signal, json) => {
        current.throwIfAborted();
        const response = await api.request({
          path,
          method: 'POST',
          json,
          signal: AbortSignal.any([signal, current]),
          headers: { 'Idempotency-Key': key },
        });
        current.throwIfAborted();
        return response;
      });
      if (!result) throw new Error('Pending submission');
    } finally {
      if (!current.aborted) await query.refetch();
    }
  };
  return (
    <CrmReadAccess.Provider
      value={{
        ...access,
        nativeRoute,
        verifyListRead,
        workProfile,
        chooseWorkProfile: requested ? undefined : chooseWorkProfile,
      }}
    >
      <FieldLabels.Provider
        value={
          user && query.data
            ? {
                user,
                labels: query.data,
                update,
                busy: false,
                accessRevision: query.accessRevision,
              }
            : undefined
        }
      >
        <Fragment key={recordFence.generation}>{children}</Fragment>
      </FieldLabels.Provider>
    </CrmReadAccess.Provider>
  );
}
