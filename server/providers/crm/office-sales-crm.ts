import { z } from 'zod';
import { examples } from './office-sales-fixture.js';
import { exampleMail } from './office-sales-mail.js';
import { CrmError } from './schema.js';
import type { CrmService } from './service.js';
import type { Actor } from './authorization.js';
import type { QueryAdapter } from '@nocobase/db';

export const links = z.record(
  z.string(),
  z.object({
    companyId: z.string(),
    contactId: z.string(),
    opportunityId: z.string().optional(),
  }),
);
const named = z.object({
  id: z.string(),
  ownerId: z.string(),
  name: z.string(),
});
const contact = named.extend({
  companyId: z.string(),
  email: z.string(),
  jobTitle: z.string(),
  employed: z.boolean(),
});
const opportunity = named.extend({
  companyId: z.string(),
  stage: z.string(),
  contacts: z.array(z.object({ contactId: z.string() })),
});
export async function connectExamples(
  service: CrmService,
  user: Actor,
  q: QueryAdapter,
) {
  const result: z.infer<typeof links> = {};
  for (const x of examples) {
    const companyId =
      x.id % 2
        ? String(
            (
              await service.save(
                user,
                'companies',
                {
                  name: x.firm + ' [Test]',
                  description: x.sector + ' · ' + x.product,
                },
                undefined,
                q,
              )
            ).id,
          )
        : result[x.id - 1].companyId;
    const contactId = String(
      (
        await service.save(
          user,
          'contacts',
          {
            name: x.name,
            companyId,
            email: x.email,
            jobTitle: x.job,
            employed: !x.previous,
          },
          undefined,
          q,
        )
      ).id,
    );
    const opportunityId = x.confirmed
      ? String(
          (
            await service.save(
              user,
              'opportunities',
              {
                name: x.subject + ' [Test]',
                companyId,
                contacts: [{ contactId, role: 'evaluator' }],
                description: x.reply,
              },
              undefined,
              q,
            )
          ).id,
        )
      : undefined;
    result[x.id] = { companyId, contactId, opportunityId };
  }
  return result;
}
export async function readExamples(
  service: CrmService,
  user: Actor,
  q: QueryAdapter,
  refs: z.infer<typeof links>,
  signals: Record<string, string>,
) {
  const rows = [];
  for (const x of examples) {
    const link = refs[x.id];
    if (!link) throw new CrmError('conflict', 409);
    const company = named.parse(
      await service.get(user, 'companies', link.companyId, q),
    );
    const person = contact.parse(
      await service.get(user, 'contacts', link.contactId, q),
    );
    const deal = link.opportunityId
      ? opportunity.parse(
          await service.get(user, 'opportunities', link.opportunityId, q),
        )
      : undefined;
    if (
      company.ownerId !== user.id ||
      person.ownerId !== user.id ||
      person.companyId !== company.id ||
      person.email !== x.email ||
      (deal &&
        (deal.companyId !== company.id ||
          deal.ownerId !== user.id ||
          !deal.contacts.some((c) => c.contactId === person.id)))
    )
      throw new CrmError('conflict', 409);
    rows.push({
      ...x,
      ...link,
      firm: company.name.replace(/ \[Test\]$/, ''),
      name: person.name,
      job: person.jobTitle,
      previous: !person.employed,
      stage: deal?.stage,
      deal: deal?.name,
      messages: exampleMail(x.id, signals[x.id] === 'reply'),
    });
  }
  return rows;
}
