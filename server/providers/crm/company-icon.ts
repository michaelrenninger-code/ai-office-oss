import { domainOf } from './mail-target.js';

// Public website icons only. Never fetch a URL selected by the client or follow redirects.
const cache = new Map<string, { until: number; value: Promise<string> }>();
const limit = 32768;
async function readIcon(host: string) {
  const url = new URL('https://t0.gstatic.com/faviconV2');
  url.search = new URLSearchParams({
    client: 'SOCIAL',
    type: 'FAVICON',
    fallback_opts: 'TYPE,SIZE,URL',
    size: '64',
    url: 'http://' + host,
  }).toString();
  try {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(3500),
    });
    const mime = response.headers.get('content-type')?.split(';')[0];
    if (
      !response.ok ||
      !mime ||
      ![
        'image/png',
        'image/jpeg',
        'image/webp',
        'image/x-icon',
        'image/vnd.microsoft.icon',
      ].includes(mime) ||
      !response.body ||
      Number(response.headers.get('content-length')) > limit
    ) {
      await response.body?.cancel();
      return '';
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const value: unknown = chunk.value;
      if (!(value instanceof Uint8Array)) {
        await reader.cancel();
        return '';
      }
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        return '';
      }
      chunks.push(value);
    }
    return size
      ? 'data:' + mime + ';base64,' + Buffer.concat(chunks).toString('base64')
      : '';
  } catch {
    return '';
  }
}
export function companyIcon(website: unknown) {
  const host = domainOf(website);
  if (
    !host ||
    host.length > 253 ||
    !/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(host) ||
    /\.(local|internal|test|invalid|example)$/.test(host)
  )
    return Promise.resolve('');
  const hit = cache.get(host);
  if (hit && hit.until > Date.now()) return hit.value;
  if (cache.size >= 256) cache.delete(cache.keys().next().value ?? '');
  const entry = { until: Date.now() + 86400000, value: readIcon(host) };
  cache.set(host, entry);
  void entry.value.then((v) => {
    if (!v) entry.until = Date.now() + 300000;
  });
  return entry.value;
}
