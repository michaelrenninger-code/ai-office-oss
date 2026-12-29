// Presentation only: reorder/filter the already authorized, loaded list.
export const DECISION_TYPES = ['tasks', 'approvals', 'opportunities', 'leads'] as const;
export type DecisionType = (typeof DECISION_TYPES)[number];
export type DecisionTypeFilter = 'all' | DecisionType;
export type DecisionOrder = 'newest' | 'oldest' | 'type';

export function presentDecisionItems<T extends { entity: DecisionType; createdAt: string }>(
  items: readonly T[],
  filter: DecisionTypeFilter,
  order: DecisionOrder,
  kindLabel: (item: T) => string,
  language: string,
): T[] {
  const result = items.filter((item) => filter === 'all' || item.entity === filter);
  return result.sort((a, b) => {
    if (order === 'type') {
      const byType = kindLabel(a).localeCompare(kindLabel(b), language || undefined);
      if (byType !== 0) return byType;
    }
    const aTime = Date.parse(a.createdAt);
    const bTime = Date.parse(b.createdAt);
    if (!Number.isFinite(aTime)) return Number.isFinite(bTime) ? 1 : 0;
    if (!Number.isFinite(bTime)) return -1;
    return order === 'oldest' ? aTime - bTime : bTime - aTime;
  });
}
