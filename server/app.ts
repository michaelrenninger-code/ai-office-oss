import { browserAdmission, readBrowserPin } from './browser-admission.js';
import { desktopVerifier, officeDeviceBoundary } from './office-device.js';
import { AuditProvider } from '@nocobase/audit/runtime';
import type { Application } from '@nocobase/app-server/application';
import { DatabaseProvider } from '@nocobase/app-server/database';
import { I18nProvider, i18nHttpMiddleware } from '@nocobase/app-server/i18n';
import { CachingProvider } from '@nocobase/app-server/caching';
import { DriveProvider } from '@nocobase/app-server/drive';
import { IdGeneratorProvider } from '@nocobase/app-server/id-generator';
import {
  LoggingProvider,
  requestLoggingMiddleware,
} from '@nocobase/app-server/logging';
import { QueueServiceProvider } from '@nocobase/app-server/queue';
import { RuntimeModulesProvider } from '@nocobase/app-server/runtime-modules';
import { SecretsProvider } from '@nocobase/app-server/secrets';
import { JobExecutorServiceProvider } from '@nocobase/app-server/jobs';
import { MessageBrokerServiceProvider } from '@nocobase/app-server/message-broker';
import {
  SessionProvider,
  sessionHttpMiddleware,
} from '@nocobase/app-server/session';
import { healthCheckApiRoutes } from '@nocobase/app-server/router';
import {
  createAppFromRuntime,
  type AppRuntimeContext,
} from '@nocobase/app-server/runtime';
import { spaRootRoutes } from '@nocobase/app-server/spa';
import { demoEffectsGuard } from '@nocobase/app-plugin-demo-mode/server';
import { CRM_PATHS } from './routes/crm-paths.js';
import { officeAgentPreferenceGuard } from './providers/crm/office-editor-store-agent-guard.js';

export function createApp(runtime: AppRuntimeContext): Application {
  const app = createAppFromRuntime(runtime);

  app.addServiceProvider(DatabaseProvider);
  app.addServiceProvider(I18nProvider);
  app.addServiceProvider(LoggingProvider);
  app.addServiceProvider(CachingProvider);
  app.addServiceProvider(IdGeneratorProvider);
  app.addServiceProvider(SecretsProvider);
  app.addServiceProvider(SessionProvider);
  app.addServiceProvider(DriveProvider);
  app.addServiceProvider(QueueServiceProvider, {
    nodeEnv: runtime.env.NODE_ENV,
  });
  app.addServiceProvider(JobExecutorServiceProvider, {
    nodeEnv: runtime.env.NODE_ENV,
  });
  app.addServiceProvider(MessageBrokerServiceProvider);
  // Compiles front-end code plugins hold as data, such as approval node pages, against this application's build.
  app.addServiceProvider(RuntimeModulesProvider);
  app.addHttpMiddleware(requestLoggingMiddleware);
  // Check the effective device scope before session, plugins, and route loaders.
  const gateway = desktopVerifier(runtime.env.OFFICE_WORKSTATION_PUBLIC_KEY);
  const browser = browserAdmission(runtime.env.APP_PUBLIC_ORIGIN, () =>
    readBrowserPin(runtime.env.OFFICE_BROWSER_PIN_FILE),
  );
  const desktop = (request: Request) =>
    gateway(request) || browser.verified(request);
  app.addHttpMiddleware(officeDeviceBoundary(desktop, browser));
  // WebSocket upgrades are dispatched outside the HTTP middleware chain.
  const upgrade = app.websocket;
  const guard: Application['websocket'] = (request, env) =>
    desktop(request)
      ? upgrade(request, env)
      : new Response(null, { status: 403 });
  Object.defineProperty(app, 'websocket', { value: guard });
  app.addHttpMiddleware(sessionHttpMiddleware);
  app.addHttpMiddleware(i18nHttpMiddleware);
  // Application change: refuse CRM, Mail and Agents external effects before
  // handlers run. The plugin's SQL guard alone cannot protect these effects.
  app.addHttpMiddleware(
    demoEffectsGuard({
      paths: [...CRM_PATHS, 'agents', 'mail'].map((path) => `/api/${path}/*`),
    }),
  );
  app.addApiMiddleware(officeAgentPreferenceGuard);
  app.addRoutes(healthCheckApiRoutes);
  app.addRuntimeContributions(runtime);
  app.addRoutes(spaRootRoutes);
  app.addServiceProvider(AuditProvider);

  return app;
}
