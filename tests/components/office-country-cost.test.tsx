import {
  chooseTransferValue,
  chooseTransferOption,
} from './helpers/transfer-select.js';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { CountryCost } from '../../client/pages/settings/office-country-cost.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

type Review = Parameters<ComponentProps<typeof CountryCost>['onReview']>[1];
const owner = 'request-owner';
const subject = {
  operationId: '6fb54c79-1b9f-45bf-ab38-c6ec19413c02',
  flowId: '16315963-6def-47fd-9997-532bd6a06ce5',
  profileId: '35075402-280f-44c1-8d76-768383422102',
  baseRevision: 7,
  sequence: 4,
  start: 'dialog',
} as const;
const countries = ['DE', 'AT'];
const mandate = { id: 'mandate-1', label: 'Synthetic region' };
const previewText = 'Preview cost';
const confirmText = 'Confirm the cost ceiling and request a proposal';
const quote = () => ({
  status: 'quote',
  reviewId: 'review-1',
  modelId: 'test-model',
  priceVersion: 'price-4',
  ceiling: '612',
  expiresAt: Date.now() + 60_000,
  countries: ['AT', 'DE'],
});
const acceptedReview = (changes?: Partial<Review>, source = 'configured') => ({
  status: 'review',
  source,
  result: {
    ...subject,
    revision: 1,
    status: 'checked',
    before: '',
    after: 'DE, AT',
    audit: { suite: 1, passed: true, cases: [] },
    changeType: 'companyCountries',
    countrySelection: ['AT', 'DE'],
    expiresAt: Date.now() + 60_000,
    ...changes,
  },
});

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.useRealTimers());

async function setup({
  status,
  mandates = [mandate],
  preview = quote,
  confirm = acceptedReview,
}: {
  status?: () => unknown;
  mandates?: (typeof mandate)[];
  preview?: () => unknown;
  confirm?: () => unknown;
} = {}) {
  let person = owner;
  const listeners = new Set<() => void>();
  let available = mandates;
  const posts: { json: unknown; key: string | null }[] = [];
  const onReview = vi.fn<(mandateId: string, result: Review) => void>();
  const onCancel = vi.fn();
  const transport = answerApi((request) => {
    if (
      request.path === 'systemSettings/officeFlows/manual/filterChange' &&
      status
    )
      return { data: status() };
    if (
      request.method === 'GET' &&
      request.path === 'systemSettings/officeFlows/manual/filterMandates'
    )
      return { data: available };
    if (
      request.method === 'POST' &&
      request.path === 'systemSettings/officeFlows/manual/filterModel'
    ) {
      const { action } = request.json as { action: string };
      return action === 'preview'
        ? Promise.resolve(preview()).then((data) =>
            data instanceof Response ? data : { data },
          )
        : Promise.resolve(confirm()).then((data) =>
            data instanceof Response ? data : { data },
          );
    }
    return new Response(null, { status: 404 });
  });
  function Harness() {
    const [open, setOpen] = useState(true);
    const [selection, setSelection] = useState(countries);
    return (
      <>
        <button type='button' onClick={() => setOpen((value) => !value)}>
          Toggle editor
        </button>
        <button type='button' onClick={() => setSelection(['DE'])}>
          Change countries
        </button>
        {open && (
          <CountryCost
            owner={owner}
            subject={subject}
            countries={selection}
            onReview={onReview}
            onCancel={onCancel}
          />
        )}
      </>
    );
  }
  await renderWithApp(<Harness />, {
    application: {
      namespace: 'crm',
      resources: {
        ...enUS,
        crm: {
          ...enUS.crm,
          regionNames: {
            ...enUS.crm.regionNames,
            AT: 'Austria',
            DE: 'Germany',
          },
        },
      },
    },
    locale: 'en-US',
    services: (app) => {
      const read = () => ({ data: { user: { id: person } } });
      app.container.instance(authenticationClientToken, {
        getSession: async () => read(),
        useSession: {
          get: read,
          subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      });
    },
    fetch: async (request) => {
      if (request.method === 'POST')
        posts.push({
          json: await request.clone().json(),
          key: request.headers.get('Idempotency-Key'),
        });
      return transport(request);
    },
  });
  const user = userEvent.setup();
  const click = async (label: string) =>
    user.click(await screen.findByRole('button', { name: label }));
  const choose = async () => {
    const trigger = await screen.findByRole('combobox', { name: 'Mandate' });
    await waitFor(() => expect(trigger).toBeEnabled());
    await chooseTransferOption(user, trigger, mandate.label);
  };
  return {
    posts,
    click,
    choose,
    onReview,
    onCancel,
    removeMandate: () => {
      available = [];
    },
    switchUser: () =>
      act(() => {
        person = 'different-person';
        listeners.forEach((listen) => listen());
      }),
  };
}

it('previews the selected mandate and confirms the same offer in a separate submission', async () => {
  const { click, choose, onReview, posts } = await setup();
  const select = await screen.findByRole<HTMLButtonElement>('combobox', {
    name: 'Mandate',
  });
  expect(select.dataset.value).toBe('');
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: previewText })
      .disabled,
  ).toBe(true);
  expect(posts).toEqual([]);
  await choose();
  await click(previewText);
  await screen.findByText('Cost ceiling in budget units');
  expect(screen.getByText('612')).toBeTruthy();
  expect(screen.getByText('test-model')).toBeTruthy();
  expect(screen.getByText('price-4')).toBeTruthy();
  expect(posts.map((post) => post.json)).toEqual([
    { action: 'preview', owner, mandateId: mandate.id, subject, countries },
  ]);
  expect(onReview).not.toHaveBeenCalled();
  await click(confirmText);
  await screen.findByText('The proposal was passed on for review.');
  expect(posts[1].json).toEqual({
    action: 'confirm',
    confirm: true,
    reviewId: 'review-1',
    owner,
    mandateId: mandate.id,
    subject,
    countries,
  });
  expect(posts).toHaveLength(2);
  expect(posts.every((post) => /^\d{13}\.[\w-]+$/u.test(post.key ?? ''))).toBe(
    true,
  );
  expect(posts[0].key).not.toBe(posts[1].key);
  expect(onReview).toHaveBeenCalledExactlyOnceWith(
    mandate.id,
    expect.objectContaining({ ...subject, countrySelection: ['AT', 'DE'] }),
  );
});

it('discards a quote when the selected countries change', async () => {
  const { click, choose, onReview, posts } = await setup();
  await choose();
  await click(previewText);
  await screen.findByText('612');
  await click('Change countries');
  expect(screen.queryByRole('button', { name: confirmText })).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('combobox').dataset.value).toBe(
    '',
  );
  expect(posts).toHaveLength(1);
  expect(onReview).not.toHaveBeenCalled();
});

it('rechecks the selected mandate immediately before a paid request', async () => {
  const { click, choose, posts, removeMandate, onReview } = await setup();
  await choose();
  await click(previewText);
  await screen.findByText('612');
  removeMandate();
  await click(confirmText);
  await screen.findByText('Access to this request can no longer be verified.');
  expect(posts).toHaveLength(1);
  expect(onReview).not.toHaveBeenCalled();
});

it('withdraws the quote and cached mandate when the paid request is refused for lost access', async () => {
  const { click, choose, posts, onReview } = await setup({
    confirm: () => new Response(null, { status: 403 }),
  });
  await choose();
  await click(previewText);
  await click(confirmText);
  await screen.findByText('Access to this request can no longer be verified.');
  expect(screen.queryByRole('option', { name: mandate.label })).toBeNull();
  expect(screen.queryByRole('button', { name: confirmText })).toBeNull();
  expect(onReview).not.toHaveBeenCalled();
  expect(posts).toHaveLength(2);
});

it('never sends an expired quote, even if its expiry timer has not run yet', async () => {
  const expiresAt = Date.now() + 60_000;
  const { click, choose, posts } = await setup({
    preview: () => ({ ...quote(), expiresAt }),
  });
  await choose();
  await click(previewText);
  await screen.findByText('612');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(expiresAt);
  await click(confirmText);
  await screen.findByText('The cost preview has expired.');
  expect(posts).toHaveLength(1);
});

it('withholds confirmation if the quote covers other countries', async () => {
  const { click, choose, posts } = await setup({
    preview: () => ({ ...quote(), countries: ['DE', 'CH'] }),
  });
  await choose();
  await click(previewText);
  await screen.findByText(
    'The outcome is uncertain. Check the original request before starting another.',
  );
  expect(screen.queryByRole('button', { name: confirmText })).toBeNull();
  expect(posts).toHaveLength(1);
});

it.each([
  ['another revision', () => acceptedReview({ sequence: 5 })],
  [
    'an expanded country set',
    () => acceptedReview({ countrySelection: ['DE', 'AT', 'CH'] }),
  ],
  ['a simulated proposal', () => acceptedReview({}, 'simulation')],
  ['an unresolved business result', () => ({ status: 'pending' })],
])('fails closed on %s', async (_title, confirm) => {
  const { click, choose, posts, onReview } = await setup({ confirm });
  await choose();
  await click(previewText);
  await click(confirmText);
  await screen.findByText(
    'The outcome is uncertain. Check the original request before starting another.',
  );
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: previewText })
      .disabled,
  ).toBe(true);
  expect(posts).toHaveLength(2);
  expect(onReview).not.toHaveBeenCalled();
});

it('retains the unresolved operation across closing and reopening', async () => {
  const { click, choose, posts, onReview } = await setup({
    confirm: () => new Response(null, { status: 503 }),
  });
  await choose();
  await click(previewText);
  await click(confirmText);
  await screen.findByText(
    'The outcome is uncertain. Check the original request before starting another.',
  );
  await click('Toggle editor');
  await click('Toggle editor');
  await screen.findByText(
    'The outcome is uncertain. Check the original request before starting another.',
  );
  expect(screen.getByRole<HTMLButtonElement>('combobox').disabled).toBe(true);
  expect(posts).toHaveLength(2);
  expect(onReview).not.toHaveBeenCalled();
});

it.each(['account switch', 'withdrawal', 'cancel'] as const)(
  'discards a pending response after %s',
  async (event) => {
    let finish: (value: ReturnType<typeof acceptedReview>) => void = () =>
      undefined;
    const late = new Promise<ReturnType<typeof acceptedReview>>((resolve) => {
      finish = resolve;
    });
    const { click, choose, onReview, onCancel, posts, switchUser } =
      await setup({ confirm: () => late });
    await choose();
    await click(previewText);
    await click(confirmText);
    await vi.waitFor(() => expect(posts).toHaveLength(2));
    if (event === 'account switch') switchUser();
    else if (event === 'withdrawal')
      act(() => withdrawTrialAccess(subject.profileId));
    else await click('Cancel');
    await act(async () => finish(acceptedReview()));
    await screen.findByText(
      'Access to this request can no longer be verified.',
    );
    expect(posts).toHaveLength(2);
    expect(onReview).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(event === 'cancel' ? 1 : 0);
  },
);

it('starts a new operation after switching mandates and confirms only the new quote', async () => {
  const alternate = { id: 'mandate-2', label: 'Other region' };
  let operationId = subject.operationId;
  const { click, choose, posts, onReview } = await setup({
    mandates: [mandate, alternate],
    confirm: () => acceptedReview({ operationId }),
  });
  await choose();
  await click(previewText);
  await screen.findByText('Cost ceiling in budget units');
  await chooseTransferValue(
    userEvent.setup(),
    screen.getByRole('combobox', { name: 'Mandate' }),
    alternate.id,
  );
  expect(screen.queryByRole('button', { name: confirmText })).toBeNull();
  await click(previewText);
  await screen.findByText('Cost ceiling in budget units');
  expect(posts).toHaveLength(2);
  operationId = (posts[1].json as { subject: typeof subject }).subject
    .operationId;
  expect(operationId).not.toBe(subject.operationId);
  expect(posts[1].json).toMatchObject({
    action: 'preview',
    mandateId: alternate.id,
  });
  await click(confirmText);
  await screen.findByText('The proposal was passed on for review.');
  expect(posts[2].json).toMatchObject({
    action: 'confirm',
    mandateId: alternate.id,
    subject: { ...subject, operationId },
  });
  expect(onReview).toHaveBeenCalledWith(
    alternate.id,
    expect.objectContaining({ operationId }),
  );
});

it('recovers a lost proposal by reading only its original status after remount', async () => {
  const { choose, click, posts, onReview } = await setup({
    confirm: () => new Response(null, { status: 503 }),
    status: () =>
      acceptedReview({ modelCost: { maximum: '612', charged: '3' } }).result,
  });
  await choose();
  await click(previewText);
  await click(confirmText);
  await screen.findByText(
    'The outcome is uncertain. Check the original request before starting another.',
  );
  await click('Toggle editor');
  await click('Toggle editor');
  await click('Retrieve saved proposal');
  await screen.findByText('The proposal was passed on for review.');
  expect(posts).toHaveLength(3);
  expect(posts[2].json).toEqual({
    owner,
    mandateId: mandate.id,
    command: { action: 'status', operationId: subject.operationId },
  });
  expect(onReview).toHaveBeenCalledOnce();
});

it('withholds a recovered proposal for different countries without resubmitting', async () => {
  const { choose, click, posts, onReview } = await setup({
    confirm: () => new Response(null, { status: 503 }),
    status: () =>
      acceptedReview({
        countrySelection: ['FR', 'JP'],
        modelCost: { maximum: '612', charged: '3' },
      }).result,
  });
  await choose();
  await click(previewText);
  await click(confirmText);
  await click('Retrieve saved proposal');
  await waitFor(() => expect(posts).toHaveLength(3));
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Retrieve saved proposal',
      }).disabled,
    ).toBe(false),
  );
  expect(onReview).not.toHaveBeenCalled();
  expect(posts[2].json).toMatchObject({ command: { action: 'status' } });
  expect(screen.queryByRole('button', { name: confirmText })).toBeNull();
});

it('shows the failed auditor rule and charge for a rejected country proposal', async () => {
  const { click, choose, onReview, onCancel, posts } = await setup({
    confirm: () =>
      acceptedReview({
        status: 'rejected',
        audit: {
          suite: 3,
          passed: false,
          cases: [
            { id: 'savedPreview', passed: true },
            { id: 'promptHistory', passed: false },
          ],
        },
        modelCost: { maximum: '612', charged: '5' },
      }),
  });
  await choose();
  await click(previewText);
  await click(confirmText);

  const failure = await screen.findByRole('alert');
  expect(failure.textContent).toContain('Correct before approval');
  expect(failure.textContent).toContain('V7');
  expect(failure.textContent).toContain('Instructions');
  expect(failure.textContent).not.toContain('Inputs and destinations');
  expect(screen.getByText(/Charged · 5/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: confirmText })).toBeNull();
  expect(onReview).not.toHaveBeenCalled();
  await click('Cancel');
  expect(onCancel).toHaveBeenCalledOnce();
  expect(posts).toHaveLength(2);
});

it('recovers the rejected auditor result and its charge without requesting the model again', async () => {
  const { click, choose, onReview, posts } = await setup({
    confirm: () => new Response(null, { status: 503 }),
    status: () =>
      acceptedReview({
        status: 'rejected',
        audit: {
          suite: 3,
          passed: false,
          cases: [{ id: 'promptHistory', passed: false }],
        },
        modelCost: { maximum: '612', charged: '5' },
      }).result,
  });
  await choose();
  await click(previewText);
  await click(confirmText);
  await screen.findByText(/The outcome is uncertain/);
  await click('Toggle editor');
  await click('Toggle editor');
  await click('Retrieve saved proposal');

  expect((await screen.findByRole('alert')).textContent).toContain(
    'Instructions',
  );
  expect(screen.getByText(/Charged · 5/)).toBeTruthy();
  expect(onReview).not.toHaveBeenCalled();
  expect(posts).toHaveLength(3);
  expect(posts[2].json).toEqual({
    owner,
    mandateId: mandate.id,
    command: { action: 'status', operationId: subject.operationId },
  });
});
