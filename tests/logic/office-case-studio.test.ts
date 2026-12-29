// @vitest-environment node
import { it } from 'vitest';
import { register } from 'tsx/esm/api';
import { startEditorTestApp } from '../playwright/office-editor-lifecycle-api.js';
import { exceptionFixture } from '../setup/office-case-exceptions.js';
import { caseStudio } from '../setup/office-case-studio.js';
register();
it('P04 saves and reopens manual case trials for three catalog tools without activation', async () => {
  const app = await startEditorTestApp();
  try {
    const fixture = await exceptionFixture(app);
    await caseStudio(
      app,
      fixture.session,
      fixture.profileId,
      (await fixture.cases()).cases,
    );
    await fixture.cases();
  } finally {
    await app.close();
  }
}, 90000);
