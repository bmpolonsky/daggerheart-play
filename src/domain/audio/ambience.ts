import type { Layer } from './bard';
import wind from './nature/wind-hills.mp3?url';
import rain from './nature/rain-lower.mp3?url';
import fire from './nature/fire-calm.mp3?url';

export const layerTitles: Record<Layer, string> = { wind: 'Ветер', rain: 'Дождь', fire: 'Костёр' };

// Original Sound effects. Loop edits are baked in, play the entire decoded file.
// Roomstep carries timestamps and levels only. See README.md for source details.
export const ambience = {
  wind: { url: wind, seconds: 20, title: 'W2b-Hills', edit: 'Убран повторяющийся свист.' },
  rain: { url: rain, seconds: 30, title: 'Rain-C-Lower', edit: 'Скорость снижена до 90 %. Тон понижен на 1,824 полутона.' },
  fire: { url: fire, seconds: 23, title: 'F3b-Calm', edit: 'Вырезаны громкие хлопки по краям записи.' }
} as const satisfies Record<Layer, { url: string; seconds: number; title: string; edit: string }>;
