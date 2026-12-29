import { useCallback, useEffect, useRef, useState } from 'react';

type ReturnAttempt = {
  control: HTMLButtonElement;
  verified: boolean;
  cancel: () => void;
};

export function useOriginalReturnFocus(available: boolean) {
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<ReturnAttempt | null>(null);
  const [completion, setCompletion] = useState(0);
  const cancel = useCallback(() => pending.current?.cancel(), []);

  useEffect(() => cancel, [cancel]);
  // Verification and re-enabling the control can land in separate commits.
  useEffect(() => {
    const attempt = pending.current;
    if (!available || !attempt?.verified) return;
    const { control } = attempt;
    const owner = control.ownerDocument;
    if (control.matches(':disabled')) return;
    attempt.cancel();
    const focused = owner.activeElement;
    if (
      trigger.current === control &&
      control.isConnected &&
      !owner.hidden &&
      (!focused || focused === owner.body || focused === owner.documentElement)
    )
      control.focus({ preventScroll: true });
  }, [available, completion]);

  function begin(dialog?: Element | null) {
    cancel();
    const control = trigger.current;
    if (!control) return;
    const owner = control.ownerDocument;
    const closing = dialog ?? owner.activeElement?.closest('[role=dialog]');
    const leave = (event: Event) => {
      const target = event.target as Node | null;
      if (
        target &&
        target !== control &&
        !closing?.contains(target) &&
        (event.type !== 'focusin' ||
          (target !== owner.body && target !== owner.documentElement))
      )
        attempt.cancel();
    };
    const hide = () => {
      if (owner.hidden) attempt.cancel();
    };
    const attempt: ReturnAttempt = {
      control,
      verified: false,
      cancel() {
        owner.removeEventListener('focusin', leave);
        owner.removeEventListener('pointerdown', leave, true);
        owner.removeEventListener('visibilitychange', hide);
        owner.defaultView?.removeEventListener('pagehide', attempt.cancel);
        if (pending.current === attempt) pending.current = null;
      },
    };
    pending.current = attempt;
    owner.addEventListener('focusin', leave);
    owner.addEventListener('pointerdown', leave, true);
    owner.addEventListener('visibilitychange', hide);
    owner.defaultView?.addEventListener('pagehide', attempt.cancel);
    return (verified?: boolean) => {
      if (pending.current !== attempt) return;
      if (!verified || !control.isConnected) {
        attempt.cancel();
        return;
      }
      attempt.verified = true;
      setCompletion((previous) => previous + 1);
    };
  }

  return { trigger, begin, cancel };
}
