import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferOption } from './helpers/transfer-select.js';
import { expect, it, vi } from 'vitest';
import type {
  TransferPlanClient,
  TransferPlanView,
} from '../../client/c-transfer-connections.js';
import { transferSubmission } from '../../client/components/crm/profile-transfer-submission.js';
import { TransferConnections } from '../../client/pages/profile-preview/TransferConnections.js';

const view: TransferPlanView = {
  profileId: 'target',
  profileRevision: 1,
  sourceId: 'source',
  sourceRevision: 1,
  revision: 0,
  sources: [{ id: 'old', name: 'Original' }],
  accounts: [
    {
      id: 'in',
      revision: '1',
      name: 'Vertrieb',
      consumers: ['inbox'],
      folders: [{ id: 'folder', revision: '1', name: 'Posteingang' }],
      aliases: [],
    },
    {
      id: 'out',
      revision: '1',
      name: 'Innendienst',
      consumers: ['drafts'],
      folders: [],
      aliases: [{ id: 'alias', revision: '1', name: 'out@example.test' }],
    },
  ],
  fields: [{ id: 'field', revision: '1', name: 'Zielfeld' }],
  requiresField: true,
  choices: {
    inbox: { mode: 'later' },
    drafts: { mode: 'later' },
    filing: { mode: 'later' },
  },
  states: { inbox: 'open', drafts: 'open', filing: 'open' },
};

it('P08/X12 keyboard replacement choices stay independent and are refreshed after withdrawal', async () => {
  let saved = view;
  let revoked = false;
  const transferPlan = vi.fn<TransferPlanClient['transferPlan']>(
    async (input) => {
      if (input.action === 'transferPlanSave') {
        saved = {
          ...view,
          revision: 1,
          choices: input.choices,
          states: { inbox: 'ready', drafts: 'ready', filing: 'off' },
        };
      }
      return revoked
        ? {
            ...saved,
            accounts: view.accounts.filter(({ id }) => id === 'in'),
            choices: { ...saved.choices, drafts: { mode: 'replace' } },
            states: { ...saved.states, drafts: 'open' },
          }
        : saved;
    },
  );
  const user = userEvent.setup();
  await renderWithApp(
    <TransferConnections api={{ transferPlan }} profileId='target' />,
    {
      locale: 'de-DE',
      strictTranslations: false,
    },
  );
  const inbox = within(await screen.findByRole('group', { name: 'Eingang' }));
  const drafts = within(
    screen.getByRole('group', { name: 'Persönliche Entwürfe' }),
  );
  const filing = within(screen.getByRole('group', { name: 'Bestellablage' }));
  await user.tab();
  expect(inbox.getByRole('combobox', { name: 'Entscheidung' })).toHaveFocus();
  await chooseTransferOption(
    user,
    inbox.getByRole('combobox', { name: 'Entscheidung' }),
    'Ersatz wählen',
  );
  await chooseTransferOption(
    user,
    inbox.getByRole('combobox', { name: 'Ersatzkonto' }),
    'Vertrieb',
  );
  await chooseTransferOption(
    user,
    inbox.getByRole('combobox', { name: 'Zielordner' }),
    'Posteingang',
  );
  await chooseTransferOption(
    user,
    inbox.getByRole('combobox', { name: 'Feld im Zielprofil' }),
    'Zielfeld',
  );
  await user.click(
    inbox.getByRole('checkbox', { name: 'Bisherigen Verlauf auslassen' }),
  );
  await chooseTransferOption(
    user,
    drafts.getByRole('combobox', { name: 'Entscheidung' }),
    'Ersatz wählen',
  );
  await chooseTransferOption(
    user,
    drafts.getByRole('combobox', { name: 'Ersatzkonto' }),
    'Innendienst',
  );
  await chooseTransferOption(
    user,
    drafts.getByRole('combobox', { name: 'Absenderadresse' }),
    'out@example.test',
  );
  await chooseTransferOption(
    user,
    filing.getByRole('combobox', { name: 'Entscheidung' }),
    'Funktion deaktivieren',
  );
  await user.click(
    screen.getByRole('button', { name: 'Ersatzentwurf speichern' }),
  );
  expect(await screen.findByText('Ersatzentwurf gespeichert.')).toBeTruthy();
  expect(transferPlan).toHaveBeenLastCalledWith(
    expect.objectContaining({
      action: 'transferPlanSave',
      choices: {
        inbox: {
          mode: 'replace',
          account: { id: 'in', revision: '1' },
          folder: { id: 'folder', revision: '1' },
          field: { id: 'field', revision: '1' },
          omitHistory: true,
        },
        drafts: {
          mode: 'replace',
          account: { id: 'out', revision: '1' },
          alias: { id: 'alias', revision: '1' },
        },
        filing: { mode: 'off' },
      },
    }),
    expect.stringMatching(/^\d+\.[\da-f-]+$/u),
  );

  revoked = true;
  await user.click(
    screen.getByRole('button', { name: 'Berechtigungen neu prüfen' }),
  );
  expect(await screen.findByText('1 Ersatz nötig')).toBeTruthy();
  expect(screen.queryByText('out@example.test')).toBeNull();
  expect(
    screen.getByRole('combobox', { name: 'Zielordner' }),
  ).toHaveTextContent('Posteingang');
});

it('drops account metadata immediately on a connection revision change and ignores a late save', async () => {
  const pending = Promise.withResolvers<TransferPlanView>();
  const replacement = Promise.withResolvers<TransferPlanView>();
  const transferPlan = vi.fn<TransferPlanClient['transferPlan']>();
  transferPlan
    .mockResolvedValueOnce(view)
    .mockReturnValueOnce(pending.promise)
    .mockReturnValueOnce(replacement.promise);
  const api = { transferPlan };
  const tree = (profileRevision: number) => (
    <TransferConnections
      api={api}
      profileId='target'
      profileRevision={profileRevision}
      sourceId='source'
      sourceRevision={1}
    />
  );
  const app = await renderWithApp(tree(1), {
    locale: 'de-DE',
    strictTranslations: false,
  });
  const user = userEvent.setup();
  expect(
    await screen.findByText('Ausgelassene Quellkonten · Original'),
  ).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'Ersatzentwurf speichern' }),
  );
  app.rerender(tree(2));
  expect(screen.queryByText(/Original/)).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent(
    'Verbindungen werden geprüft.',
  );
  await act(async () => pending.resolve({ ...view, revision: 1 }));
  expect(screen.queryByText(/Original|Ersatzentwurf gespeichert/)).toBeNull();
  await act(async () =>
    replacement.resolve({ ...view, sources: [], profileRevision: 2 }),
  );
  expect(
    screen.getByRole('button', { name: 'Ersatzentwurf speichern' }),
  ).toBeVisible();
  expect(screen.queryByText(/Original/)).toBeNull();
});

it('stages the previous transfer without writing and protects unsaved choices', async () => {
  const user = userEvent.setup();
  const transferPlan = vi.fn<TransferPlanClient['transferPlan']>(async () => ({
    ...view,
    revision: 2,
    previous: { ...view.choices, filing: { mode: 'off' } },
  }));
  await renderWithApp(
    <TransferConnections api={{ transferPlan }} profileId='target' />,
    { locale: 'de-DE', strictTranslations: false },
  );
  const review = await screen.findByRole('button', {
    name: 'Vorherigen Ersatzentwurf prüfen',
  });
  review.focus();
  await user.keyboard('{Enter}');
  expect(review).toBeDisabled();
  expect(screen.getByText(/Vorherige Auswahl geladen/)).toBeVisible();
  expect(transferPlan).toHaveBeenCalledTimes(1);
  await user.click(
    screen.getByRole('button', { name: 'Ersatzentwurf speichern' }),
  );
  expect(transferPlan.mock.calls[1][0]).toMatchObject({
    revision: 2,
    choices: { filing: { mode: 'off' } },
  });
});

it.each(['unchanged', 'alias', 'source', 'checkpoint', 'unchecked'] as const)(
  'rechecks a staged replacement after a lost response · %s',
  async (change) => {
    const user = userEvent.setup();
    const previous: TransferPlanView['choices'] = {
      ...view.choices,
      filing: { mode: view.choices.filing.mode === 'off' ? 'later' : 'off' },
      drafts: {
        mode: 'replace',
        account: { id: 'out', revision: '1' },
        alias: { id: 'alias', revision: '1' },
      },
    };
    const baseline = {
      ...view,
      revision: 1,
      previous,
      history: [{ revision: 0, choices: previous }],
    };
    const next = { ...baseline };
    if (change === 'alias')
      next.accounts = view.accounts.map((a) => ({
        ...a,
        aliases: a.aliases.map((r) => ({ ...r, revision: '2' })),
      }));
    if (change === 'source') next.sourceRevision++;
    if (change === 'checkpoint') next.history = [];
    if (change === 'unchecked')
      next.history = [
        { revision: 0, choices: { ...previous, filing: view.choices.filing } },
      ];
    const transferPlan = vi
      .fn<TransferPlanClient['transferPlan']>()
      .mockResolvedValueOnce(baseline)
      .mockRejectedValueOnce(Error('lost'))
      .mockResolvedValueOnce(next)
      .mockResolvedValueOnce({
        ...baseline,
        choices: { ...previous, filing: view.choices.filing },
        revision: 2,
      });
    await renderWithApp(
      <TransferConnections api={{ transferPlan }} profileId='target' />,
      { locale: 'de-DE', strictTranslations: false },
    );
    const button = (name: string) => screen.findByRole('button', { name });
    await user.click(await button('Vorherigen Ersatzentwurf prüfen'));
    await user.click(screen.getByRole('checkbox', { name: 'Bestellablage' }));
    await user.click(await button('Ersatzentwurf speichern'));
    expect(screen.queryByText('out@example.test')).toBeNull();
    await user.click(await button('Berechtigungen neu prüfen'));
    if (change === 'unchanged') {
      await user.click(await button('Auswahl wieder aufnehmen'));
      expect(await screen.findByText('out@example.test')).toBeVisible();
      await user.click(await button('Ersatzentwurf speichern'));
      expect(transferPlan.mock.calls[3]).toEqual(transferPlan.mock.calls[1]);
      expect(transferPlan.mock.calls[3][0]).toMatchObject({
        restoreRevision: 0,
        restoreConsumers: ['drafts'],
      });
    } else {
      expect(await screen.findByText(/Stand hat sich geändert/)).toBeVisible();
      expect(screen.queryByText('Auswahl wieder aufnehmen')).toBeNull();
      expect(screen.queryByText('out@example.test')).toBeNull();
      expect(transferPlan).toHaveBeenCalledTimes(3);
    }
  },
);

it.each(['stop', 'changed', 'denied'])(
  'revalidates a deep checkpoint and protects focus on %s',
  async (path) => {
    const user = userEvent.setup();
    const past: TransferPlanView['choices'] = {
      ...view.choices,
      filing: { mode: 'off' },
    };
    const first = {
      ...view,
      revision: 35,
      earlier: true,
      previous: past,
      history: [
        { revision: 34, choices: past },
        { revision: 25, choices: past },
      ],
    };
    let complete!: (v: TransferPlanView) => void;
    let fail!: (reason: Error) => void;
    const lookup = new Promise<TransferPlanView>((resolve, reject) => {
      complete = resolve;
      fail = reject;
    });
    const transferPlan = vi
      .fn<TransferPlanClient['transferPlan']>()
      .mockResolvedValueOnce(first)
      .mockReturnValueOnce(lookup)
      .mockResolvedValueOnce(first);
    await renderWithApp(
      <TransferConnections api={{ transferPlan }} profileId='target' />,
      { locale: 'de-DE', strictTranslations: false },
    );
    const button = (name: string) => screen.findByRole('button', { name });
    await user.click(await button('Vorherigen Ersatzentwurf prüfen'));
    await user.click(await button('Ältere Fassungen'));
    const stop = await button('Laden abbrechen');
    expect(stop).toHaveFocus();
    expect(transferPlan.mock.calls[1][0]).toMatchObject({ historyAt: 24 });
    if (path === 'stop') {
      await user.keyboard('{Escape}');
      expect(transferPlan.mock.calls[1][2]?.aborted).toBe(true);
      const resume = await button('Auswahl wieder aufnehmen');
      expect(resume).toHaveFocus();
      await act(async () =>
        complete({
          ...first,
          history: [...first.history, { revision: 24, choices: past }],
        }),
      );
      await user.click(resume);
      expect(
        screen.getByRole('combobox', { name: 'Fassung' }),
      ).toHaveTextContent('Fassung 34');
    } else if (path === 'changed') {
      await act(async () => complete({ ...first, revision: 36 }));
      expect(await screen.findByText(/Stand hat sich geändert/)).toBeVisible();
      expect(await button('Vorherigen Ersatzentwurf prüfen')).toHaveFocus();
    } else {
      await act(async () => fail(Error('denied')));
      expect(await button('Berechtigungen neu prüfen')).toBeVisible();
      expect(screen.queryByText('Original')).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Ersatzentwurf speichern' }),
      ).toBeNull();
    }
    expect(
      transferPlan.mock.calls.every(
        ([input]) => input.action === 'transferPlanLoad',
      ),
    ).toBe(true);
  },
);

it('keeps lost plan submissions independent across profiles, reuses the actual transport key and reconciles only the confirmed successor', async () => {
  const input = {
    action: 'transferPlanSave' as const,
    profileId: 'first',
    sourceId: 'src',
    sourceRevision: 1,
    profileRevision: 1,
    revision: 0,
    choices: view.choices,
  };
  const first = { ...view, profileId: 'first', sourceId: 'src', revision: 1 };
  const send = vi
    .fn<Parameters<typeof transferSubmission>[1]>()
    .mockRejectedValueOnce(Error('lost'))
    .mockResolvedValueOnce({ ...first, profileId: 'second' })
    .mockResolvedValueOnce({ ...first, sourceRevision: 2 })
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ ...first, revision: 2 });
  const plan = transferSubmission('user-a', send);
  await expect(plan(input)).rejects.toThrow('lost');
  const original = send.mock.calls[0][1];
  expect(original).toMatch(/^\d{13}\./u);
  expect(send.mock.calls[0][2]).toBeInstanceOf(AbortSignal);
  await plan({ ...input, profileId: 'second' });
  expect(send.mock.calls[1][1]).not.toBe(original);
  await plan({ action: 'transferPlanLoad', profileId: 'first' });
  await expect(
    plan({ ...input, choices: { ...view.choices, inbox: { mode: 'off' } } }),
  ).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(3);
  await plan(input);
  expect(send.mock.calls[3][1]).toBe(original);
  await plan({ ...input, revision: 1 });
  expect(send.mock.calls[4][1]).not.toBe(original);
});
it('keeps an ambiguous receipt pending until the matching plan is read, without writing on refresh', async () => {
  const input = {
    action: 'transferPlanSave' as const,
    profileId: 'ambiguous',
    sourceId: 'src',
    sourceRevision: 1,
    profileRevision: 1,
    revision: 2,
    choices: view.choices,
  };
  const confirmed = {
    ...view,
    profileId: input.profileId,
    sourceId: 'src',
    revision: 3,
  };
  const send = vi
    .fn<Parameters<typeof transferSubmission>[1]>()
    .mockResolvedValueOnce({
      ...confirmed,
      choices: { ...view.choices, inbox: { mode: 'off' } },
    })
    .mockResolvedValueOnce(confirmed);
  const plan = transferSubmission('user-b', send);
  await expect(plan(input)).rejects.toThrow('Unconfirmed');
  const key = Object.keys(sessionStorage).find((k) => k.includes('ambiguous'));
  expect(key).toBeDefined();
  expect(sessionStorage.getItem(key!)).not.toContain('inbox');
  await plan({ action: 'transferPlanLoad', profileId: input.profileId });
  expect(sessionStorage.getItem(key!)).toBeNull();
  expect(send.mock.calls[1]).toEqual([
    { action: 'transferPlanLoad', profileId: input.profileId },
  ]);
});
