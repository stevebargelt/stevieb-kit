// The live proof's Playwright config: live-proof.pw.ts in headless Chromium, one worker so its `ok` lines come in order.
// Run it with tools/pulse/live-proof, which prints `PASS pulse live proof` when every check passed.

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testMatch: 'live-proof.pw.ts',
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: 'list',
  timeout: 30_000,
  use: { browserName: 'chromium', headless: true, viewport: { width: 1440, height: 1000 } },
});
