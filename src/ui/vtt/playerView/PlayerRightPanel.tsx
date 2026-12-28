/** @jsxImportSource preact */
import type { CharacterCardSections } from './types';
import { LocalPlayerButton } from './LocalPlayerTools';
import { localPlayerMode } from '../../../app/routing';
import { LayoutDashboard, UserRound } from "lucide-react";
import type { PlayerViewCharacterSummary, PlayerViewEmptyCharacterState } from "../../../domain/tabletop/playerView";
import { inferBasePathFromWorkspacePath } from "../../../domain/p2p/sessionLinks";
import { CharacterSheet } from "./CharacterSheet";
import { Button } from "../../components/common/Button";

export function PlayerRightPanel({
  character,
  cardList,
  emptyActionLabel,
  emptyState,
  onEmptyAction,
  onEditCharacter
}: {
  character: PlayerViewCharacterSummary | null;
  cardList?: CharacterCardSections;
  emptyActionLabel?: string;
  emptyState: PlayerViewEmptyCharacterState;
  onEmptyAction?: () => void;
  onEditCharacter?: () => void;
}) {
  if (character) {
    return <CharacterSheet character={character} cardList={cardList} role="player" onEdit={onEditCharacter} />;
  }
  return (
    <aside className="player-character-panel player-character-panel--empty" aria-label="Персонаж игрока" data-vtt-side-panel>
      <UserRound size={22} />
      <strong>{emptyState.title}</strong>
      <p>{emptyState.description}</p>
      <Button className="player-character-panel__cta" variant="primary" type="button" iconBefore={<LayoutDashboard size={16} aria-hidden="true" />} onClick={onEmptyAction ?? openLobby}>
        {emptyActionLabel ?? emptyState.actionLabel}
      </Button>
      {localPlayerMode && <LocalPlayerButton text />}
    </aside>
  );
}

function openLobby(): void {
  if (typeof window === 'undefined') return;
  const basePath = inferBasePathFromWorkspacePath(window.location.pathname) || '';
  const nextPath = `${basePath}/`.replace(/\/{2,}/g, '/');
  window.history.pushState({}, '', nextPath);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
