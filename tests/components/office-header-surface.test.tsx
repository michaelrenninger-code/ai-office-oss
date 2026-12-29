import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi, onTestFinished } from 'vitest';
import { Button } from '#components/ui/button';
import { HeaderActionBar } from '../../client/layouts/components/header-actions.js';
import enUS from '../../client/locales/en-US.js';
import packageMetadata from '../../package.json' with { type: 'json' };

function SampleAction() {
  const [pressed, setPressed] = useState(false);
  return (
    <Button aria-pressed={pressed} onClick={() => setPressed(!pressed)}>
      Example
    </Button>
  );
}

it('mounts a registered control in its header portal and reserves no empty action', async () => {
  vi.stubGlobal('matchMedia', () => new EventTarget());
  onTestFinished(() => vi.unstubAllGlobals());
  const registration = {
    order: 1,
    auth: 'required',
    packageName: 'fixture',
    source: 'plugin',
  } as const;
  await renderWithApp(
    <HeaderActionBar
      actions={[
        { ...registration, name: 'example', component: SampleAction },
        { ...registration, name: 'hidden', component: () => null },
      ]}
    />,
    {
      locale: 'en-US',
      application: { namespace: packageMetadata.name, resources: enUS },
    },
  );
  const header = screen.getByTestId('header-actions');
  const control = await within(header).findByRole('button', {
    name: 'Example',
  });
  expect(
    control.closest('[data-header-action]')?.getAttribute('data-header-action'),
  ).toBe('example');
  expect(header.querySelector('[data-header-action=hidden]')).toBeNull();
  await userEvent.setup().click(control);
  expect(control.getAttribute('aria-pressed')).toBe('true');
});
