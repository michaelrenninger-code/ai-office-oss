import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import {
  originalCommercialQuantity,
  originalCommercialValue,
} from './office-original-crm-commercial.js';
import {
  parseBusinessRecord,
  storedRelationKey,
} from './office-business-records.js';
import type { originals } from './office-native-records.js';
import type {
  OriginalCandidate,
  OriginalContext,
} from './office-original-contract.js';
import {
  exactCompanyBinding,
  originalRowColumns,
  originalProfileTables,
  verifyOriginalRows,
  verifyCompleteOriginalRows,
  type OriginalProfile,
} from './office-original-crm-tables.js';

const label = z.string().trim().min(1).max(255);
const date = z.iso.date();
const status = z.enum(['open', 'closed']);
const maxProjects = 100;
const scanPage = 100;
const projectBindings = new Set([
  'project.number',
  'project.date',
  'project.status',
  'project.drawing',
  'project.openQuantity',
]);

type Records = ReturnType<typeof originalProfileTables>;
type Table = Records['tables'][number];
type ProjectEvidence = {
  companyId: string;
  drawingNumber: string;
  revision: string;
  number: string;
  date: string;
  status: z.infer<typeof status>;
  ref: string;
  approval?: { date: string; ref: string };
  openQuantity?: number;
};
type ProjectItem = {
  project: ProjectEvidence;
  drawingRef: string;
  versions: number[];
};

function projectMapping(records: Records, table: Table) {
  if (!records.tables.includes(table)) return;
  const number = records.field(table, 'project.number', 'Text');
  const projectDate = records.field(table, 'project.date', 'Datum');
  const state = records.field(table, 'project.status', 'Text', 'Auswahlliste');
  const drawingRelation = records.relation(table, 'project.drawing');
  if (!number || !projectDate || !state || !drawingRelation) return;
  const { link, target } = drawingRelation;
  const drawingNumber = records.field(target, 'drawing.number', 'Text');
  const drawingRevision = records.field(target, 'drawing.revision', 'Text');
  if (!drawingNumber || !drawingRevision) return;
  return {
    table,
    number,
    projectDate,
    state,
    drawing: link,
    drawingTable: target,
    drawingNumber,
    drawingRevision,
    approval: records.field(target, 'drawing.approvalDate', 'Datum'),
    open: records.field(
      table,
      'project.openQuantity',
      'Ganzzahl',
      'Dezimalzahl',
      'Zahl',
    ),
  };
}
type Mapping = NonNullable<ReturnType<typeof projectMapping>>;

async function projectItems(
  records: Records,
  mappings: Mapping[],
  companyId: string,
  requestedDrawing?: string,
) {
  const items: ProjectItem[] = [];
  const checks: ReturnType<typeof verifyOriginalRows>[] = [];
  for (const mapping of mappings) {
    // Unassigned or inconsistent projects must participate in the same scan
    // as exact company bindings. Their drawing might belong to the request.
    const page = records
      .companyCoverage(mapping.table, companyId)
      .orderBy('id')
      .limit(scanPage);
    let after: string | undefined;
    do {
      const query = after ? page.where('id', '>', after) : page;
      const rows = await query
        .select([...originalRowColumns, 'values'])
        .execute();
      checks.push(
        verifyOriginalRows(rows, () =>
          query.select(originalRowColumns).execute(),
        ),
      );
      if (rows.some((row) => !exactCompanyBinding(row, companyId))) return;
      const entries = rows.map((row) => {
        const source = parseBusinessRecord(row);
        return {
          source,
          drawingId: storedRelationKey(source.values[mapping.drawing.id]),
        };
      });
      const drawingIds = new Set(
        entries.flatMap(({ drawingId }) => (drawingId ? [drawingId] : [])),
      );
      const drawingQuery = records
        .company(mapping.drawingTable, companyId)
        .where('id', 'in', [...drawingIds])
        .orderBy('id');
      const drawingRows = drawingIds.size
        ? await drawingQuery.select([...originalRowColumns, 'values']).execute()
        : [];
      if (drawingIds.size)
        checks.push(
          verifyOriginalRows(drawingRows, () =>
            drawingQuery.select(originalRowColumns).execute(),
          ),
        );
      const drawings = new Map(
        drawingRows.map((row) => {
          const drawing = parseBusinessRecord(row);
          return [drawing.id, drawing];
        }),
      );
      for (const { source, drawingId } of entries) {
        const drawing = drawingId ? drawings.get(drawingId) : undefined;
        const drawingNumber = label.safeParse(
          drawing?.values[mapping.drawingNumber.id],
        );
        if (!drawing || !drawingNumber.success) return;
        if (
          requestedDrawing !== undefined &&
          drawingNumber.data !== requestedDrawing
        )
          continue;
        const state = status.safeParse(
          originalCommercialValue(
            mapping.state,
            source.values[mapping.state.id],
          ),
        );
        if (!state.success) return;
        if (requestedDrawing !== undefined && state.data === 'closed') continue;
        const number = label.safeParse(source.values[mapping.number.id]);
        const projectDate = date.safeParse(
          source.values[mapping.projectDate.id],
        );
        const revision = label.safeParse(
          drawing.values[mapping.drawingRevision.id],
        );
        // The evaluator accepts at most 100 alternatives. Never truncate a set.
        if (
          !number.success ||
          !projectDate.success ||
          !revision.success ||
          items.length === maxProjects
        )
          return;
        const drawingRef = records.ref(mapping.drawingTable, drawing.id);
        const approval =
          mapping.approval &&
          date.safeParse(drawing.values[mapping.approval.id]);
        const open =
          mapping.open && !mapping.open.options?.measure
            ? originalCommercialQuantity(source.values[mapping.open.id])
            : undefined;
        const ref = records.ref(mapping.table, source.id);
        items.push({
          drawingRef,
          versions: [source.revision, drawing.revision],
          project: {
            number: number.data,
            date: projectDate.data,
            companyId,
            drawingNumber: drawingNumber.data,
            revision: revision.data,
            status: state.data,
            ref,
            ...(approval?.success && {
              approval: { date: approval.data, ref: drawingRef },
            }),
            ...(open !== undefined && { openQuantity: open }),
          },
        });
      }
      after = rows.length === scanPage ? entries.at(-1)?.source.id : undefined;
    } while (after);
  }
  return { items, checks };
}

export async function prepareProjectOriginals(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  profile: OriginalProfile,
  companies: Awaited<ReturnType<typeof originals>>,
  requestedDrawing?: string,
) {
  const records = originalProfileTables(q, actor.id, profile, scope);
  // Discover the configured sources before applying access. Omitting a
  // restricted project table would make the remaining sources look complete.
  const mappings: Mapping[] = [];
  for (const table of profile.model.tables) {
    if (
      table.kind !== 'Eigene Tabelle' ||
      !table.fields.some(
        ({ options }) => options && projectBindings.has(options.fieldEN),
      )
    )
      continue;
    const mapping = projectMapping(records, table);
    if (!mapping) return;
    mappings.push(mapping);
  }
  if (!mappings.length) return;
  const candidates: {
    candidate: OriginalCandidate;
    checks: ReturnType<typeof verifyOriginalRows>[];
  }[] = [];
  for (const company of companies.values()) {
    const proof = await projectItems(
      records,
      mappings,
      company.id,
      requestedDrawing,
    ).catch((error: unknown) => {
      if (!(error instanceof z.ZodError)) throw error;
    });
    if (!proof) continue;
    const { items, checks } = proof;
    const fields = {
      companyId: company.id,
      projects: items.map(({ project }) => project),
      drawingRefs: items.map(({ project, drawingRef }) => ({
        number: project.drawingNumber,
        ref: project.ref,
        drawingRef,
      })),
    };
    const refs = [
      ...new Set([
        `crm:companies:${company.id}`,
        ...items.flatMap(({ project, drawingRef }) => [
          project.ref,
          drawingRef,
        ]),
      ]),
    ];
    const candidate: OriginalCandidate = {
      kind: 'crm',
      id: company.id,
      label: company.name,
      fields,
      refs,
      version: createHash('sha256')
        .update(
          JSON.stringify([
            scope,
            profile.revision,
            company.version,
            requestedDrawing,
            items,
          ]),
        )
        .digest('hex'),
    };
    candidates.push({ candidate, checks });
  }
  return async () => {
    const verified: OriginalCandidate[] = [];
    for (const { candidate, checks } of candidates) {
      if (await verifyCompleteOriginalRows(checks)) verified.push(candidate);
    }
    return verified;
  };
}
