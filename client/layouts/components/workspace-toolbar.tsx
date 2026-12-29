import { createContext, useContext, useLayoutEffect, useState, type RefObject } from 'react';

// Application-owned toolbar host. Our page components portal their real
// controls into it; manufacturer components retain their own DOM and handlers.
export const WorkspaceToolbarContext = createContext<HTMLDivElement | null>(null);
function observeHost(host: HTMLElement, callback: () => void): () => void {
  callback();
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(callback);
  observer?.observe(host);
  window.addEventListener('resize', callback);
  return () => {
    observer?.disconnect();
    window.removeEventListener('resize', callback);
  };
}
export function useWorkspaceToolbar(enabled: boolean, minWidth = 240): HTMLDivElement | null {
  const host = useContext(WorkspaceToolbarContext);
  const [available, setAvailable] = useState(false);
  useLayoutEffect(() => {
    if (!host || !enabled) return;
    return observeHost(host, () => {
      const box = host.getBoundingClientRect();
      setAvailable(box.width >= minWidth && box.height > 0);
    });
  }, [host, enabled, minWidth]);
  return enabled && available ? host : null;
}

// A measured, reversible CSS alignment of the existing native page toolbar.
// No node is moved out of its React owner, and no event handler is replaced.
// On narrow displays or outside the app shell the original header is used.
export function useNativeWorkspaceToolbar(root: RefObject<HTMLDivElement | null>): void {
  const host = useContext(WorkspaceToolbarContext);
  useLayoutEffect(() => {
    const node = root.current;
    if (!host || !node) return;
    const clear = () => {
      delete node.dataset.aiOfficeNativeDocked;
      delete node.dataset.aiOfficeNativeRoomy;
      for (const key of ['left', 'top', 'width', 'height'])
        node.style.removeProperty('--ai-office-toolbar-' + key);
    };
    const stop = observeHost(host, () => {
      const box = host.getBoundingClientRect();
      if (box.width < 240 || box.height <= 0) { clear(); return; }
      node.style.setProperty('--ai-office-toolbar-left', box.left + 'px');
      node.style.setProperty('--ai-office-toolbar-top', box.top + 'px');
      node.style.setProperty('--ai-office-toolbar-width', box.width + 'px');
      node.style.setProperty('--ai-office-toolbar-height', box.height + 'px');
      node.dataset.aiOfficeNativeDocked = '';
      if (box.width >= 520) node.dataset.aiOfficeNativeRoomy = '';
      else delete node.dataset.aiOfficeNativeRoomy;
    });
    return () => { stop(); clear(); };
  }); // The native page may initially return a redirect instead of mounting its wrapper.
}

