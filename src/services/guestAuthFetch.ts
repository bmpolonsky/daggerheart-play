import { recordTechnicalEvent } from '../core/observability/technicalJournal';
import { CONNECTION_STAGE_TIMEOUT_MS, connectionErrorCode } from '../domain/p2p/connectionDiagnostics';

// Fixed names only. A browser fetch can include preflight, and resolves at response
// headers. Record JSON completion separately so a stalled body is not a success.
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
  const elapsed = () => Math.max(0, Date.now() - started);
  const failed = (error: unknown, httpStatus?: number) => {
    const errorCode = signal.aborted ? connectionErrorCode(signal.reason)
      : error instanceof SyntaxError ? 'invalid_data' : connectionErrorCode(error);
    recordTechnicalEvent({ ...event, durationMs: elapsed(), httpStatus, errorCode,
      phase: errorCode === 'timeout' ? 'timed-out' : errorCode === 'cancelled' ? 'cancelled' : 'failed' });
  };
  let response: Response;
  try {
    response = await fetch(input, { ...init, signal });
  } catch (error) {
    failed(error);
    throw error;
  }
  const httpStatus = response.status;
  // The auth SDK skips JSON on logout and handles HTTP errors itself.
  if (!response.ok || operation === 'auth-post-logout') {
    recordTechnicalEvent({ ...event, phase: response.ok ? 'succeeded' : 'failed', durationMs: elapsed(), httpStatus });
    return response;
  }
  recordTechnicalEvent({ ...event, phase: 'running', durationMs: elapsed(), httpStatus });
  // Observe only the SDK's own read on this response. No clone, second read or payload logging.
  const readJson = response.json.bind(response);
  response.json = async () => {
    try {
      const result = await readJson();
      recordTechnicalEvent({ ...event, phase: 'succeeded', durationMs: elapsed(), httpStatus });
      return result;
    } catch (error) {
      failed(error, httpStatus);
      throw error;
    }
  };
  return response;
};
