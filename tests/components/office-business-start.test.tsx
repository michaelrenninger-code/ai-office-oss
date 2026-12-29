import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import {
  StartHistory,
  StartTrial,
} from '../../client/pages/settings/office-b-start-trial.js';
import {
  fresh,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import { practiceCases } from '../logic/helpers/coding06-cases.js';

const flowPath = 'systemSettings/officeFlows';
const revision = 3;
const sequence = 8;
const accessRevision = 'synthetic-access-revision';
let identity = 0;

async function setup({
  locale = 'de-DE',
  binding = 'demometal-project',
  deferReceipt = false,
  lostDispatch = false,
  fromHistory = false,
}: {
  locale?: string;
  binding?: 'demometal-project' | 'np-batch';
  deferReceipt?: boolean;
  lostDispatch?: boolean;
  fromHistory?: boolean;
} = {}) {
  const isDialog = binding === 'np-batch';
  const version = fresh(isDialog ? 'chat' : 'workflow');
  Object.assign(version, { active: true, revision, sequence });
  Object.assign(version.definition, {
    profileId: 'synthetic-check-profile',
    name: 'Synthetische Prüfung',
    start: isDialog ? 'dialog' : 'manual',
    businessCheck: { id: binding, version: 1 },
    goals: ['O1'],
    sourceSettings: {
      ...sourceDefaults,
      akChat: true,
      akView: isDialog ? '18' : '5',
      origin: isDialog ? 'Dokument' : 'E-Mail',
    },
  });
  const userId = 'office-business-start-fixture-' + ++identity;
  const sample = practiceCases[binding];
  const source = JSON.stringify(sample.source);
  const finding = isDialog
    ? 'Beleg Z4, Seite 1, Zeile 4.'
    : 'Welche offene Menge ist für dieses Projekt belegt?';
  const submitted: {
    payload: Readonly<Record<string, unknown>>;
    key: string | null;
  }[] = [];
  let release!: () => void;
  const receiptGate = {
    promise: new Promise<void>((resolve) => {
      release = resolve;
    }),
    resolve: () => release(),
  };
  const receiptRead = vi.fn();
  const onReceipt = vi.fn();
  const close = vi.fn();
  let dispatchKey: string | null = null;
  const respond = answerApi(async ({ method, path, query, json }) => {
    if (path === 'workspace/accessRevision') return { data: accessRevision };
    if (path === flowPath) return { data: [version] };
    if (path === flowPath + '/dispatch') {
      expect(method).toBe('POST');
      submitted.push({
        payload: json as Record<string, unknown>,
        key: dispatchKey,
      });
      if (lostDispatch && submitted.length === 1)
        return new Response(null, { status: 503 });
      return { data: { outputs: [{ text: 'Unverified dispatch response' }] } };
    }
    if (path === flowPath + '/trial') {
      expect(method).toBe('GET');
      expect(query).toMatchObject({
        flowId: version.flowId,
        profileId: version.definition.profileId,
        revision: String(revision),
      });
      receiptRead();
      if (deferReceipt) await receiptGate.promise;
      if (lostDispatch && submitted.length < 2) return { data: [] };
      return {
        data: (fromHistory && !submitted.length
          ? [{ payload: { eventId: 'original-review' } }]
          : submitted.slice(0, 1)
        ).map(({ payload }) => ({
          eventId: payload.eventId,
          status: 'completed',
          at: '2027-01-12T10:00:00Z',
          reason: 'Prüfung mit synthetischen Belegen.',
          outputs: [{ goal: 'O1', channel: 'Anzeige', text: finding }],
          businessReview: {
            binding: { id: binding, version: 1 },
            branch: sample.branch,
            source,
            references: isDialog ? ['file:Z4', 'line:Z4-4'] : ['ANF', 'V1'],
            digest: 'c'.repeat(64),
            result: '{"serialized":"hide this value"}',
          },
        })),
      };
    }
    return new Response(null, { status: 404 });
  });
  const user = userEvent.setup();
  await renderWithApp(
    fromHistory ? (
      <StartHistory
        version={version}
        close={close}
        t={(de, en) => (locale.startsWith('de') ? de : en)}
      />
    ) : (
      <StartTrial
        version={version}
        accessRevision={accessRevision}
        close={close}
        onReceipt={onReceipt}
        t={(de, en) => (locale.startsWith('de') ? de : en)}
      />
    ),
    {
      locale,
      application: { namespace: 'crm', resources: { crm: {} } },
      fetch: (request) => {
        if (request.method === 'POST' && request.url.endsWith('/dispatch'))
          dispatchKey = request.headers.get('Idempotency-Key');
        return respond(request);
      },
      services(app) {
        app.container.instance(authenticationClientToken, {
          useSession: {
            get: () => ({ data: { user: { id: userId } } }),
            subscribe: () => () => undefined,
          },
        });
      },
    },
  );
  const dialog = within(await screen.findByRole('dialog'));
  if (!fromHistory)
    await user.click(
      dialog.getByRole('button', {
        name: /JSON einfügen|Paste JSON|粘贴 JSON/u,
      }),
    );
  return {
    user,
    dialog,
    submitted,
    source,
    finding,
    version,
    onReceipt,
    close,
    receiptGate,
    receiptRead,
  };
}

it.each([
  {
    locale: 'de-DE',
    sourceLabel: 'Synthetischer Beleg (JSON)',
    preview: 'Vorschau prüfen',
    confirm: 'Prüfung bestätigen',
    invalid: 'Gib ein gültiges, nicht leeres JSON-Objekt ein.',
    detail: 'Isolierte Prüfung · O1',
    question: 'Fachliche Rückfrage',
    effect: 'Bestätigt ist der Eintrag im persönlichen Testprotokoll.',
  },
  {
    locale: 'en-US',
    sourceLabel: 'Synthetic evidence (JSON)',
    preview: 'Review preview',
    confirm: 'Confirm review',
    invalid: 'Enter a valid, non-empty JSON object.',
    detail: 'Isolated review · O1',
    question: 'Follow-up question',
    effect: 'The entry in the private test history is confirmed.',
  },
  {
    locale: 'zh-CN',
    sourceLabel: '合成证据（JSON）',
    preview: '查看预览',
    confirm: '确认检查',
    invalid: '请输入有效的非空 JSON 对象。',
    detail: '隔离检查 · O1',
    question: '待澄清的业务问题',
    effect: '已确认写入个人测试历史的记录。',
  },
])(
  'starts an isolated manual O1 review in $locale after valid input and explicit confirmation',
  async (copy) => {
    const { user, dialog, source, finding, submitted, onReceipt, version } =
      await setup({ locale: copy.locale });
    const field = dialog.getByRole('textbox', { name: copy.sourceLabel });
    expect(dialog.getAllByRole('textbox')).toHaveLength(1);
    expect(field).toHaveAccessibleDescription(/JSON/u);
    for (const invalid of ['Unstrukturierter Text', '[]', '{}']) {
      fireEvent.change(field, { target: { value: invalid } });
      await user.click(dialog.getByRole('button', { name: copy.preview }));
      expect(dialog.getByRole('alert')).toHaveTextContent(copy.invalid);
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(field).toHaveFocus();
      expect(dialog.queryByRole('button', { name: copy.confirm })).toBeNull();
    }
    fireEvent.change(field, { target: { value: source } });
    await user.click(dialog.getByRole('button', { name: copy.preview }));
    expect(submitted).toHaveLength(0);
    expect(dialog.queryByText(copy.effect)).toBeNull();
    await user.click(dialog.getByRole('button', { name: copy.confirm }));
    expect(
      await dialog.findByRole('region', { name: copy.detail }),
    ).toBeVisible();
    expect(dialog.getByText(finding)).toBeVisible();
    expect(dialog.getByText(copy.question)).toBeVisible();
    expect(dialog.getByText(copy.effect)).toBeVisible();
    expect(dialog.queryByText('hide this value')).toBeNull();
    expect(dialog.queryByText('Unverified dispatch response')).toBeNull();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({
      key: expect.stringMatching(/^\d{13}\.[\da-f-]{36}$/u),
      payload: {
        trigger: 'manual',
        startView: 5,
        source,
        eventId: expect.any(String),
      },
    });
    expect(submitted[0].payload).not.toHaveProperty('modelReply');
    expect(submitted[0].payload).not.toHaveProperty('facts');
    expect(submitted[0].payload).not.toHaveProperty('eventFacts');
    expect(onReceipt).toHaveBeenCalledTimes(1);
    act(() => withdrawTrialAccess(version.definition.profileId));
    expect(screen.queryByText(finding)).toBeNull();
  },
);

it('uses the configured dialog location and retains the operation when the dispatch response is lost', async () => {
  const { user, dialog, source, submitted } = await setup({
    binding: 'np-batch',
    lostDispatch: true,
  });
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: source } });
  await user.click(dialog.getByRole('button', { name: 'Vorschau prüfen' }));
  await user.click(dialog.getByRole('button', { name: 'Prüfung bestätigen' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'noch keine bestätigte Quittung',
  );
  expect(dialog.queryByText('file:Z4')).toBeNull();
  await user.click(
    dialog.getByRole('button', { name: 'Dieselbe Prüfung erneut anfragen' }),
  );
  await user.click(await dialog.findByRole('button', { name: 'Prüfdaten' }));
  expect(await dialog.findByText('file:Z4')).toBeVisible();
  expect(dialog.getByText('Beleg gefunden')).toBeVisible();
  expect(submitted).toHaveLength(2);
  expect(submitted[0]).toMatchObject({
    payload: { trigger: 'dialog', startView: 18, source },
  });
  expect(submitted[1]).toEqual(submitted[0]);
});

it('cancels the preview with Escape without executing a review', async () => {
  const { user, dialog, source, submitted, close } = await setup();
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: source } });
  await user.click(dialog.getByRole('button', { name: 'Vorschau prüfen' }));
  expect(
    dialog.getByRole('heading', { name: 'Vorschau der isolierten Prüfung' }),
  ).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(close).toHaveBeenCalledTimes(1);
  expect(submitted).toHaveLength(0);
});

it('discards a late receipt after access withdrawal', async () => {
  const {
    user,
    dialog,
    source,
    finding,
    receiptGate,
    receiptRead,
    close,
    version,
    onReceipt,
  } = await setup({ deferReceipt: true });
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: source } });
  await user.click(dialog.getByRole('button', { name: 'Vorschau prüfen' }));
  await user.click(dialog.getByRole('button', { name: 'Prüfung bestätigen' }));
  await waitFor(() => expect(receiptRead).toHaveBeenCalledTimes(1));
  await act(async () => {
    withdrawTrialAccess(version.definition.profileId);
    receiptGate.resolve();
    await receiptGate.promise;
  });
  expect(close).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText(finding)).toBeNull();
  expect(onReceipt).not.toHaveBeenCalled();
});

it('reuses the verified excerpt in editable fields and submits changes only when confirmed', async () => {
  const {
    user,
    dialog: history,
    submitted,
    source,
    version,
  } = await setup({
    fromHistory: true,
    binding: 'np-batch',
  });
  const useSource = await history.findByRole('button', {
    name: 'Beleg als Eingabe verwenden',
  });
  expect(history.queryByText('C30')).toBeNull();
  await user.click(
    history.getByRole('button', { name: 'Geprüften Belegauszug ansehen' }),
  );
  await user.click(history.getByRole('button', { name: /Eintrag 2 · Z5/u }));
  await user.click(history.getByRole('button', { name: /Eintrag 1 · A9/u }));
  expect(history.getByText('C30')).toBeVisible();
  await user.click(useSource);
  const dialog = within(
    await screen.findByRole('dialog', { name: /^Isolierte Prüfung starten/u }),
  );
  const [article] = dialog.getAllByRole('textbox', {
    name: /^Artikel$/u,
  });
  expect(article).toHaveValue('A9');
  fireEvent.change(article, { target: { value: 'Nur synthetisch geändert' } });
  await user.click(dialog.getByRole('button', { name: 'Vorschau prüfen' }));
  expect(dialog.getByText('Nur synthetisch geändert')).toBeVisible();
  expect(dialog.queryByText(source)).toBeNull();
  expect(submitted).toHaveLength(0);
  await user.click(dialog.getByRole('button', { name: 'Prüfung bestätigen' }));
  await dialog.findByRole('heading', {
    name: 'Ergebnis der isolierten Prüfung',
  });
  expect(submitted).toHaveLength(1);
  expect(JSON.parse(String(submitted[0].payload.source))).toEqual({
    ...JSON.parse(source),
    article: 'Nur synthetisch geändert',
  });
  act(() => withdrawTrialAccess(version.definition.profileId));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('returns from a reused source to the same expanded excerpt and source control', async () => {
  const {
    user,
    dialog: history,
    submitted,
  } = await setup({
    fromHistory: true,
    binding: 'np-batch',
  });
  const reuse = await history.findByRole('button', {
    name: 'Beleg als Eingabe verwenden',
  });
  await user.click(
    history.getByRole('button', { name: 'Geprüften Belegauszug ansehen' }),
  );
  await user.click(history.getByRole('button', { name: /Eintrag 2 · Z5/u }));
  await user.click(history.getByRole('button', { name: /Eintrag 1 · A9/u }));
  await user.click(reuse);
  const child = within(
    await screen.findByRole('dialog', { name: /^Isolierte Prüfung starten/u }),
  );
  await user.click(
    child.getByRole('button', { name: 'Zurück zum Testverlauf' }),
  );
  expect(history.getByText('C30')).toBeVisible();
  await waitFor(() => expect(reuse).toHaveFocus());
  expect(submitted).toHaveLength(0);
});
