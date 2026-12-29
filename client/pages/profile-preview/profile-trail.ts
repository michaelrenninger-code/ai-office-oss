import { usePageBreadcrumb } from '@nocobase/app-client';
import { useEffect } from 'react';
import { useCrmText } from '#components/crm/api';
import { editorText } from '../../locales/c-editor.js';

// The editor and its parent share one route. Keep real links for new tabs,
// but use the editor's existing discard guard on an ordinary return.
export function useProfileTrail(title: string | undefined, leave: () => void) {
  const { language } = useCrmText();
  const home = editorText(language)('overview');
  const active =
    !!title && /\/arbeitsprofile\/?$/.test(window.location.pathname);
  usePageBreadcrumb(
    active
      ? [{ label: home, to: '/arbeitsprofile' }, { label: title }]
      : undefined,
  );
  useEffect(() => {
    if (!active) return;
    function follow(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      )
        return;
      const link = event.target.closest<HTMLAnchorElement>(
        '[data-slot="breadcrumb"] a',
      );
      if (
        !link ||
        link.origin !== window.location.origin ||
        link.pathname !== window.location.pathname ||
        link.search ||
        link.hash
      )
        return;
      event.preventDefault();
      leave();
    }
    document.addEventListener('click', follow, true);
    return () => document.removeEventListener('click', follow, true);
  }, [active, leave]);
}
