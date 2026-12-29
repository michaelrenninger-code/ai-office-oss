import { mailAddress } from './mail-target.js';
import { locationInfo } from './profile.js';
import type { Directory, DirectoryContact } from './next-directory.js';
export function companyMailBlocked(decision: string) {
  return decision.trim().toLowerCase() === 'gesperrt';
}

// Explicit states from the contact's evidence fields. Free-text notes and
// delivery diagnostics do not establish an opt-out.
export function contactMailBlocked(status: string, personStatus: string) {
  return [status, personStatus].some((value) =>
    /^(?:gesperrt|widerspruch(?: erfasst)?|opt[-_ ]?out|unsubscribe(?:d)?)$/iu.test(
      value.trim(),
    ),
  );
}

export function reachKeys(p: DirectoryContact) {
  const source = !!(p.original || p.candidate || p.proof);
  const address = mailAddress(p.email);
  const keys = [source || address ? 'mailPresent' : 'mailMissing'];
  keys.push(p.phone?.trim() ? 'phonePresent' : 'phoneMissing');
  if (p.historical) keys.push('mailFormer');
  if (p.candidate || /abgeleitet/i.test(p.status)) keys.push('mailDerived');
  if (/smtp|unzustell|zurückgelaufen|bounce/i.test(p.status))
    keys.push('mailFailed');
  if (/nicht verifiziert|unklar|ungeklärt/i.test(p.status))
    keys.push('mailUnverified');
  if (p.original || p.proof) keys.push('mailSource');
  if ((source && !address) || contactMailBlocked(p.status, p.personStatus))
    keys.push('mailBlocked');
  return keys;
}
export function facetValues(
  d: Directory,
  entity: string,
  id: string,
  field: string,
) {
  if (field === 'age') {
    const a = d.ages?.[entity + '/' + id];
    return [
      a?.sent == null
        ? 'ageNone'
        : a.sent < 7
          ? 'ageRecent'
          : a.sent < 30
            ? 'ageMonth'
            : 'ageOld',
      ...(a?.pending != null ? ['agePending'] : []),
    ];
  }
  const p = entity === 'contacts' ? d.contacts[id] : undefined;
  const company = d.companies[p ? p.companyId : id];
  if (field === 'region') return [company?.country || 'desk_unknown'];
  if (field === 'continent')
    return [locationInfo(company?.country || '')?.continent || 'desk_unknown'];
  if (field === 'sector') return [company?.sector || 'desk_unknown'];
  const people = p
    ? [p]
    : (company?.contacts ?? [])
        .map((k) => d.contacts[k])
        .filter((c) => c && !c.historical);
  if (field === 'insight') {
    // Disjoint groups. A recorded block always takes priority over outreach.
    if (p?.historical) return ['focusFormer'];
    if (
      (company && companyMailBlocked(company.decision)) ||
      (p && contactMailBlocked(p.status, p.personStatus))
    )
      return ['focusHold'];
    if (!people.length) return ['focusContact'];
    const age = d.ages?.[entity + '/' + id];
    if (age?.pending != null) return ['focusReply'];
    if (people.some((c) => reachKeys(c).includes('mailFailed')))
      return ['focusFailure'];
    if (
      !people.some(
        (c) => c.phone || c.original || c.candidate || c.email || c.proof,
      )
    )
      return ['focusDetails'];
    if (age?.sent == null) return ['focusFirst'];
    return [age.sent >= 30 ? 'focusReview' : 'focusRecent'];
  }
  if (field === 'level')
    return [
      ...new Set(people.map((c) => c.level || 'desk_unknown').filter(Boolean)),
    ];
  const keys = new Set(people.flatMap(reachKeys));
  if (!people.length) {
    keys.add('mailMissing');
    keys.add('phoneMissing');
  }
  if (entity === 'companies') {
    if (keys.has('phonePresent')) keys.delete('phoneMissing');
    if (keys.has('mailPresent')) keys.delete('mailMissing');
  }
  if (company && companyMailBlocked(company.decision) && !p?.historical)
    keys.add('mailDemometal');
  return [...keys];
}

import type { TimelineEvent } from './acquisition-timeline.js';
export type Recency = { sent?: number; pending?: number };
export function mailAges(events: TimelineEvent[], now = new Date()) {
  const today = Date.parse(
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now),
  );
  const result = new Map<string, Recency>();
  const replies = new Set<string>();
  for (const e of [...events].sort((a, b) => b.at.localeCompare(a.at))) {
    const sent = ['AUS', 'Ausgang'].includes(e.kind);
    if (!sent && !['EIN', 'Persönlich'].includes(e.kind)) continue;
    const days = (today - Date.parse(e.at.slice(0, 10))) / 86400000;
    if (!Number.isFinite(days) || days < 0) continue;
    const ids = e.people
      .filter((p) => p.contactId && p.role === (sent ? 'AN' : 'VON'))
      .map((p) => p.contactId!);
    if (!sent && !ids.length) continue;
    for (const key of [
      ...ids.map((id) => 'contacts/' + id),
      ...(e.companyId ? ['companies/' + e.companyId] : []),
    ]) {
      const row = result.get(key) ?? {};
      const thread = e.threadId ? key + '/' + e.threadId : '';
      if (sent) {
        row.sent ??= days;
        if (thread) replies.add(thread);
      } else if (thread && !replies.has(thread))
        row.pending = Math.max(row.pending ?? 0, days);
      result.set(key, row);
    }
  }
  return result;
}
export function reachTone(k: string) {
  return ['mailFailed', 'mailDemometal', 'mailBlocked'].includes(k)
    ? 'negative'
    : k === 'mailPresent' || k === 'phonePresent'
      ? 'positive'
      : k === 'mailSource'
        ? 'technical'
        : ['mailDerived', 'mailUnverified'].includes(k)
          ? 'warning'
          : 'neutral';
}
