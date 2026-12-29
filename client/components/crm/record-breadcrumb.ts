import { usePageBreadcrumb } from '@nocobase/app-client';
import { useMemo } from 'react';
import { useLocation } from 'react-router';
import { validatedAcquisitionReturn } from './acquisition-navigation.js';
import { acquisitionProjectText } from '../../locales/crm/acquisition-projects.js';
import { useAncestorSearch } from '../../routing/route-context.js';
import { useCrmText, type Entity } from './api.js';

// Record and list are separate registered routes. Link the list explicitly
// and use only its remembered search, never a record's query or an opaque ID.
// Drawer content must leave the underlying page's trail in place.
export function useRecordBreadcrumb(
  entity: Entity,
  active: boolean,
  name?: string,
): void {
  const { text, language } = useCrmText();
  const acquisition = validatedAcquisitionReturn(useLocation().search);
  const acquisitionLabel = acquisitionProjectText(language).project;
  const label = text(`entities.${entity}`);
  const title = name?.trim() || text('detailsGroup');
  const pathname = '/' + entity;
  const search = useAncestorSearch(pathname, []);
  const levels = useMemo(
    () =>
      active
        ? [
            acquisition
              ? { label: acquisitionLabel, to: acquisition }
              : { label, to: { pathname, search } },
            { label: title },
          ]
        : undefined,
    [active, acquisition, acquisitionLabel, label, pathname, search, title],
  );
  usePageBreadcrumb(levels);
}
