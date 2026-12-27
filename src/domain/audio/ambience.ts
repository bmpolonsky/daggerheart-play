import type { Layer } from './bard';
import wind from './nature/wind-conifer.mp3?url';
import rain from './nature/rain-grass.mp3?url';
import fire from './nature/campfire-coals.mp3?url';

export const layerTitles: Record<Layer, string> = { wind: 'Ветер', rain: 'Дождь', fire: 'Костёр' };
export const natureLicense = 'https://creativecommons.org/publicdomain/zero/1.0/';

// These local recordings already contain the loop transitions. The room only
// sends the timestamp and level for each layer, never an audio file or URL.
export const ambience = {
  wind: { url: wind, seconds: 39, title: 'gusts on coniferous tree 2', author: 'bruno.auzet',
    source: 'https://freesound.org/people/bruno.auzet/sounds/829004/' },
  rain: { url: rain, seconds: 35, title: 'Rain on grass and leaves', author: 'SamsterBirdies',
    source: 'https://freesound.org/people/SamsterBirdies/sounds/584268/' },
  fire: { url: fire, seconds: 37, title: 'Campfire 02', author: 'HECKFRICKER',
    source: 'https://freesound.org/people/HECKFRICKER/sounds/729396/' },
} as const satisfies Record<Layer, {
  url: string; seconds: number; title: string; author: string; source: string;
}>;
