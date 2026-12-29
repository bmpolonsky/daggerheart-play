/** @jsxImportSource preact */
import { LocalSources } from './LocalPlayerTools';
import { localPlayerMode } from '../../../app/routing';
import { Archive, Info, Dices, FlaskConical, FolderOpen, Globe2, Radio, Stethoscope, Users } from 'lucide-react';
import { WorldLibraryPanel } from '../../worlds/WorldLibraryPanel';
import type { GameState, Character } from '../../../domain/rules/types';
import type { MapAsset, TableParticipant } from '../../../domain/tabletop/types';
import { configuredServerImageGateway } from '../../../tools/image-generator/supabaseImageGateway';
import { ImageGenerationSettings } from '../../../tools/image-generator/ImageGenerationSettings';
import { AudioLicenses } from './sharedTools/AudioLicenses';
import { SharedToolsGamesTab } from './SharedToolsGamesTab';
import { SharedToolsAssetsTab } from './sharedTools/SharedToolsAssetsTab';
import {
  SharedToolsConnectionSettingsPanel,
  SharedToolsDiagnosticsSettingsPanel,
  SharedToolsGameSettingsPanel,
  SharedToolsPlayersSettingsPanel
} from './SharedToolsSettingsPanels';
import { PLAYER_SETTINGS_SECTIONS } from './routedUiState';
import type { TableViewRole } from './types';

export type SettingsSectionId = 'game' | 'projectGames' | 'players' | 'connection' | 'diagnostics' | 'files' | 'backups' | 'experiments' | 'about';

const experiments = configuredServerImageGateway() ? [ImageGenerationSettings] : [];
export const GM_SETTINGS_SECTIONS: SettingsSectionId[] = [
  'game', 'players', 'projectGames', 'files', 'backups',
  ...(experiments.length ? ['experiments' as const] : []),
  'connection', 'diagnostics', 'about'
];
export { PLAYER_SETTINGS_SECTIONS };

export function settingsSectionsForRole(role: TableViewRole): SettingsSectionId[] {
  return role === 'gm' ? GM_SETTINGS_SECTIONS : [...PLAYER_SETTINGS_SECTIONS];
}

export function normalizeSettingsSection(section: SettingsSectionId, role: TableViewRole): SettingsSectionId {
  const sections = settingsSectionsForRole(role);
  return sections.includes(section) ? section : sections[0];
}

export const settingsIcons = {
  game: Dices, players: Users, projectGames: Globe2, files: FolderOpen,
  backups: Archive, experiments: FlaskConical, connection: Radio, diagnostics: Stethoscope, about: Info
} satisfies Record<SettingsSectionId, typeof Archive>;

export function settingsSectionLabel(section: SettingsSectionId): string {
  const labels: Record<SettingsSectionId, string> = {
    backups: 'Резервные копии',
    experiments: 'Эксперименты',
    game: 'Игра',
    projectGames: 'Миры',
    players: 'Игроки',
    connection: 'Подключение',
    diagnostics: 'Диагностика',
    about: 'О приложении',
    files: 'Файлы'
  };
  return labels[section];
}

export function SharedToolsSettingsTab({
  activeSection,
  assets,
  characterOptions,
  game,
  playerSeats,
  actorId,
  role
}: {
  activeSection: SettingsSectionId;
  assets: Record<string, MapAsset>;
  game: GameState;
  characterOptions: Character[];
  playerSeats: TableParticipant[];
  actorId?: string | null;
  role: TableViewRole;
}) {
  const section = normalizeSettingsSection(activeSection, role);

  return (
    <section className="player-tools-section player-tools-settings-section">
      <div className="player-tools-settings-body">
        <h1>{settingsSectionLabel(section)}</h1>
        {section === 'backups' && role === 'gm' && <WorldLibraryPanel backups />}
        {section === 'experiments' && role === 'gm' && experiments.map(Experiment => <Experiment key={Experiment.name} />)}
        {section === 'game' && role === 'gm' && (
          <SharedToolsGameSettingsPanel game={game} />
        )}
        {section === 'projectGames' && role === 'gm' && (
          <SharedToolsGamesTab />
        )}
        {section === 'players' && role === 'gm' && (
          <SharedToolsPlayersSettingsPanel
            characterOptions={characterOptions}
            playerSeats={playerSeats}
          />
        )}
        {section === 'connection' && (localPlayerMode ? (
          <section className="player-tools-settings-panel">
            <p>Локальная игра. Герои и броски хранятся в этом браузере.</p>
            <LocalSources />
          </section>
        ) : <SharedToolsConnectionSettingsPanel game={game} role={role} />)}
        {section === 'diagnostics' && (localPlayerMode
          ? <p>Локальная игра. Подключения к комнате нет.</p>
          : <SharedToolsDiagnosticsSettingsPanel role={role} actorId={actorId} />)}
        {section === 'about' && <AudioLicenses />}
        {section === 'files' && role === 'gm' && (
          <SharedToolsAssetsTab assets={assets} />
        )}
      </div>
    </section>
  );
}
