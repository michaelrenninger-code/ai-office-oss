import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/playwright/office-b-delivery-isolated.spec.ts'],
    environment: 'node',
  },
});
