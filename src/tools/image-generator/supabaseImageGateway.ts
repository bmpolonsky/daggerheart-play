import { readSupabaseSessionConfig } from '../../domain/p2p/supabaseSession';
import { readSupabaseAccessToken } from '../../services/supabaseClient';
import type { ServerImageGatewayConfig } from './serverGateway';

/** Disabled by default. Set only after the authorized, quota-protected endpoint is deployed. */
export function configuredServerImageGateway(): ServerImageGatewayConfig | null {
  if (import.meta.env.VITE_DAGGERHEART_IMAGE_GATEWAY_ENABLED !== '1') return null;
  const config = readSupabaseSessionConfig();
  if (!config) return null;
  return {
    endpoint: config.url + '/functions/v1/rpg-image',
    applicationHeaders: { apikey: config.publishableKey },
    getAccessToken: () => readSupabaseAccessToken(config, 'master')
  };
}
