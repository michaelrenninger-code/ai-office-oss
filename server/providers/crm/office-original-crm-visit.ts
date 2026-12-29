import type { QueryAdapter, Row } from '@nocobase/db';
import { compileFilter, conditions, outputFields } from './authorization.js';
import { z } from 'zod';
import {
  parseBusinessRecord,
  storedRelationKey,
  type BusinessField,
} from './office-business-records.js';
import { localInstants } from './office-fall-time.js';
import { originals } from './office-native-records.js';
import type {
  OriginalCandidate,
  OriginalContext,
} from './office-original-contract.js';
import {
  originalCommercialQuantity,
  originalCommercialTime,
  originalCommercialValue,
} from './office-original-crm-commercial.js';
import {
  exactCompanyBinding,
  originalRowColumns,
  originalProfileTables,
  verifyOriginalRows,
  verifyCompleteOriginalRows,
  type OriginalProfile,
} from './office-original-crm-tables.js';
import { returnDigest } from './office-return-store.js';
import { validScheduleZone } from './office-schedule.js';

const label = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}]+$/u);
const minutes = z.int().min(0).max(1440);
const kind = z.enum(['previous', 'confirmed', 'requested', 'following']);
const tourBindings = new Set([
  'visit.tour.end',
  'visit.tour.zone',
  'visit.tour.location',
]);
type Records = ReturnType<typeof originalProfileTables>;
type Table = Records['tables'][number];
type Stored = ReturnType<typeof parseBusinessRecord>;
type WallTime = { day: string; time: string; zone: string };

function wallTime(value: unknown, zone: string): WallTime | undefined {
  const instant = originalCommercialTime(value, zone);
  if (!instant || Date.parse(instant) % 60000 !== 0) return;
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instant));
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  const day = `${values.year}-${values.month}-${values.day}`;
  const time = `${values.hour}:${values.minute}`;
  const matches = localInstants(day, time, zone);
  if (matches.length === 1 && Date.parse(matches[0]) === Date.parse(instant))
    return { day, time, zone };
}

function relation(records: Records, table: Table, name: string, target: Table) {
  const field = records.field(table, name, 'Beziehung');
  return field?.options?.relationTableId === target.id ? field : undefined;
}

function relatedTable(
  records: Records,
  profile: OriginalProfile,
  tour: Table,
  name: string,
) {
  const targetIsTour = (id?: string) =>
    profile.model.tables.some(
      (table) =>
        table.id === id &&
        table.fields.some(
          ({ options }) => options && tourBindings.has(options.fieldEN),
        ),
    );
  const matching = profile.model.tables.filter((table) =>
    table.fields.some(
      ({ options }) =>
        options?.fieldEN === name &&
        (options.relationTableId === tour.id ||
          !targetIsTour(options.relationTableId)),
    ),
  );
  if (!matching.length) return null;
  if (matching.length !== 1) return;
  const table = records.tables.find(({ id }) => id === matching[0].id);
  const link = table && relation(records, table, name, tour);
  if (table && link) return { table, link };
}

function tourMapping(records: Records, profile: OriginalProfile, table: Table) {
  const end = records.field(table, 'visit.tour.end', 'Datum und Uhrzeit');
  const zone = records.field(table, 'visit.tour.zone', 'Text');
  const location = records.field(table, 'visit.tour.location', 'Beziehung');
  const places = records.tables.find(
    ({ id }) => id === location?.options?.relationTableId,
  );
  const placeName = places && records.field(places, 'visit.place.name', 'Text');
  const stops = relatedTable(records, profile, table, 'visit.stop.tour');
  if (!end || !zone || !location || !places || !placeName || !stops) return;
  const stopKind = records.field(
    stops.table,
    'visit.stop.kind',
    'Text',
    'Auswahlliste',
  );
  const start = records.field(
    stops.table,
    'visit.stop.start',
    'Datum und Uhrzeit',
  );
  const stopPlace = relation(
    records,
    stops.table,
    'visit.stop.location',
    places,
  );
  const duration = records.field(
    stops.table,
    'visit.stop.duration',
    'Ganzzahl',
  );
  const buffer = records.field(stops.table, 'visit.stop.buffer', 'Ganzzahl');
  if (!stopKind || !start || !stopPlace || !duration || !buffer) return;
  const travelTable = relatedTable(
    records,
    profile,
    table,
    'visit.travel.tour',
  );
  const from =
    travelTable &&
    relation(records, travelTable.table, 'visit.travel.from', places);
  const to =
    travelTable &&
    relation(records, travelTable.table, 'visit.travel.to', places);
  const travelMinutes =
    travelTable &&
    records.field(travelTable.table, 'visit.travel.minutes', 'Ganzzahl');
  const windowTable = relatedTable(
    records,
    profile,
    table,
    'visit.window.tour',
  );
  const windowPlace =
    windowTable &&
    relation(records, windowTable.table, 'visit.window.location', places);
  const windowStart =
    windowTable &&
    records.field(windowTable.table, 'visit.window.start', 'Datum und Uhrzeit');
  const windowEnd =
    windowTable &&
    records.field(windowTable.table, 'visit.window.end', 'Datum und Uhrzeit');
  if (
    travelTable === undefined ||
    windowTable === undefined ||
    (travelTable && (!from || !to || !travelMinutes)) ||
    (windowTable && (!windowPlace || !windowStart || !windowEnd))
  )
    return;
  return {
    table,
    end,
    zone,
    location,
    places,
    placeName,
    stops: {
      ...stops,
      kind: stopKind,
      start,
      place: stopPlace,
      duration,
      buffer,
    },
    travel:
      travelTable && from && to && travelMinutes
        ? { ...travelTable, from, to, minutes: travelMinutes }
        : undefined,
    windows:
      windowTable && windowPlace && windowStart && windowEnd
        ? {
            ...windowTable,
            place: windowPlace,
            start: windowStart,
            end: windowEnd,
          }
        : undefined,
  };
}

function groupRows<T extends { record: Stored }>(
  items: (T | undefined)[],
  link: BusinessField,
  tours: ReadonlySet<string>,
) {
  const relationRows = new Map<string, T[]>();
  for (const item of items) {
    if (!item) return;
    const id = storedRelationKey(item.record.values[link.id]);
    if (!id || !tours.has(id)) return;
    const list = relationRows.get(id) ?? [];
    list.push(item);
    relationRows.set(id, list);
  }
  return relationRows;
}

function storedRow(row: Row) {
  try {
    return { row, record: parseBusinessRecord(row) };
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
  }
}

function minuteValue(field: BusinessField, value: unknown) {
  const unit = field.options?.measure?.original;
  if (unit !== undefined && unit !== 'min') return;
  if (typeof value !== 'string' || !/^\d+$/u.test(value)) return;
  return minutes.safeParse(originalCommercialQuantity(value)).data;
}

type NativeOriginals = Awaited<ReturnType<typeof originals>>;
async function readOriginalBatch(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  entity: 'companies' | 'tasks',
  ids: string[],
) {
  const result: NativeOriginals = new Map();
  for (let offset = 0; offset < ids.length; offset += 400) {
    for (const [id, source] of await originals(
      q,
      actor,
      scope,
      entity,
      ids.slice(offset, offset + 400),
    ))
      result.set(id, source);
  }
  return result;
}

async function openTasks(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  ids: string[],
) {
  const access = await conditions(actor, 'tasks', 'read');
  if (!outputFields('tasks', access).includes('status'))
    return new Map() as NativeOriginals;
  const linked = await readOriginalBatch(q, actor, scope, 'tasks', ids);
  const visible = new Map() as NativeOriginals;
  const linkedIds = [...linked.keys()];
  for (let offset = 0; offset < linkedIds.length; offset += 400) {
    const rows = await q
      .selectFrom('crmTasks')
      .select(['id', 'updatedAt'])
      .where('id', 'in', linkedIds.slice(offset, offset + 400))
      .where('status', '=', 'open')
      .where((eb) => compileFilter(eb, access.scope))
      .execute();
    for (const row of rows) {
      const task = typeof row.id === 'string' ? linked.get(row.id) : undefined;
      if (task?.version === JSON.stringify(row.updatedAt) && task)
        visible.set(task.id, task);
    }
  }
  return visible;
}

function bindingIds(rows: Row[], field: string) {
  return [
    ...new Set(
      rows.flatMap((row) =>
        typeof row[field] === 'string' ? [row[field]] : [],
      ),
    ),
  ];
}

export async function prepareVisitOriginals(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  profile: OriginalProfile,
  companies: NativeOriginals,
) {
  const records = originalProfileTables(q, actor.id, profile, scope);
  const mappings = records.tables.flatMap((table) => {
    const config = tourMapping(records, profile, table);
    return config ? [config] : [];
  });
  if (!mappings.length || !companies.size) return;
  const result: {
    candidate: OriginalCandidate;
    checks: ReturnType<typeof verifyOriginalRows>[];
    taskVersions: NativeOriginals;
    companyVersions: NativeOriginals;
  }[] = [];
  for (const config of mappings) {
    const checks: ReturnType<typeof verifyOriginalRows>[] = [];
    async function rows(table: Table) {
      const query = records.rows(table).orderBy('id');
      const original = await query
        .select([...originalRowColumns, 'values'])
        .execute();
      checks.push(
        verifyOriginalRows(original, () =>
          query.select(originalRowColumns).execute(),
        ),
      );
      return original;
    }
    const headers = await rows(config.table);
    const tourIds = new Set(bindingIds(headers, 'id'));
    if (!headers.length) continue;
    const placeRows = await rows(config.places);
    const owners = await readOriginalBatch(
      q,
      actor,
      scope,
      'companies',
      bindingIds(placeRows, 'nativeCompanyId'),
    );
    const places = new Map(
      placeRows.flatMap((row) => {
        const companyId = row.nativeCompanyId;
        if (
          typeof companyId !== 'string' ||
          !owners.has(companyId) ||
          !exactCompanyBinding(row, companyId)
        )
          return [];
        const parsed = storedRow(row);
        if (!parsed) return [];
        const { record } = parsed;
        return [
          [
            record.id,
            {
              record,
              companyId,
              name: label.safeParse(record.values[config.placeName.id]).data,
            },
          ] as const,
        ];
      }),
    );
    const stopRows = await rows(config.stops.table);
    const stops = groupRows(
      stopRows.map(storedRow),
      config.stops.link,
      tourIds,
    );
    const travel =
      config.travel &&
      groupRows(
        (await rows(config.travel.table)).map(storedRow),
        config.travel.link,
        tourIds,
      );
    const windows =
      config.windows &&
      groupRows(
        (await rows(config.windows.table)).map(storedRow),
        config.windows.link,
        tourIds,
      );
    if (!stops || (config.travel && !travel) || (config.windows && !windows))
      continue;
    const taskIds = bindingIds(
      stopRows.filter((row) => row.nativeEntity === 'tasks'),
      'nativeId',
    );
    const tasks = await openTasks(q, actor, scope, taskIds);
    for (const header of headers) {
      const company =
        typeof header.nativeCompanyId === 'string'
          ? companies.get(header.nativeCompanyId)
          : undefined;
      if (!company || !exactCompanyBinding(header, company.id)) continue;
      const parsed = storedRow(header);
      if (!parsed) continue;
      const tour = parsed.record;
      const zone = label.safeParse(tour.values[config.zone.id]).data;
      if (!zone || !validScheduleZone(zone)) continue;
      const end = wallTime(tour.values[config.end.id], zone);
      if (!end) continue;
      const stopRows = stops.get(tour.id) ?? [];
      const travelRows = travel?.get(tour.id) ?? [];
      const windowRows = windows?.get(tour.id) ?? [];
      if (
        travelRows.some(({ row }) => !exactCompanyBinding(row, company.id)) ||
        windowRows.some(({ row }) => !exactCompanyBinding(row, company.id)) ||
        stopRows.length < 3 ||
        stopRows.length > 53 ||
        travelRows.length > 150 ||
        windowRows.length > 100
      )
        continue;
      const refs = new Set([
        `crm:companies:${company.id}`,
        records.ref(config.table, tour.id),
      ]);
      const versions: unknown[] = [tour.revision];
      const taskVersions: NativeOriginals = new Map();
      const companyVersions: NativeOriginals = new Map([[company.id, company]]);
      const usedPlaces = new Map<string, string>();
      function place(value: unknown) {
        const id = storedRelationKey(value);
        const found = id && places.get(id);
        if (!found || !found.name || !id) return;
        const known = usedPlaces.get(found.name);
        if (known && known !== id) return;
        usedPlaces.set(found.name, id);
        refs.add(records.ref(config.places, id));
        const owner = owners.get(found.companyId)!;
        const prior = companyVersions.get(found.companyId);
        if (
          prior &&
          (prior.version !== owner.version || prior.name !== owner.name)
        )
          return;
        companyVersions.set(found.companyId, owner);
        refs.add(`crm:companies:${found.companyId}`);
        versions.push([found.record.revision, owner.version]);
        return found.name;
      }
      function recordRef(table: Table, entry: Stored) {
        const ref = records.ref(table, entry.id);
        refs.add(ref);
        versions.push(entry.revision);
        return ref;
      }
      const location = place(tour.values[config.location.id]);
      if (!location) continue;
      const appointments = stopRows.flatMap(({ record, row }) => {
        const task =
          typeof row.nativeId === 'string'
            ? tasks.get(row.nativeId)
            : undefined;
        if (
          !task ||
          row.nativeEntity !== 'tasks' ||
          task.companyId !== row.nativeCompanyId ||
          (row.nativeOpportunityId ?? undefined) !== task.opportunityId
        )
          return [];
        const layout = config.stops;
        const type = kind.safeParse(
          originalCommercialValue(layout.kind, record.values[layout.kind.id]),
        ).data;
        const start = wallTime(record.values[layout.start.id], zone);
        const location = place(record.values[layout.place.id]);
        const durationMinutes = minuteValue(
          layout.duration,
          record.values[layout.duration.id],
        );
        const bufferMinutes = minuteValue(
          layout.buffer,
          record.values[layout.buffer.id],
        );
        if (
          !type ||
          !start ||
          !location ||
          !durationMinutes ||
          bufferMinutes === undefined
        )
          return [];
        if (
          (type === 'confirmed' || type === 'requested') &&
          task.companyId !== company.id
        )
          return [];
        refs.add(`crm:tasks:${task.id}`);
        taskVersions.set(task.id, task);
        versions.push(task.version);
        return [
          {
            type,
            appointment: {
              id: task.id,
              start,
              location,
              durationMinutes,
              bufferMinutes,
              reference: recordRef(layout.table, record),
            },
          },
        ];
      });
      if (appointments.length !== stopRows.length) continue;
      const previous = appointments.filter(({ type }) => type === 'previous');
      const confirmed = appointments.filter(({ type }) => type === 'confirmed');
      const requested = appointments.filter(({ type }) => type === 'requested');
      if (
        previous.length !== 1 ||
        confirmed.length !== 1 ||
        requested.length !== 1 ||
        confirmed[0].appointment.id !== requested[0].appointment.id
      )
        continue;
      const following = appointments
        .filter(({ type }) => type === 'following')
        .map(({ appointment }) => appointment)
        .sort((a, b) =>
          (a.start.day + a.start.time).localeCompare(
            b.start.day + b.start.time,
          ),
        );
      const itinerary = [
        previous[0].appointment,
        confirmed[0].appointment,
        ...following,
      ];
      if (new Set(itinerary.map(({ id }) => id)).size !== itinerary.length)
        continue;
      const legs = config.travel
        ? travelRows.flatMap(({ record }) => {
            const layout = config.travel!;
            const from = place(record.values[layout.from.id]);
            const to = place(record.values[layout.to.id]);
            const duration = minuteValue(
              layout.minutes,
              record.values[layout.minutes.id],
            );
            if (!from || !to || duration === undefined) return [];
            return [
              {
                from,
                to,
                minutes: duration,
                reference: recordRef(layout.table, record),
              },
            ];
          })
        : [];
      if (
        legs.length !== travelRows.length ||
        new Set(legs.map(({ from, to }) => JSON.stringify([from, to]))).size !==
          legs.length
      )
        continue;
      const freeWindows = config.windows
        ? windowRows.flatMap(({ record }) => {
            const layout = config.windows!;
            const location = place(record.values[layout.place.id]);
            const start = wallTime(record.values[layout.start.id], zone);
            const end = wallTime(record.values[layout.end.id], zone);
            if (
              !location ||
              !start ||
              !end ||
              start.day + start.time >= end.day + end.time
            )
              return [];
            return [
              {
                location,
                start,
                end,
                reference: recordRef(layout.table, record),
              },
            ];
          })
        : [];
      if (freeWindows.length !== windowRows.length) continue;
      const fields = {
        confirmed: confirmed[0].appointment,
        requested: requested[0].appointment,
        previous: previous[0].appointment,
        following,
        tour: {
          end,
          location,
          reference: records.ref(config.table, tour.id),
        },
        travel: legs,
        freeWindows,
      };
      const candidate: OriginalCandidate = {
        kind: 'crm',
        context: { entity: 'companies', id: company.id },
        id: tour.id,
        label: `${tour.name} · ${company.name}`,
        fields,
        refs: [...refs],
        version: returnDigest(
          scope,
          profile.revision,
          company.version,
          [...refs],
          versions,
          fields,
        ),
      };
      result.push({ candidate, checks, taskVersions, companyVersions });
    }
  }
  if (!result.length) return;
  return async () => {
    const currentTasks = await openTasks(q, actor, scope, [
      ...new Set(
        result.flatMap(({ taskVersions }) => [...taskVersions.keys()]),
      ),
    ]);
    const currentCompanies = await readOriginalBatch(
      q,
      actor,
      scope,
      'companies',
      [
        ...new Set(
          result.flatMap(({ companyVersions }) => [...companyVersions.keys()]),
        ),
      ],
    );
    const coverage = new Map<
      ReturnType<typeof verifyOriginalRows>[],
      boolean
    >();
    const verified: OriginalCandidate[] = [];
    for (const { candidate, checks, taskVersions, companyVersions } of result) {
      if (
        !sameNativeRows(taskVersions, currentTasks) ||
        !sameNativeRows(companyVersions, currentCompanies)
      )
        continue;
      if (!coverage.has(checks))
        coverage.set(checks, await verifyCompleteOriginalRows(checks));
      if (coverage.get(checks)) verified.push(candidate);
    }
    return verified;
  };
}

function sameNativeRows(expected: NativeOriginals, current: NativeOriginals) {
  return [...expected].every(([id, prior]) => {
    const row = current.get(id);
    return (
      row?.version === prior.version &&
      row.name === prior.name &&
      row.companyId === prior.companyId &&
      row.opportunityId === prior.opportunityId
    );
  });
}
