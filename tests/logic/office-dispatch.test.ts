// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { DatabaseManager } from '@nocobase/db';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  dispatchOfficeTest,
  dispatchInput,
} from '../../server/providers/crm/office-state.js';
const { list, run } = vi.hoisted(() => ({ list: vi.fn(), run: vi.fn() }));
vi.mock(
  '../../server/providers/crm/office-flows.js',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    listOfficeFlows: list,
  }),
);
vi.mock(
  '../../server/providers/crm/office-trials.js',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    runTrial: run,
  }),
);
vi.mock('../../server/providers/crm/authorization.js', () => ({
  requireCapability: vi.fn(),
}));
it('checks current profile, revision and launch context before running a trial', async () => {
  const input = dispatchInput.parse({
    flowId: randomUUID(),
    profileId: randomUUID(),
    revision: 2,
    sequence: 3,
    trigger: 'manual',
    source: 'PO 4711',
    eventId: randomUUID(),
  });
  const settings = { akView: '5', akChat: false };
  const version = {
    ...input,
    active: true,
    definition: {
      start: 'manual',
      event: '',
      profileId: input.profileId,
      sourceSettings: settings,
    },
  };
  list.mockResolvedValue([{ ...version, revision: 1 }, version]);
  const submit = (patch: Partial<typeof input>) =>
    dispatchOfficeTest({} as DatabaseManager, {} as Actor, {
      ...input,
      ...patch,
    });
  for (const patch of [
    {},
    { startView: 5, sequence: 2 },
    { startView: 5, trigger: 'unregistered' },
    { startView: 5, sequence: undefined },
    { startView: 4 },
    { startView: 16 },
    { startView: 5, revision: 1 },
    { startView: 5, profileId: randomUUID() },
    { startView: 5, trigger: 'dialog' },
  ])
    await expect(submit(patch)).rejects.toThrow();
  version.active = false;
  await expect(submit({ startView: 5 })).rejects.toThrow();
  expect(run).not.toHaveBeenCalled();
  version.active = true;
  await submit({ startView: 5 });
  settings.akChat = true;
  await submit({ startView: 16 });
  expect(run).toHaveBeenCalledTimes(2);
  const { sequence, ...expected } = input;
  for (const call of run.mock.calls) {
    expect(call[2]).toEqual(expected);
    expect(call[3]).toBe(sequence);
  }
  expect(dispatchInput.safeParse(expected).success).toBe(false);
});

it('matches the same active profile, version and placement for a chat button and direct dispatch', async () => {
  const { registeredAction, registeredEvent } =
    await import('../../server/providers/crm/office-action-registry.js');
  const request = dispatchInput.parse({
    flowId: randomUUID(),
    profileId: randomUUID(),
    revision: 2,
    sequence: 4,
    trigger: 'dialog',
    eventId: randomUUID(),
    source: 'Synthetische Prüfung',
    startView: 16,
  });
  const version = {
    ...request,
    active: true,
    definition: {
      start: 'dialog',
      profileId: request.profileId,
      event: '',
      sourceSettings: { akView: '9', akChat: true },
    },
  };
  const dispatch = (patch: Partial<typeof request> = {}) =>
    dispatchOfficeTest({} as DatabaseManager, {} as Actor, {
      ...request,
      ...patch,
    });
  const before = run.mock.calls.length;
  for (const denied of [
    { active: false },
    { archived: true },
    { launchBlocked: true },
    { knowledgeReview: true },
    { sequence: 0 },
    {
      definition: {
        ...version.definition,
        sourceSettings: { akChat: false, akView: '9' },
      },
    },
  ]) {
    const unavailable = { ...version, ...denied };
    list.mockResolvedValue([unavailable]);
    expect(registeredAction(unavailable, 16)).toBeUndefined();
    await expect(dispatch()).rejects.toThrow();
  }
  list.mockResolvedValue([version]);
  expect(registeredEvent(version)).toBeUndefined();
  expect(registeredAction(version, 9)).toBeUndefined();
  await expect(dispatch({ startView: 9 })).rejects.toThrow();
  await expect(dispatch({ trigger: 'manual' })).rejects.toThrow();
  expect(run).toHaveBeenCalledTimes(before);
  expect(registeredAction(version, 16)).toEqual({
    flowId: request.flowId,
    profileId: request.profileId,
    revision: 2,
    sequence: 4,
    trigger: 'dialog',
    startView: 16,
  });
  await dispatch();
  expect(run).toHaveBeenCalledTimes(before + 1);
  const both = {
    ...version,
    definition: {
      ...version.definition,
      start: 'both',
      event: 'E-Mail eingegangen',
      sourceSettings: { akChat: true, akView: '5' },
    },
  };
  expect(registeredAction(both, 4)).toBeUndefined();
  expect(registeredAction(both, 4, true)).toMatchObject({
    trigger: 'manual',
    startView: 5,
  });
  expect(registeredEvent(both)).toBe('E-Mail eingegangen');
});
