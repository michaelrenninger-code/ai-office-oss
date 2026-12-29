// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { chatRequestAllowed } from '../../server/office-device.js';

type View = {
  id: string;
  deviceScope: string;
  routes?: string[];
  deniedApiSamples: string[];
};
const { uiReview } = JSON.parse(
  readFileSync('docs/ai-office/CODING06.json', 'utf8'),
) as { uiReview: { views: View[] } };
const views = uiReview.views;
const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const allowed = [
  ['GET', '/api/officeChat'],
  ['POST', '/api/officeChat/history'],
  ['POST', '/api/officeChat/message'],
  ['POST', '/api/auth/sign-in/email'],
  ['POST', '/api/auth/sign-in/username'],
  ['POST', '/api/auth/sign-out'],
  ['GET', '/api/auth/get-session'],
  ['GET', '/api/healthz'],
];

it('B01.11 enumerates every K12 entry and records denial samples in the existing inventory', () => {
  expect(new Set(views.map((view) => view.id)).size).toBe(36);
  expect(new Set(views.flatMap((view) => view.routes ?? [])).size).toBe(101);
  for (const view of views) {
    expect(view.deniedApiSamples.length).toBeGreaterThan(0);
    expect(view.deviceScope).toBe(
      {
        'K12-ENTRY': 'required-identity',
        'K12-START': 'chat-entry',
        'K12-CONVERSATIONS': 'isolated-chat',
      }[view.id] ?? 'desktop-only',
    );
  }
});

it.each(allowed)(
  'B01.11 allows only the intended method for %s %s',
  (method, path) => {
    expect(methods.filter((m) => chatRequestAllowed(m, path))).toEqual([
      method,
    ]);
    for (const variant of [
      path + '/',
      path + '/details',
      path + 'Extra',
      path.toUpperCase(),
    ]) {
      expect(chatRequestAllowed(method, variant)).toBe(false);
    }
  },
);

it.each(views)(
  'B01.11 blocks native calls and desktop targets for $id',
  ({ routes = [], deniedApiSamples }) => {
    // The HTTP gate supplies only method and pathname. No role, referrer,
    // user agent or redirect parameter is a desktop grant. SPA entry and
    // identity redirects are tested separately from this API decision.
    const paths = [
      ...deniedApiSamples,
      ...routes.map((route) => route.replace(/:[^/]+/gu, '12345')),
    ];
    for (const path of paths) {
      const attempts = [
        path + '?role=admin&mode=desktop&embedded=1',
        path + '?role=member&next=/api/officeChat&source=history',
      ];
      for (const attempt of attempts) {
        const { pathname } = new URL(attempt, 'https://office.invalid');
        expect(
          methods.filter((method) => chatRequestAllowed(method, pathname)),
        ).toEqual([]);
      }
    }
  },
);

it('B01.11 keeps delegated actions, previews, generic history, search and future plugins closed', () => {
  for (const endpoint of [
    'officeChat/agent',
    'officeChat/history/preview',
    'officeChat/configure',
    'officeChat/agents/developer',
    'officeChat/agents/auditor',
    'officeChat/delegate',
    'agents/conversations',
    'agents/conversations/c1/run',
    'aiAgents/running',
    'officeChat/attachments',
    'search',
    'notices',
    'notifications',
    'favorites',
    'plugins/example',
    'files',
    'databaseExplorer',
    'runtimeModules',
  ]) {
    const path = '/api/' + endpoint;
    expect(
      methods.filter((method) => chatRequestAllowed(method, path)),
    ).toEqual([]);
  }
});
