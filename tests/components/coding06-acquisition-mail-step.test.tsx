import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  type AcquisitionMailStatus,
  AcquisitionMailStep,
} from '../../client/components/crm/acquisition-mail-step.js';

const steps = [
  ['review', 'Prüfung offen', 'Ereignis prüfen'],
  ['stop', 'Ansprache gesperrt', 'Sperrgrund prüfen'],
  ['bounce', 'Rückläufer', 'Adresse prüfen'],
  ['away', 'Abwesenheit', 'Frist prüfen'],
  ['inquiry', 'Rückfrage eingegangen', 'Rückfrage prüfen'],
  ['answered', 'Antwort eingegangen', 'Antwort ansehen'],
] as const satisfies readonly [AcquisitionMailStatus, string, string][];

it.each(steps)(
  'shows a single event action in the %s detail',
  async (status, label, action) => {
    const user = userEvent.setup();
    const open = vi.fn();
    await renderWithApp(
      <main style={{ width: 320 }}>
        <AcquisitionMailStep detail status={status} onOpen={open} />
      </main>,
      { locale: 'de-DE' },
    );
    expect(screen.getByText('Akquise')).toBeVisible();
    expect(screen.getByText(label)).toBeVisible();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(open).not.toHaveBeenCalled();
    await user.tab();
    expect(screen.getByRole('button', { name: action })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(open).toHaveBeenCalledTimes(1);
    await user.keyboard(' ');
    expect(open).toHaveBeenCalledTimes(2);
  },
);

it.each(steps)(
  'keeps the %s hint passive inside the native message row',
  async (status, label, action) => {
    const user = userEvent.setup();
    const openMessage = vi.fn();
    const openEvent = vi.fn();
    await renderWithApp(
      <button type='button' onClick={openMessage}>
        Synthetische Nachricht
        <AcquisitionMailStep
          detail={false}
          status={status}
          onOpen={openEvent}
        />
      </button>,
      { locale: 'de-DE' },
    );
    const row = screen.getByRole('button', { name: /Synthetische Nachricht/ });
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    expect(within(row).queryByRole('link')).not.toBeInTheDocument();
    await user.click(
      within(row).getByText(`Akquise · ${status === 'stop' ? label : action}`),
    );
    expect(openMessage).toHaveBeenCalledTimes(1);
    expect(openEvent).not.toHaveBeenCalled();
  },
);

it.each([
  ['en-US', 'Acquisition', 'Outreach blocked', 'Review reason for block'],
  ['zh-CN', '客户拓展', '禁止联系', '查看禁止联系的原因'],
])(
  'localizes the blocked outcome and inspection action in %s',
  async (locale, title, status, action) => {
    const user = userEvent.setup();
    const open = vi.fn();
    await renderWithApp(
      <AcquisitionMailStep detail status='stop' onOpen={open} />,
      { locale },
    );
    expect(screen.getByText(title)).toBeVisible();
    expect(screen.getByText(status)).toBeVisible();
    await user.click(screen.getByRole('button', { name: action }));
    expect(open).toHaveBeenCalledTimes(1);
  },
);
