import { RoomError } from '@bmpolonsky/roomstep';
import { CONNECTION_STAGE_TIMEOUT_MS } from '../../domain/p2p/connectionDiagnostics';
import type { SupabaseSessionConfig } from '../../domain/p2p/supabaseSession';
import type { ConnectionDiagnostics } from '../p2p/ConnectionDiagnostics';
import { ensureSupabaseGuestSignedIn, readSupabaseAccessToken } from '../supabaseClient';

export type Call = <T>(body: Record<string, unknown>, signal?: AbortSignal, diagnostics?: ConnectionDiagnostics) => Promise<T>;

const codes: Record<string, string> = {
  'missing-room': 'room_not_found', 'room-exists': 'room_in_use', 'not-member': 'participant_unauthorized',
  'peer-in-use': 'participant_in_use', 'room-limit': 'rate_limited'
};

/** The room identity is independent of the optional cloud-backup account. */
export function roomApi(config: SupabaseSessionConfig): Call {
  return async <T>(body: Record<string, unknown>, signal?: AbortSignal, diagnostics?: ConnectionDiagnostics) => {
    signal?.throwIfAborted();
    if (body.action === 'open') await ensureSupabaseGuestSignedIn(config, diagnostics, 'roomstep');
    signal?.throwIfAborted();
    const token = async () => {
      const accessToken = await readSupabaseAccessToken(config, 'player');
      if (!accessToken) throw Object.assign(new Error('auth_failed'), { code: 'auth_failed' });
      return accessToken;
    };
    let accessToken: string;
    try {
      accessToken = await (diagnostics ? diagnostics.run('auth-token', token, CONNECTION_STAGE_TIMEOUT_MS, 'changes') : token());
    } catch (error) {
      // A local missing session stops the pump, but is not an observed HTTP response.
      if ((error as { code?: string })?.code === 'auth_failed') throw new RoomError('auth_failed', 401);
      throw error;
    }
    signal?.throwIfAborted();
    const post = async (timeout: AbortSignal) => {
      const response = await fetch(config.url + '/functions/v1/roomstep', {
        method: 'POST', cache: 'no-store',
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        headers: { 'Content-Type': 'application/json', apikey: config.publishableKey, Authorization: 'Bearer ' + accessToken },
        body: JSON.stringify(body)
      });
      if (!response.ok) {
        // Gateways can return HTML or an empty body. Preserve the actual HTTP status.
        const reply = await response.json().catch(() => null);
        const code = typeof reply?.error === 'string' ? reply.error : 'server_error';
        throw new RoomError(Object.hasOwn(codes, code) ? codes[code] : code, response.status);
      }
      try {
        return await response.json() as T;
      } catch (error) {
        // An HTML interception page can also arrive with HTTP 200. Keep this
        // retryable (a RoomError with status 200 would stop the Roomstep pump).
        if (error instanceof SyntaxError) throw Object.assign(new Error('invalid_response'), { status: response.status });
        throw error;
      }
    };
    if (body.action === 'open') {
      const open = () => diagnostics ? diagnostics.run('roomstep-open', post) : post(AbortSignal.timeout(CONNECTION_STAGE_TIMEOUT_MS));
      try { return await open(); }
      catch (error) {
        // Only a definitive authentication rejection warrants the legacy
        // verified check (and possibly a fresh guest). Never do it for a
        // timeout or network failure; those do not invalidate an identity.
        if (!(error instanceof RoomError) || error.status !== 401 || signal?.aborted) throw error;
        await ensureSupabaseGuestSignedIn(config, diagnostics, 'verified');
        accessToken = await (diagnostics ? diagnostics.run('auth-token', token, CONNECTION_STAGE_TIMEOUT_MS, 'changes') : token());
        signal?.throwIfAborted();
        return open();
      }
    }
    if (diagnostics && body.action === 'exchange') return diagnostics.run('roomstep-exchange', post, CONNECTION_STAGE_TIMEOUT_MS, 'changes');
    return post(AbortSignal.timeout(CONNECTION_STAGE_TIMEOUT_MS));
  };
}
