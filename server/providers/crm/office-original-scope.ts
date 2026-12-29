import type {
  OriginalCandidate,
  OriginalContext,
} from './office-original-contract.js';

// A domain review may omit the native company (e.g. quotes) or nest it
// under the request. Check the original relationship independently of
// the evaluator payload and never infer identity from labels or citations.
export function selectedOriginals(
  rows: OriginalCandidate[],
  selection: { companies: string[]; contacts: string[] },
  anchor: Pick<OriginalContext, 'context' | 'mail' | 'calendar'>,
) {
  const companies = new Set(selection.companies);
  const contacts = new Set(selection.contacts);
  return rows.filter(({ fields, context, mail, calendar }) => {
    const company =
      context?.entity === 'companies' ? context.id : fields.companyId;
    const contact =
      context?.entity === 'contacts' ? context.id : fields.contactId;
    if (typeof company !== 'string' || !companies.has(company)) return false;
    if (fields.companyId !== undefined && fields.companyId !== company)
      return false;
    if (fields.contactId !== undefined && fields.contactId !== contact)
      return false;
    if (
      contact !== undefined &&
      (typeof contact !== 'string' || !contacts.has(contact))
    )
      return false;
    if (
      anchor.context &&
      (anchor.context.entity === 'companies' ? company : contact) !==
        anchor.context.id
    )
      return false;
    if (
      anchor.mail &&
      (mail?.accountId !== anchor.mail.accountId ||
        mail.messageId !== anchor.mail.messageId)
    )
      return false;
    if (
      anchor.calendar &&
      (calendar?.taskId !== anchor.calendar.taskId ||
        Date.parse(calendar.start) !== Date.parse(anchor.calendar.start))
    )
      return false;
    return true;
  });
}
