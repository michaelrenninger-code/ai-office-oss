import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import type { MailRow } from '../../c-contract.js';

type Drag = {
  row: MailRow;
  x: number;
  y: number;
  startX: number;
  startY: number;
  target?: string;
};

export function useInboxDrag(
  onDrop: (row: MailRow, profileId: string) => void,
  version: number,
) {
  const [drag, setDrag] = useState<Drag>();
  const stop = useRef<() => void>(undefined);
  const suppressClick = useRef(false);
  // A drag may load a different message before release.
  const currentDrop = useRef(onDrop);
  useEffect(() => {
    currentDrop.current = onDrop;
  }, [onDrop]);

  useLayoutEffect(() => () => stop.current?.(), [version]);

  function start(
    event: PointerEvent<HTMLElement>,
    row: MailRow,
    handle: boolean,
  ) {
    if (
      event.button !== 0 ||
      !event.isPrimary ||
      (!handle && event.pointerType !== 'mouse')
    )
      return;
    if (stop.current) return;
    const { pointerId, clientX: startX, clientY: startY } = event;
    let active = false;
    suppressClick.current = false;

    function hit(x: number, y: number) {
      return document
        .elementFromPoint(x, y)
        ?.closest<HTMLButtonElement>('[data-inbox-drop]:not(:disabled)')
        ?.dataset.inboxDrop;
    }

    function move(next: globalThis.PointerEvent) {
      if (next.pointerId !== pointerId) return;
      const { clientX: x, clientY: y } = next;
      if (!active && Math.hypot(x - startX, y - startY) < 8) return;
      active = true;
      suppressClick.current = true;
      next.preventDefault();
      const scroll = document
        .elementFromPoint(x, y)
        ?.closest<HTMLElement>('[data-inbox-target-scroll]');
      if (scroll) {
        const { top, bottom } = scroll.getBoundingClientRect();
        if (y < top + 32) scroll.scrollTop -= 16;
        if (y > bottom - 32) scroll.scrollTop += 16;
      }
      setDrag({ x, y, startX, startY, row, target: hit(x, y) });
    }

    function release(next: globalThis.PointerEvent) {
      if (next.pointerId !== pointerId) return;
      const profileId = active ? hit(next.clientX, next.clientY) : undefined;
      cancel();
      if (profileId) currentDrop.current(row, profileId);
    }

    function escape(next: KeyboardEvent) {
      if (next.key === 'Escape' && active) {
        next.preventDefault();
        next.stopImmediatePropagation();
        cancel();
      }
    }

    // A second touch may be cancelled independently of the active drag.
    function cancelPointer(next: globalThis.PointerEvent) {
      if (next.pointerId === pointerId) cancel();
    }

    function cancel() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', cancelPointer);
      window.removeEventListener('resize', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape, true);
      stop.current = undefined;
      setDrag(undefined);
      if (active)
        window.setTimeout(() => {
          suppressClick.current = false;
        }, 0);
    }

    stop.current = cancel;
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', cancelPointer);
    window.addEventListener('resize', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape, true);
  }

  return { drag, start, suppressClick };
}
