/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { publicAssetUrl } from '../../domain/content/publicAssets';
import { LOBBY_LANDSCAPES } from '../../domain/tabletop/defaultArt';
import { WeatherLayer } from '../art/WeatherLayer';
import { IconButton, Toolbar } from '../components/common';

export function LobbyArtwork({ basePath }: { basePath?: string }) {
  const [index, setIndex] = useState(0);
  const picture = LOBBY_LANDSCAPES[index];
  const advance = (delta: number) => setIndex(current =>
    (current + delta + LOBBY_LANDSCAPES.length) % LOBBY_LANDSCAPES.length
  );
  return (
    <>
      <div className="role-entry__scene" aria-hidden="true">
        <img key={picture.image} src={publicAssetUrl(picture.image, basePath)} alt="" />
        <WeatherLayer weather={picture.weather} />
      </div>
      <Toolbar className="role-entry__landscape" aria-label="Фон лобби на этом устройстве">
        <IconButton size="sm" variant="ghost" title="Предыдущий фон лобби" onClick={() => advance(-1)}><ChevronLeft size={17} /></IconButton>
        <span aria-live="polite"><small>Фон лобби</small>{picture.title}</span>
        <IconButton size="sm" variant="ghost" title="Следующий фон лобби" onClick={() => advance(1)}><ChevronRight size={17} /></IconButton>
      </Toolbar>
    </>
  );
}

export function LobbyBrand({ basePath, icon = false }: { basePath?: string; icon?: boolean }) {
  return (
    <h1 className="role-entry__brand">
      {icon && <img src={publicAssetUrl('favicon.svg', basePath)} width={32} height={32} alt="Daggerheart Play" />}
      <span>Daggerheart <small>Play</small></span>
    </h1>
  );
}
