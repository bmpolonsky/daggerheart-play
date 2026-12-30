/** @jsxImportSource preact */
import { useMemo } from "preact/hooks";
import { useStream } from "../../../core/hooks/useStream";
import { buildPlayerTokens, type PlayerViewAdversarySummary, type PlayerViewCharacterSummary, type PlayerViewEmptyCharacterState } from "../../../domain/tabletop/playerView";
import type { EncounterEnvironment, GameHandout, SceneTableState } from "../../../domain/rules/types";
import { characterService, encounterService, playerActivationQueueService, playerPresenceService } from "../../../services/serviceRegistry";
import { buildConnectedPlayerRows, buildSessionRosterActors } from "./helpers";
import type { CharacterCardSections, PlayerRosterActor, PlayerViewedActor, TableViewRole } from "./types";
import { GmRightPanel } from "./GmRightPanel";
import { PlayerRightPanel } from "./PlayerRightPanel";
import type { SceneAddTarget } from './SceneAddMenu';

export function PlayerCharacterPanel({
  activeAdversaryId,
  activeCharacterId,
  adversary,
  viewedActor,
  partyMembers,
  character,
  cardList,
  environment,
  emptyActionLabel,
  emptyState,
  role,
  rosterRequestId,
  sceneId,
  sceneTable,
  onClearActivationRequest,
  onHandoutPreview,
  onPreviewScene,
  onOpenChronicle,
  onAddToScene,
  onCreateCharacter,
  onCreateHandout,
  onOpenPlayersSettings,
  onEmptyAction,
  onEditCharacter,
  onOpenTool,
  onOpenActor
}: {
  activeAdversaryId: string | null;
  activeCharacterId: string | null;
  adversary: PlayerViewAdversarySummary | null;
  viewedActor?: PlayerViewedActor | null;
  partyMembers?: Array<{ character: PlayerViewCharacterSummary; playerName: string }>;
  character: PlayerViewCharacterSummary | null;
  cardList?: CharacterCardSections;
  environment: EncounterEnvironment | null;
  emptyActionLabel?: string;
  emptyState: PlayerViewEmptyCharacterState;
  role: TableViewRole;
  rosterRequestId?: number;
  sceneId: string;
  sceneTable: SceneTableState;
  onClearActivationRequest?: (request: NonNullable<PlayerRosterActor["activationRequest"]>) => void;
  onHandoutPreview?: (handout: Pick<GameHandout, 'id' | 'title' | 'body' | 'imageUrl'>) => void;
  onPreviewScene: (id: string) => void;
  onOpenChronicle?: () => void;
  onAddToScene?: (target: SceneAddTarget) => void;
  onCreateCharacter?: () => void;
  onCreateHandout?: () => void;
  onOpenPlayersSettings?: () => void;
  onEmptyAction?: () => void;
  onEditCharacter?: () => void;
  onOpenTool: (tab: 'characters' | 'scenes' | 'combat' | 'handouts') => void;
  onOpenActor: (actor: PlayerViewedActor) => void;
}) {
  const characters = useStream(characterService.characters$);
  const encounter = useStream(encounterService.encounter$);
  const activationQueue = useStream(playerActivationQueueService.queue$);
  const playerPresence = useStream(playerPresenceService.presence$);
  const scene = sceneTable.scenes[sceneId] ?? sceneTable.scenes[sceneTable.liveSceneId] ?? sceneTable.scenes[sceneTable.activeSceneId] ?? sceneTable.scenes[sceneTable.sceneOrder[0]];
  const tokens = useMemo(() => scene ? buildPlayerTokens(scene.tokens, characters.entities, encounter, role, sceneTable.participants) : [], [characters.entities, encounter, role, scene, sceneTable.participants]);
  const actors = useMemo(() => role === 'gm'
    ? buildSessionRosterActors({
      tokens,
      characters,
      adversaries: encounter.adversaries,
      environments: encounter.environments,
      role,
      activationQueue,
      presence: playerPresence
    })
    : [], [activationQueue, characters, encounter.adversaries, encounter.environments, playerPresence, role, tokens]);
  const connectedPlayers = useMemo(
    () => role === 'gm' ? buildConnectedPlayerRows(characters, playerPresence, activationQueue) : [],
    [activationQueue, characters, playerPresence, role]
  );

  if (role === "gm") {
    return (
      <GmRightPanel
        activeAdversaryId={activeAdversaryId}
        activeCharacterId={activeCharacterId}
        adversary={adversary}
        viewedActor={viewedActor}
        environment={environment}
        actors={actors}
        connectedPlayers={connectedPlayers}
        cardList={cardList}
        character={character}
        rosterRequestId={rosterRequestId}
        sceneId={sceneId}
        sceneTable={sceneTable}
        onClearActivationRequest={onClearActivationRequest}
        onHandoutPreview={onHandoutPreview}
        onPreviewScene={onPreviewScene}
        onOpenChronicle={onOpenChronicle}
        onAddToScene={onAddToScene}
        onCreateCharacter={onCreateCharacter}
        onCreateHandout={onCreateHandout}
        onOpenPlayersSettings={onOpenPlayersSettings}
        onEditCharacter={onEditCharacter}
        onOpenTool={onOpenTool}
        onOpenActor={onOpenActor}
      />
    );
  }
  return (
    <PlayerRightPanel
      character={character}
      cardList={cardList}
      partyMembers={partyMembers}
      viewedActor={viewedActor}
      onOpenActor={onOpenActor}
      emptyActionLabel={emptyActionLabel}
      emptyState={emptyState}
      onEmptyAction={onEmptyAction}
      onEditCharacter={onEditCharacter}
      onOpenCharacters={() => onOpenTool("characters")}
    />
  );
}
