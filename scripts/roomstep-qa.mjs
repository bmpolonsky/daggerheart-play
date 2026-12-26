import { mkdtemp, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preview } from 'vite';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';

const host = '127.0.0.1';
const socket = createServer().listen(0, host);
await once(socket, 'listening');
const port = socket.address().port;
socket.close();
Object.assign(process.env, {
  ROOMSTEP_QA_PORT: String(port), RUN_ROOMSTEP_E2E: '1', ROOMSTEP_LOCAL_PREVIEW: '1',
  SENTRY_DSN: '', SITES_BUILD: '0', VITE_BASE_PATH: '/',
  VITE_IMAGE_GATEWAY_FIXTURE: '0', VITE_DAGGERHEART_IMAGE_GATEWAY_ENABLED: '0',
  VITE_DAGGERHEART_SUPABASE_PUBLISHABLE_KEY: 'local-test-only'
});
const { relayPort, closeRelay } = await import('../tests/roomstep/local.mjs');
process.env.VITE_DAGGERHEART_SUPABASE_URL = 'http://' + host + ':' + relayPort;
const outDir = await mkdtemp(join(tmpdir(), 'roomstep-qa-'));
let app;
try {
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', outDir], { stdio: 'inherit' });
  await copyFile(join(outDir,'index.html'), join(outDir,'404.html'));
  app = await preview({ build: {outDir}, preview: { host, port, strictPort: true, open: false } });
  const child = spawn(process.execPath, ['node_modules/@playwright/test/cli.js','test','-c','tests/roomstep/qa.config.ts',...process.argv.slice(2)], {stdio:'inherit'});
  process.exitCode = (await once(child,'exit'))[0] ?? 1;
} finally {
  await app?.close();
  await closeRelay();
  await rm(outDir, {recursive:true,force:true});
}
