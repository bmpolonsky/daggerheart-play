/** @jsxImportSource preact */
import { ChooseHero } from './HeroTransfer';
import { useStream } from '../../../core/hooks/useStream';
import { p2pSessionService } from '../../../services/serviceRegistry';
import type { CharacterCardSections, PlayerViewedActor } from './types';
import { LocalPlayerButton } from './LocalPlayerTools';
import { localPlayerMode } from '../../../app/routing';
import { LayoutDashboard, ChevronLeft, UserRound, Users } from "lucide-react";
import type { PlayerViewCharacterSummary, PlayerViewEmptyCharacterState } from "../../../domain/tabletop/playerView";
import { inferBasePathFromWorkspacePath } from "../../../domain/p2p/sessionLinks";
import { CharacterSheet } from "./CharacterSheet";
import { Button } from "../../components/common/Button";
import { PartyReadOnlySheet } from "./PartyReadOnlySheet";

export function PlayerRightPanel({
  character,
  cardList,
  partyMembers = [],
  viewedActor,
  onOpenActor,
  emptyActionLabel,
  emptyState,
  onEmptyAction,
  onEditCharacter,
  onOpenCharacters
}: {
  character: PlayerViewCharacterSummary | null;
  cardList?: CharacterCardSections;
  partyMembers?: Array<{ character: PlayerViewCharacterSummary; playerName: string }>;
  viewedActor?: PlayerViewedActor | null;
  onOpenActor?: (actor: PlayerViewedActor) => void;
  emptyActionLabel?: string;
  emptyState: PlayerViewEmptyCharacterState;
  onEmptyAction?: () => void;
  onEditCharacter?: () => void;
  onOpenCharacters?: () => void;
}) {
  const transfer = useStream(p2pSessionService.transfers.status$);
  const waiting = ['sending', 'pending', 'accepted'].includes(transfer);
  const inspected = viewedActor?.kind === 'character' ? partyMembers.find(member => member.character.id === viewedActor.actorId) : undefined;
  if (character) {
    if (inspected) return <PartyReadOnlySheet key={inspected.character.id} {...inspected} navigation={
      <div className="player-context-navigation">
        <Button size="sm" variant="ghost" iconBefore={<ChevronLeft size={16} />} onClick={() => onOpenActor?.({kind:'character', actorId:character.id})}>Мой лист</Button>
        <Button size="sm" variant="ghost" iconBefore={<Users size={16} />} onClick={onOpenCharacters}>Персонажи</Button>
      </div>} />;
    return <CharacterSheet character={character} cardList={cardList} role="player" onEdit={onEditCharacter} onOpenCharacters={onOpenCharacters} />;
  }
  return (
    <aside className="player-character-panel player-character-panel--empty" aria-label="Персонаж игрока" data-vtt-side-panel>
      <UserRound size={22} />
      <strong>{emptyState.title}</strong>
      {!waiting && <p>{transfer === 'unavailable' ? emptyState.description
        : 'Создайте нового героя или предложите мастеру готового из этого браузера или файла.'}</p>}
      {!waiting && <Button className="player-character-panel__cta" variant="primary" type="button" iconBefore={<LayoutDashboard size={16} aria-hidden="true" />} onClick={onEmptyAction ?? openLobby}>
        {emptyActionLabel ?? emptyState.actionLabel}
      </Button>}
      {localPlayerMode ? <LocalPlayerButton text /> : <ChooseHero />}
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
