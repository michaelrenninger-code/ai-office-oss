import { renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import deDE from '../../client/locales/de-DE.js';
import {
  TaskGroups,
  type TaskRow,
} from '../../client/pages/settings/office-task-groups.js';

it('returns focus to search when a task filter is cleared', async () => {
  const items: TaskRow[] = [
    {
      id: 'renewal',
      active: true,
      task: 'dates',
      area: 'Verträge',
      words: 'Verlängerung',
      render: () => 'Verlängerung',
    },
    {
      id: 'approval',
      active: false,
      task: 'checks',
      area: 'Qualitätssicherung',
      words: 'Freigabe',
      render: () => 'Freigabe',
    },
  ];
  await renderWithApp(
    <TaskGroups
      items={items}
      create={null}
      searchLabel='Aufgaben suchen'
      empty='Keine passenden Aufgaben'
    />,
    { locale: 'de-DE', application: { namespace: 'crm', resources: deDE } },
  );
  const user = userEvent.setup();
  const search = screen.getByRole('textbox', { name: 'Aufgaben suchen' });
  await user.type(search, 'Verlängerung');
  expect(screen.queryByText('Freigabe')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
  expect(search).toHaveFocus();
  expect(search).toHaveValue('');
  expect(screen.getByText('Freigabe')).toBeVisible();
});
