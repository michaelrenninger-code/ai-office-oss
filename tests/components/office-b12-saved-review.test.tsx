import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { fresh } from '../../client/pages/settings/office-draft.js';
import { SavedWorkspace } from '../../client/pages/settings/office-saved-workspace.js';

it('separates the four legacy Grenzwert steps and lets a user cancel without activation', async () => {
  const v = fresh('workflow');
  v.revision = 1;
  const labels = ['Agent', 'Entscheidung', 'Rückfrage', 'Zielaktion'];
  const instructions = labels
    .map((label, i) => i + 1 + '. ' + label + ' · Nur ausgewählte Zeilen')
    .join(' ');
  Object.assign(v.definition, {
    profileName: 'Werkstatt',
    name: 'Grenzwert prüfen',
    instructions,
    steps: undefined,
  });
  const edit = vi.fn();
  const refresh = vi.fn();
  const user = userEvent.setup();
  await renderWithApp(
    <SavedWorkspace
      history={[v]}
      profileId={v.definition.profileId}
      profile={<span>Werkstatt</span>}
      kind='workflow'
      labels={{
        workflow: 'Workflow',
        automation: 'Automatisierung',
        chat: 'Chat',
      }}
      choose={vi.fn()}
      start={vi.fn()}
      edit={edit}
      refresh={refresh}
      close={vi.fn()}
      notice=''
      openHistory={vi.fn()}
    />,
    {
      locale: 'de-DE',
      services(app) {
        app.container.instance(authenticationClientToken, {
          getSession: async () => ({ data: { user: { id: 'sample' } } }),
        } as never);
      },
    },
  );
  await user.click(
    await screen.findByRole('button', { name: 'Grenzwert prüfen' }),
  );
  const card = within(
    screen
      .getByRole('button', { name: 'Grenzwert prüfen' })
      .closest('article')!,
  );
  expect(
    card
      .getAllByRole('listitem')
      .map((item) => item.querySelector('b')?.textContent),
  ).toEqual(labels.map((label, i) => i + 1 + ' · ' + label));
  const toggle = await card.findByRole('switch');
  await user.click(toggle);
  expect(card.getByText('Gespeicherte Fassung prüfen')).toBeVisible();
  expect(card.getByText('Aktivierung bestätigen')).not.toBeVisible();
  await user.click(card.getByText('Abbrechen'));
  expect(toggle).not.toBeChecked();
  expect(refresh).not.toHaveBeenCalled();
  await user.click(card.getByText('Als Kopie bearbeiten'));
  expect(edit).toHaveBeenCalledWith(v, 'copy');
  expect(v.definition.steps).toBeUndefined();
  expect(v.definition.instructions).toBe(instructions);
});
