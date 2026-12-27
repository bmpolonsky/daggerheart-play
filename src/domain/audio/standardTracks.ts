import mystery from './standard/mystery.ogg?url';
import combat from './standard/combat.ogg?url';
import foreboding from './standard/dark-fantasy.ogg?url';
import autumn from './standard/lost-autumn.mp3?url';
import inn from './standard/old-tower-inn.wav?url';

// IDs belong to the recording, independent of labels, filenames, bundler hashes
// and world IDs. Change the version if a recording or its timeline changes.
const torone = {
  author: 'Chris "Torone" CB',
  authorUrl: 'https://torone.bandcamp.com/',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  source: 'https://torone.bandcamp.com/album/torones-music-pack-april-2024-invincible'
};

export const standardTracks = [
  { ...torone, id: 'bard:v1:I1', name: 'Исследование', title: 'Invincible — Mystery Exploration (Loop)', url: mystery },
  { ...torone, id: 'bard:v1:I3', name: 'Обычный бой', title: 'Invincible — Combat (Loop)', url: combat },
  { ...torone, id: 'bard:v1:M17', name: 'Предчувствие', title: 'Dark Fantasy — Exploration 1 (Loop)', url: foreboding,
    source: 'https://torone.bandcamp.com/album/torones-loops-pack-1-dark-fantasy' },
  { id: 'bard:v1:M13', name: 'Ностальгия', title: 'Memories of a Lost Autumn', url: autumn,
    author: 'Composed by Jonathan Shaw (www.jshaw.co.uk)',
    authorUrl: 'https://www.jshaw.co.uk/',
    source: 'https://opengameart.org/content/memories-of-a-lost-autumn-rpg-orchestral-essentials-conversation-music',
    license: 'CC BY 3.0', licenseUrl: 'https://creativecommons.org/licenses/by/3.0/' },
  { id: 'bard:v1:01', name: 'Таверна', title: 'Medieval: The Old Tower Inn (Loop)', url: inn,
    author: 'RandomMind', authorUrl: 'https://opengameart.org/users/randommind',
    source: 'https://opengameart.org/content/medieval-the-old-tower-inn',
    license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' }
] as const;

export function standardTrack(id: string | null | undefined) {
  return standardTracks.find(track => track.id === id);
}
