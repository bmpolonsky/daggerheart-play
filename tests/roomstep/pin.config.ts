import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.', testMatch: 'pin-upgrade.spec.ts', workers: 1, reporter: 'list',
  timeout: 145000, expect: { timeout: 15000 },
  use: {
    browserName: 'chromium', viewport: { width: 1520, height: 940 },
    actionTimeout: 15000, navigationTimeout: 20000, screenshot: 'only-on-failure',
    launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] }
  }
});
