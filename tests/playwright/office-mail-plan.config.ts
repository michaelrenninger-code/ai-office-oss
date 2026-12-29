import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/playwright/office-mail-plan.browser.ts'],
    testTimeout: 90_000,
  },
});
