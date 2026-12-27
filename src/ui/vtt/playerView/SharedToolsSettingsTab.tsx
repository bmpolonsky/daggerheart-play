/** @jsxImportSource preact */
import type { GameState, Character } from '../../../domain/rules/types';
import type { MapAsset, TableParticipant } from '../../../domain/tabletop/types';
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
import type { TableViewRole } from './types';

export type SettingsSectionId = 'game' | 'projectGames' | 'players' | 'connection' | 'diagnostics' | 'files' | 'about';

export const GM_SETTINGS_SECTIONS: SettingsSectionId[] = ['game', 'projectGames', 'players', 'connection', 'diagnostics', 'files', 'about'];
export const PLAYER_SETTINGS_SECTIONS: SettingsSectionId[] = ['connection', 'diagnostics', 'about'];

export function settingsSectionsForRole(role: TableViewRole): SettingsSectionId[] {
  return role === 'gm' ? GM_SETTINGS_SECTIONS : PLAYER_SETTINGS_SECTIONS;
}

export function normalizeSettingsSection(section: SettingsSectionId, role: TableViewRole): SettingsSectionId {
  const sections = settingsSectionsForRole(role);
  return sections.includes(section) ? section : sections[0];
}

export function settingsSectionLabel(section: SettingsSectionId): string {
  const labels: Record<SettingsSectionId, string> = {
    game: 'Игра',
    projectGames: 'Миры',
    players: 'Игроки',
    connection: 'Подключение',
    diagnostics: 'Диагностика',
    files: 'Файлы',
    about: 'О приложении'
  };
  return labels[section];
}

export function SharedToolsSettingsTab({
  activeSection,
  assets,
  characterOptions,
  game,
  playerSeats,
  role
}: {
  activeSection: SettingsSectionId;
  assets: Record<string, MapAsset>;
  game: GameState;
  characterOptions: Character[];
  playerSeats: TableParticipant[];
  role: TableViewRole;
}) {
  const section = normalizeSettingsSection(activeSection, role);

  return (
    <section className="player-tools-section player-tools-settings-section">
      <div className="player-tools-settings-body">
        {section === 'game' && role === 'gm' && (
          <>
            <SharedToolsGameSettingsPanel game={game} />
            <ImageGenerationSettings />
          </>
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
        {section === 'connection' && (
          <SharedToolsConnectionSettingsPanel game={game} role={role} />
        )}
        {section === 'diagnostics' && (
          <SharedToolsDiagnosticsSettingsPanel role={role} />
        )}
        {section === 'about' && <AudioLicenses />}
        {section === 'files' && role === 'gm' && (
          <SharedToolsAssetsTab assets={assets} />
        )}
      </div>
    </section>
  );
}
