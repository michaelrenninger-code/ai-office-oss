import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  OfficeOrderReview,
  type OrderReviewPort,
} from '../../client/pages/settings/office-b-order.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

type Outcome = Awaited<ReturnType<OrderReviewPort['inspect']>>;
const question = {
  status: 'question',
  questionId: 'bill-to-question',
  choices: [
    { id: 'opaque-customer-1', label: 'Grove Ltd' },
    { id: 'opaque-customer-2', label: 'Cedar GmbH' },
  ],
  actions: ['chooseCustomer', 'enterNumber', 'later'],
} satisfies Outcome;
const preview = {
  status: 'preview',
  token: 'verified-preview-token',
  folderId: 'allowed-folder',
  fileId: 'order-file',
  fileVersion: 'document-revision-3',
  originalName: 'Order.pdf',
  fileName: 'Order (2).pdf',
  conflict: 'renamed',
} satisfies Outcome;
const receipt = {
  folderId: preview.folderId,
  fileId: preview.fileId,
  fileVersion: preview.fileVersion,
  name: preview.fileName,
  resultId: 'reconciled-receipt',
};
const archived = { status: 'archived', receipt } satisfies Outcome;

function orderPort(state: Outcome = question) {
  return {
    profileId: 'test-profile',
    runId: 'one-bound-order',
    inspect: vi.fn<OrderReviewPort['inspect']>().mockResolvedValue(state),
    answer: vi.fn<OrderReviewPort['answer']>().mockResolvedValue(preview),
    confirm: vi.fn<OrderReviewPort['confirm']>().mockResolvedValue(archived),
    cancel: vi
      .fn<OrderReviewPort['cancel']>()
      .mockResolvedValue({ status: 'cancelled' }),
  };
}

it('requires explicit customer selection, shows the server preview and uses its token once', async () => {
  const user = userEvent.setup();
  const port = orderPort();
  const settle = Promise.withResolvers<Outcome>();
  port.confirm.mockReturnValueOnce(settle.promise);
  render(<OfficeOrderReview port={port} />);
  expect(
    await screen.findByRole('heading', { name: 'Customer number missing' }),
  ).toBeVisible();
  expect(screen.queryByText(preview.folderId)).toBeNull();
  expect(port.answer).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: /Choose customer/u }));
  const approve = screen.getByRole('button', { name: 'Confirm customer' });
  expect(approve).toBeDisabled();
  await user.click(screen.getByRole('radio', { name: 'Cedar GmbH' }));
  expect(port.answer).not.toHaveBeenCalled();
  await user.click(approve);
  expect(port.answer).toHaveBeenCalledExactlyOnceWith({
    action: 'chooseCustomer',
    questionId: question.questionId,
    choiceId: 'opaque-customer-2',
  });
  expect(
    await screen.findByRole('heading', { name: 'File preview' }),
  ).toBeVisible();
  expect(screen.getByText(preview.folderId)).toBeVisible();
  expect(screen.getByText(preview.fileId)).toBeVisible();
  expect(screen.getByText(preview.fileVersion)).toBeVisible();
  expect(screen.getByText(preview.originalName)).toBeVisible();
  expect(screen.getByText(preview.fileName)).toBeVisible();
  expect(screen.getByText(/next available number/u)).toBeVisible();
  expect(port.confirm).not.toHaveBeenCalled();

  const confirm = screen.getByRole('button', {
    name: 'Confirm number and file',
  });
  await user.click(confirm);
  expect(confirm).toBeDisabled();
  await user.click(confirm);
  expect(port.confirm).toHaveBeenCalledExactlyOnceWith({
    token: preview.token,
    confirm: true,
  });

  await act(async () => settle.resolve(archived));
  expect(
    await screen.findByRole('heading', { name: 'Filing receipt' }),
  ).toBeVisible();
  expect(screen.getByText(receipt.resultId)).toBeVisible();
});

it('keeps entered numbers exact and can defer after an unmatched number', async () => {
  const user = userEvent.setup();
  const port = orderPort();
  port.answer.mockResolvedValueOnce({ status: 'blocked', reason: 'customer' });
  port.answer.mockResolvedValueOnce({ status: 'deferred' });
  render(<OfficeOrderReview port={port} />);
  await user.click(
    await screen.findByRole('button', { name: /Enter customer number/u }),
  );
  const number = screen.getByRole('textbox', { name: 'Customer number' });
  await user.type(number, '  000213-A  ');
  await user.click(
    screen.getByRole('button', { name: 'Check customer number' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'No authorized customer matched this entry.',
  );
  expect(number).toHaveValue('  000213-A  ');
  expect(port.answer).toHaveBeenNthCalledWith(1, {
    action: 'enterNumber',
    questionId: question.questionId,
    customerNumber: '000213-A',
  });
  await user.click(screen.getByRole('button', { name: 'Back' }));
  await user.click(screen.getByRole('button', { name: /Resolve later/u }));
  expect(
    await screen.findByRole('heading', { name: 'Deferred for review' }),
  ).toBeVisible();
  expect(port.answer).toHaveBeenNthCalledWith(2, {
    action: 'later',
    questionId: question.questionId,
  });
  expect(port.confirm).not.toHaveBeenCalled();
});

it('allows a new destination before committing and confirms an existing identical file via its receipt', async () => {
  const user = userEvent.setup();
  const port = orderPort(preview);
  const reopened = { ...question, questionId: 'new-question' };
  const duplicate = {
    ...preview,
    token: 'duplicate-token',
    conflict: 'duplicate',
  } satisfies Outcome;
  port.inspect.mockResolvedValueOnce(preview).mockResolvedValueOnce(reopened);
  port.answer.mockResolvedValue(duplicate);
  render(<OfficeOrderReview port={port} />);
  await user.click(
    await screen.findByRole('button', { name: 'Choose another destination' }),
  );
  expect(port.inspect).toHaveBeenNthCalledWith(2, { chooseTarget: true });
  expect(port.confirm).not.toHaveBeenCalled();
  await user.click(
    await screen.findByRole('button', { name: /Enter customer number/u }),
  );
  await user.type(screen.getByRole('textbox'), '101');
  await user.click(
    screen.getByRole('button', { name: 'Check customer number' }),
  );
  expect(await screen.findByText(/Identical content found/u)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm filing' })).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Confirm existing filing' }),
  );
  expect(await screen.findByText(receipt.resultId)).toBeVisible();
  expect(port.confirm).toHaveBeenCalledExactlyOnceWith({
    token: duplicate.token,
    confirm: true,
  });
});

it('reconciles destination and receipt after an interrupted confirmation and cancellation', async () => {
  const user = userEvent.setup();
  const port = orderPort(preview);
  port.confirm.mockRejectedValueOnce(new Error('Confirmation response lost'));
  port.cancel.mockRejectedValueOnce(new Error('Cancellation response lost'));
  const actual = {
    ...receipt,
    folderId: 'actually-filed-there',
    name: 'Actual order.pdf',
  };
  port.inspect
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({ status: 'archived', receipt: actual });
  render(<OfficeOrderReview port={port} />);
  await user.click(
    await screen.findByRole('button', { name: 'Confirm number and file' }),
  );
  expect(
    await screen.findByRole('heading', { name: 'Filing status is uncertain' }),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Check filing status' }));
  expect(
    screen.queryByRole('button', { name: 'Confirm number and file' }),
  ).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Cancel and reconcile' }),
  );
  expect(
    await screen.findByText(/Reconciliation after cancellation confirmed/u),
  ).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'differs from the preview',
  );
  expect(screen.getByText(actual.folderId)).toBeVisible();
  expect(screen.getByText(actual.name)).toBeVisible();
  expect(screen.getByText(actual.resultId)).toBeVisible();
  expect(port.cancel).toHaveBeenCalledExactlyOnceWith({ token: preview.token });
  expect(port.inspect).toHaveBeenCalledTimes(3);
  expect(port.confirm).toHaveBeenCalledTimes(1);
});

it('shows a confirmed cancellation only after readback and does not infer a destination', async () => {
  const user = userEvent.setup();
  const port = orderPort(preview);
  const readback = Promise.withResolvers<Outcome>();
  port.inspect
    .mockResolvedValueOnce(preview)
    .mockReturnValueOnce(readback.promise);
  render(<OfficeOrderReview port={port} />);
  await user.click(
    await screen.findByRole('button', { name: 'Cancel and reconcile' }),
  );
  expect(
    await screen.findByText(/Reconciling the actual destination and receipt/u),
  ).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: 'Cancellation confirmed' }),
  ).toBeNull();
  await act(async () => readback.resolve({ status: 'cancelled' }));
  expect(
    await screen.findByRole('heading', { name: 'Cancellation confirmed' }),
  ).toBeVisible();
  expect(screen.queryByText(preview.folderId)).toBeNull();
  expect(port.confirm).not.toHaveBeenCalled();
});

it('requires a new confirmation when another filing takes the proposed name', async () => {
  const user = userEvent.setup();
  const port = orderPort(preview);
  const updated = {
    ...preview,
    token: 'updated-token',
    fileName: 'Order (3).pdf',
  };
  port.inspect.mockResolvedValueOnce(preview).mockResolvedValueOnce(updated);
  port.confirm.mockResolvedValueOnce({
    status: 'conflict',
    reason: 'nameChanged',
  });
  port.confirm.mockResolvedValueOnce({
    status: 'archived',
    receipt: { ...receipt, name: updated.fileName },
  });
  render(<OfficeOrderReview port={port} />);
  await user.click(
    await screen.findByRole('button', { name: 'Confirm number and file' }),
  );
  expect(await screen.findByText(/file name is now in use/u)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Confirm number and file' }),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Recheck status' }));
  expect(await screen.findByText(updated.fileName)).toBeVisible();
  expect(port.confirm).toHaveBeenCalledTimes(1);
  await user.click(
    screen.getByRole('button', { name: 'Confirm number and file' }),
  );
  expect(await screen.findByText(receipt.resultId)).toBeVisible();
  expect(port.confirm).toHaveBeenNthCalledWith(2, {
    token: updated.token,
    confirm: true,
  });
});

it('opens bound document text as inert content and returns to the filing preview', async () => {
  const user = userEvent.setup();
  const content = 'Original text with <script> and https://example.invalid';
  const base = orderPort(preview);
  const read = vi
    .fn<NonNullable<OrderReviewPort['document']>>()
    .mockResolvedValue({
      status: 'ready',
      format: 'pdf',
      pages: [content],
      truncated: false,
    });
  render(<OfficeOrderReview port={{ ...base, document: read }} />);
  const open = await screen.findByRole('button', {
    name: 'Open document preview',
  });
  expect(read).not.toHaveBeenCalled();
  await user.click(open);
  const dialog = await screen.findByRole('dialog', {
    name: 'Document preview',
  });
  expect(await screen.findByText(content)).toBeVisible();
  expect(dialog.querySelector('a, iframe, script')).toBeNull();
  expect(read).toHaveBeenCalledExactlyOnceWith({
    token: preview.token,
    fileId: preview.fileId,
    fileVersion: preview.fileVersion,
  });
  await user.click(screen.getByRole('button', { name: 'Back to filing' }));
  expect(screen.queryByText(content)).toBeNull();
  expect(open).toHaveFocus();
  expect(base.confirm).not.toHaveBeenCalled();
});

it('discards document content arriving after the profile grant is withdrawn', async () => {
  const user = userEvent.setup();
  type Document = Awaited<ReturnType<NonNullable<OrderReviewPort['document']>>>;
  const pending = Promise.withResolvers<Document>();
  const port = { ...orderPort(preview), document: () => pending.promise };
  render(<OfficeOrderReview port={port} />);
  await user.click(
    await screen.findByRole('button', { name: 'Open document preview' }),
  );
  expect(
    await screen.findByRole('dialog', { name: 'Document preview' }),
  ).toBeVisible();
  act(() => withdrawTrialAccess(port.profileId));
  await act(async () =>
    pending.resolve({
      status: 'ready',
      format: 'pdf',
      pages: ['Withdrawn source content'],
      truncated: false,
    }),
  );
  expect(screen.queryByRole('dialog', { name: 'Document preview' })).toBeNull();
  expect(screen.queryByText('Withdrawn source content')).toBeNull();
  expect(
    screen.getByRole('heading', { name: 'Filing currently unavailable' }),
  ).toBeVisible();
});
