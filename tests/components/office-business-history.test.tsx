import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { fresh } from '../../client/pages/settings/office-draft.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import { TrialHistory } from '../../client/pages/settings/office-trial-history.js';

const reference = 'https://synthetic.example/' + 'beleg'.repeat(38);
const stored = {
  eventId: 'finding-batch',
  status: 'completed',
  at: '2027-01-12T10:00:00Z',
  reason: 'Batch evidence checked',
  outputs: [{ goal: 'O1', channel: 'Display', text: 'Position 2 · A9 · C3' }],
  businessReview: {
    binding: { id: 'np-batch', version: 1 },
    branch: 'match',
    references: ['file:Z4', reference],
    digest: 'd'.repeat(64),
    result: '{"privateMachineValue":"Do not render"}',
  },
};

async function setup(
  locale: string,
  history = vi.fn<() => unknown>(() => ({ data: [stored] })),
) {
  const user = userEvent.setup();
  const version = fresh('chat');
  version.definition.profileId = 'synthetic-profile';
  const fetch = answerApi(async ({ method, path }) => {
    expect(method).toBe('GET');
    if (path === 'users/me/preferences') return { data: {} };
    expect(path).toBe('systemSettings/officeFlows/trial');
    return history();
  });
  await renderWithApp(<TrialHistory version={version} />, { locale, fetch });
  const opener = screen.getByRole('button');
  await user.click(opener);
  return { user, history, opener, version };
}

it.each([
  [
    'de-DE',
    'Isolierte Prüfung',
    'Prüfzweig',
    'Beleg gefunden',
    'Regelversion',
    'Belegreferenzen',
  ],
  [
    'en-US',
    'Isolated review',
    'Review branch',
    'Evidence found',
    'Rule version',
    'Evidence references',
  ],
  ['zh-CN', '隔离检查', '检查分支', '已找到证据', '规则版本', '证据引用'],
])(
  'renders the read-only O1 finding in %s',
  async (locale, title, branch, match, version, references) => {
    const { user, history } = await setup(locale);
    const run = await screen.findByRole('button', {
      name: /Batch evidence checked/u,
    });
    expect(
      screen.queryByRole('region', { name: new RegExp(title, 'u') }),
    ).toBeNull();
    run.focus();
    await user.keyboard('{Enter}');
    const finding = within(
      screen.getByRole('region', { name: `${title} · O1` }),
    );
    expect(finding.getByText(branch)).toBeVisible();
    expect(finding.getByText(match)).toBeVisible();
    const technical = finding.getByRole('button');
    await user.click(technical);
    expect(finding.getByText(version)).toBeVisible();
    expect(finding.getByText('np-batch · 1')).toBeVisible();
    const list = within(finding.getByRole('list', { name: references }));
    expect(
      list.getAllByRole('listitem').map((item) => item.textContent),
    ).toEqual(['file:Z4', reference]);
    expect(finding.queryByRole('link')).toBeNull();
    expect(finding.getAllByRole('button')).toEqual([technical]);
    expect(screen.getByText('Display · Position 2 · A9 · C3')).toBeVisible();
    expect(screen.queryByText(/privateMachineValue|Do not render/u)).toBeNull();
    expect(screen.queryByText(stored.businessReview.digest)).toBeNull();
    run.focus();
    await user.keyboard('{Enter}');
    expect(run).toHaveFocus();
    expect(screen.queryByText(reference)).toBeNull();
    expect(history).toHaveBeenCalledTimes(1);
  },
);

it('preserves the output of a historical report with no business finding', async () => {
  const history = vi.fn(() => ({
    data: [{ ...stored, businessReview: undefined }],
  }));
  const { user } = await setup('en-US', history);
  await user.click(
    await screen.findByRole('button', { name: /Batch evidence checked/u }),
  );
  expect(screen.getByText('Display · Position 2 · A9 · C3')).toBeVisible();
  expect(screen.queryByText('Isolated review · O1')).toBeNull();
  expect(screen.queryByText('file:Z4')).toBeNull();
});

it('removes the displayed finding on loss of access and discards a late refresh', async () => {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  const deferred = { promise, resolve };
  const load = vi
    .fn<() => unknown>()
    .mockReturnValueOnce({ data: [stored] })
    .mockReturnValueOnce(deferred.promise)
    .mockReturnValueOnce(new Response(null, { status: 403 }));
  const { user, opener, version } = await setup('de-DE', load);
  await user.click(
    await screen.findByRole('button', { name: /Batch evidence checked/u }),
  );
  await user.click(screen.getByRole('button', { name: 'Prüfdaten' }));
  expect(screen.getByText(reference)).toBeVisible();

  act(() => withdrawTrialAccess(version.definition.profileId));
  expect(screen.queryByText(reference)).toBeNull();
  expect(screen.queryByText('Display · Position 2 · A9 · C3')).toBeNull();

  await user.click(opener);
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  await act(async () => {
    withdrawTrialAccess(version.definition.profileId);
    deferred.resolve(Response.json({ data: [stored] }));
    await deferred.promise;
  });
  expect(screen.queryByText(reference)).toBeNull();
  expect(screen.queryByText('Batch evidence checked')).toBeNull();
  await user.click(opener);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(reference)).toBeNull();
});

it('searches a long list of unique source references and returns focus on Escape', async () => {
  const references = Array.from({ length: 42 }, (_, i) => 'Document ' + i);
  const { user } = await setup(
    'en-US',
    vi.fn(() => ({
      data: [
        {
          ...stored,
          businessReview: {
            ...stored.businessReview,
            references: [...references, references[0]],
          },
        },
      ],
    })),
  );
  await user.click(
    await screen.findByRole('button', { name: /Batch evidence checked/u }),
  );
  await user.click(screen.getByRole('button', { name: 'Review metadata' }));
  const open = screen.getByRole('button', { name: /Evidence references.*42/u });
  await user.click(open);
  const search = screen.getByRole('searchbox');
  expect(screen.queryByText('Document 41')).toBeNull();
  await user.type(search, '41');
  expect(screen.getByText('Document 41')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(open).toHaveFocus();
});
