import { Link, useLocation, type LinkProps } from 'react-router';
import {
  acquisitionPath,
  acquisitionHref,
  acquisitionArea,
  acquisitionSelection,
  validatedAcquisitionReturn,
} from './acquisition-navigation.js';

export function AcquisitionLink({
  to,
  ...props
}: Omit<LinkProps, 'to'> & { to: string }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const scope = acquisitionSelection(params);
  const origin =
    location.pathname === acquisitionPath
      ? acquisitionHref(scope, acquisitionArea(params.get('acquisitionView')))
      : validatedAcquisitionReturn(location.search);
  // Keep the normal CRM target and its own parameters. The return destination
  // is a search parameter so opening the same link in another tab works.
  const target = new URL(to, 'https://acquisition.invalid');
  const source = new URLSearchParams(origin?.split('?')[1]);
  if (origin && (source.has('projectId') || source.has('profileId'))) {
    target.searchParams.set('acquisitionReturn', origin);
    return (
      <Link to={target.pathname + target.search + target.hash} {...props} />
    );
  }
  return <Link to={to} {...props} />;
}
