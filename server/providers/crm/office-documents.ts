import {
  businessScopeId,
  requireProfileMandate,
} from './office-profile-mandate.js';
import {
  readNativeLinks,
  type nativeLinks,
} from './office-business-records.js';
import { nativeKey, requireOriginal } from './office-native-records.js';
import { editorRevision } from './office-editor-check.js';
import { archiveAccess, profilePermits } from './office-grants.js';
import { excluded } from './office-source.js';
import { sheet } from './office-knowledge.js';
import { simulateSteps } from './office-steps.js';
import { orderText } from './office-beleg-extract.js';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { type Actor, requireCapability } from './authorization.js';
import type { CrmService } from './service.js';
import { CrmError } from './schema.js';
import { flowDefinition } from './office-flows.js';
import { jsonValue } from './values.js';
import { auditDefinition, officeTables } from './office-audit.js';
import { profileTables, readProfile } from './office-profile.js';

const previewKey = randomBytes(32);
export const documentInput = z.strictObject({
  profileId: z.uuid(),
  flowId: z.uuid(),
  revision: z.number().int().positive(),
  companyId: z.uuid(),
  subject: z.string().trim().min(1).max(200),
  pdf: z
    .string()
    .min(12)
    .max(700000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/u),
  confirm: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .optional(),
});
const line = z.object({
  position: z.string(),
  sku: z.string(),
  quantity: z.number(),
  cents: z.number(),
});
const visibleLine = line.extend({ cents: z.number().optional() });
export function visibleItems(items: z.infer<typeof line>[], prices: boolean) {
  return items.map(({ position, sku, quantity, cents }) =>
    prices ? { position, sku, quantity, cents } : { position, sku, quantity },
  );
}
export const documentResult = z.object({
  status: z.enum(['preview', 'saved', 'duplicate', 'blocked']),
  reason: z.string(),
  folder: z.string().optional(),
  ticket: z.string().optional(),
  items: z.array(visibleLine).optional(),
});
type Category = 'Rechnung' | 'Bestellung';
// Only recognise the bounded test form. No free text is passed to a model or command.
export function parseDocument(
  text: string,
  category: Category,
  id: string,
  name: string,
) {
  const rows = text
    .normalize('NFC')
    .split(/\r?\n/u)
    .map((s) => s.trim().replace(/\s+/gu, ' '))
    .filter(Boolean);
  const number = rows[0]?.match(
    /^(Bestellung|Rechnung): ([A-Z0-9][A-Z0-9-]{1,39})$/u,
  );
  if (!number || number[1] !== category || rows.length < 4 || rows.length > 53)
    return;
  if (
    rows[1] !==
      'Firma: ' + name.normalize('NFC').trim().replace(/\s+/gu, ' ') ||
    rows[2] !== 'Firmen-ID: ' + id
  )
    return;
  const items: z.infer<typeof line>[] = [];
  for (const row of rows.slice(3)) {
    const parts = row.match(
      /^Position (0[1-9]|[1-9]\d) *\| *([A-Z0-9-]{1,36}) *\| *([1-9]\d{0,4}) *\| *(0|[1-9]\d{0,5}),(\d{2}) EUR$/u,
    );
    if (!parts || items.some((x) => x.position === parts[1])) return;
    const cents = Number(parts[4]) * 100 + Number(parts[5]);
    if (!cents) return;
    items.push({
      position: parts[1],
      sku: parts[2],
      quantity: Number(parts[3]),
      cents,
    });
  }
  return { number: number[2], items };
}
// Personal archives predate mandate bindings. A bound profile must resolve
// its company through the very same row and membership checks as CRM links.
async function documentCompany(
  service: CrmService,
  actor: Actor,
  profileId: string,
  companyId: string,
) {
  const q = service.database.query();
  await requireProfileMandate(q, actor, profileId);
  const scope = await businessScopeId(q, actor, profileId);
  if (scope !== null) {
    await requireOriginal(
      q,
      actor,
      { mandate: scope, profileId: profileId },
      {
        entity: 'companies',
        id: companyId,
      },
    );
  }
  return service.get(actor, 'companies', companyId);
}

export async function processDocument(
  service: CrmService,
  actor: Actor,
  input: z.infer<typeof documentInput>,
): Promise<z.infer<typeof documentResult>> {
  await localAccess(actor);
  const db = service.database;
  const { flowId, profileId, revision, companyId, subject } = input;
  const row = await db
    .query()
    .selectFrom('officeFlowVersions')
    .select(['definition', 'revision'])
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', flowId)
    .orderBy('revision', 'desc')
    .executeTakeFirst();
  if (!row || Number(row.revision) !== revision)
    throw new CrmError('conflict', 409);
  const d = flowDefinition.parse(jsonValue(row.definition));
  if (d.profileId !== profileId) throw new CrmError('conflict', 409);
  const block = (reason: string) => ({ status: 'blocked' as const, reason });
  if (
    !['event', 'both'].includes(d.start) ||
    d.event !== 'E-Mail eingegangen' ||
    !d.goals.includes('O3') ||
    d.goals.length !== 1 ||
    d.kind === 'chat'
  )
    return block(
      'Erforderlich sind Posteingang und ausschließlich Dokumentablage.',
    );
  if (d.sourceSettings) {
    if (!d.sourceSettings.parts.includes('Anhänge'))
      return block('Anhänge sind nicht freigegeben.');
    const reason = excluded(d.sourceSettings, d.event, {
      source: subject,
      eventFacts: {
        attachment: true,
        before: '',
        after: '',
        time: '00:00',
        weekday: 1,
      },
    });
    if (reason) return block(reason);
  }
  const agent = await editorRevision(db, actor, d, true);
  if (agent.issue) return block(agent.issue);
  if (d.steps) {
    const reason = simulateSteps(d.steps, undefined, await sheet(db, actor, d));
    if (reason) return block(reason);
    if (d.steps.some((s) => s.type === 'Agent' && s.action === 'Lesen'))
      return block('Der Agent hat nur Lesezugriff.');
  }
  if (!d.documentSkill)
    return block(
      'Bitte zuerst die passende PDF-Fähigkeit im Editor auswählen.',
    );
  const category = d.kind === 'automation' ? 'Rechnung' : 'Bestellung';
  if (
    (d.documentSkill === 'order') !== (category === 'Bestellung') ||
    !subject.startsWith(category + ' ') ||
    !d.instructions.includes(category) ||
    /(?:nicht|niemals|keine?)\b.{0,30}(?:ablegen|speichern|eintragen)|nur lesen/iu.test(
      d.instructions,
    )
  )
    return block('Betreff oder Auftrag passt nicht zur Ablage.');
  const profile = await readProfile(db, actor, profileId);
  if (!(await profilePermits(db, actor, d, profile.model.sample)))
    return block('Ablage oder Quellenzugriff im Fachprofil gesperrt.');
  if (
    auditDefinition(d, [
      ...(await officeTables(actor)),
      ...profileTables(profile.model, profileId, profile.role),
    ]).length
  )
    return block('Bitte zuerst die Prüfpunkte im Auditor klären.');
  const company = await documentCompany(service, actor, profileId, companyId);
  if (!company.name) return block('Firmenname nicht lesbar.');
  const bytes = Buffer.from(input.pdf, 'base64');
  if (
    bytes.length > 512000 ||
    !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))
  )
    return block('Text-PDF bis 500 KB erforderlich.');
  const parsed = parseDocument(
    await orderText('application/pdf', bytes),
    category,
    companyId,
    String(company.name),
  );
  if (!parsed || subject !== category + ' ' + parsed.number)
    return block(
      'Beleg nicht eindeutig. Betreff, Nummer, Firma, Firmen-ID und Positionen prüfen. Keine zusätzlichen Textzeilen zulässig.',
    );
  const { items, number } = parsed;
  const access = await archiveAccess(db, actor, profileId);
  if (!access) return block('Leserecht für Anhang oder Positionen fehlt.');
  const visible = visibleItems(items, access.prices);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const ticket = createHmac('sha256', previewKey)
    .update(
      JSON.stringify([
        actor.id,
        profileId,
        companyId,
        profile.revision,
        profile.role,
        access,
        flowId,
        revision,
        subject,
        digest,
        items,
      ]),
    )
    .digest('hex');
  const folder =
    (category === 'Rechnung' ? 'Rechnungen' : 'Bestellungen') +
    '/' +
    companyId +
    '/' +
    number +
    '.pdf';
  const existing = () =>
    db
      .query()
      .selectFrom('officeDocuments')
      .select('digest')
      .where('ownerId', '=', actor.id)
      .where('profileId', '=', profileId)
      .where('companyId', '=', companyId)
      .where('category', '=', category)
      .where('number', '=', number)
      .executeTakeFirst();
  const prior = await existing();
  if (prior)
    return {
      status: 'duplicate',
      reason:
        prior.digest === digest
          ? 'Bereits abgelegt.'
          : 'Gleiche Nummer mit anderem Inhalt. Manuell prüfen.',
      folder,
    };
  if (!input.confirm)
    return {
      status: 'preview',
      reason: 'Firmen-ID und Name stimmen überein.',
      folder,
      ticket,
      items: visible,
    };
  if (input.confirm !== ticket) throw new CrmError('conflict', 409);
  try {
    await db
      .query()
      .insertInto('officeDocuments')
      .values({
        ownerId: actor.id,
        profileId,
        companyId,
        flowId,
        revision,
        category,
        number,
        digest,
        items: JSON.stringify(items),
        pdf: input.pdf,
        at: new Date().toISOString(),
      })
      .execute();
  } catch (error) {
    if (await existing()) throw new CrmError('conflict', 409);
    throw error;
  }
  return {
    status: 'saved',
    reason: 'PDF und Positionen im privaten Testarchiv abgelegt.',
    folder,
    items: visible,
  };
}

function localArchiveEnabled() {
  return (
    process.env.OFFICE_LOCAL_PROBES === '1' &&
    process.env.APP_SERVER_HOST === '127.0.0.1' &&
    process.env.APP_SERVER_PORT === '13914'
  );
}

async function localAccess(actor: Actor) {
  await requireCapability(actor, 'manage', 'settings');
  if (actor.origin || actor.via || !localArchiveEnabled())
    throw new CrmError('forbidden', 403);
}

export async function linkedDocuments(
  service: CrmService,
  actor: Actor,
  input: z.infer<typeof nativeKey> & { profileId?: string },
  demo: boolean,
): Promise<z.infer<typeof nativeLinks>> {
  const { rows, companyId } = await readNativeLinks(
    service.database,
    actor,
    input,
    input.profileId,
  );
  if (!companyId || demo || !localArchiveEnabled()) return { rows };
  const names = new Map(rows.map((row) => [row.profileId, row.profileName]));
  const matches = await service.database
    .query()
    .selectFrom('officeDocuments')
    .where('ownerId', '=', actor.id)
    .where('companyId', '=', companyId)
    .where('profileId', 'in', [...names.keys()])
    .select('profileId')
    .distinct()
    .execute();
  if (!matches.length) return { rows };
  const profiles = [];
  for (const entry of matches) {
    const profileId = String(entry.profileId);
    const profileName = names.get(profileId);
    if (!profileName) continue;
    try {
      await authorizeArchive(service, actor, { companyId, profileId });
      profiles.push({ profileId, profileName });
    } catch (error) {
      if (!(error instanceof CrmError && [403, 404].includes(error.status)))
        throw error;
    }
  }
  return profiles.length
    ? { rows, archive: { companyId, profiles } }
    : { rows };
}

export const archiveQuery = z
  .strictObject({
    profileId: z.uuid(),
    companyId: z.uuid(),
    page: z.coerce.number().int().min(1).max(1000000).optional(),
    search: z.string().trim().max(40).optional(),
    ...nativeKey.partial().shape,
  })
  .refine(({ entity, id }) => Boolean(entity) === Boolean(id));
export const archiveRows = z.array(
  z.object({
    category: z.string(),
    number: z.string(),
    at: z.string(),
    items: z.array(visibleLine),
    digest: z.string(),
  }),
);
export const archivePage = z.object({
  rows: archiveRows,
  count: z.number().int().nonnegative(),
});
export const archiveRead = z.union([archiveRows, archivePage]);
const archivePageSize = 10;

export async function authorizeArchive(
  service: CrmService,
  actor: Actor,
  input: z.infer<typeof archiveQuery>,
) {
  await localAccess(actor);
  const { profileId, companyId } = input;
  const company = await documentCompany(service, actor, profileId, companyId);
  if (!company.name) throw new CrmError('forbidden', 403);
  const access = await archiveAccess(service.database, actor, profileId);
  if (!access) throw new CrmError('forbidden', 403);
  return access;
}
export async function listArchive(
  service: CrmService,
  actor: Actor,
  input: z.infer<typeof archiveQuery>,
) {
  if (actor.scope.identity.keyScope) throw new CrmError('forbidden', 403);
  const initial = await authorizeArchive(service, actor, input);
  const { profileId, companyId, entity, id, page, search } = input;
  const verifySource = async () => {
    if (!entity || !id) return;
    // Re-resolve the exact original after reading. A transferred or unlinked
    // task must never carry an earlier company's documents into its new scope.
    const link = await readNativeLinks(
      service.database,
      actor,
      { entity, id },
      profileId,
    );
    if (link.companyId !== companyId || !link.rows.length)
      throw new CrmError('forbidden', 403);
  };
  await verifySource();
  let matches = service.database
    .query()
    .selectFrom('officeDocuments')
    .where('ownerId', '=', actor.id)
    .where('profileId', '=', profileId)
    .where('companyId', '=', companyId);
  if (search) {
    // Both stored categories and every valid reference have this alphabet.
    // Reject wildcard patterns consistently across the database dialects.
    if (/^[a-z0-9-]+$/iu.test(search)) {
      const term = '%' + search.toLowerCase() + '%';
      matches = matches.where((eb) =>
        eb.or([
          eb(eb.fn.lower('number'), 'like', term),
          eb(eb.fn.lower('category'), 'like', term),
        ]),
      );
    } else {
      matches = matches.where('number', 'is', null);
    }
  }
  let ordered = matches
    .select(['category', 'number', 'at', 'items', 'digest'])
    .orderBy('at', 'desc')
    .orderBy('category')
    .orderBy('number');
  if (page) ordered = ordered.offset((page - 1) * archivePageSize);
  const rows = await ordered.limit(page ? archivePageSize : 20).execute();
  const count = page
    ? await matches
        .select((eb) => [eb.fn.countAll().as('count')])
        .executeTakeFirstOrThrow()
    : undefined;
  await verifySource();
  const access = await authorizeArchive(service, actor, input);
  const visible = archiveRows.parse(
    rows.map((r) => ({
      ...r,
      items: visibleItems(
        z.array(line).parse(jsonValue(r.items)),
        initial.prices && access.prices,
      ),
    })),
  );
  return count
    ? archivePage.parse({ rows: visible, count: Number(count.count) })
    : visible;
}
