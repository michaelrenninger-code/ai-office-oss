import { useLayoutEffect, useRef } from 'react';
import type { ChatMessage } from './transport.js';

// The keyboard can reduce the visual viewport without changing layout height.
// Leave pinch zoom and native panning intact when magnification is active.
export function useChatViewport() {
  const shell = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const root = shell.current;
    const viewport = window.visualViewport;
    if (!root || !viewport) return;
    const measure = () => {
      if (viewport.scale !== 1) {
        root.style.removeProperty('--talk-height');
        root.style.removeProperty('--talk-top');
        return;
      }
      root.style.setProperty(
        '--talk-height',
        Math.round(viewport.height) + 'px',
      );
      root.style.setProperty(
        '--talk-top',
        Math.round(viewport.offsetTop) + 'px',
      );
    };
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
    };
  }, []);
  return shell;
}

type Position = { id?: string; offset: number; top: number; end: boolean };

export function useTranscriptPosition(
  id: string | undefined,
  rows: ChatMessage[] | undefined,
  choosing: boolean,
) {
  const area = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, Position>());
  useLayoutEffect(() => {
    const pane = area.current;
    if (!pane || !id || !rows) return;
    const saved = positions.current;
    let width = pane.clientWidth;
    let height = pane.clientHeight;
    function remember() {
      if (!pane || !id || pane.clientHeight === 0) return;
      // Resizing may fire a browser scroll event before ResizeObserver.
      // Keep the old anchor until layout has settled.
      if (
        typeof ResizeObserver === 'function' &&
        (width !== pane.clientWidth || height !== pane.clientHeight)
      )
        return;
      const root = pane.getBoundingClientRect().top;
      const anchor = Array.from(
        pane.querySelectorAll<HTMLElement>('[data-chat-message]'),
      ).find((row) => row.getBoundingClientRect().bottom > root);
      saved.set(id, {
        id: anchor?.dataset.chatMessage,
        offset: anchor ? anchor.getBoundingClientRect().top - root : 0,
        top: pane.scrollTop,
        end: pane.scrollHeight - pane.scrollTop - pane.clientHeight <= 4,
      });
    }
    function restore() {
      if (!pane || !id || pane.clientHeight === 0) return;
      width = pane.clientWidth;
      height = pane.clientHeight;
      const previous = saved.get(id);
      if (!previous || previous.end) {
        pane.scrollTop = pane.scrollHeight;
      } else {
        const anchor = Array.from(
          pane.querySelectorAll<HTMLElement>('[data-chat-message]'),
        ).find((row) => row.dataset.chatMessage === previous.id);
        pane.scrollTop = anchor
          ? pane.scrollTop +
            anchor.getBoundingClientRect().top -
            pane.getBoundingClientRect().top -
            previous.offset
          : previous.top;
      }
      remember();
    }
    restore();
    pane.addEventListener('scroll', remember, { passive: true });
    const observer =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(restore)
        : undefined;
    observer?.observe(pane);
    if (pane.firstElementChild) observer?.observe(pane.firstElementChild);
    return () => {
      observer?.disconnect();
      pane.removeEventListener('scroll', remember);
    };
  }, [id, rows, choosing]);
  return area;
}
