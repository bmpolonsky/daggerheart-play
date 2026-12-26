import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import postgres from 'postgres';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { playRelay } from '../../supabase/functions/roomstep/relay.ts';

export async function testDatabase() {
  const db = new PGlite();
  await db.exec('create role anon; create role authenticated;');
  for (const name of ['202612130001_roomstep', '202612140001_presence', '202612260001_play_rooms']) {
    const migration = new URL('../../supabase/migrations/' + name + '.sql', import.meta.url);
    await db.exec(await readFile(migration, 'utf8'));
  }
  // Exercise the same PostgreSQL wire protocol and JSONB encoders as the Edge
  // Function. Direct db.query() hides driver bugs such as double encoding.
  const server = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0 });
  await server.start();
  const sql = postgres('postgres://postgres@' + server.getServerConn() + '/postgres', {
    prepare: false, max: 1, ssl: false, connect_timeout: 3, onnotice: () => {}
  });
  return {
    relay: playRelay(sql),
    db: {
      exec: text => sql.unsafe(text),
      query: async text => ({ rows: await sql.unsafe(text) }),
      close: async () => {
        await sql.end({ timeout: 1 });
        await server.stop();
        await db.close();
      }
    }
  };
}
