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
  const relay = playRelay({
    begin: work => db.transaction(tx => work({
      unsafe: async (text, args) => (await tx.query(text, args)).rows
    }))
  });
  return { relay, db };
}
