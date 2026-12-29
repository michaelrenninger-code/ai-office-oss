// Shared placement rules. The API resolves the stored version, effective
// grants, record scope and activation before it can dispatch any operation.
import type { CheckBinding } from './office-check-contract.js';
type Definition = {
  businessCheck?: CheckBinding;
  profileId: string;
  start: string;
  event: string;
  sourceSettings?: { akView: string; akChat: boolean };
};
type ActionVersion = {
  flowId: string;
  revision: number;
  sequence?: number;
  definition: Definition;
  active?: boolean;
  archived?: boolean;
  launchBlocked?: boolean;
  knowledgeReview?: boolean;
};
export function actionAt(d: Definition, view: number) {
  if (d.start === 'dialog')
    return (view === 16 ||
      (d.businessCheck && view === Number(d.sourceSettings?.akView))) &&
      d.sourceSettings?.akChat !== false
      ? 'dialog'
      : undefined;
  if (d.start !== 'manual' && d.start !== 'both') return;
  if (view === 16) return d.sourceSettings?.akChat ? 'manual' : undefined;
  if (view === Number(d.sourceSettings?.akView ?? 4)) return 'manual';
}

export function registeredAction(
  v: ActionVersion,
  view: number,
  opened = false,
) {
  if (
    !v.active ||
    v.archived ||
    v.launchBlocked ||
    v.knowledgeReview ||
    !v.sequence ||
    !v.revision
  )
    return;
  const { flowId, revision, sequence, definition: d } = v;
  const startView =
    view === 4 && opened && d.sourceSettings?.akView === '5' ? 5 : view;
  const trigger = actionAt(d, startView);
  if (!trigger) return;
  return {
    flowId,
    revision,
    sequence,
    profileId: d.profileId,
    startView,
    trigger,
  } as const;
}

export function registeredEvent(v: ActionVersion) {
  if (
    !v.active ||
    v.archived ||
    v.launchBlocked ||
    v.knowledgeReview ||
    !v.sequence ||
    !v.revision
  )
    return;
  const { definition: d } = v;
  if (
    (d.start === 'event' || d.start === 'both') &&
    d.event.trim() &&
    !['manual', 'dialog'].includes(d.event)
  )
    return d.event;
}
