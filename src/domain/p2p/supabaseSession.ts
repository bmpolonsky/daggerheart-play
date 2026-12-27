export interface SupabaseSessionConfig {
  url: string;
  publishableKey: string;
}

export function readSupabaseSessionConfig(env: Partial<ImportMetaEnv> = import.meta.env): SupabaseSessionConfig | null {
  const url = env.VITE_DAGGERHEART_SUPABASE_URL?.trim();
  const publishableKey = env.VITE_DAGGERHEART_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(parsed.hostname))) return null;
  } catch {
    return null;
  }
  return { url: url.replace(/\/$/, ''), publishableKey };
}

// Supabase exchanges its PKCE code when the cloud account control mounts.
// Reopen that control's section on return without starting auth on every lobby visit.
export function isBackupSignInReturn(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('code')
    && Boolean(readSupabaseSessionConfig());
}
