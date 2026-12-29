import { Link } from 'react-router';
import {
  reachTone,
  reachKeys,
  facetValues,
} from '../../../server/providers/crm/reach.js';
import { useCrmText } from './api.js';
import type {
  Directory,
  DirectoryContact,
  DirectoryCompany,
} from '../../../server/providers/crm/next-directory.js';
import './demometal-directory.css';

export function ReachTags({ tags, hint }: { tags: string[]; hint?: string }) {
  const { text } = useCrmText();
  return (
    <span className='desk-reach-tags'>
      {tags
        .filter(
          (k) =>
            k !== 'mailSource' && k!=='mailDerived' &&
            !(k === 'mailUnverified' && tags.includes('mailDerived')) &&
            !(k === 'mailMissing' && tags.includes('mailPresent')) &&
            !(k === 'mailBlocked' && tags.includes('mailDemometal')),
        )
        .map((k) => (
          <span
            key={k}
            className='act-tag'
            data-label-tone={reachTone(k)}
            title={k === 'mailFailed' ? text('mailFailedHint') : hint}
          >
            {text(k)}
          </span>
        ))}
    </span>
  );
}
export function ContactReach({
  person: p,
  phone = false,
  includeNative = true,
  detail = false,
  directory,
  id,
}: {
  person?: DirectoryContact;
  phone?: boolean;
  includeNative?: boolean;
  detail?: boolean;
  directory?: Directory;
  id?: string;
}) {
  if (!p) return null;
  return (
    <span className='demometal-reach'>
      {detail && phone && p.phone && <span>{p.phone}</span>}
      {detail && (
        <>
          {includeNative && p.email && <span>{p.email}</span>}
          {p.original && (!includeNative || p.original !== p.email) && (
            <span>{p.original}</span>
          )}
          {p.candidate && p.candidate !== p.original && (
            <span>Kandidat · {p.candidate}</span>
          )}
          {p.proof && <span>Recherche · {p.proof}</span>}
        </>
      )}
      <ReachTags
        tags={
          directory && id
            ? facetValues(directory, 'contacts', id, 'reach')
            : reachKeys(p)
        }
        hint={[p.status, p.personStatus].filter(Boolean).join(' · ')}
      />
    </span>
  );
}
export function CompanyInfo({
  company: f,
  compact = false,
}: {
  company?: DirectoryCompany;
  compact?: boolean;
}) {
  if (!f) return null;
  return (
    <span className='demometal-info'>
      {f.website && (
        <span>{f.website.replace(/^https?:\/\//i, '').replace(/\/$/, '')}</span>
      )}
      {!compact && f.location && (
        <span className={compact ? 'demometal-preview' : ''} title={f.location}>
          {f.location}
        </span>
      )}
      {!compact && f.segment && <small>{f.segment}</small>}
      {!compact && f.products && (
        <span>
          <b>Produkte</b> · {f.products}
        </span>
      )}
      {!compact && f.decision && <small>DEMOMETAL · {f.decision}</small>}
    </span>
  );
}
export function CompanyPeople({
  directory: d,
  id,
}: {
  directory?: Directory;
  id: string;
}) {
  const ids = d?.companies[id]?.contacts;
  if (!d || !ids) return null;
  const tags = facetValues(d, 'companies', id, 'reach');
  if (!ids.length) return <ReachTags tags={tags} />;
  const people = ids
    .map((key) => d.contacts[key])
    .filter(Boolean)
    .sort(
      (a, b) =>
        Number(a.historical) - Number(b.historical) ||
        Number(b.primary) - Number(a.primary) ||
        Number(Boolean(b.email || b.original || b.phone)) -
          Number(Boolean(a.email || a.original || a.phone)),
    );
  const p = people[0];
  if (!p) return null;
  const personId = ids.find((key) => d.contacts[key] === p);
  return (
    <span className='demometal-info'>
      <span>
        {personId ? (
          <Link className='desk-person-link' to={'/contacts/' + personId}>
            {p.name}
          </Link>
        ) : (
          p.name
        )}
        {p.historical && <small> · Historisch</small>}
        {people.length > 1 && <small> · +{people.length - 1} weitere</small>}
      </span>

      <ReachTags tags={tags} />
    </span>
  );
}

export function DuplicateLink({ person }: { person?: DirectoryContact }) {
  const ref = person?.duplicate;
  return ref ? (
    <Link
      className='block text-xs underline underline-offset-2'
      onClick={(e) => e.stopPropagation()}
      to={'/contacts/' + ref.id}
    >
      Hauptkontakt {ref.key} öffnen
    </Link>
  ) : null;
}

export function MailScale({
  directory,
  entity,
  id,
}: {
  directory?: Directory;
  entity: string;
  id: string;
}) {
  const { text } = useCrmText();
  const age = directory?.ages?.[entity + '/' + id];
  if (!age) return null;
  return (
    <div className='desk-age'>
      {(['sent', 'pending'] as const).map((key) => {
        const n = age[key];
        if (n == null) return null;
        return (
          <div
            key={key}
            data-age={key === 'sent' ? 'sent' : n >= 7 ? 'late' : 'recent'}
            title={text(key === 'sent' ? 'ageSent' : 'ageHint')}
          >
            <span>
              {text(key === 'sent' ? 'ageOut' : 'agePending')} · {n}{' '}
              {text('ageDays')}
            </span>
            <div>
              <i style={{ width: Math.min(100, ((n + 1) * 100) / 31) + '%' }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
