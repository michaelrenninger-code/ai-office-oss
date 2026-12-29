import { z } from 'zod';
import type { OriginalCandidate } from './office-original-contract.js';
import { withEvidence } from './office-original-version.js';
import { visitInput } from './office-visit-batch-checks.js';

const instant = z.iso.datetime({ offset: true });
// A request is a proposed change, never proof that the calendar changed.
// Only the confirmed itinerary can be matched against the native tasks.
export function tourOriginals(
  tours: OriginalCandidate[],
  calendar: OriginalCandidate[],
  anchor?: OriginalCandidate['calendar'],
  occupied: readonly number[] = [],
) {
  const byId = new Map<string, OriginalCandidate>();
  const times = new Map<string, number>();
  for (const event of calendar) {
    const start = instant.safeParse(event.fields.start).data;
    if (event.kind !== 'calendar' || !start || byId.has(event.id)) return [];
    times.set(event.id, Date.parse(start));
    byId.set(event.id, event);
  }
  return tours.flatMap((row) => {
    const data = visitInput.safeParse(row.fields).data;
    if (!data) return [];
    const taskId = data.confirmed.id;
    const start = new Date(data.confirmed.start.instant).toISOString();
    if (
      anchor &&
      (taskId !== anchor.taskId ||
        Date.parse(start) !== Date.parse(anchor.start))
    )
      return [];
    const itinerary = [data.previous, data.confirmed, ...data.following];
    const matched: OriginalCandidate[] = [];
    for (const stop of itinerary) {
      const event = byId.get(stop.id);
      if (!event || times.get(stop.id) !== stop.start.instant) return [];
      matched.push(event);
    }
    // An additional bound appointment within the tour invalidates the plan.
    const withinTour = (time: number) =>
      time >= data.previous.start.instant && time < data.tour.end.instant;
    if (occupied.some(withinTour)) return [];
    const planned = new Set(itinerary.map((stop) => stop.id));
    for (const [id, time] of times)
      if (!planned.has(id) && withinTour(time)) return [];
    return [
      {
        ...withEvidence(row, matched, row.fields),
        calendar: { taskId, start },
      },
    ];
  });
}
