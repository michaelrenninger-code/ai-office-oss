import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crmZh } from '../../client/locales/crm/index.js';

// An email follow-up step on its card: the draft changed there, sent to the
// record's people (a deal's primary contact, the others copied) through the
// Mail plugin as the person, which accepts the card; without a mailbox, the
// draft is only copied.

const state = vi.hoisted(() => ({
  api: vi.fn(),
  sendMessage: vi.fn(),
  identities: vi.fn(),
  show: vi.fn(),
  compose: vi.fn(),
  senders: [{ id: 'acc-1', address: 'me@example.com' }] as {
    id: string;
    address: string;
  }[],
}));

vi.mock('@nocobase/app-plugin-mail/client', () => ({
  useMailClient: () => ({
    listIdentities: state.identities,
    sendMessage: state.sendMessage,
  }),
  plainTextToMailHtml: (text: string) => `<p>${text}</p>`,
}));
vi.mock('@nocobase/app-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nocobase/app-client')>()),
  useToaster: () => ({ show: state.show }),
}));
vi.mock('../../client/components/crm/mail.js', () => ({
  useMailSetup: () => ({ senders: state.senders }),
  useMailComposer: () => ({ compose: state.compose, composer: null }),
}));
vi.mock('../../client/components/crm/common.js', () => ({
  ErrorNotice: ({ error }: { error?: unknown }) =>
    error ? <p role='alert'>{String(error)}</p> : null,
}));
vi.mock('../../client/components/crm/api.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../client/components/crm/api.js')>();
  return {
    ...actual,
    useCrmApi: () => state.api,
    useCrmText: () => ({
      text: (key: string, values?: { recipients?: string }): string => {
        const value = key
          .split('.')
          .reduce<unknown>(
            (node, part) => (node as Record<string, unknown>)?.[part],
            crmZh,
          );
        return typeof value === 'string'
          ? value.replace('{{recipients}}', values?.recipients ?? '')
          : key;
      },
      language: 'zh-CN',
    }),
  };
});

const { EmailStep } = await import('../../client/components/crm/email-step.js');

beforeEach(() => {
  sessionStorage.clear();
  state.api.mockReset();
  state.sendMessage.mockReset();
  state.compose.mockReset();
  state.senders = [{ id: 'acc-1', address: 'me@example.com' }];
  state.show.mockReset();
  state.identities.mockReset().mockResolvedValue([
    {
      id: 'id-1',
      accountId: 'acc-1',
      isPrimary: true,
      canSend: true,
      address: 'me@example.com',
    },
  ]);
  state.sendMessage.mockResolvedValue({
    id: 's1',
    accountId: 'acc-1',
    status: 'pending',
  });
  state.api.mockImplementation(async (path: string) => {
    if (path === 'opportunities/deal-1')
      return {
        data: {
          record: {
            id: 'deal-1',
            contacts: [
              { contactId: 'c-2', primary: false },
              { contactId: 'c-1', primary: true },
            ],
          },
        },
      };
    if (path === 'contacts/c-1')
      return { data: { record: { name: '王芳', email: 'demo-2ac8129957@demo-eb2b492282.example' } } };
    if (path === 'contacts/c-2')
      return { data: { record: { name: '李雷', email: 'demo-00a9e4255a@demo-eb2b492282.example' } } };
    if (path === 'leads/lead-1')
      return {
        data: { record: { name: '周晓', email: 'demo-8ece232ca0@demo-0bda735eaa.example' } },
      };
    return { data: {} };
  });
});
afterEach(cleanup);

describe('EmailStep', () => {
  it("sends a deal's email to its primary contact, copying the others, as changed on the card", async () => {
    const onSent = vi.fn().mockResolvedValue(undefined);
    render(
      <EmailStep
        userId='rep'
        evaluationId='ev1'
        entity='opportunities'
        recordId='deal-1'
        draft={{ subject: '方案沟通', body: '王女士，您好：\n\n……' }}
        editable
        onSent={onSent}
      />,
    );
    const to = screen.getByRole('textbox', { name: '收件人' });
    await waitFor(() =>
      expect((to as HTMLInputElement).value).toBe('王芳 <demo-2ac8129957@demo-eb2b492282.example>'),
    );
    expect(
      (screen.getByRole('textbox', { name: '抄送' }) as HTMLInputElement).value,
    ).toBe('李雷 <demo-00a9e4255a@demo-eb2b492282.example>');
    const subject = screen.getByRole('textbox', { name: '主题' });
    await userEvent.clear(subject);
    await userEvent.type(subject, '方案沟通（更新）');
    await userEvent.click(screen.getByRole('button', { name: '发送邮件' }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    const sent = state.sendMessage.mock.calls[0][0] as Record<string, unknown>;
    expect(sent).toMatchObject({
      accountId: 'acc-1',
      identityId: 'id-1',
      to: [{ address: 'demo-2ac8129957@demo-eb2b492282.example', name: '王芳' }],
      cc: [{ address: 'demo-00a9e4255a@demo-eb2b492282.example', name: '李雷' }],
      subject: '方案沟通（更新）',
    });
    expect(state.show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'info' }),
    );
    expect(typeof sent.idempotencyKey).toBe('string');
  });

  it('does not accept the card when the provider refuses the email', async () => {
    state.sendMessage.mockResolvedValue({
      id: 's1',
      accountId: 'acc-1',
      status: 'failed',
    });
    const onSent = vi.fn();
    render(
      <EmailStep
        userId='rep'
        evaluationId='ev1'
        entity='leads'
        recordId='lead-1'
        draft={{ subject: '您好', body: '周先生，您好：' }}
        editable
        onSent={onSent}
      />,
    );
    await waitFor(() =>
      expect(
        (screen.getByRole('textbox', { name: '收件人' }) as HTMLInputElement)
          .value,
      ).toBe('周晓 <demo-8ece232ca0@demo-0bda735eaa.example>'),
    );
    await userEvent.click(screen.getByRole('button', { name: '发送邮件' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(onSent).not.toHaveBeenCalled();
  });

  // The plugin's composer takes bare addresses: a name sent with one ends
  // up in the address, which the provider refuses.
  it('opens the composer with bare addresses', async () => {
    render(
      <EmailStep
        userId='rep'
        evaluationId='ev1'
        entity='opportunities'
        recordId='deal-1'
        draft={{ subject: '方案沟通', body: '……' }}
        editable
        onSent={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(
        (screen.getByRole('textbox', { name: '收件人' }) as HTMLInputElement)
          .value,
      ).toBe('王芳 <demo-2ac8129957@demo-eb2b492282.example>'),
    );
    await userEvent.click(
      screen.getByRole('button', { name: '在邮件窗口中编辑' }),
    );
    expect(state.compose.mock.calls[0][0]).toMatchObject({
      to: 'demo-2ac8129957@demo-eb2b492282.example',
      cc: 'demo-00a9e4255a@demo-eb2b492282.example',
    });
  });

  it.each(['unknown', 'lost', 'foreign', 'future'])(
    'holds the card after %s delivery evidence and prevents another send',
    async (outcome) => {
      const onSent = vi.fn();
      if (outcome === 'lost')
        state.sendMessage.mockRejectedValue(new Error('private relay details'));
      else
        state.sendMessage.mockResolvedValue({
          id: 's',
          accountId: outcome === 'foreign' ? 'other' : 'acc-1',
          status: outcome === 'foreign' ? 'accepted' : outcome,
        });
      render(
        <EmailStep
          userId='rep'
          evaluationId='ev1'
          entity='leads'
          recordId='lead-1'
          draft={{ subject: 'Hi', body: 'Hello' }}
          editable
          onSent={onSent}
        />,
      );
      await screen.findByDisplayValue('周晓 <demo-8ece232ca0@demo-0bda735eaa.example>');
      const send = screen.getByRole('button', { name: '发送邮件' });
      await userEvent.click(send);
      await waitFor(() => expect(state.sendMessage).toHaveBeenCalledTimes(1));
      expect(onSent).not.toHaveBeenCalled();
      expect((await screen.findByRole('alert')).textContent).not.toContain(
        'private relay',
      );
      await userEvent.click(send);
      expect(state.sendMessage).toHaveBeenCalledTimes(1);
      expect(state.compose).not.toHaveBeenCalled();
    },
  );

  it('never promotes a replacement mailbox or chooses a different alias silently', async () => {
    const card = (
      <EmailStep
        userId='rep'
        evaluationId='ev1'
        entity='leads'
        recordId='lead-1'
        draft={{ subject: 'Hi', body: 'Hello' }}
        editable
        onSent={vi.fn()}
      />
    );
    const view = render(card);
    await screen.findByDisplayValue('周晓 <demo-8ece232ca0@demo-0bda735eaa.example>');
    state.identities.mockResolvedValue([
      {
        id: 'changed',
        accountId: 'acc-1',
        address: 'different@example.test',
        canSend: true,
        isPrimary: true,
      },
    ]);
    await userEvent.click(screen.getByRole('button', { name: '发送邮件' }));
    expect(state.sendMessage).not.toHaveBeenCalled();
    state.senders = [{ id: 'acc-2', address: 'other@example.com' }];
    view.rerender(<EmailStep {...card.props} />);
    await userEvent.click(screen.getByRole('button', { name: '发送邮件' }));
    expect(state.sendMessage).not.toHaveBeenCalled();
    expect(state.identities).not.toHaveBeenCalledWith('acc-2');
  });

  it('reports the rejected copy and blocks resending the accepted portion', async () => {
    state.sendMessage.mockResolvedValue({
      id: 's',
      accountId: 'acc-1',
      status: 'accepted',
      error: {
        code: 'SMTP_RECIPIENTS_REJECTED',
        recipients: { accepted: ['demo-2ac8129957@demo-eb2b492282.example'], rejected: ['demo-00a9e4255a@demo-eb2b492282.example'] },
      },
    });
    const onSent = vi.fn();
    render(
      <EmailStep
        userId='rep'
        evaluationId='ev1'
        entity='opportunities'
        recordId='deal-1'
        draft={{ subject: 'Hi', body: 'Hi' }}
        editable
        onSent={onSent}
      />,
    );
    await screen.findByDisplayValue('王芳 <demo-2ac8129957@demo-eb2b492282.example>');
    const send = screen.getByRole('button', { name: '发送邮件' });
    await userEvent.click(send);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'demo-00a9e4255a@demo-eb2b492282.example',
    );
    await userEvent.click(send);
    expect(onSent).not.toHaveBeenCalled();
    expect(state.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('retains the unresolved handoff after remount without storing draft contents or blocking another user', async () => {
    state.sendMessage.mockRejectedValueOnce(new Error('offline'));
    const card = (userId: string) => (
      <EmailStep
        key={userId}
        userId={userId}
        evaluationId='decision'
        entity='leads'
        recordId='lead-1'
        draft={{ subject: 'Secret', body: 'Confidential' }}
        editable
        onSent={vi.fn()}
      />
    );
    const first = render(card('rep'));
    await screen.findByDisplayValue('周晓 <demo-8ece232ca0@demo-0bda735eaa.example>');
    const send = () =>
      screen.getByRole('button', { name: '发送邮件' }) as HTMLButtonElement;
    await userEvent.click(send());
    await screen.findByRole('alert');
    expect(state.sendMessage.mock.calls[0][0].idempotencyKey).toBe(
      'crm-followup:decision',
    );
    expect(JSON.stringify(sessionStorage)).not.toMatch(
      /Secret|Confidential|zhou@/u,
    );
    first.unmount();
    const next = render(card('rep'));
    await screen.findByDisplayValue('周晓 <demo-8ece232ca0@demo-0bda735eaa.example>');
    expect(send().disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('无法确认');
    next.rerender(card('other'));
    await screen.findByDisplayValue('周晓 <demo-8ece232ca0@demo-0bda735eaa.example>');
    expect(send().disabled).toBe(false);
    expect(state.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('offers only to copy the draft without a mailbox', () => {
    state.senders = [];
    render(
      <EmailStep
        userId='rep'
        evaluationId='ev1'
        entity='leads'
        recordId='lead-1'
        draft={{ subject: '您好', body: '……' }}
        editable
        onSent={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: '发送邮件' })).toBeNull();
    expect(screen.getByRole('button', { name: /复制/u })).toBeTruthy();
  });
});
