import { defineConfig } from '@playwright/test';
const port = Number(process.env.ROOMSTEP_QA_PORT);
if (!port) throw Error('Run through scripts/roomstep-qa.mjs');
export default defineConfig({
  outputDir: '../../test-results/qa-' + port, testDir: '../e2e', testMatch: /(?:roomstep-.*|library-recovery)\.spec\.ts$/, workers: 1, reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:' + port, actionTimeout: 12000, navigationTimeout: 20000, trace: 'off' },
  projects: ['chromium','webkit'].map(name => ({name, use: { browserName: name as 'chromium'|'webkit' }}))
});
