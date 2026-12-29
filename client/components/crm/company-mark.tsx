import { useEvidenceQuery } from './api.js';
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { Building2 } from 'lucide-react';
import type { Directory } from '../../../server/providers/crm/next-directory.js';
import { useDirectory } from './directory-data.js';

import { websiteHost } from './website-host.js';
function companyIndex(directory?: Directory) {
  const companies = new Map<string, string>();
  for (const [id, c] of Object.entries(directory?.companies ?? {})) {
    const host = websiteHost(c.website || '');
    if (host) companies.set(id, host);
  }
  return {
    companies,
    contacts: directory?.contacts,
    hosts: new Set(companies.values()),
  };
}
const Index = createContext(companyIndex());
export function CompanyMarkProvider({ children }: PropsWithChildren) {
  const directory = useDirectory().data;
  const index = useMemo(() => companyIndex(directory), [directory]);
  return <Index.Provider value={index}>{children}</Index.Provider>;
}
const icon = (host: string) =>
  'https://www.google.com/s2/favicons?sz=64&domain=' + encodeURIComponent(host);
function CachedIcon({ id }: { id: string }) {
  const { data } = useEvidenceQuery<string>(
    'workspace/next/companyIcon?id=' + encodeURIComponent(id),
  );
  const [failed, setFailed] = useState(false);
  if (!data || failed)
    return (
      <Building2
        aria-hidden
        className='me-1.5 inline-block size-4 align-text-bottom text-muted-foreground'
      />
    );
  return (
    <img
      alt=''
      width={18}
      height={18}
      className='me-1.5 inline-block size-4.5 rounded-sm bg-background object-contain align-text-bottom'
      src={data}
      onError={() => setFailed(true)}
    />
  );
}
export function CompanyMark({ entity, id }: { entity: string; id: string }) {
  const { companies, contacts } = useContext(Index);
  const [failed, setFailed] = useState('');
  const [retry, setRetry] = useState('');
  if (entity !== 'companies' && entity !== 'contacts') return null;
  const host = companies.get(
    entity === 'companies' ? id : (contacts?.[id]?.companyId ?? ''),
  );
  if (host && failed === host)
    return (
      <CachedIcon
        id={entity === 'companies' ? id : (contacts?.[id]?.companyId ?? '')}
      />
    );
  if (!host)
    return (
      <Building2
        data-mark-status='no-website'
        aria-hidden
        className='me-1.5 inline-block size-4 align-text-bottom text-muted-foreground'
      />
    );
  return (
    <img
      alt=''
      width={18}
      height={18}
      loading='lazy'
      decoding='async'
      referrerPolicy='no-referrer'
      className='me-1.5 inline-block size-4.5 rounded-sm bg-background object-contain align-text-bottom'
      src={
        retry === host
          ? 'https://t0.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&size=64&url=https://' +
            encodeURIComponent(host)
          : icon(host)
      }
      onError={() => (retry === host ? setFailed(host) : setRetry(host))}
    />
  );
}
export function CompanyName({
  id,
  name,
  compact = false,
}: {
  id: string;
  name: string;
  compact?: boolean;
}) {
  if (!name) return null;
  return (
    <span
      className='office-company-name'
      data-compact={compact || undefined}
      title={name}
    >
      <span className='office-company-icon'>
        <CompanyMark entity='companies' id={id} />
      </span>
      <span className='office-company-caption'>{name}</span>
    </span>
  );
}
export function MailCompanyStyles() {
  const { hosts } = useContext(Index);
  const rules = useMemo(() => {
    if (!hosts.size) return '';
    // The native list exposes formatted sender addresses in title attributes.
    // Only CRM website hostnames can become image URLs. Never interpolate mail text.
    return Array.from(hosts, (host) => {
      const ends = ['@' + host, '@' + host + '>', '.' + host, '.' + host + '>'];
      const selectors = ends.map((end) => '[title$="' + end + '" i]').join(',');
      return (
        '.ai-office-mail-workspace [data-slot="mail-list-pane"] button:has(>div:first-child>span:is(' +
        selectors +
        ')){--office-mail-tone:var(--foreground);--office-mail-edge:var(--primary);--office-mail-tint:var(--background)}'
      );
    }).join('\n');
  }, [hosts]);
  return rules ? <style>{rules}</style> : null;
}
