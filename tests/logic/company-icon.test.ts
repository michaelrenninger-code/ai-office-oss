// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { companyIcon } from '../../server/providers/crm/company-icon.js';
it('uses only a fixed Google origin, coalesces lookups and rejects active or oversized payloads', async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(
      new Response('abc', { headers: { 'content-type': 'image/png' } }),
    )
    .mockResolvedValueOnce(
      new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }),
    )
    .mockResolvedValueOnce(
      new Response('a'.repeat(33000), {
        headers: { 'content-type': 'image/png' },
      }),
    );
  vi.stubGlobal('fetch', get);
  try {
    expect(await companyIcon('127.0.0.1')).toBe('');
    expect(await companyIcon('localhost')).toBe('');
    const icons = await Promise.all([
      companyIcon('https://www.firma.de/person?private'),
      companyIcon('firma.de'),
    ]);
    expect(icons).toEqual([
      'data:image/png;base64,YWJj',
      'data:image/png;base64,YWJj',
    ]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][0].origin).toBe('https://t0.gstatic.com');
    expect(get.mock.calls[0][0].href).not.toContain('private');
    expect(get.mock.calls[0][1].redirect).toBe('error');
    expect(await companyIcon('zweite.de')).toBe('');
    expect(await companyIcon('dritte.de')).toBe('');
  } finally {
    vi.unstubAllGlobals();
  }
});
