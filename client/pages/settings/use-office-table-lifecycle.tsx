import { useEffect, useRef, useState } from 'react';
import { ReviewLifecycle } from './office-table-lifecycle.js';
import {
  currentOriginal,
  scope,
  type LifecycleTarget,
  type OpenLifecycle,
  type Profile,
} from './office-table-lifecycle-state.js';

export function useTableLifecycle(
  profile: Profile,
  onChanged?: (target: LifecycleTarget) => void,
) {
  const [picked, setPicked] = useState<{
    scope: string;
    target: LifecycleTarget;
  }>();
  const trigger = useRef<HTMLElement>(null);
  const fallback = useRef<HTMLHeadingElement>(null);
  const owner = scope(profile);
  const current =
    picked?.scope === owner &&
    picked &&
    currentOriginal(profile, picked.target);
  const destination = useRef<LifecycleTarget>(undefined);

  useEffect(() => {
    if (!picked || current) return;
    const frame = requestAnimationFrame(() => {
      setPicked(undefined);
      fallback.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [picked, current]);

  function finish(target?: LifecycleTarget) {
    destination.current = target;
    if (target) onChanged?.(target);
    setPicked(undefined);
    // The popup makes its parent surface inert until it has closed.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          active !== document.body &&
          active !== trigger.current &&
          active.isConnected
        )
          return;
        const completed = destination.current;
        const moved =
          completed &&
          document.querySelector<HTMLElement>(
            completed.fieldId
              ? `[data-lifecycle-original-field="${completed.fieldId}"]`
              : `[data-lifecycle-original-table="${completed.tableId}"]`,
          );
        const tableOrigin =
          completed &&
          document.querySelector<HTMLElement>(
            `[data-lifecycle-original-table="${completed.tableId}"]`,
          );
        const source = trigger.current?.isConnected
          ? trigger.current
          : tableOrigin;
        const first = moved && moved.getClientRects().length ? moved : source;
        if (
          first?.isConnected &&
          first.getClientRects().length &&
          !first.matches(':disabled')
        )
          first.focus({ preventScroll: true });
        else fallback.current?.focus({ preventScroll: true });
      }),
    );
  }
  const open: OpenLifecycle = (target, event) => {
    if (
      !owner ||
      profile.busy ||
      profile.uncertain ||
      !currentOriginal(profile, target)
    )
      return;
    trigger.current = event.currentTarget;
    destination.current = undefined;
    setPicked({ scope: owner, target });
  };
  return {
    open,
    fallback,
    dialog:
      current && picked && profile.data ? (
        <ReviewLifecycle
          data-office-cluster='dialog'
          key={JSON.stringify([picked.scope, picked.target])}
          profile={profile}
          target={picked.target}
          original={current}
          close={finish}
        />
      ) : null,
  };
}
