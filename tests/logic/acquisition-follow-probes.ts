import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
type Ref = {
  step: string;
  projectId: string;
  profileId: string;
  revision: number;
};
type Review = {
  id: string;
  confirmation: string;
  name: string;
  timeZone: string;
  options: { opportunities: { id: string }[] };
  projectTasks: { id: string }[];
  opportunities: { id: string }[];
  related: { tasks: { id: string }[]; opportunities: { id: string }[] };
  record: {
    dueAt: string;
    followUp: string;
    expectedCloseAt: string;
    description: string;
  };
};
type Request = (
  url: string,
  body?: unknown,
  expected?: number,
  key?: string,
) => Promise<Review>;

export async function exerciseFollow(
  request: Request,
  ref: Ref,
  record: string,
  sibling: string,
  other: string,
) {
  const base = '/workspace/acquisition',
    url = base + '/projects/follow',
    run = base + '/projects/run';
  const read = (id: string) => request(base + '?projectId=' + id);
  const show = (step: string) =>
    request(run, { ...ref, record, step, action: 'preview' });
  const task = await show(ref.step);
  const key = Date.now() + '.' + randomUUID();
  const date = '2027-03-28';
  const input = {
    ...ref,
    record,
    confirmation: task.confirmation,
    runId: task.id,
    target: 'taskProposal',
    date,
    name: 'Check source',
  };
  await request(url, { ...input, projectId: sibling }, 403);
  await request(url, { ...input, runId: '0'.repeat(64) }, 409);
  await request(
    url,
    { ...input, target: 'opportunityProposal', evidence: 'Demand' },
    403,
  );
  await request(
    url,
    { ...input, appointment: { time: '11:15', zone: 'invalid' } },
    409,
  );
  Object.assign(input, { appointment: { time: '11:15', zone: task.timeZone } });
  const saved = await request(url, input, 200, key);
  const due = new Date((await request('/tasks/' + saved.id)).record.dueAt);
  expect(
    new Intl.DateTimeFormat('de-DE', {
      timeZone: task.timeZone,
      hour: '2-digit',
      minute: '2-digit',
    }).format(due),
  ).toBe('11:15');
  expect((await request('/tasks/' + saved.id)).record.followUp).toBe('revisit');
  expect(await request(url, input, 200, key)).toEqual(saved);
  expect(await request(url, input)).toEqual(saved);
  await request(url, { ...input, name: 'Stale duplicate' }, 409);
  expect((await show(ref.step)).related.tasks).toContainEqual(
    expect.objectContaining({ id: saved.id, calendarDay: date }),
  );
  const chance = await show('Chance');
  const next = {
    ...ref,
    step: 'Chance',
    record,
    confirmation: chance.confirmation,
    runId: chance.id,
    target: 'opportunityProposal',
    date,
    name: 'Request for sample',
  };
  await request(url, next, 400);
  const confirmed = { ...next, evidence: 'Synthetic inquiry, sample 14' };
  await request(url, confirmed, 409);
  await request(run, {
    ...ref,
    step: 'Chance',
    record,
    confirmation: chance.confirmation,
    action: 'save',
  });
  const opportunity = await request(url, confirmed);
  expect(await request(url, confirmed)).toEqual(opportunity);
  const original = await request('/opportunities/' + opportunity.id);
  expect(original.record.description).toBe(confirmed.evidence);
  expect(original.record.expectedCloseAt.slice(0, 10)).toBe(date);
  expect((await show('Chance')).related.opportunities.map((x) => x.id)).toEqual(
    [opportunity.id],
  );
  const directory = await request(
    base + '/projects?profileId=' + ref.profileId,
  );
  expect(directory.options.opportunities.map((x) => x.id)).not.toContain(
    opportunity.id,
  );
  const active = await read(ref.projectId);
  expect(active.projectTasks.filter((x) => x.id === saved.id)).toHaveLength(1);
  expect(active.opportunities.map((x) => x.id)).toEqual([opportunity.id]);
  for (const id of [sibling, other]) {
    const data = await read(id);
    expect(data.projectTasks).toEqual([]);
    expect(data.opportunities).toEqual([]);
  }
  return async (status: number) => {
    await request(url, input, status, key);
  };
}
