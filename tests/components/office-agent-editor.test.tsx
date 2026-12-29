import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import {
  useOfficeAgentEditor,
  type AgentSnapshot,
} from '../../client/pages/settings/office-agent-editor.js';
import { officeAgentEditorText } from '../../client/locales/office-agent-editor.js';
import { AgentHistory } from '../../client/pages/settings/office-agent-history.js';
import metadata from '../../package.json' with { type: 'json' };

const profileId = 'c63be756-9cf7-4a88-b8b5-c2b7c8e8dbab';
const slot = 'agent-01';

function Catalog() {
  const agent = useOfficeAgentEditor(profileId, 'user', true, slot);
  return (
    <div>
      {agent.read.data?.agents.map((entry) => (
        <p key={entry.slot}>{entry.value.Name}</p>
      ))}
      {agent.read.isError && <p role='alert'>Catalog unavailable</p>}
    </div>
  );
}

it('retires the catalog scoped to the affected profile and ignores a late unauthorized catalog', async () => {
  const authorized = {
    data: { agents: [{ slot, value: { Name: 'Packing assistant' } }] },
  };
  let release: (response: typeof authorized) => void = () => {};
  const initial = new Promise<typeof authorized>((done) => {
    release = done;
  });
  let calls = 0;
  let blocked = false;
  await renderWithApp(<Catalog />, {
    application: { namespace: metadata.name, resources: enUS },
    fetch: answerApi(({ path }) => {
      if (path !== 'systemSettings/officeAgents')
        return new Response(null, { status: 404 });
      if (blocked) return new Response(null, { status: 403 });
      return calls++ === 0 ? authorized : initial;
    }),
  });
  await screen.findByText('Packing assistant');

  const withdraw = (detail: string) =>
    act(() => {
      window.dispatchEvent(
        new CustomEvent('office-r14-access-change', { detail }),
      );
    });
  withdraw('other');
  expect(screen.getByText('Packing assistant')).toBeVisible();

  withdraw(profileId);
  await waitFor(() =>
    expect(screen.queryByText('Packing assistant')).toBeNull(),
  );
  await waitFor(() => expect(calls).toBe(2));
  blocked = true;
  withdraw(profileId);
  await screen.findByText('Catalog unavailable');
  await act(async () => {
    release(authorized);
    await initial;
  });
  expect(screen.queryByText('Packing assistant')).toBeNull();
});

it('unblocks a corrected save after an exact retry confirms a version conflict', async () => {
  const operationSlot = '000000000001';
  const base = {
    slot: operationSlot,
    revision: 1,
    stamp: 'a'.repeat(64),
    archived: false,
    value: { Name: 'Packing assistant' },
  };
  const latest = {
    ...base,
    stamp: 'b'.repeat(64),
    revision: 2,
    value: { Name: 'Current assistant' },
  };
  const calls: string[] = [];
  function Editor() {
    const { read, send, retry, pending } = useOfficeAgentEditor(
      profileId,
      'user',
      true,
      operationSlot,
    );
    const value = { Name: 'Edited assistant' };
    const attempt = {
      command: {
        action: 'save' as const,
        profileId,
        expectedUserId: 'user',
        slot: operationSlot,
        expected: base.stamp,
        value,
      },
      base: { target: base },
    };
    return (
      <>
        <button
          type='button'
          disabled={!read.isSuccess}
          onClick={() => void send(attempt)}
        >
          Save
        </button>
        {pending && retry && (
          <button type='button' onClick={() => void send(retry)}>
            Retry original
          </button>
        )}
        {read.data?.agents[0]?.revision === 2 && (
          <button
            type='button'
            onClick={() =>
              void send({
                ...attempt,
                command: { ...attempt.command, expected: latest.stamp },
                base: { target: latest },
              })
            }
          >
            Save corrected
          </button>
        )}
      </>
    );
  }
  await renderWithApp(<Editor />, {
    application: { namespace: metadata.name, resources: enUS },
    fetch: async (request) => {
      if (
        !new URL(request.url).pathname.endsWith('/systemSettings/officeAgents')
      )
        return new Response(null, { status: 404 });
      if (request.method === 'GET')
        return Response.json({
          data: { agents: [calls.length >= 2 ? latest : base] },
        });
      calls.push(request.headers.get('Idempotency-Key') ?? '');
      if (calls.length === 1) return new Response(null, { status: 503 });
      if (calls.length === 2)
        return Response.json(
          {
            error: {
              status: 'ABORTED',
              domain: 'crm',
              reason: 'CONFLICT',
              message: 'Conflict',
            },
          },
          { status: 409 },
        );
      return Response.json({ data: { ...latest, revision: 3 } });
    },
  });
  const user = userEvent.setup();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled(),
  );
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await user.click(
    await screen.findByRole('button', { name: 'Retry original' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Save corrected' }),
  );
  await waitFor(() => expect(calls).toHaveLength(3));
  expect(calls[0]).toBeTruthy();
  expect(calls[1]).toBe(calls[0]);
  expect(calls[2]).not.toBe(calls[0]);
});

it('opens an archived original by stamp, returns focus, and clears a withdrawn original', async () => {
  const user = userEvent.setup();
  const copy = officeAgentEditorText('en-US');
  const restore = vi.fn();
  const archive: AgentSnapshot = {
    slot: '000000000022',
    revision: 3,
    stamp: 'a'.repeat(64),
    archived: true,
    value: {
      Name: 'Packing assistant',
      Anweisung: 'Private original',
      Modell: 'Private binding',
    },
    impact: { stamp: 'b'.repeat(64), uses: [] },
    history: [],
  };
  const editor = (agents: AgentSnapshot[]) => (
    <AgentHistory agents={agents} text={copy} restore={restore} />
  );
  const view = render(editor([archive]));
  const button = (name: string) => screen.getByRole('button', { name });
  await user.click(button(copy.versions));
  const original = button('Packing assistant · V3 · Archived');
  await user.click(original);
  expect(
    screen.getByRole('heading', { name: copy.sourceComparison }),
  ).toHaveFocus();
  expect(screen.getAllByText(/Private original/u)).toHaveLength(2);
  expect(screen.queryByText(/Private binding/u)).toBeNull();
  await user.click(button(copy.restoreDraft));
  expect(restore).toHaveBeenLastCalledWith({
    slot: archive.slot,
    headStamp: archive.stamp,
    version: {
      revision: 3,
      stamp: archive.stamp,
      value: { Name: 'Packing assistant', Anweisung: 'Private original' },
    },
  });
  await user.click(button(copy.backToVersions));
  expect(original).toHaveFocus();

  await user.click(original);
  view.rerender(
    editor([
      {
        ...archive,
        stamp: 'c'.repeat(64),
        value: { Name: 'Packing assistant', Anweisung: 'Other original' },
      },
    ]),
  );
  expect(screen.queryByText(/Private original/u)).toBeNull();
  expect(screen.queryByText(/Other original/u)).toBeNull();
  expect(screen.queryByRole('button', { name: copy.restoreDraft })).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent(copy.restoreMissing);
  await user.click(button(copy.backToVersions));
  expect(button(copy.versions)).toHaveFocus();
});
