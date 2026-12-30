/** @jsxImportSource preact */
import { ChooseHero } from './HeroTransfer';
import { useEffect, useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import { p2pSessionService } from '../../../services/serviceRegistry';
import type { CharacterCardSections, PlayerViewedActor } from './types';
import { LocalPlayerButton } from './LocalPlayerTools';
import { localPlayerMode } from '../../../app/routing';
import { LayoutDashboard, NotebookText, UserRound, Users } from "lucide-react";
import type { PlayerViewCharacterSummary, PlayerViewEmptyCharacterState } from "../../../domain/tabletop/playerView";
import { inferBasePathFromWorkspacePath } from "../../../domain/p2p/sessionLinks";
import { CharacterSheet } from "./CharacterSheet";
import { Button } from "../../components/common/Button";
import { TabButton, Tabs } from "../../components/common";
import { PartyReadOnlySheet, PartyRoster } from "./PartyReadOnlySheet";

export function PlayerRightPanel({
  character,
  cardList,
  partyMembers = [],
  viewedActor,
  onOpenActor,
  emptyActionLabel,
  emptyState,
  onEmptyAction,
  onEditCharacter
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
}) {
  const transfer = useStream(p2pSessionService.transfers.status$);
  const waiting = ['sending', 'pending', 'accepted'].includes(transfer);
  const [view, setView] = useState<'own' | 'party' | 'ally'>('own');
  const inspected = viewedActor?.kind === 'character' ? partyMembers.find(member => member.character.id === viewedActor.actorId) : undefined;
  useEffect(() => {
    if (viewedActor) setView(inspected ? 'ally' : 'own');
  }, [viewedActor]);
  useEffect(() => {
    if (!partyMembers.length) setView('own');
    else if (view === 'ally' && !inspected) setView('party');
  }, [partyMembers.length, inspected?.character.id, view]);
  if (character) {
    const navigation = partyMembers.length > 0 ? (
      <div className="player-context-navigation">
        <Tabs variant="underline" align="start" className="player-left-rail-tabs player-context-tabs player-party-tabs" label="Листы игроков">
          <TabButton active={view === 'own'} onClick={() => { setView('own'); onOpenActor?.({ kind: 'character', actorId: character.id }); }}>
            <NotebookText size={16} aria-hidden="true" /> Мой лист
          </TabButton>
          <TabButton active={view !== 'own'} onClick={() => setView('party')}>
            <Users size={16} aria-hidden="true" /> Группа
          </TabButton>
        </Tabs>
      </div>
    ) : undefined;
    if (navigation && view === 'party') return <PartyRoster navigation={navigation} members={partyMembers}
      onInspect={actorId => onOpenActor?.({ kind: 'character', actorId })} />;
    if (navigation && view === 'ally' && inspected) return <PartyReadOnlySheet key={inspected.character.id} navigation={navigation} {...inspected} />;
    return <CharacterSheet character={character} cardList={cardList} role="player" navigation={navigation} onEdit={onEditCharacter} />;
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
