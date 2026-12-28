import trackM17 from './standard/bard-M17.mp3?url';
import trackJ2 from './standard/bard-J2.mp3?url';
import trackM18 from './standard/bard-M18.mp3?url';
import trackM13 from './standard/bard-M13.mp3?url';
import trackI1 from './standard/bard-I1.mp3?url';
import trackE1 from './standard/bard-E1.mp3?url';
import track04 from './standard/bard-04.mp3?url';
import track3A from './standard/bard-3A.mp3?url';
import track3B from './standard/bard-3B.mp3?url';
import trackB1 from './standard/bard-B1.mp3?url';
import trackB2 from './standard/bard-B2.mp3?url';
import track01 from './standard/bard-01.mp3?url';
import trackI3 from './standard/bard-I3.mp3?url';
import track01b from './standard/bard-01b.mp3?url';
import track1A from './standard/bard-1A.mp3?url';
import trackJ1 from './standard/bard-J1.mp3?url';
import trackE2 from './standard/bard-E2.mp3?url';
import track2B from './standard/bard-2B.mp3?url';
import track1B from './standard/bard-1B.mp3?url';
import track2A from './standard/bard-2A.mp3?url';
import trackF from './standard/bard-F.mp3?url';

const by4 = { license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
const torone = { ...by4, author: 'Chris "Torone" CB', authorUrl: 'https://torone.itch.io/' };
const periTune = { ...by4, author: 'PeriTune / Sei Mutsuki', authorUrl: 'https://peritune.com/' };
const shaw = {
  author: 'Composed by Jonathan Shaw (www.jshaw.co.uk)', authorUrl: 'https://www.jshaw.co.uk/',
  license: 'CC BY 3.0', licenseUrl: 'https://creativecommons.org/licenses/by/3.0/'
};
const randomMind = {
  author: 'RandomMind', authorUrl: 'https://opengameart.org/users/randommind',
  license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/'
};

// Worlds store the recording ID. Titles, file formats and order may change independently.
// URL imports let the browser fetch only the tracks in use until explicit offline preparation.
export const standardTracks = [
  { id: 'bard:v1:M17', name: 'Магия', url: trackM17, ...torone,
    title: 'Dark Fantasy Exploration 1', source: 'https://torone.itch.io/music-loops-pack-1-dark-fantasy' },
  { id: 'bard:v1:J2', name: 'Путешествие', url: trackJ2, author: 'Sound', title: 'J2-Far-Hills' },
  { id: 'bard:v1:M18', name: 'Бой', url: trackM18, ...torone,
    title: 'Dark Fantasy — Combat (Loop)', source: 'https://torone.itch.io/music-loops-pack-1-dark-fantasy' },
  { id: 'bard:v1:M13', name: 'Ностальгия', url: trackM13, ...shaw,
    title: 'Memories of a Lost Autumn', source: 'https://opengameart.org/content/memories-of-a-lost-autumn-rpg-orchestral-essentials-conversation-music' },
  { id: 'bard:v1:I1', name: 'Тайна', url: trackI1, ...torone,
    title: 'Invincible Mystery Exploration', source: 'https://torone.itch.io/torones-free-music-pack-april-2024' },
  { id: 'bard:v1:E1', name: 'Исследование', url: trackE1, author: 'Sound', title: 'E1-Old-Map' },
  { id: 'bard:v1:04', name: 'Уют', url: track04, ...periTune,
    title: 'Gentle_Theme2 — Guitar', source: 'https://peritune.com/blog/2018/11/21/gentle_theme2/' },
  { id: 'bard:v1:3A', name: 'Спокойствие', url: track3A, author: 'Sound', title: '3A-nostalgia' },
  { id: 'bard:v1:3B', name: 'Грусть', url: track3B, author: 'Sound', title: '3B-nostalgia' },
  { id: 'bard:v1:B1', name: 'Напряжение', url: trackB1, author: 'Sound', title: 'B1-Shieldline' },
  { id: 'bard:v1:B2', name: 'Погоня', url: trackB2, author: 'Sound', title: 'B2-Narrow-Pass' },
  { id: 'bard:v1:01', name: 'Таверна', url: track01, ...randomMind,
    title: 'Medieval: The Old Tower Inn', source: 'https://opengameart.org/content/medieval-the-old-tower-inn' },
  { id: 'bard:v1:I3', name: 'Штурм', url: trackI3, ...torone,
    title: 'Invincible Combat', source: 'https://torone.itch.io/torones-free-music-pack-april-2024' },
  { id: 'bard:v1:01b', name: 'Откровение', url: track01b, ...periTune,
    title: 'Poema2 — Guitar Solo', source: 'https://peritune.com/blog/2020/11/13/poema2/' },
  { id: 'bard:v1:1A', name: 'Тревога', url: track1A, author: 'Sound', title: '1A-tense' },
  { id: 'bard:v1:J1', name: 'Дорога', url: trackJ1, author: 'Sound', title: 'J1-Daybreak' },
  { id: 'bard:v1:E2', name: 'Проделки', url: trackE2, author: 'Sound', title: 'E2-Hidden-Marks' },
  { id: 'bard:v1:2B', name: 'Деревня', url: track2B, author: 'Sound', title: '2B-tavern' },
  { id: 'bard:v1:1B', name: 'Слежка', url: track1B, author: 'Sound', title: '1B-tense' },
  { id: 'bard:v1:2A', name: 'Бард', url: track2A, author: 'Sound', title: '2A-tavern' },
  { id: 'bard:v1:F', name: 'Зимний праздник', url: trackF, author: 'Sound', title: 'Зимний праздник' }
] as const;

export function standardTrack(id: string | null | undefined) {
  return standardTracks.find(track => track.id === id);
}
