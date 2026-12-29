import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  OfficeQuestion,
  type QuestionAnswer,
} from '../../client/pages/settings/office-b-question.js';
import {
  OfficeResponseReview,
  type ResponseReviewPort,
} from '../../client/pages/settings/office-b-response.js';

const context = {
  profileId: 'purchase-review',
  subject: 'run',
  subjectId: 'synthetic-order',
  stepId: 'review-route',
} as const;
const first = {
  id: 'retain-route',
  label: 'Keep purchasing route',
  consequence: 'The current purchase route will be used in the test.',
  recommendation: 'Use this when the delivery record is consistent.',
};
const second = {
  id: 'choose-correction',
  label: 'Review correction',
  consequence: 'Flag the order for manual correction in the test.',
};
const question = {
  id: 'order-review-question',
  revision: 4,
  prompt: 'Where should the order go?',
  reason: 'The test workflow is waiting for a choice.',
  options: [first, second],
} as const;
const allowedOptionIds = new Set(question.options.map(({ id }) => id));
type Outcome = Awaited<ReturnType<ResponseReviewPort['inspect']>>;
const waiting: Outcome = {
  status: 'waiting',
  stepId: context.stepId,
  question: { ...question, options: [...question.options], mode: 'direct' },
};
const evidence = {
  messageId: 'mail',
  messageVersion: '1',
  accountId: 'test-account',
  threadId: 'the-thread',
  caseId: 'the-case',
  companyId: 'the-company',
  contactId: 'the-contact',
};
function completed(answerId: string): Outcome {
  return {
    status: 'completed',
    receipt: 'receipt',
    classification: {
      id: 'classification',
      ruleId: 'current-rule',
      label: 'Correction test complete',
      method: 'person',
      answerId,
      definitionId: 'definition',
      definitionRevision: 4,
      ruleRevision: 'current',
      agentId: 'agent',
      agentRevision: 'current',
      evidence,
    },
    taskProposal: {
      id: 'task',
      ownerId: 'owner',
      caseId: evidence.caseId,
      title: 'Review order correction',
      dueAt: '2026-12-27T14:00:00Z',
      zone: 'Europe/Berlin',
      status: 'proposal',
    },
    draft: {
      id: 'draft',
      ownerId: 'owner',
      accountId: evidence.accountId,
      threadId: evidence.threadId,
      inReplyTo: evidence.messageId,
      recipient: 'synthetic@example.test',
      subject: 'Correction draft',
      text: 'Personal test material.',
      delivery: 'localDraft',
    },
  };
}

it('keeps the direct option identifiable and checks the original receipt instead of resubmitting', async () => {
  const user = userEvent.setup();
  const response = Promise.withResolvers<'accepted'>();
  const check = Promise.withResolvers<'accepted'>();
  const sendAnswer = vi.fn((_answer: QuestionAnswer) => response.promise);
  const checkAnswer = vi.fn((_answer: QuestionAnswer) => check.promise);
  render(
    <OfficeQuestion
      data={waiting.question}
      context={context}
      allowedOptionIds={allowedOptionIds}
      sendAnswer={sendAnswer}
      checkAnswer={checkAnswer}
    />,
  );
  expect(screen.getByText(first.consequence)).toBeVisible();
  expect(screen.getByText(/Recommendation.*delivery record/u)).toBeVisible();
  const option = screen.getByRole('button', { name: /Review correction/u });
  await user.hover(option);
  expect(sendAnswer).not.toHaveBeenCalled();
  await user.click(option);
  expect(await screen.findByText('Checking your answer …')).toBeVisible();
  expect(option).toHaveAttribute('aria-current', 'true');
  await user.click(
    screen.getByRole('button', { name: /Keep purchasing route/u }),
  );
  expect(sendAnswer).toHaveBeenCalledTimes(1);

  await act(async () => response.reject(new Error('Lost original response')));
  const uncertain = screen.getByRole('alert');
  expect(uncertain).toHaveTextContent('Receipt is uncertain.');
  expect(uncertain).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Check receipt' }));
  expect(await screen.findByText('Checking receipt …')).toBeVisible();
  expect(checkAnswer.mock.calls).toEqual(sendAnswer.mock.calls);
  expect(checkAnswer.mock.calls[0][0]).toMatchObject({
    ...context,
    questionId: question.id,
    revision: question.revision,
    optionIds: [second.id],
  });
  await act(async () => check.resolve('accepted'));
  expect(await screen.findByText('Answer accepted · V4')).toBeVisible();
  expect(sendAnswer).toHaveBeenCalledTimes(1);
});

it('lets the card select an option while the conversation actions retain draft context', async () => {
  const user = userEvent.setup();
  const sendAnswer = vi.fn(async () => 'accepted' as const);
  const converse = vi.fn();
  render(
    <OfficeQuestion
      data={{
        ...question,
        mode: 'selection',
        min: 1,
        max: 1,
        optionalText: true,
      }}
      context={context}
      allowedOptionIds={allowedOptionIds}
      sendAnswer={sendAnswer}
      openConversation={converse}
    />,
  );
  await user.click(screen.getByText(second.label));
  expect(
    screen.getByRole('radio', { name: /Review correction/u }),
  ).toBeChecked();
  const text = screen.getByRole('textbox', {
    name: 'Additional context (optional)',
  });
  expect(text).toHaveAccessibleDescription(
    'This context is included with your selection.',
  );
  await user.type(text, 'Verified by operations.');
  const conversation = screen.getByRole('region', {
    name: 'Continue in the conversation',
  });
  await user.click(
    within(conversation).getByRole('button', { name: 'Add context only' }),
  );
  await user.click(
    within(conversation).getByRole('button', { name: 'Ask a question' }),
  );
  expect(converse.mock.calls).toEqual([['supplement'], ['clarification']]);
  expect(text).toHaveValue('Verified by operations.');
  expect(sendAnswer).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Send answer' }));
  expect(sendAnswer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      optionIds: [second.id],
      text: 'Verified by operations.',
    }),
  );
});

it('retains a waiting answer while inspection shows an ongoing review and then shows the local result', async () => {
  const user = userEvent.setup();
  let recordedId: string | undefined;
  const answer = vi.fn(async (value: QuestionAnswer) => {
    recordedId = value.answerId;
    throw Error('Lost answer response');
  });
  const inspect = vi
    .fn<ResponseReviewPort['inspect']>()
    .mockResolvedValueOnce(waiting)
    .mockResolvedValueOnce({ status: 'running' })
    .mockImplementation(async () => completed(recordedId!));
  render(
    <OfficeResponseReview
      port={{
        profileId: context.profileId,
        runId: context.subjectId,
        inspect,
        answer,
      }}
    />,
  );
  await user.click(
    await screen.findByRole('button', { name: /Review correction/u }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Receipt is uncertain.',
  );
  expect(screen.getByRole('button', { name: 'Recheck status' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Check receipt' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Receipt is uncertain.',
  );
  expect(
    screen.getByRole('button', { name: /Review correction/u }),
  ).toHaveAttribute('aria-current', 'true');
  await user.click(screen.getByRole('button', { name: 'Check receipt' }));
  expect(
    await screen.findByText('Isolated review · No delivery'),
  ).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'Personal test draft' }),
  ).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Task proposal' })).toBeVisible();
  expect(screen.getByText('Correction draft')).toBeVisible();
  expect(answer).toHaveBeenCalledTimes(1);
});

it('makes a different recorded answer explicit and removes its result after access is denied', async () => {
  const user = userEvent.setup();
  const inspect = vi
    .fn<ResponseReviewPort['inspect']>()
    .mockResolvedValueOnce(waiting)
    .mockRejectedValue({ status: 403 });
  const answer = vi.fn(async () => completed('an-answer-from-another-review'));
  render(
    <OfficeResponseReview
      port={{
        profileId: context.profileId,
        runId: context.subjectId,
        inspect,
        answer,
      }}
    />,
  );
  await user.click(
    await screen.findByRole('button', { name: /Review correction/u }),
  );
  expect(await screen.findByRole('status')).toHaveTextContent(
    'There is no confirmation for your answer.',
  );
  expect(screen.queryByText(/Answer accepted/u)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Recheck status' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Access or the job has changed.',
  );
  expect(screen.queryByText('Correction draft')).toBeNull();
});

it('B3-EB separates both confirmations and only reads after a lost response', async () => {
  const user = userEvent.setup();
  const outcome = completed('accepted');
  if (outcome.status !== 'completed') throw Error();
  const inspect = vi
    .fn<NonNullable<ResponseReviewPort['native']>['inspect']>()
    .mockImplementationOnce(async (target) => ({
      target,
      status: 'unstarted' as const,
    }))
    .mockImplementationOnce(async (target) => ({
      target,
      status: 'unstarted' as const,
    }))
    .mockResolvedValue({ target: 'draft', status: 'saved', id: 'local' });
  const confirm = vi
    .fn<NonNullable<ResponseReviewPort['native']>['confirm']>()
    .mockRejectedValueOnce(Error('lost'));
  const review = vi
    .fn<NonNullable<ResponseReviewPort['native']>['review']>()
    .mockResolvedValue({
      target: 'draft',
      token: 'one',
      expiresAt: Date.now() + 60000,
      from: 'owner@example.test',
      draft: outcome.draft,
    });
  render(
    <OfficeResponseReview
      port={{
        profileId: 'profile',
        runId: 'run',
        inspect: async () => outcome,
        answer: async () => outcome,
        native: { review, confirm, inspect },
      }}
    />,
  );
  await user.click(await screen.findByRole('button', { name: 'Review draft' }));
  expect(screen.getByText(/synthetic@example.test/)).toBeVisible();
  expect(confirm).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByText(/Status unknown/)).toBeVisible();
  const card = screen.getByText('Personal test draft').closest('article')!;
  await user.click(within(card).getByRole('button', { name: 'Check receipt' }));
  expect(await screen.findByText('Draft saved')).toBeVisible();
  expect(confirm).toHaveBeenCalledExactlyOnceWith({
    target: 'draft',
    token: 'one',
    confirmed: true,
  });
  expect(inspect.mock.calls).toEqual([['task'], ['draft'], ['draft']]);
  expect(screen.getByRole('button', { name: 'Review task' })).toBeEnabled();
});
