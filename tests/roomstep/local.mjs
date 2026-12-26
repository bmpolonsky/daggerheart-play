// Local smoke test only. SDK endpoints here supply disposable anonymous identities.
// The application, Roomstep SDK, Play relay and SQL migrations run unchanged.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './database.mjs';

const { relay, db } = await testDatabase();
const preview = process.env.ROOMSTEP_LOCAL_PREVIEW === '1';
const origins = (process.env.ROOMSTEP_QA_PORT ? [Number(process.env.ROOMSTEP_QA_PORT)] : preview ? [54649, 54650] : [4184, 54588, 54589]).map(port => 'http://127.0.0.1:' + port);
const identities = new Map();
const server = createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!origins.includes(origin)) return res.writeHead(403).end();
  res.setHeader('access-control-allow-origin', origin);
  res.setHeader('access-control-allow-headers', req.headers['access-control-request-headers'] ?? '*');
  res.setHeader('access-control-allow-methods','GET,POST,OPTIONS');
  res.setHeader('content-type','application/json');
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  const path = req.url.split('?')[0];
  const user = identities.get(req.headers.authorization);
  if (path === '/auth/v1/signup') {
    const id = randomUUID();
    const player = { id, role: 'authenticated', aud: 'authenticated', is_anonymous: true, user_metadata: {}, app_metadata: {} };
    const access_token = randomUUID();
    identities.set('Bearer ' + access_token, player);
    return res.end(JSON.stringify({ access_token, refresh_token: randomUUID(), user: player, expires_in: preview ? 86400 : 3600, token_type: 'bearer' }));
  }
  if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'session_not_found' }));
  if (path === '/auth/v1/user') return res.end(JSON.stringify(user));
  if (path !== '/functions/v1/roomstep') return res.writeHead(404).end('{}');
  try {
    req.setEncoding('utf8');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (body.action === 'upload' && body.part > 0 && process.env.ROOMSTEP_TEST_DELAY_MS)
      await new Promise(resolve => setTimeout(resolve, Number(process.env.ROOMSTEP_TEST_DELAY_MS)));
    const result = await relay(user.id, body);
    if (!preview && (body.action !== 'exchange' || body.request.ops.length)) console.log(new Date().toISOString(), body.action, body.part ?? '', body.role ?? body.request?.seat, body.request?.ops.map(op => op.body.type), Object.values(body.packets ?? {}).map(p => p.envelope.payload.kind ?? p.envelope.payload.type));
    res.end(JSON.stringify(result));
  } catch (e) {
    console.error('Relay error', e.message, e.stack?.slice(0,420));
    res.writeHead(e.status ?? 500).end(JSON.stringify({ error: e.message }));
  }
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(process.env.ROOMSTEP_QA_PORT ? 0 : preview ? 54648 : 54583, '127.0.0.1', resolve);
});
export const relayPort = server.address().port;
console.log('Roomstep test relay ready');
export async function closeRelay() {
  server.close();
  await db.close();
}
if (!preview) process.once('SIGTERM', closeRelay);
