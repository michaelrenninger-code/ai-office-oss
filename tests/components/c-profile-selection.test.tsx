import { renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { editorText } from '../../client/locales/c-editor.js';
import { EditorChoices } from '../../client/pages/profile-preview/EditorSources.js';

it('selects only matching records and retains other choices', async () => {
  const change = vi.fn();
  const choices = ['West', 'North', 'Northeast', 'East'].map((name) => ({
    name,
    id: name,
  }));
  await renderWithApp(
    <EditorChoices
      name='companies'
      choices={choices}
      selected={['West']}
      change={change}
      t={editorText('en-US')}
    />,
  );
  const user = userEvent.setup();
  await user.type(screen.getByRole('textbox'), 'north');
  await user.click(
    screen.getByRole('button', { name: /Select all results.*2/ }),
  );
  expect(change).toHaveBeenCalledWith(['West', 'North', 'Northeast']);
});
