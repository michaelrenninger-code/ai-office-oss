import { originalWindow } from './office-original-limits.js';
import { distinctEvidence } from './office-evidence-identity.js';
import { z } from 'zod';

import { localInstants } from './office-fall-time.js';

type CheckResult = {
  branch: string;
  references: string[];
  values: Record<string, unknown>;
  text: string;
};

const label = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}]+$/u);
const minutes = z.int().min(0).max(1440);
const time = z
  .strictObject({
    day: z.iso.date(),
    time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u),
    zone: label,
  })
  .transform((wall, ctx) => {
    const instants = localInstants(wall.day, wall.time, wall.zone);
    if (instants.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'A unique local time is required',
      });
      return z.NEVER;
    }
    return { ...wall, instant: Date.parse(instants[0]) };
  });

const appointment = z.strictObject({
  id: label,
  start: time,
  location: label,
  durationMinutes: minutes.min(1),
  bufferMinutes: minutes,
  reference: label,
});
export const visitInput = z.strictObject({
  confirmed: appointment,
  requested: appointment,
  previous: appointment,
  following: z.array(appointment).max(50),
  tour: z.strictObject({ end: time, location: label, reference: label }),
  travel: z
    .array(
      z.strictObject({
        from: label,
        to: label,
        minutes,
        reference: label,
      }),
    )
    .max(150),
  freeWindows: z
    .array(
      z.strictObject({
        start: time,
        end: time,
        location: label,
        reference: label,
      }),
    )
    .max(100),
});

const batchTarget = {
  position: z.int().positive(),
  article: label,
  batch: label,
};
const batchInput = z.strictObject({
  ...batchTarget,
  documents: z
    .array(
      z.strictObject({
        id: label,
        version: label,
        reference: label,
        rows: z
          .array(
            z.strictObject({
              ...batchTarget,
              location: label,
              reference: label,
            }),
          )
          .min(1)
          .max(500),
      }),
    )
    .min(1)
    .max(100),
  confirmedVersion: z
    .strictObject({
      documentId: label,
      version: label,
      reference: label,
    })
    .optional(),
});

const minute = 60_000;
const iso = (instant: number) => new Date(instant).toISOString();
const unique = (values: string[]) => [...new Set(values)];
const pair = (first: string, second: string) => JSON.stringify([first, second]);

type Appointment = z.output<typeof appointment>;
const endOf = (item: Appointment) =>
  item.start.instant + (item.durationMinutes + item.bufferMinutes) * minute;

function formatLocal(zone: string) {
  const format = new Intl.DateTimeFormat('de-DE', {
    timeZone: zone,
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
  });
  return (instant: number) => `${format.format(instant)} Uhr`;
}

function visitCheck(raw: unknown): CheckResult | undefined {
  const input = visitInput.safeParse(raw);
  if (!input.success) return;
  const {
    confirmed,
    requested,
    previous,
    following,
    tour,
    travel,
    freeWindows,
  } = input.data;
  const itinerary = [previous, confirmed, ...following];
  const availability = distinctEvidence(
    freeWindows,
    (window) => window.reference,
  );
  if (!availability || !distinctEvidence(itinerary, (item) => item.reference))
    return;
  if (
    requested.id !== confirmed.id ||
    itinerary.some(({ reference }) => reference === requested.reference) ||
    unique(itinerary.map(({ id }) => id)).length !== itinerary.length ||
    itinerary.some(
      (item, index) =>
        endOf(item) > (itinerary[index + 1]?.start.instant ?? tour.end.instant),
    ) ||
    freeWindows.some(({ start, end }) => start.instant >= end.instant)
  )
    return;

  const legs = new Map(travel.map((item) => [pair(item.from, item.to), item]));
  if (legs.size !== travel.length) return;

  const references = [
    requested.reference,
    ...itinerary.map(({ reference }) => reference),
    tour.reference,
  ];
  const missingTravel = new Map<string, { from: string; to: string }>();
  const travelTime = (from: string, to: string) => {
    if (from === to) return 0;
    const key = pair(from, to);
    const leg = legs.get(key);
    if (!leg) {
      missingTravel.set(key, { from, to });
      return;
    }
    references.push(leg.reference);
    return leg.minutes * minute;
  };
  const next = following[0];
  const nextStart = next?.start.instant ?? tour.end.instant;
  const incoming = travelTime(previous.location, requested.location);
  const outgoing = travelTime(
    requested.location,
    next?.location ?? tour.location,
  );
  const duration =
    (requested.durationMinutes + requested.bufferMinutes) * minute;
  const earliest =
    incoming === undefined ? undefined : endOf(previous) + incoming;
  const latest =
    outgoing === undefined ? undefined : nextStart - outgoing - duration;
  const wanted = requested.start.instant;
  const missingMinutes =
    earliest !== undefined && wanted < earliest
      ? (earliest - wanted) / minute
      : 0;
  const nextMissingMinutes =
    latest !== undefined && wanted > latest ? (wanted - latest) / minute : 0;

  const laterConflicts = following.flatMap((item, index) => {
    const after = following[index + 1];
    const drive = travelTime(item.location, after?.location ?? tour.location);
    if (drive === undefined) return [];
    const short =
      endOf(item) + drive - (after?.start.instant ?? tour.end.instant);
    return short > 0
      ? [
          {
            from: item.id,
            to: after?.id ?? 'tour-end',
            missingMinutes: short / minute,
          },
        ]
      : [];
  });

  const alternatives = [];
  let provedRequestedWindow = false;
  if (
    !missingTravel.size &&
    !laterConflicts.length &&
    earliest !== undefined &&
    latest !== undefined
  ) {
    for (const window of availability) {
      if (window.location !== requested.location) continue;
      const start = Math.max(earliest, window.start.instant);
      const end = Math.min(latest, window.end.instant - duration);
      if (start > end) continue;
      references.push(window.reference);
      alternatives.push({
        earliestStart: iso(start),
        latestStart: iso(end),
        reference: window.reference,
      });
      if (wanted >= start && wanted <= end) provedRequestedWindow = true;
    }
    alternatives.sort((a, b) => a.earliestStart.localeCompare(b.earliestStart));
  }

  const values = {
    id: requested.id,
    tourEnd: {
      at: iso(tour.end.instant),
      zone: tour.end.zone,
      location: tour.location,
      reference: tour.reference,
    },
    following: following.map(({ start, ...item }) => ({
      ...item,
      start: iso(start.instant),
      zone: start.zone,
    })),
    confirmed: {
      start: iso(confirmed.start.instant),
      zone: confirmed.start.zone,
      location: confirmed.location,
      durationMinutes: confirmed.durationMinutes,
      bufferMinutes: confirmed.bufferMinutes,
    },
    requested: {
      start: iso(wanted),
      zone: requested.start.zone,
      location: requested.location,
      durationMinutes: requested.durationMinutes,
      bufferMinutes: requested.bufferMinutes,
    },
    ...(earliest !== undefined && { earliestStart: iso(earliest) }),
    ...(latest !== undefined && { latestStart: iso(latest) }),
    missingMinutes,
    nextMissingMinutes,
    missingTravel: [...missingTravel.values()],
    laterConflicts,
    alternatives,
  };
  const local = formatLocal(requested.start.zone);
  let branch = 'available';
  const findings = [];
  if (missingTravel.size) {
    branch = 'clarification';
    const segments = [...missingTravel.values()].map(
      ({ from, to }) => `${from} → ${to}`,
    );
    findings.push(`Welche Fahrzeit ist für ${segments.join(', ')} belegt?`);
  }
  if (missingMinutes || nextMissingMinutes || laterConflicts.length) {
    if (!missingTravel.size) branch = 'conflict';
    if (earliest !== undefined && missingMinutes)
      findings.push(
        `Ankunft frühestens ${local(earliest)}. Für den Wunschtermin fehlen ${missingMinutes} Minuten.`,
      );
    if (nextMissingMinutes)
      findings.push(
        `Für die Weiterfahrt bis ${next?.id ?? 'zum Tourende'} fehlen ${nextMissingMinutes} Minuten.`,
      );
    if (laterConflicts.length)
      findings.push(
        'Für mindestens eine weitere Etappe bis zum Tourende reicht die Zeit nicht.',
      );
  }
  if (!findings.length) {
    if (provedRequestedWindow) {
      findings.push(
        'Das belegte freie Fenster reicht für den gewünschten Termin.',
      );
    } else {
      branch = 'clarification';
      findings.push(
        'Welches freie Zeitfenster ist am gewünschten Standort belegt?',
      );
    }
  }
  const confirmedTime = formatLocal(confirmed.start.zone)(
    confirmed.start.instant,
  );
  const summary = `Der bestätigte Termin liegt am ${confirmedTime} (${confirmed.start.zone}) in ${confirmed.location}. Gewünscht ist der ${local(wanted)} (${requested.start.zone}) in ${requested.location}.`;
  const windows = alternatives.map(({ earliestStart, latestStart }) =>
    earliestStart === latestStart
      ? local(Date.parse(earliestStart))
      : `${local(Date.parse(earliestStart))} bis ${local(Date.parse(latestStart))}`,
  );
  const options =
    windows.length && !provedRequestedWindow
      ? ` Belegte mögliche Startzeiten (${requested.start.zone}) sind ${windows.join(' oder ')}.`
      : '';
  return {
    branch,
    references: unique(references),
    values,
    text: `${summary} ${findings.join(' ')}${options}`,
  };
}

const originalBatch = batchInput.extend({
  documents: z
    .array(batchInput.shape.documents.element)
    .min(1)
    .max(originalWindow),
});

function batchCheck(
  raw: unknown,
  fromOriginal: boolean,
): CheckResult | undefined {
  const input = (fromOriginal ? originalBatch : batchInput).safeParse(raw);
  if (!input.success) return;
  const { position, article, batch, documents, confirmedVersion } = input.data;
  const versions = documents.map(({ id, version }) => pair(id, version));
  if (unique(versions).length !== versions.length) return;

  if (!distinctEvidence(documents, (doc) => doc.reference)) return;
  const documentReferences = new Set(
    documents.map(({ reference }) => reference),
  );
  const rowReferences = new Set<string>();
  const matches = [];
  for (const doc of documents) {
    if (
      unique(doc.rows.map(({ location }) => location)).length !==
      doc.rows.length
    )
      return;
    for (const row of doc.rows) {
      if (
        documentReferences.has(row.reference) ||
        rowReferences.has(row.reference)
      )
        return;
      rowReferences.add(row.reference);
    }
    if (
      confirmedVersion &&
      (doc.id !== confirmedVersion.documentId ||
        doc.version !== confirmedVersion.version)
    )
      continue;

    for (const row of doc.rows) {
      if (
        row.position !== position ||
        row.article !== article ||
        row.batch !== batch
      )
        continue;
      matches.push({
        documentId: doc.id,
        version: doc.version,
        location: row.location,
        documentReference: doc.reference,
        rowReference: row.reference,
      });
    }
  }
  if (!matches.length) {
    if (!fromOriginal) return;
    return {
      branch: 'clarification',
      references: unique([
        ...documents.map((doc) => doc.reference),
        ...(confirmedVersion ? [confirmedVersion.reference] : []),
      ]),
      values: { position, article, batch, matches: [], missing: true },
      text: 'Für diese Position, diesen Artikel und diese Charge fehlt ein passender Nachweis. Bitte die bestätigte Fassung prüfen.',
    };
  }

  const references = unique(
    matches.flatMap(({ documentReference, rowReference }) => [
      documentReference,
      rowReference,
    ]),
  );
  if (confirmedVersion) references.push(confirmedVersion.reference);
  const query = { position, article, batch };
  const first = matches[0];
  const matchingVersions = unique(
    matches.map(({ documentId, version }) => pair(documentId, version)),
  );
  if (matchingVersions.length > 1)
    return {
      branch: 'clarification',
      references,
      values: { ...query, matches },
      text:
        new Set(matches.map(({ documentId }) => documentId)).size > 1
          ? 'Welches Dokument in welcher Fassung ist bestätigt?'
          : 'Welche der passenden Dokumentfassungen ist bestätigt?',
    };

  return {
    branch: 'match',
    references: unique(references),
    values: {
      ...query,
      documentId: first.documentId,
      version: first.version,
      ...(matches.length === 1 && { location: first.location }),
      matches,
    },
    text: `Beleg ${first.documentId} in Fassung ${first.version} enthält Position ${position} mit Artikel ${article} und Charge ${batch}. Fundstellen im Beleg sind ${matches.map(({ location }) => location).join(' und ')}.`,
  };
}

export function visitBatchCheck(
  kind: string,
  input: unknown,
  fromOriginal = false,
): CheckResult | undefined {
  switch (kind) {
    case 'np-visit-change':
      return visitCheck(input);
    case 'np-batch':
      return batchCheck(input, fromOriginal);
  }
}
