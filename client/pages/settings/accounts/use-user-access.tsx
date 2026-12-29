import {
  useAuthorizationRevision,
  useCan,
} from '@nocobase/app-plugin-authorization/client';
import type { ManagedUser } from '@nocobase/app-plugin-users/client';
import { useCallback, useState } from 'react';
import { useLiveSessionUserId } from '../../../components/crm/api.js';
import { officeUserAccessText } from '../../../locales/office-user-access.js';
import { UserAccess } from './user-access.js';

type Recipient = Pick<ManagedUser, 'id' | 'name'>;

/** Keep the inspector behind the same unrestricted check as its own native page. */
export function useUserAccess(
  users: readonly Recipient[],
  locale: string,
  fallbackFocus: () => HTMLElement | null,
) {
  const viewer = useLiveSessionUserId();
  const revision = useAuthorizationRevision();
  const grant = useCan('unrestricted', { enabled: !!viewer });
  const allowed = !!viewer && grant.can && !grant.isPending && !grant.error;
  const [selection, setSelection] = useState<{
    viewer: string;
    recipient: string;
    open: boolean;
    trigger: HTMLElement | null;
  }>();
  const user = users.find(({ id }) => id === selection?.recipient);
  if (
    selection &&
    (selection.viewer !== viewer || (!grant.isPending && !allowed) || !user)
  )
    setSelection(undefined);
  const open = useCallback(
    (recipient: string) => {
      if (!viewer || !allowed) return;
      const active = document.activeElement;
      const triggerId = active
        ?.closest('[role="menu"]')
        ?.getAttribute('aria-labelledby');
      const trigger = triggerId ? document.getElementById(triggerId) : null;
      setSelection({ viewer, recipient, open: true, trigger });
    },
    [viewer, allowed],
  );
  const close = () =>
    setSelection((current) => current && { ...current, open: false });
  return {
    open: allowed ? open : undefined,
    label: officeUserAccessText(locale)('open'),
    dialog:
      allowed && selection?.viewer === viewer && user && selection ? (
        <UserAccess
          data-office-cluster='dialog'
          user={user}
          locale={locale}
          revision={revision}
          open={selection.open}
          close={close}
          returnFocus={() =>
            selection.trigger?.isConnected ? selection.trigger : fallbackFocus()
          }
        />
      ) : null,
  };
}
