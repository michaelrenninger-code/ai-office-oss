// @vitest-environment node
import { expect, it } from 'vitest';
import deDE from '../../client/locales/de-DE.js';
import enUS from '../../client/locales/en-US.js';

it('keeps German recipient labels and all shared mailbox controls', () => {
  const plugin = '@nocobase/app-plugin-mail';
  const german = deDE.overrides[plugin].workspace;
  expect(german).toMatchObject({
    to: 'An',
    cc: 'Cc',
    showCc: 'Cc',
    bcc: 'Bcc',
    showBcc: 'Bcc',
    signature: 'Signatur',
  });
  for (const key of Object.keys(enUS.overrides[plugin].workspace)) {
    expect(german).toHaveProperty(key, expect.stringMatching(/\S/));
  }
});
