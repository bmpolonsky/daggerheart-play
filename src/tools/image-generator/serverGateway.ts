import { generationErrorMessage, type ImageGateway } from './imageGateway';

/** The browser can pass a short-lived application credential, never an OpenAI key. */
export interface ServerImageGatewayConfig {
  endpoint: string;
  applicationHeaders?: Record<string, string>;
  getAccessToken: () => Promise<string | null>;
  request?: typeof fetch;
}

export interface ImageGatewayAccess {
  allowed: boolean;
  remaining?: number;
}

function assertEndpoint(endpoint: string) {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Небезопасный адрес сервиса генерации.');
  }
  return url.href;
}

async function headers(config: ServerImageGatewayConfig, contentType = false): Promise<Headers> {
  const token = await config.getAccessToken();
  if (!token) throw new Error('Войдите в аккаунт для генерации изображений.');
  const result = new Headers(config.applicationHeaders);
  result.set('Authorization', 'Bearer ' + token);
  if (contentType) result.set('Content-Type', 'application/json');
  return result;
}

export async function checkServerImageAccess(config: ServerImageGatewayConfig): Promise<ImageGatewayAccess> {
  const endpoint = assertEndpoint(config.endpoint);
  const response = await (config.request ?? fetch)(endpoint, {
    method: 'GET', headers: await headers(config),
    credentials: 'omit', cache: 'no-store', redirect: 'error',
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) {
    if (response.status === 403 || response.status === 404) return { allowed: false };
    throw new Error(generationErrorMessage(response.status));
  }
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || !('allowed' in body) || body.allowed !== true) return { allowed: false };
  const remaining = 'remaining' in body && typeof body.remaining === 'number' && Number.isSafeInteger(body.remaining) && body.remaining >= 0 ? body.remaining : undefined;
  return { allowed: true, ...(remaining !== undefined ? { remaining } : {}) };
}

export function createServerImageGateway(config: ServerImageGatewayConfig): ImageGateway {
  const endpoint = assertEndpoint(config.endpoint);
  return async (request, signal) => {
    const response = await (config.request ?? fetch)(endpoint, {
      method: 'POST',
      headers: await headers(config, true),
      body: JSON.stringify(request),
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal
    });
    if (!response.ok) throw new Error(generationErrorMessage(response.status));
    // Never fetch externally returned URLs; accept only the response's image bytes.
    if (!/^(image\/(png|jpeg|webp))(?:;|$)/i.test(response.headers.get('Content-Type') ?? '')) {
      throw new Error('Сервис не вернул изображение.');
    }
    const image = await response.blob();
    if (image.size > 32 * 1024 * 1024) throw new Error('Изображение превышает допустимый размер.');
    return image;
  };
}
