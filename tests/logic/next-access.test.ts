import { expect, it, vi, afterEach } from 'vitest';
import { nextAccess } from '../../server/providers/crm/next.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import type { CrmService } from '../../server/providers/crm/service.js';

afterEach(() => vi.unstubAllEnvs());
it.each([
  ['APP_SAMPLE_DATA', 'true'],
  ['OFFICE_SAMPLE_ROUND', '1'],
  ['AI_OFFICE_PREVIEW_AUTOLOGIN', 'true'],
  ['OFFICE_ACQUISITION_MANDATE', 'demometal-beispiel'],
  ['OFFICE_ACQUISITION_IMPORT', '0'],
  ['RAILWAY_SERVICE_ID', 'unrelated'],
])('blocks %s before accessing private storage', async (key, value) => {
  for (const [k, v] of Object.entries({
    APP_SAMPLE_DATA: 'false',
    OFFICE_SAMPLE_ROUND: '0',
    AI_OFFICE_PREVIEW_AUTOLOGIN: 'false',
    OFFICE_ACQUISITION_MANDATE: 'demometal',
    OFFICE_ACQUISITION_IMPORT: '1',
    RAILWAY_SERVICE_ID: '2a2730e1-1cb7-4b2e-a45f-757b657200d1',
    RAILWAY_ENVIRONMENT_ID: 'e775e1c1-5627-45b8-bb22-7f3a9422ce77',
    DB_FILENAME: '/data/storage/crm.sqlite',
    AI_OFFICE_DATA_MODE: 'demometal',
  }))
    vi.stubEnv(k, v);
  vi.stubEnv(key, value);
  await expect(nextAccess({} as CrmService, {} as Actor)).rejects.toMatchObject(
    { status: 403 },
  );
});
