import type { ModuleQuery, ModuleRow } from '../../../client/c-modules.js';
import { latestFacts } from './acquisition-model.js';
import type { Context, Scope } from './c-profile.js';
import type { activeRecordProfile, scopedRecordRows } from './c-records.js';
import { mailAddress } from './mail-target.js';
import { campaignRecipient } from './office-return-store.js';
import { recipientStamp } from './plans/mail-recipients.js';
import { CrmError, toText } from './schema.js';

const dayMs = 86_400_000;

async function acquisitionAllowed(
  ctx: Context,
  contact: { id: string; email: string },
  now: number,
) {
  const address = mailAddress(contact.email);
  if (!address) return false;
  try {
    // Reuse the native recipient eligibility without preparing a draft or send.
    // All decisions here are omissions, with no visibility into a foreign block.
    await recipientStamp(
      ctx.service,
      ctx.actor,
      ctx.q,
      { to: [address], cc: [] },
      {
        entity: 'contacts',
        id: contact.id,
      },
    );
  } catch (error) {
    if (
      error instanceof CrmError &&
      [400, 403, 404, 409].includes(error.status)
    )
      return false;
    throw error;
  }
  const pending = await campaignRecipient(ctx.q, address, false);
  if (pending?.awayUntil && pending.awayUntil > now) return false;
  return !pending?.last || pending.last.at + pending.last.gap * dayMs <= now;
}

export async function acquisitionPeople(
  ctx: Context,
  scope: Scope,
  profile: ReturnType<typeof activeRecordProfile>,
  records: ReturnType<typeof scopedRecordRows>,
  query: ModuleQuery,
): Promise<ModuleRow[]> {
  const search = query.search?.trim().toLowerCase();
  const available = new Set(
    records.filter((row) => row.kind === 'contacts').map(({ id }) => id),
  );
  const companies = new Set(profile.companies);
  const now = Date.now();
  const rows: ModuleRow[] = [];
  for (const contact of scope.result.contacts) {
    if (
      contact.scope !== profile.scope ||
      !available.has(contact.id) ||
      !companies.has(contact.companyId) ||
      (query.companyId && contact.companyId !== query.companyId) ||
      (query.id && contact.id !== query.id) ||
      (search && !contact.name.toLowerCase().includes(search))
    )
      continue;
    if (!(await acquisitionAllowed(ctx, contact, now))) continue;
    const facts = await ctx.q
      .selectFrom('officeAcqFacts')
      .select(['factKey', 'revision', 'state', 'address'])
      .where('mandateId', '=', profile.scope)
      .where('companyId', '=', contact.companyId)
      .where('contactId', '=', contact.id)
      .where('kind', '=', 'email')
      .execute();
    const address = mailAddress(contact.email);
    if (
      latestFacts(
        facts.map((f) => ({
          address: mailAddress(toText(f.address)),
          state: f.state,
          revision: Number(f.revision),
          key: toText(f.factKey),
        })),
      ).some(
        (f) =>
          f.address === address &&
          ['bounced', 'historical'].includes(toText(f.state)),
      )
    )
      continue;
    rows.push({ id: contact.id, name: contact.name, category: 'contacts' });
    if (!query.list && rows.length > 100) break;
  }
  return rows;
}
