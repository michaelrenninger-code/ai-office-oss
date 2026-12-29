import { createApp } from './app.js';
import {
  AppClientRoot,
  resolveAppBase,
  type ClientApplication,
} from '@nocobase/app-client';
import { resolveAppRuntime } from '@nocobase/app-client/runtime';
import type { Root } from 'react-dom/client';

import appRuntime from './runtime';
import { AppStartupError } from './startup';

import { initializeTheme } from './theme/theme-preferences';
import { themePresets } from './theme/theme-presets';
// Application change: every scrollbar shows only while its element scrolls.
import { revealScrollbarsWhileScrolling } from './components/crm/scrollbar';

export async function startDesktop(root: Root) {
  revealScrollbarsWhileScrolling();
  let app: ClientApplication | undefined;
  let applicationStarted = false;

  try {
    // Restore preferences at normal client startup; first-paint theme matching is deferred.
    initializeTheme(
      resolveAppBase(),
      themePresets.map((preset) => preset.id),
    );

    const runtime = await resolveAppRuntime(appRuntime);

    app = createApp(runtime);
    await app.start();
    applicationStarted = true;

    root.render(<AppClientRoot app={app} />);
  } catch (startupError) {
    let error: unknown = startupError;

    if (app && applicationStarted) {
      try {
        await app.shutdown();
      } catch (shutdownError) {
        error = new AggregateError(
          [startupError, shutdownError],
          'Client Application startup and shutdown both failed.',
          { cause: startupError },
        );
      }
    }

    root.render(<AppStartupError error={error} />);
  }
}
