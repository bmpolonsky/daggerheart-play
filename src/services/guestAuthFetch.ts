import { recordTechnicalEvent } from '../core/observability/technicalJournal';
import { CONNECTION_STAGE_TIMEOUT_MS, connectionErrorCode } from '../domain/p2p/connectionDiagnostics';

// Fixed names only. A browser fetch can include preflight, and resolves at response
// headers. The outer SDK stage still covers parsing and SDK waits between requests.
function guestOperation(input: RequestInfo | URL, init?: RequestInit) {
  const request = input instanceof Request ? input : undefined;
  const url = new URL(request ? request.url : String(input));
  const method = init?.method ?? request?.method;
  if (method === 'GET' && url.pathname.endsWith('/auth/v1/user')) return 'auth-get-user';
  if (method === 'POST' && url.pathname.endsWith('/auth/v1/token') && url.searchParams.get('grant_type') === 'refresh_token') return 'auth-post-refresh';
  if (method === 'POST' && url.pathname.endsWith('/auth/v1/signup')) return 'auth-post-signup';
  if (method === 'POST' && url.pathname.endsWith('/auth/v1/logout')) return 'auth-post-logout';
}

// A race against getUser() alone does not release the SDK's shared refresh promise.
// Bound the actual fetch, keeping SDK-managed retry, rotation and cancellation intact.
export const guestAuthFetch: typeof fetch = async (input, init) => {
  const operation = guestOperation(input, init);
  if (!operation) return fetch(input, init);
  const original = init?.signal ?? (input instanceof Request ? input.signal : null);
  const deadline = AbortSignal.timeout(CONNECTION_STAGE_TIMEOUT_MS);
  const signal = original ? AbortSignal.any([original, deadline]) : deadline;
  const started = Date.now();
  const event = { area: 'network', operation } as const;
  recordTechnicalEvent({ ...event, phase: 'running' });
  try {
    const response = await fetch(input, { ...init, signal });
    recordTechnicalEvent({ ...event, phase: response.ok ? 'succeeded' : 'failed',
      durationMs: Date.now() - started, httpStatus: response.status });
    return response;
  } catch (error) {
    const errorCode = connectionErrorCode(signal.aborted ? signal.reason : error);
    recordTechnicalEvent({ ...event, durationMs: Date.now() - started, errorCode,
      phase: errorCode === 'timeout' ? 'timed-out' : errorCode === 'cancelled' ? 'cancelled' : 'failed' });
    throw error;
  }
};
