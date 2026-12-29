import { spawnSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Run with Node 24 and --import tsx from the project root.
const root = fileURLToPath(new URL('../..', import.meta.url));
const result = spawnSync(
  process.execPath,
  ['--import', 'tsx', 'tests/playwright/acquisition-areas-app.mts'],
  {
    cwd: root,
    env: {
      PATH: [dirname(process.execPath), process.env.PATH]
        .filter(Boolean)
        .join(delimiter),
      HOME: homedir(),
      TMPDIR: tmpdir(),
      ACQUISITION_AREAS_FIXTURE: '1',
      NOCOBASE_DEV_ISOLATED: 'true',
      ...(process.env.PLAYWRIGHT_BROWSERS_PATH
        ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }
        : {}),
    },
    stdio: 'inherit',
    timeout: 180_000,
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
