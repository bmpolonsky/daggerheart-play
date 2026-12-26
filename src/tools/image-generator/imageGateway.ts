import { compileImagePrompt, type ImageModel, type ImageMode, type ImageQuality, type ImageSize, type ImageStyle } from './prompt';

export interface GenerationRequest {
  mode: ImageMode;
  style: ImageStyle;
  description: string;
  sketch: string | null;
  model: ImageModel;
  size: ImageSize;
  quality: ImageQuality;
}

export type GatewayRequest = {
  model: ImageModel;
  size: ImageSize;
  quality: ImageQuality;
  prompt: string;
  image?: string;
};

export type ImageGateway = (request: GatewayRequest, signal: AbortSignal) => Promise<Blob>;

/** Runtime-only gateway; keys and connection credentials never enter game state. */
let gateway: ImageGateway | null = null;
export function configureImageGateway(next: ImageGateway | null) { gateway = next; }
// Fixture builds alone expose a mock transport for isolated E2E browser tests.
function currentGateway(): ImageGateway | null {
  if (gateway) return gateway;
  if (import.meta.env.VITE_IMAGE_GATEWAY_FIXTURE === '1' && typeof window !== 'undefined') {
    return (window as Window & { __DAGGERHEART_E2E_IMAGE_GATEWAY__?: ImageGateway }).__DAGGERHEART_E2E_IMAGE_GATEWAY__ ?? null;
  }
  return null;
}
export function imageGatewayConfigured() { return currentGateway() !== null; }

export async function generateRpgImage(request: GenerationRequest, signal: AbortSignal, transport: ImageGateway | null = currentGateway()): Promise<Blob> {
  if (!transport) throw new Error('Подключите генерацию в настройках.');
  if (!request.description.trim() && !request.sketch) throw new Error('Добавьте описание или эскиз.');
  if (request.description.length > 6000) throw new Error('Описание слишком длинное (до 6000 символов).');
  const result = await transport({
    model: request.model, quality: request.quality, size: request.size,
    prompt: compileImagePrompt({ ...request, hasSketch: !!request.sketch }),
    ...(request.sketch ? { image: request.sketch } : {})
  }, signal);
  if (!result.type.startsWith('image/') || !result.size) throw new Error('Сервис не вернул изображение.');
  return result;
}

export function generationErrorMessage(status: number): string {
  if (status === 401 || status === 403) return 'Проверьте подключение и разрешения ключа OpenAI.';
  if (status === 429) return 'Лимит запросов или баланс исчерпан. Проверьте аккаунт OpenAI.';
  if (status === 400) return 'OpenAI отклонил запрос. Проверьте описание, эскиз и выбранную модель.';
  if (status >= 500) return 'Сервис генерации временно недоступен.';
  return 'Не удалось получить изображение.';
}
