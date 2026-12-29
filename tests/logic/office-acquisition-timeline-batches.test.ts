// @vitest-environment node
import { expect, test, vi } from 'vitest';
import { register } from 'tsx/esm/api';
import { benchmark } from '../../scripts/office-acquisition-benchmark.js';

register();

test('W7.1 batches the full mandate timeline while preserving search and access', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  try {
    const { cases } = await benchmark(1, 'timeline');
    expect(cases).toEqual([
      expect.objectContaining({
        name: 'mandate-timeline-search',
        visible: 780,
        matches: 2,
      }),
      expect.objectContaining({ name: 'contact-timeline' }),
      expect.objectContaining({ name: 'foreign-mandate', status: 403 }),
    ]);
  } finally {
    vi.unstubAllEnvs();
  }
}, 15_000);
