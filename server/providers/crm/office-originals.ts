import { readTourCalendar } from './office-original-calendar.js';
import { tourOriginals } from './office-original-tour.js';
import { readCampaignDecisions } from './office-original-crm-campaign.js';
import { commercialOriginals } from './office-original-commercial.js';
import { withEvidence } from './office-original-version.js';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import {
  originalView,
  type OriginalContext,
  type OriginalCandidate,
} from './office-original-contract.js';
import { readCrmOriginals } from './office-original-crm.js';
import { readMailOriginals } from './office-original-mail.js';
import { CrmError } from './schema.js';

// This fingerprint is only a comparison key. No entry can be used without
// a fresh authorized read of the same original and approved definition.
export function originalChoices(rows: OriginalCandidate[], scope: string) {
  const identities = new Set<string>();
  return rows.map(({ fields, ...metadata }) => {
    const identity = JSON.stringify([metadata.kind, metadata.id]);
    if (identities.has(identity)) throw new CrmError('conflict', 409);
    identities.add(identity);
    if (metadata.kind === 'crm') {
      const contact = z.uuid().safeParse(fields.contactId).data;
      const company = z.uuid().safeParse(fields.companyId).data;
      if (contact) metadata.context = { entity: 'contacts', id: contact };
      else if (company) metadata.context = { entity: 'companies', id: company };
    }
    const source = JSON.stringify(fields);
    const token = createHash('sha256')
      .update(JSON.stringify([scope, metadata, source]))
      .digest('hex');
    return originalView.parse({ ...metadata, source, token });
  });
}

// Join only on both native identifiers. A subject, company name or an
// address on its own must not transfer a stop to another contact.
const party = z.object({
  contactId: z.string().min(1),
  companyId: z.string().min(1),
});
export function attachCorrespondence(
  contacts: OriginalCandidate[],
  mail: OriginalCandidate[],
) {
  const byContact = new Map<string, OriginalCandidate[]>();
  for (const item of mail) {
    const messages = z
      .array(party)
      .length(1)
      .safeParse(item.fields.messages).data;
    if (!messages) continue;
    const { companyId, contactId } = messages[0];
    const key = JSON.stringify([companyId, contactId]);
    const rows = byContact.get(key) ?? [];
    rows.push(item);
    byContact.set(key, rows);
  }
  return contacts.map((row) => {
    const { companyId, contactId } = party.parse(row.fields);
    const matches = byContact.get(JSON.stringify([companyId, contactId]));
    if (!matches) return row;
    return withEvidence(row, matches, {
      ...row.fields,
      messages: matches.flatMap((m) => m.fields.messages),
    });
  });
}
type Register = (verify: () => Promise<boolean>) => void;

// A reader can finish well before a second source (particularly an archive
// extraction). Do not publish a join built with the first reader's stale
// snapshot. Recheck only server-owned proofs, never caller-provided fields.
export async function collectOriginals(ctx: OriginalContext) {
  const checks: Array<() => Promise<boolean>> = [];
  const rows = await assembleOriginals(ctx, (verify) => checks.push(verify));
  // An empty selection is itself a decision. A late match invalidates it.
  for (const verify of checks) {
    if (!(await verify())) throw new CrmError('conflict', 409);
  }
  return rows;
}

async function assembleOriginals(ctx: OriginalContext, register: Register) {
  switch (ctx.check) {
    case 'demometal-employer':
    case 'demometal-follow-up': {
      if (ctx.mail) return [];
      const contacts = await readCrmOriginals(ctx, undefined, register);
      if (!contacts.length) return [];
      return attachCorrespondence(
        contacts,
        await readMailOriginals({ ...ctx, attachments: false }, register),
      );
    }
    case 'demometal-potenzial': {
      if (ctx.mail) return [];
      const records = await readCrmOriginals(ctx, undefined, register);
      if (!records.length || (!ctx.mailText && !ctx.attachments))
        return records;
      return potentialChoices(records, await readMailOriginals(ctx, register));
    }
    case 'demometal-project': {
      if (ctx.context) return [];
      const mail = await readMailOriginals(ctx, register);
      if (!mail.length) return [];
      const choices: OriginalCandidate[] = [];
      const byDrawing = new Map<string, OriginalCandidate[]>();
      for (const row of mail) {
        const request = drawing.safeParse(row.fields.request).data;
        if (!request) continue;
        const key = JSON.stringify([request.companyId, request.drawingNumber]);
        let records = byDrawing.get(key);
        if (!records) {
          records = await readCrmOriginals(
            { ...ctx, context: { entity: 'companies', id: request.companyId } },
            request.drawingNumber,
            register,
          );
          byDrawing.set(key, records);
        }
        choices.push(...projectChoices([row], records));
      }
      return choices;
    }
    case 'akquise-ruecklauf': {
      if (!ctx.mailText) return [];
      const rows: OriginalCandidate[] = [];
      for (const mail of await readMailOriginals(
        {
          ...ctx,
          attachments: false,
        },
        register,
      )) {
        const decision = await readCampaignDecisions(ctx, mail, register);
        if (decision && !decision.fields.campaignStopped) rows.push(decision);
      }
      return rows;
    }
    case 'np-visit-change': {
      if (ctx.mail) return [];
      const tours = await readCrmOriginals(ctx, undefined, register);
      if (!tours.length) return [];
      // Check adjacent appointments across the entire bound calendar, even
      // when the entry point names only one company or one requested visit.
      const schedule = await readTourCalendar(
        {
          ...ctx,
          context: undefined,
          calendar: undefined,
        },
        register,
      );
      return schedule
        ? tourOriginals(tours, schedule.events, ctx.calendar, schedule.occupied)
        : [];
    }
    case 'np-calloff':
    case 'np-batch':
    case 'np-antwort': {
      const targets = await readCrmOriginals(ctx, undefined, register);
      if (!targets.length) return [];
      // An anchor identifies the order. The other receipts or alternatives
      // belonging to it still participate in the authorized comparison.
      const documents = await readMailOriginals(
        { ...ctx, mail: undefined },
        register,
      );
      return commercialOriginals(ctx.check, targets, documents, ctx.mail);
    }
  }
}

const drawing = z.object({ companyId: z.string(), drawingNumber: z.string() });
export function projectChoices(
  requests: OriginalCandidate[],
  companies: OriginalCandidate[],
) {
  return requests
    .filter((row) => drawing.safeParse(row.fields.request).success)
    .flatMap((row) => {
      const request = drawing.safeParse(row.fields.request).data;
      if (!request) return row;
      const related = companies.filter(
        (c) => c.fields.companyId === request.companyId,
      );
      // An unavailable or incomplete register is not proof of zero matches.
      if (
        !related.length ||
        related.some((c) => !Array.isArray(c.fields.projects))
      )
        return [];
      const projects = related
        .flatMap((c) =>
          Array.isArray(c.fields.projects)
            ? (c.fields.projects as unknown[])
            : [],
        )
        .filter((project) => {
          const p = drawing.safeParse(project).data;
          return (
            p?.companyId === request.companyId &&
            p.drawingNumber === request.drawingNumber
          );
        });
      const references = related.map((company) => {
        const refs =
          z
            .array(
              z.object({
                number: z.string(),
                ref: z.string(),
                drawingRef: z.string(),
              }),
            )
            .safeParse(company.fields.drawingRefs).data ?? [];
        return {
          ...company,
          refs: [
            `crm:companies:${request.companyId}`,
            ...refs
              .filter((r) => r.number === request.drawingNumber)
              .flatMap((r) => [r.ref, r.drawingRef]),
          ],
        };
      });
      return withEvidence(
        { ...row, context: { entity: 'companies', id: request.companyId } },
        references,
        { ...row.fields, projects },
      );
    });
}

// A drawing proves a company link, not an industry or product class. Keep
// conflicting observations separate for the same evaluator as manual input.
export function potentialChoices(
  records: OriginalCandidate[],
  messages: OriginalCandidate[],
) {
  const evidenceByCompany = new Map<string, OriginalCandidate[]>();
  for (const message of messages) {
    const company = message.fields.companyId;
    if (typeof company !== 'string' || !company) continue;
    const evidence = evidenceByCompany.get(company) ?? [];
    evidence.push(message);
    evidenceByCompany.set(company, evidence);
  }
  return records.map((row) => {
    const { companyId } = row.fields;
    if (typeof companyId !== 'string') return row;
    const related = evidenceByCompany.get(companyId) ?? [];
    if (!related.length) return row;
    const all = [row, ...related];
    const drawings = all.flatMap((m) =>
      drawing.safeParse(m.fields.companyEvidence).data?.companyId === companyId
        ? [m.fields.companyEvidence]
        : [],
    );
    const numbers = new Set(
      drawings.map((d) => drawing.parse(d).drawingNumber),
    );
    // A qualified but ambiguous source cannot be outvoted by a second
    // positive one. Preserve the provenance and the independent dimensions.
    const unresolved = new Set(
      all.flatMap(
        ({ fields }) =>
          z
            .array(z.enum(['industry', 'part-class']))
            .safeParse(fields.unresolvedPotential).data ?? [],
      ),
    );
    const claims = all
      .flatMap((m) =>
        Array.isArray(m.fields.claims) ? (m.fields.claims as unknown[]) : [],
      )
      .filter((claim) => {
        const field = z
          .object({ field: z.enum(['industry', 'part-class']) })
          .safeParse(claim).data?.field;
        return !field || !unresolved.has(field);
      });
    return withEvidence(row, related, {
      ...row.fields,
      companyEvidence: numbers.size === 1 ? drawings[0] : undefined,
      claims,
    });
  });
}
