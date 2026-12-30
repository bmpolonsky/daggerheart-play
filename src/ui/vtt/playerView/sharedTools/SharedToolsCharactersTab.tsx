/** @jsxImportSource preact */
import type { ComponentChildren } from 'preact';
import { HeroPreparationLink } from '../HeroPreparationLink';
import { ImportHero } from '../HeroTransfer';
import { type ContentAccessInput } from '../../../../domain/content/access';
import { useEffect, useState } from 'preact/hooks';
import { ChevronDown, ChevronLeft, MinusCircle, Link2, Plus, UserRound } from 'lucide-react';
import type { ContentState } from '../../../../domain/content/types';
import type { Character, CharacterChangeActor, DaggerheartClass, SceneTableState } from '../../../../domain/rules/types';
import { characterClassLabel } from '../../../../domain/rules/constants';
import { sceneTableService, gameService } from '../../../../services/serviceRegistry';
import { wizardDraftKey } from '../../../../services/WizardDraft';
import { CharacterBuilderModal } from '../../../characters/CharacterBuilderModal';
import { CharacterEditor } from '../../../characters/CharacterEditor';
import { ActionMenu, AssetImage, Button, EmptyState, SearchField, SectionHeader, ListDetailLayout, ListItem, Toolbar } from '../../../components/common';
import { characterRosterPlayerCaption } from './characterRosterPresentation';
import styles from './CharacterLibraryLayout.module.css';

export function SharedToolsCharactersTab({
  characterBuilderOpen,
  actor,
  characterOptions,
  content,
  includePlaytest,
  onCharacterBuilderClose,
  onCharacterBuilderCreate,
  onCharacterBuilderOpen,
  playerSeats,
  sceneTable,
  playerCharacterId,
  local
}: {
  characterBuilderOpen?: boolean;
  actor: CharacterChangeActor;
  characterOptions: Character[];
  content: ContentState;
  includePlaytest: ContentAccessInput;
  onCharacterBuilderClose?: () => void;
  onCharacterBuilderCreate?: (input: Partial<Character> & { className?: DaggerheartClass }) => string | undefined;
  onCharacterBuilderOpen?: () => void;
  playerSeats: Array<SceneTableState['participants'][string]>;
  sceneTable: SceneTableState;
  playerCharacterId?: string | null;
  local?: { selectedId: string | null; detailRequest: number; onSelect: (id: string) => void; headerActions: ComponentChildren; afterList: ComponentChildren; rowActions: (character: Character) => ComponentChildren; onPlay: () => void };
}) {
  const gm = actor.role === 'gm';
  const [selectedCharacterId, setSelectedCharacterId] = useState(local?.selectedId ?? playerCharacterId ?? characterOptions[0]?.id ?? '');
  const [query, setQuery] = useState('');
  const [showLink, setShowLink] = useState(false);
  const [editorOpen, setEditorOpen] = useState(Boolean(local?.detailRequest));
  useEffect(() => { if (local?.detailRequest) setEditorOpen(true); }, [local?.detailRequest]);
  const selectedCharacter = characterOptions.find((character) => character.id === (local?.selectedId ?? selectedCharacterId)) ?? characterOptions[0] ?? null;
  const activeScene = sceneTable.scenes[sceneTable.activeSceneId];
  const hasCharacters = characterOptions.length > 0;

  useEffect(() => {
    if (selectedCharacterId && characterOptions.some((character) => character.id === selectedCharacterId)) return;
    setSelectedCharacterId(characterOptions[0]?.id ?? '');
    setEditorOpen(false);
  }, [characterOptions, selectedCharacterId]);

  const openCharacter = (characterId: string) => {
    setSelectedCharacterId(characterId);
    local?.onSelect(characterId);
    setEditorOpen(true);
  };

  const needle = query.trim().toLocaleLowerCase('ru');
  const matches = characterOptions.filter(character => {
    const seat = playerSeats.find(player => player.actorIds.includes(character.id));
    return !needle || [character.name, seat?.name ?? character.playerName].some(value =>
      value?.toLocaleLowerCase('ru').includes(needle));
  });

  return (
    <section className={`player-tools-section player-tools-characters-section ${styles.layout} ${editorOpen ? 'player-tools-characters-section--editing' : ''}`}>
      <ListDetailLayout
        className={`player-tools-character-workspace ${hasCharacters ? '' : 'dh-is-empty'}`}
        narrowDetailOpen={editorOpen}
        list={<nav className="player-tools-character-roster" aria-label={local ? 'Список персонажей' : 'Ростер персонажей'}>
      <SectionHeader title="Персонажи" actions={local ? local.headerActions : gm && <Toolbar aria-label="Действия с персонажами">
        <ImportHero onAdded={id => { setQuery(''); openCharacter(id); }} />
        <Button aria-label="Создать героя" title="Создать героя" size="action" type="button" iconBefore={<Plus size={15} aria-hidden="true" />} onClick={onCharacterBuilderOpen}>
          <span className="create-hero-label">Создать героя</span>
        </Button>
      </Toolbar>} />
          {actor.role === 'gm' && <div className={styles.preparation}>
            <Button size="sm" variant="ghost" aria-expanded={showLink} iconBefore={<Link2 size={16} aria-hidden="true" />}
              onClick={() => setShowLink(!showLink)}>Ссылка для создания героя</Button>
            {showLink && <div>
              <p>Игрок сможет создать героя заранее. Открывать комнату не нужно.</p>
              <HeroPreparationLink />
            </div>}
          </div>}
          <SearchField aria-label="Поиск персонажей" placeholder={local ? "Найти персонажа" : "Герой или игрок"} value={query} onInput={e => setQuery(e.currentTarget.value)} />
          {hasCharacters && !matches.length && <EmptyState tone="transparent" title="Никого не найдено" />}
          {matches.map((character) => {
            const assignedSeat = playerSeats.find((seat) => seat.actorIds.includes(character.id));
            const assignedSeatName = assignedSeat?.name.trim();
            const isSelected = selectedCharacter?.id === character.id;
            const sceneToken = activeScene?.tokens.find((token) => token.actor.kind === 'character' && token.actor.id === character.id) ?? null;
            const isOnScene = Boolean(sceneToken);
            return (
              <ListItem
                className={isSelected ? 'player-tools-character-card dh-is-selected' : 'player-tools-character-card'}
                key={character.id}
                title={character.name || 'Без имени'}
                subtitle={`${characterClassLabel(character)} — ур. ${character.level}`}
                detail={local ? undefined : characterRosterPlayerCaption(character.name, assignedSeat ? assignedSeatName ?? '' : null)}
                leftAccessory={<CharacterPortrait character={character} />}
                rightAccessory={local ? local.rowActions(character) : gm ? <div className="player-tools-character-actions">
                  {isOnScene ? (
                    <ActionMenu ariaLabel={`На сцене — ${character.name}`}
                      items={[{
                        id: 'remove', label: 'Убрать со сцены', icon: <MinusCircle size={14} />,
                        onSelect: () => {
                          if (sceneToken) sceneTableService.removeTokenFromSceneInScene(sceneTable.activeSceneId, sceneToken.id);
                        }
                      }]}
                      renderTrigger={props => (
                        <Button {...props} className="hero-on-stage" size="xs" variant="ghost" title="На сцене — действия" aria-label={`На сцене — ${character.name}`}
                          iconAfter={<ChevronDown size={13} aria-hidden="true" />}>На сцене</Button>
                      )}
                    />
                  ) : (
                    <Button
                      size="sm"
                      type="button"
                      iconBefore={<Plus size={14} aria-hidden="true" />}
                      onClick={() => sceneTableService.addActorTokenToScene(sceneTable.activeSceneId, { kind: 'character', id: character.id })}
                    >
                      На сцену
                    </Button>
                  )}
                </div> : character.id === playerCharacterId ? <span className="hero-stage-label">Ваш</span> : undefined}
                align="start"
                lines={2}
                onClick={() => openCharacter(character.id)}
              />
            );
          })}
          {local?.afterList}
          {!hasCharacters && <EmptyState tone="transparent" icon={<UserRound size={20} />} title="Персонажей пока нет" />}
        </nav>}
        detail={hasCharacters ? (
          <section className="player-tools-character-editor" aria-label={gm ? "Редактор персонажа" : local || selectedCharacter?.id === playerCharacterId ? "Мой персонаж" : `Лист союзника: ${selectedCharacter?.name ?? ""}`}>
            <div className="player-tools-character-backbar">
              <Button
                size="sm"
                variant="ghost"
                type="button"
                aria-label="Вернуться к ростеру персонажей"
                iconBefore={<ChevronLeft size={16} aria-hidden="true" />}
                onClick={() => setEditorOpen(false)}
              >
                Все персонажи
              </Button>

            </div>
            {selectedCharacter ? (
              <CharacterEditor key={selectedCharacter.id + ":" + (!gm && !local && selectedCharacter.id !== playerCharacterId ? "readonly" : "editable")} onScene={Boolean(activeScene?.tokens.some(token => token.actor.kind === 'character' && token.actor.id === selectedCharacter.id))} character={selectedCharacter} content={content} role={gm ? "gm" : "player"} actor={gm ? actor : undefined} readOnly={!gm && !local && selectedCharacter.id !== playerCharacterId} onPlay={local?.onPlay} />
            ) : (
              <EmptyState
                className="player-tools-character-editor-empty"
                tone="subtle"
                size="sm"
                title="Персонаж не выбран"
              />
            )}
          </section>
        ) : undefined}
      />
      {characterBuilderOpen && onCharacterBuilderClose && onCharacterBuilderCreate && (
        <CharacterBuilderModal
          draftKey={wizardDraftKey(gameService.game$.get().id, actor)}
          content={content.generic}
          classes={content.classes}
          equipment={content.equipment}
          includePlaytest={includePlaytest}
          allowWorldAssets={actor.role === 'gm'}
          onCancel={onCharacterBuilderClose}
          onCreate={(input) => {
            const characterId = onCharacterBuilderCreate(input);
            if (characterId) { setQuery(''); openCharacter(characterId); }
            return Boolean(characterId);
          }}
        />
      )}
    </section>
  );
}

function CharacterPortrait({ character }: { character: Character }) {
  return (
    <span className="player-tools-character-portrait" aria-hidden="true">
      {character.portraitUrl ? <AssetImage src={character.portraitUrl} alt="" fallback={<span>{character.name.slice(0, 2).toUpperCase() || 'DH'}</span>} /> : <span>{character.name.slice(0, 2).toUpperCase() || 'DH'}</span>}
    </span>
  );
}
