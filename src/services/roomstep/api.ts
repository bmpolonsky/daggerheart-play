import { RoomError } from '@bmpolonsky/roomstep';
import type { SupabaseSessionConfig } from '../../domain/p2p/supabaseSession';
import { ensureSupabaseGuestSignedIn, readSupabaseAccessToken } from '../supabaseClient';

export type Call = <T>(body: Record<string, unknown>, signal?: AbortSignal) => Promise<T>;

/** The room identity is independent of the optional cloud-backup account. */
export function roomApi(config: SupabaseSessionConfig): Call {
  return async <T>(body: Record<string, unknown>, signal?: AbortSignal) => {
    if (body.action === 'open') await ensureSupabaseGuestSignedIn(config);
    const accessToken = await readSupabaseAccessToken(config, 'player');
    if (!accessToken) throw new RoomError('auth_failed', 401);
    const timeout = AbortSignal.timeout(15000);
    const response = await fetch(config.url + '/functions/v1/roomstep', {
      method: 'POST', cache: 'no-store',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      headers: { 'Content-Type': 'application/json', apikey: config.publishableKey, Authorization: 'Bearer ' + accessToken },
      body: JSON.stringify(body)
    });
    const reply = await response.json();
    if (!response.ok) {
      const codes: Record<string, string> = {
        'missing-room': 'room_not_found', 'room-exists': 'room_in_use', 'not-member': 'participant_unauthorized',
        'peer-in-use': 'participant_in_use', 'room-limit': 'rate_limited'
      };
      throw new RoomError(codes[reply.error] ?? reply.error ?? 'server_error', response.status);
    }
    return reply as T;
  };
}
