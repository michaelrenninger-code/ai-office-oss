import { mailAddress } from '../../../server/providers/crm/mail-target.js';
import type {
  Catalog,
  MailDetail,
  Profile,
  Selection,
  Label,
} from '../../c-contract.js';

type Finding = { field: string; value: string; line: number };
// A profile and its live labels are the only allowed destinations. A plan is
// an editable proposal. It cannot grant access, send mail or commit changes.
export function assignmentPlan(
  mail: MailDetail & { signature?: Finding[] },
  profile: Profile,
  catalog: Catalog | undefined,
  afterAssignment?: string,
): Selection {
  const plan: Selection = {
    id: mail.id,
    revision: mail.revision,
    profileId: profile.id,
    profileRevision: profile.revision,
    ...(afterAssignment && { afterAssignment }),
  };
  if (profile.draft || !profile.accounts.includes(mail.account)) return plan;
  if (afterAssignment && filedContacts(mail, profile, catalog).hasMatch)
    return plan;
  const roles = profile.labels.filter((l) => l.active && l.kind === 'role');
  if (roles.length === 1) plan.roleId = roles[0].id;
  const types = assignmentChoices(profile, plan);
  if (types.contacts.length === 1) plan.contactType = types.contacts[0].id;
  const { companies } = assignmentChoices(profile, plan);
  if (companies.length === 1) plan.companyType = companies[0].id;
  if (!roles.length && !types.contacts.length && !types.companies.length)
    return plan;
  if (
    !catalog?.writeScopes?.includes(profile.scope) ||
    !mail.address ||
    (mail.replyTo &&
      mail.replyTo.toLowerCase() !== mail.address.toLowerCase()) ||
    /^(fw|fwd|wg|weiterleitung)\s*:/iu.test(mail.subject.trim())
  )
    return plan;
  const unique = (fields: string[], max = 160) => {
    const values = [
      ...new Set(
        (mail.signature ?? [])
          .filter((f) => fields.includes(f.field))
          .map((f) => f.value.trim()),
      ),
    ];
    return values.length === 1 && values[0] && values[0].length <= max
      ? values[0]
      : undefined;
  };
  const name =
    unique(['name']) ??
    (!mail.signature?.some((f) => f.field === 'name')
      ? mail.sender.trim()
      : undefined);
  if (name && name.length <= 160 && !/[<>@\p{Cc}\p{Cf}]/u.test(name))
    plan.newContact = name;
  plan.phone = unique(['phone', 'mobile']);
  plan.jobTitle = unique(['function']);
  const company = unique(['company']);
  if (company && !profile.personalOnly) {
    const matches = catalog.companies.filter(
      (c) =>
        c.scope === profile.scope &&
        c.name.trim().toLowerCase() === company.toLowerCase(),
    );
    if (matches.length === 1 && profile.companies.includes(matches[0].id))
      plan.companyId = matches[0].id;
    if (!matches.length) {
      plan.newCompany = company;
      plan.address = unique(['address'], 300);
      const site = unique(['website'], 300);
      if (site) plan.website = /^www\./i.test(site) ? 'https://' + site : site;
    }
  }
  return plan;
}

export function assignmentChoices(
  profile: Profile,
  selection: Partial<Selection>,
) {
  const active = profile.labels.filter((l) => l.active);
  const role = active.find(
    (l) => l.kind === 'role' && l.id === selection.roleId,
  );
  const linked = (label: Label | undefined, options: Label[]) => {
    const subset = options.filter((l) => label?.related.includes(l.id));
    return subset.length ? subset : options;
  };
  const contacts = linked(
    role,
    active.filter((l) => l.kind === 'contact'),
  );
  const selected = contacts.find((l) => l.id === selection.contactType);
  const companies = linked(
    role,
    active.filter((l) => l.kind === 'company'),
  );
  const references = active.filter(
    (l) => l.kind === 'company' && selected?.related.includes(l.id),
  );
  return {
    contacts,
    companies: references.length
      ? companies.filter((l) => references.includes(l))
      : companies,
  };
}

export function filedContacts(
  mail: MailDetail,
  profile: Profile,
  catalog?: Catalog,
) {
  const sender = mailAddress(mail.address);
  const matches = sender
    ? (catalog?.contacts ?? []).filter(
        (contact) =>
          contact.scope === profile.scope &&
          mailAddress(contact.email) === sender,
      )
    : [];
  const types = profile.labels.filter(
    (label) => label.active && label.kind === 'contact',
  );
  const allowed =
    !!catalog?.writeScopes?.includes(profile.scope) &&
    catalog.accounts.some(
      (account) => account.id === mail.account && !account.team,
    ) &&
    profile.accounts.includes(mail.account) &&
    !profile.draft;
  const options = allowed
    ? matches.flatMap((contact) => {
        if (!profile.contacts.includes(contact.id)) return [];
        const type = types.find((label) => label.id === contact.contactType);
        if (!type && (!contact.companyId || !types.length)) return [];
        const company =
          !profile.personalOnly && profile.companies.includes(contact.companyId)
            ? catalog?.companies.find(
                (item) =>
                  item.id === contact.companyId && item.scope === profile.scope,
              )
            : undefined;
        return [{ contact, type, company }];
      })
    : [];
  return { hasMatch: !!matches.length, options, types, allowed };
}

export function filedContactSelection(
  draft: Selection,
  option: ReturnType<typeof filedContacts>['options'][number] | undefined,
  types: Label[],
): Selection | undefined {
  if (
    !draft.afterAssignment ||
    !option ||
    draft.contactId !== option.contact.id
  )
    return;
  const contactType =
    option.type?.id ?? types.find(({ id }) => id === draft.contactType)?.id;
  if (!contactType) return;
  return {
    id: draft.id,
    revision: draft.revision,
    profileId: draft.profileId,
    profileRevision: draft.profileRevision,
    afterAssignment: draft.afterAssignment,
    contactId: option.contact.id,
    contactType,
    ...(option.company && { companyId: option.company.id }),
  };
}
