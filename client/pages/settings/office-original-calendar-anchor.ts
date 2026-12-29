import { z } from 'zod';
import { isEndOfDay } from '../../../server/providers/crm/zone-time.js';

const key = z.uuid();
const instant = z.iso.datetime({ offset: true });

export function timedVisitAnchor(
  taskId: unknown,
  dueAt: unknown,
  zone: string,
) {
  const id = key.safeParse(taskId).data;
  const start = instant.safeParse(dueAt).data;
  if (!id || !start) return;
  const point = new Date(start);
  if (!Number.isFinite(point.getTime()) || isEndOfDay(point, zone)) return;
  return { taskId: id, start: point.toISOString() };
}
