// Run from the repository root using Node 24. No prebuild downloads, remote
// migrations, hosted credentials or network listeners outside loopback.
import { execFileSync } from 'node:child_process';
import { preview } from 'vite';

const host = '127.0.0.1';
const ports = [54639, 54640];
Object.assign(process.env, {
  SENTRY_DSN: '', SITES_BUILD: '0', VITE_BASE_PATH: '/', ROOMSTEP_LOCAL_PREVIEW: '1',
  VITE_IMAGE_GATEWAY_FIXTURE: '0', VITE_DAGGERHEART_IMAGE_GATEWAY_ENABLED: '0',
  VITE_DAGGERHEART_SUPABASE_URL: 'http://127.0.0.1:54638',
  VITE_DAGGERHEART_SUPABASE_PUBLISHABLE_KEY: 'local-test-only'
});
const { closeRelay } = await import('../tests/roomstep/local.mjs');
const servers = [];
async function shutdown() {
  await Promise.all(servers.map(server => server.close()));
  await closeRelay();
}
try {
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { stdio: 'inherit' });
  execFileSync(process.execPath, ['scripts/prepare-client-fallback.mjs'], { stdio: 'inherit' });
  for (const port of ports) servers.push(await preview({ preview: { host, port, strictPort: true, open: false } }));
  console.log('\nМастер   http://127.0.0.1:54639/\nИгрок    http://127.0.0.1:54640/\n');
  console.log('Откройте вкладку игрока и введите код приглашения мастера.');
  console.log('Ctrl+C завершит тестовую комнату. Мир останется в браузере мастера.');
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, shutdown);
} catch (error) {
  await shutdown();
  throw error;
}
