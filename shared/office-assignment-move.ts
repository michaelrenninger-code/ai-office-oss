import type { Label, MoveLabels, Profile } from '../client/c-contract.js';

// A move preserves the kinds of classification. Choices in one profile
// have no implicit counterpart in another, including equal display names.
export function moveLabels(
  profile: Pick<Profile, 'labels'>,
  from: MoveLabels,
  chosen: MoveLabels = {},
) {
  const byId = new Map(profile.labels.map((l) => [l.id, l]));
  const active = profile.labels.filter((l) => l.active);
  const contacts = active.filter((l) => l.kind === 'contact');
  const companies = active.filter((l) => l.kind === 'company');
  const references = new Map(
    active.map((label) => [
      label,
      {
        company: new Set(
          label.related.filter((id) => byId.get(id)?.kind === 'company'),
        ),
        contact: new Set(
          label.related.filter((id) => byId.get(id)?.kind === 'contact'),
        ),
      },
    ]),
  );
  function permits(
    label: Label | undefined,
    kind: 'contact' | 'company',
    option?: Label,
  ) {
    const required = label && references.get(label)?.[kind];
    return !required?.size || (!!option && required.has(option.id));
  }
  function canFinish(role?: Label, contact?: Label) {
    return from.companyType
      ? companies.some(
          (l) => permits(role, 'company', l) && permits(contact, 'company', l),
        )
      : permits(role, 'company') && permits(contact, 'company');
  }
  function compatible(role: Label | undefined, person: Label) {
    return permits(role, 'contact', person) && canFinish(role, person);
  }
  const roles = from.roleId
    ? active.filter(
        (l) =>
          l.kind === 'role' &&
          l.related.every((id) =>
            ['company', 'contact'].includes(byId.get(id)?.kind ?? ''),
          ) &&
          (from.contactType
            ? contacts.some((person) => compatible(l, person))
            : permits(l, 'contact') && canFinish(l)),
      )
    : [];
  const role = roles.find((l) => l.id === chosen.roleId);
  const people =
    from.contactType && (!from.roleId || role)
      ? contacts.filter((person) => compatible(role, person))
      : [];
  const person = people.find((l) => l.id === chosen.contactType);
  const firms =
    from.companyType && (!from.roleId || role) && (!from.contactType || person)
      ? companies.filter(
          (l) => permits(role, 'company', l) && permits(person, 'company', l),
        )
      : [];
  const firm = firms.find((l) => l.id === chosen.companyType);
  const possible = from.roleId
    ? roles.length > 0
    : from.contactType
      ? people.length > 0
      : !from.companyType || firms.length > 0;
  const valid =
    possible &&
    (from.roleId ? !!role : !chosen.roleId) &&
    (from.contactType ? !!person : !chosen.contactType) &&
    (from.companyType ? !!firm : !chosen.companyType);
  return { roles, people, firms, role, person, firm, possible, valid };
}
