import { createClient } from '@supabase/supabase-js';
import { RoomError } from '@bmpolonsky/roomstep';
import postgres from 'postgres';
import { playRelay } from './relay.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const origins = new Set((Deno.env.get('ROOMSTEP_ORIGINS') ?? '').split(',').map(s => s.trim()).filter(Boolean));
const auth = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
const run = playRelay(postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 }));

Deno.serve(async req => {
  const origin = req.headers.get('origin') ?? '';
  if (!origins.has(origin)) return new Response(null, { status: 403 });
  const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return new Response(null, { status: 405, headers });
  try {
    const bearer = req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    const claims = bearer && (await auth.auth.getClaims(bearer)).data?.claims;
    if (!claims || claims.role !== 'authenticated' || claims.iss !== url + '/auth/v1' || !claims.sub)
      throw new RoomError('unauthorized', 401);
    const body = await req.text();
    if (body.length > 2_000_000) throw new RoomError('too-large', 413);
    return Response.json(await run(claims.sub, JSON.parse(body)), { headers });
  } catch (error) {
    const known = error instanceof RoomError;
    return Response.json({ error: known ? error.code : 'relay-failed' }, { headers, status: known ? error.status : 500 });
  }
});
