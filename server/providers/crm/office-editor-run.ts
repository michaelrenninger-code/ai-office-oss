import { executeReviewed } from './office-beleg-adapter.js';
import { advanceCursor } from './office-fall-time.js';

type Review = Parameters<typeof executeReviewed>[0];
type Reload = Parameters<typeof executeReviewed>[1];
type Cursor = Parameters<typeof advanceCursor>[0];
type Schedule = Parameters<typeof advanceCursor>[2];
type Start = {
  flowId: string;
  revision: number;
  sequence: number;
  profileId: string;
  actorId: string;
  tenantId: string;
  eventId: string;
  cursor?: Cursor;
};
type Live = Omit<Start, 'eventId'> & {
  active: boolean;
  approved: boolean;
  goals: string[];
  schedule?: Schedule;
};
type Tick = NonNullable<ReturnType<typeof advanceCursor>>;
const goals = {
  draft: 'O4',
  label: 'O4',
  file: 'O3',
  field: 'O2',
  task: 'O5',
  reservation: 'O5',
  note: 'O2',
};

// Called inside one repository transaction per effect. commit must atomically
// compare the version/cursor, consume consent and store the effect receipt.
export async function runReviewedStep(
  start: Start,
  review: Review,
  load: () => Promise<Live | undefined>,
  reload: Reload,
  commit: (record: {
    start: Start;
    key: string;
    effect: Review['effect'];
    tick?: Tick;
  }) => Promise<string>,
) {
  const live = await load();
  const e = review.effect;
  if (
    !live?.active ||
    !live.approved ||
    !start.flowId ||
    !start.eventId ||
    !Number.isSafeInteger(start.revision) ||
    start.revision < 1 ||
    !Number.isSafeInteger(start.sequence) ||
    start.sequence < 1 ||
    live.flowId !== start.flowId ||
    live.revision !== start.revision ||
    live.sequence !== start.sequence ||
    live.actorId !== start.actorId ||
    live.tenantId !== start.tenantId ||
    live.profileId !== start.profileId ||
    e.userId !== start.actorId ||
    e.profileId !== start.profileId ||
    e.tenantId !== start.tenantId ||
    !live.goals.includes(goals[e.operation])
  )
    return;
  let tick: Tick | undefined;
  if (start.cursor || live.cursor || live.schedule) {
    if (!start.cursor || !live.cursor || !live.schedule) return;
    const advanced = advanceCursor(
      live.cursor,
      start.cursor,
      live.schedule,
      Date.now(),
    );
    if (!advanced || advanced.runId !== start.eventId || advanced.next?.issue)
      return;
    tick = advanced;
  }
  return executeReviewed(review, reload, (key, effect) =>
    commit({ start, key, effect, tick }),
  );
}
