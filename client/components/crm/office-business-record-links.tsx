import { useAcquisitionSelection } from './acquisition-navigation.js';
import { businessAnchor } from './business-record-return.js';
import { PageControls } from '../../pages/settings/office-record-pages.js';
import { Input } from '#components/ui/input';
import { recordLinkClass } from './record-link-style.js';
import { drawerTrail } from './mail-record-trail.js';
import { CompanyDocumentArchive } from './company-document-archive.js';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import type { output } from 'zod';
import type { nativeLinks } from '../../../server/providers/crm/office-business-records.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { useTrialAccess } from '../../pages/settings/office-trial-access.js';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import { useCrmText, useEvidenceQuery, type Entity } from './api.js';

type BusinessLinks = output<typeof nativeLinks>;
type BusinessLink = BusinessLinks['rows'][number];

export function OfficeBusinessRecordLinks({
  entity,
  id,
  archiveOnly = false,
  selectedProfile,
}: {
  entity: Exclude<Entity, 'leads'>;
  id: string;
  archiveOnly?: boolean;
  selectedProfile?: string;
}) {
  const access = useRouteAccess();
  const routes = useRouteTree();
  const origin = useAcquisitionSelection();
  const profile = selectedProfile ?? origin.profileId;
  const mixed = Boolean(
    (origin.projectId && !origin.profileId) ||
    (selectedProfile &&
      origin.profileId &&
      selectedProfile !== origin.profileId),
  );
  const enabled =
    !mixed && Boolean(navigationDestination('/reports', routes, access));
  const query = useEvidenceQuery<BusinessLinks>(
    `systemSettings/officeProfile/nativeLinks?${new URLSearchParams({ entity, id, ...(profile ? { profileId: profile } : {}) })}`,
    enabled,
    profile,
    useId(),
  );
  const { accessScope, refetch } = query;
  const { language } = useCrmText();
  const location = useLocation();
  const restored = useRef<string | null>(null);
  const restore = useCallback(
    (element: HTMLAnchorElement) => {
      if (restored.current === location.key) return;
      restored.current = location.key;
      element.focus();
    },
    [location.key],
  );
  const heading = officeBusinessRecordText(language)('linkedBusiness');
  const [checking, setChecking] = useState(false);
  const verification = useRef(0);
  const refresh = useCallback(() => {
    if (!enabled || !accessScope) return;
    const request = ++verification.current;
    setChecking(true);
    if (document.hidden) return;
    void refetch().finally(() => {
      if (request === verification.current) setChecking(false);
    });
  }, [accessScope, enabled, refetch]);
  useTrialAccess(null, refresh);
  useEffect(() => {
    const show = () => {
      if (!document.hidden) refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', show);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', show);
    };
  }, [refresh]);

  if (
    !enabled ||
    !accessScope ||
    checking ||
    query.isFetching ||
    query.isPaused ||
    query.isError ||
    query.isPlaceholderData ||
    (profile && query.data?.rows.some((row) => row.profileId !== profile)) ||
    !query.data?.rows.length
  )
    return null;

  const archive = query.data.archive;
  const profiles = new Map(
    query.data.rows.map((row) => [row.profileId, row.profileName]),
  );
  const documents = archive?.profiles.map(
    ({ profileId }) =>
      (!selectedProfile || selectedProfile === profileId) &&
      profiles.has(profileId) && (
        <CompanyDocumentArchive
          key={profileId}
          profileId={profileId}
          profileName={profiles.get(profileId)}
          companyId={archive.companyId}
          source={{ entity, id }}
        />
      ),
  );
  if (archiveOnly) return <>{documents}</>;
  return (
    <section
      aria-label={heading}
      className='min-w-0 space-y-2 rounded-xl border border-border bg-card p-3 shadow-xs'
    >
      <h3 className='text-sm font-semibold'>{heading}</h3>
      {documents}
      <LinkedRows
        key={JSON.stringify([accessScope, entity, id, location.key])}
        rows={query.data.rows}
        target={entity + '/' + id}
        restore={restore}
      />
    </section>
  );
}

const pageSize = 10;
function LinkedRows({
  rows,
  target,
  restore,
}: {
  rows: BusinessLink[];
  target: string;
  restore: (element: HTMLAnchorElement) => void;
}) {
  const { language } = useCrmText();
  const text = officeBusinessRecordText(language);
  const location = useLocation();
  const { pathname, search, hash } = location;
  const state: unknown = location.state;
  const trail =
    pathname === '/mail'
      ? drawerTrail.safeParse(
          (state as { mailRecordTrail?: unknown } | null)?.mailRecordTrail,
        ).data
      : undefined;

  const anchor = businessAnchor.safeParse(
    (state as { businessAnchor?: unknown } | null)?.businessAnchor,
  ).data;
  const match =
    anchor?.target === target
      ? rows.findIndex(
          (row) =>
            row.recordId === anchor.recordId &&
            row.tableId === anchor.tableId &&
            row.profileId === anchor.profileId,
        )
      : -1;
  const [page, setPage] = useState(() =>
    Math.max(0, Math.floor(match / pageSize)),
  );
  const [term, setTerm] = useState('');
  const needle = term.trim().toLocaleLowerCase();
  const filtered = needle
    ? rows.filter((row) =>
        [row.profileName, row.tableName, row.recordName].some((value) =>
          value.toLocaleLowerCase().includes(needle),
        ),
      )
    : rows;
  const last = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const current = Math.min(page, last);
  const visible = filtered.slice(current * pageSize, (current + 1) * pageSize);
  const focus = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (focus.current) restore(focus.current);
  }, [restore]);
  const groups = new Map<string, BusinessLink[]>();
  for (const link of visible) {
    const key = `${link.profileId}/${link.tableId}`;
    const group = groups.get(key);
    if (group) group.push(link);
    else groups.set(key, [link]);
  }
  return (
    <>
      {rows.length > pageSize && (
        <Input
          type='search'
          className='min-h-11'
          aria-label={text('searchLinked')}
          placeholder={text('searchLinked')}
          maxLength={180}
          value={term}
          onChange={(event) => {
            setTerm(event.currentTarget.value);
            setPage(0);
          }}
        />
      )}
      {!filtered.length && <p role='status'>{text('noRecords')}</p>}
      {[...groups].map(([key, links]) => (
        <div key={key} className='min-w-0'>
          <p className='wrap-anywhere text-sm text-muted-foreground'>
            {links[0].profileName} · {links[0].tableName}
          </p>
          <ul>
            {links.map(({ profileId, tableId, recordId, recordName }) => {
              const params = new URLSearchParams({
                scope: 'mine',
                section: 'reports.formulas',
                formulaView: 'records',
                formulaProfile: profileId,
                formulaBusinessTable: tableId,
                formulaRecord: recordId,
              });
              return (
                <li key={recordId}>
                  <Link
                    ref={
                      rows[match]?.recordId === recordId &&
                      rows[match].profileId === profileId &&
                      rows[match].tableId === tableId
                        ? focus
                        : undefined
                    }
                    className={recordLinkClass}
                    to={`/reports?${params}`}
                    state={{
                      businessRecordOrigin: {
                        pathname,
                        search,
                        hash,
                        anchor: { profileId, tableId, recordId, target },
                      },
                      mailRecordTrail:
                        trail?.target === target ? trail : undefined,
                    }}
                  >
                    {recordName}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {last > 0 && (
        <PageControls
          current={current}
          last={last}
          size={pageSize}
          count={filtered.length}
          onPage={setPage}
          text={text}
        />
      )}
    </>
  );
}
