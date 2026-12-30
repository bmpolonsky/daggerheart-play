import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { guestAuthFetch } from './guestAuthFetch';
import { Store } from '../core/store/Store';
import type { SupabaseSessionConfig } from '../domain/p2p/supabaseSession';
import type { ConnectionDiagnostics } from './p2p/ConnectionDiagnostics';
import { reportOperationalError } from '../core/observability/sentry';

export interface SupabaseMasterAuthState {
  status: 'loading' | 'signedOut' | 'signedIn' | 'error';
  email: string;
  userId?: string;
}

let authClient: SupabaseClient | null = null;
let guestClient: SupabaseClient | null = null;
let dataClient: SupabaseClient | null = null;
let sharedConfigKey = '';
let dataRole: 'master' | 'player' = 'master';
let masterAuthUnsubscribe: (() => void) | null = null;
let masterAuthRevision = 0;
const MASTER_SESSION_TIMEOUT_MS = 10_000;
const masterAuthStore = new Store<SupabaseMasterAuthState>({ status: 'loading', email: '' });
export const supabaseMasterAuth$ = masterAuthStore.toStream();

export function getSupabaseAuthClient(config: SupabaseSessionConfig): SupabaseClient {
  ensureClients(config);
  return authClient!;
}

export function getSupabaseClient(config: SupabaseSessionConfig): SupabaseClient {
  ensureClients(config);
  return dataClient!;
}

export async function setSupabaseDataRole(role: 'master' | 'player'): Promise<void> {
  dataRole = role;
  await dataClient?.realtime.setAuth();
}

export async function readSupabaseAccessToken(
  config: SupabaseSessionConfig,
  role: 'master' | 'player'
): Promise<string | null> {
  ensureClients(config);
  const source = role === 'player' ? guestClient! : authClient!;
  const { data, error } = await source.auth.getSession();
  // A failed refresh is not a missing identity. Keep the SDK's retryable error
  // so Roomstep does not permanently stop polling on a synthetic HTTP 401.
  if (role === 'player' && error) throw error;
  return data.session?.access_token ?? null;
}

export async function ensureSupabaseGuestSignedIn(config: SupabaseSessionConfig, diagnostics?: ConnectionDiagnostics, mode: 'verified' | 'roomstep' = 'verified'): Promise<void> {
  ensureClients(config);
  const guest = guestClient!.auth;
  const checkSession = async (signal?: AbortSignal) => {
    // getUser also waits for SDK initialization. Check cancellation between
    // recovery and GET so an expired attempt cannot start a second request.
    await guest.initialize();
    signal?.throwIfAborted();
    // Roomstep's server independently verifies the JWT signature, issuer and
    // subject. The cached user here only selects the anonymous client session;
    // it is never used to grant room access. Avoid an unnecessary /user call
    // on valid returning devices; getSession still performs token refresh.
    const result = mode === 'roomstep'
      ? await guest.getSession().then(({ data, error }) => ({ data: { user: data.session?.access_token ? data.session.user : null }, error }))
      : await guest.getUser();
    // Missing/expired credentials can legitimately fall through to anonymous sign-in.
    // Transport/server failures cannot be repaired by creating another guest session.
    if (result.error && result.error.name !== 'AuthSessionMissingError' && result.error.status !== 401
      && !['session_not_found', 'refresh_token_not_found', 'refresh_token_already_used', 'bad_jwt'].includes(result.error.code ?? '')) throw result.error;
    return result;
  };
  const current = await (diagnostics ? diagnostics.run('auth-session', checkSession) : checkSession());
  if (current.data.user?.is_anonymous && !current.error) return;
  const signIn = async (signal?: AbortSignal) => {
    await guest.signOut({ scope: 'local' });
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
    // The auth SDK cannot cancel an in-flight sign-in. Do not retry automatically.
    const result = await guest.signInAnonymously();
    if (result.error || !result.data.user?.is_anonymous) throw result.error ?? Object.assign(new Error('anonymous_sign_in_failed'), { code: 'auth_failed' });
    return result;
  };
  try {
    await (diagnostics ? diagnostics.run('auth-sign-in', signIn) : signIn());
  } catch (failure) {
    reportOperationalError(failure, { area: 'auth', operation: 'sign-in-anonymous', tags: { provider: 'supabase' } });
    throw failure;
  }
}

export async function supabaseMasterSignedIn(config: SupabaseSessionConfig): Promise<boolean> {
  const state = await initializeSupabaseMasterAuth(config);
  return state.status === 'signedIn';
}

export async function initializeSupabaseMasterAuth(config: SupabaseSessionConfig): Promise<SupabaseMasterAuthState> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let revision = masterAuthRevision;
  let client: SupabaseClient | undefined;
  try {
    client = getSupabaseAuthClient(config);
    revision = masterAuthRevision;
    const { data, error } = await Promise.race([
      client.auth.getSession(),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(Object.assign(new Error('master_session_timeout'), { code: 'request_timeout' })), MASTER_SESSION_TIMEOUT_MS);
      })
    ]);
    if (error) throw error;
    // A newer auth event or a different server takes precedence over this read.
    if (revision !== masterAuthRevision) return masterAuthStore.get();
    const state = masterAuthState(data.session);
    masterAuthRevision += 1;
    masterAuthStore.set(state);
    return state;
  } catch (error) {
    reportOperationalError(error, { area: 'auth', operation: 'read-master-session', tags: { provider: 'supabase' } });
    if (client && revision !== masterAuthRevision) return masterAuthStore.get();
    const state: SupabaseMasterAuthState = { status: 'error', email: '' };
    masterAuthRevision += 1;
    masterAuthStore.set(state);
    return state;
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

export async function signInSupabaseMaster(config: SupabaseSessionConfig, redirectTo: string): Promise<void> {
  const { error } = await getSupabaseAuthClient(config).auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo }
  });
  if (error) {
    reportOperationalError(error, { area: 'auth', operation: 'sign-in-google', tags: { provider: 'supabase' } });
    throw error;
  }
}

export async function signInSupabaseMasterByEmail(
  config: SupabaseSessionConfig,
  email: string,
  redirectTo: string
): Promise<void> {
  const { error } = await getSupabaseAuthClient(config).auth.signInWithOtp({
    email: email.trim(),
    options: { emailRedirectTo: redirectTo }
  });
  if (error) {
    reportOperationalError(error, { area: 'auth', operation: 'sign-in-email', tags: { provider: 'supabase' } });
    throw error;
  }
}

export async function signOutSupabaseMaster(config: SupabaseSessionConfig): Promise<void> {
  const { error } = await getSupabaseAuthClient(config).auth.signOut();
  if (error) {
    reportOperationalError(error, { area: 'auth', operation: 'sign-out-master', tags: { provider: 'supabase' } });
    throw error;
  }
}

function ensureClients(config: SupabaseSessionConfig): void {
  const configKey = `${config.url}\n${config.publishableKey}`;
  if (!authClient || !guestClient || !dataClient || sharedConfigKey !== configKey) {
    masterAuthUnsubscribe?.();
    masterAuthUnsubscribe = null;
    masterAuthRevision += 1;
    masterAuthStore.set({ status: 'loading', email: '' });
    dataRole = 'master';
    authClient = createClient(config.url, config.publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
        storageKey: 'daggerheart-supabase-master'
      }
    });
    guestClient = createClient(config.url, config.publishableKey, {
      global: { fetch: guestAuthFetch },
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'daggerheart-supabase-player'
      }
    });
    dataClient = createClient(config.url, config.publishableKey, {
      accessToken: async () => {
        const source = dataRole === 'player' ? guestClient! : authClient!;
        const { data } = await source.auth.getSession();
        return data.session?.access_token ?? null;
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      }
    });
    const observedClient = authClient;
    const { data: authListener } = authClient.auth.onAuthStateChange((_event, session) => {
      if (authClient !== observedClient) return;
      masterAuthRevision += 1;
      masterAuthStore.set(masterAuthState(session));
    });
    masterAuthUnsubscribe = () => authListener.subscription.unsubscribe();
    sharedConfigKey = configKey;
  }
}

function masterAuthState(session: { user?: { id?: string; email?: string; is_anonymous?: boolean } } | null): SupabaseMasterAuthState {
  return session?.user && !session.user.is_anonymous
    ? { status: 'signedIn', email: session.user.email ?? '', userId: session.user.id }
    : { status: 'signedOut', email: '' };
}
