import { Link, useSearchParams } from 'react-router';
import { useCrmText } from './api.js';
import { recordLinkClass } from './record-link-style.js';
import { reportReturnPath } from './list-navigation.js';
import { officeFormulaText } from '../../locales/office-formula.js';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import { ArrowLeft } from 'lucide-react';

export function ReportReturnLink() {
  const [params] = useSearchParams();
  const { language } = useCrmText();
  const routes = useRouteTree();
  const access = useRouteAccess();
  const path = reportReturnPath(params);
  const target = path && navigationDestination(path, routes, access);
  return target ? (
    <Link to={target} className={recordLinkClass}>
      <ArrowLeft aria-hidden className='me-1 size-4 shrink-0' />
      {officeFormulaText(language)('backReport')}
    </Link>
  ) : null;
}
