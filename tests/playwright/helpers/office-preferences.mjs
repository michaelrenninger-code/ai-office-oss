import { randomUUID } from 'node:crypto';

const preferences = '/users/me/preferences';
const write = '/officePreferences/write';
const legacyOfficeEntry = preferences + '/office.r14.';
const readMethods = ['GET', 'HEAD', 'OPTIONS'];

export function officePreferencePayload(request, api) {
  const url = new URL(request.url());
  if (request.method() !== 'POST' || url.origin + url.pathname !== api + write)
    return undefined;
  try {
    const payload = request.postDataJSON();
    return typeof payload?.key === 'string' ? payload : undefined;
  } catch {
    return undefined;
  }
}

// Own both Office write transports so a regression cannot reach the fixture
// database through the old route. Other native writes and reads pass through.
export async function interceptOfficePreferenceWrites(page, api, intercept) {
  const matches = (url) => {
    const location = url.origin + url.pathname;
    return (
      location === api + write ||
      location === api + write + '/' ||
      location.startsWith(api + legacyOfficeEntry)
    );
  };
  const handle = (route) => {
    const request = route.request();
    if (readMethods.includes(request.method())) return route.fallback();
    return intercept(route, officePreferencePayload(request, api));
  };
  await page.route(matches, handle);
  return () => page.unroute(matches, handle);
}

export async function blockOfficePreferenceWrites(page, api, attempts) {
  return interceptOfficePreferenceWrites(page, api, (route) => {
    attempts.push(route.request().url());
    return route.abort();
  });
}

export async function writeOfficeFixturePreference(
  request,
  api,
  owner,
  key,
  value,
) {
  const { origin, hostname } = new URL(api);
  if (hostname !== '127.0.0.1') throw Error('Local Office fixture required');
  const current = await request.get(api + preferences);
  if (!current.ok())
    throw Error('Could not read the Office fixture preference');
  const { data } = await current.json();
  return request.post(api + write, {
    headers: {
      Origin: origin,
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    data: { expectedUserId: owner, key, expected: data[key] ?? null, value },
  });
}
