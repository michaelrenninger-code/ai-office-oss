import type { Row } from '@nocobase/db';
import { z } from 'zod';
import { mandateAccess } from './acquisition-access.js';
import type { Actor } from './authorization.js';
import { industrialIndustry } from './industry-catalog.js';
import { mailAddress } from './mail-target.js';
import { CrmError, toText } from './schema.js';
import type { CrmService } from './service.js';

const recordId = z.uuid();
export const recipientLimit = 50;
export const recipientSelection = z
  .strictObject({
    entry: z.enum(['crm', 'acquisition', 'chat']),
    mandateId: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    industries: z.array(z.string().trim().min(1).max(100)).min(1).max(30),
    contactIds: z.array(recordId).min(1).max(100).optional(),
  })
  .refine(({ entry, mandateId }) => entry !== 'acquisition' || !!mandateId);

type Selection = z.infer<typeof recipientSelection>;

const industryKey = (value: string) =>
  industrialIndustry(value)?.code ??
  value.normalize('NFKC').trim().toLowerCase();

export async function assertRecipientMandate(
  service: CrmService,
  actor: Actor,
  mandateId: string,
) {
  const { read } = await mandateAccess(service.database.query(), actor);
  if (!read.some(({ id }) => id === mandateId))
    throw new CrmError('forbidden', 403);
}

export async function selectRecipients(
  service: CrmService,
  actor: Actor,
  selection: Selection,
) {
  const selected = new Set(selection.industries.map(industryKey));
  const companies = new Map<string, Row>();
  const targets: {
    id: string;
    address: string;
    companyId: string;
    companyUpdatedAt: string;
    updatedAt: string;
  }[] = [];
  if (selection.mandateId)
    await assertRecipientMandate(service, actor, selection.mandateId);
  for (let page = 1; ; page++) {
    const { data, total } = await service.list(actor, 'contacts', {
      ids: selection.contactIds?.join(','),
      employed: 'true',
      page,
      pageSize: 200,
      sort: '-createdAt',
    });
    const current = data.filter(
      (contact) =>
        (contact.employed === true || contact.employed === 1) &&
        contact.companyId &&
        contact.name &&
        mailAddress(contact.email),
    );
    const companyIds = [
      ...new Set(current.map(({ companyId }) => toText(companyId))),
    ].filter((id) => !companies.has(id));
    if (companyIds.length) {
      // Cache inaccessible companies as empty as well, so they never
      // contribute a name or an industry to the caller's selection.
      for (const id of companyIds) companies.set(id, {});
      const { data: visible } = await service.list(actor, 'companies', {
        ids: companyIds.join(','),
        pageSize: companyIds.length,
        sort: '-createdAt',
      });
      for (const company of visible) companies.set(toText(company.id), company);
    }
    const matches = current.filter(({ companyId }) => {
      const company = companies.get(toText(companyId));
      return selected.has(industryKey(toText(company?.industry)));
    });
    const membership =
      selection.mandateId && matches.length
        ? new Map(
            (
              await service.database
                .query()
                .selectFrom('officeAcqPeople')
                .select(['contactId', 'companyId'])
                .where('mandateId', '=', selection.mandateId)
                .where(
                  'contactId',
                  'in',
                  matches.map(({ id }) => toText(id)),
                )
                .execute()
            ).map(({ contactId, companyId }) => [contactId, companyId]),
          )
        : undefined;
    for (const contact of matches) {
      if (membership && membership.get(contact.id) !== contact.companyId)
        continue;
      const companyId = toText(contact.companyId);
      targets.push({
        id: toText(contact.id),
        address: mailAddress(contact.email),
        companyId,
        companyUpdatedAt: toText(companies.get(companyId)?.updatedAt),
        updatedAt: toText(contact.updatedAt),
      });
      if (targets.length > recipientLimit)
        throw new CrmError('invalidInput', 400, 'selection');
    }
    if (!data.length || page * 200 >= total) break;
  }
  return targets.sort((a, b) => a.id.localeCompare(b.id));
}
