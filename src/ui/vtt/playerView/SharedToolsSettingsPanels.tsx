/** @jsxImportSource preact */
import type { ConnectionStageDiagnostic } from '../../../domain/p2p/connectionDiagnostics';
import { clearTechnicalJournal, getTechnicalJournal, technicalJournalSurvivesReload, type TechnicalJournalEntry } from '../../../core/observability/technicalJournal';
import { CONNECTION_STAGE_LABELS, CONNECTION_STAGE_STATUS_LABELS, connectionDiagnosticHint, connectionStageErrorLabel, createSafeDiagnosticReport, orderedConnectionStages, stageElapsedMs, technicalJournalOperationLabel, technicalJournalErrorLabel } from '../../../domain/p2p/diagnosticReport';
import { contentAccessForGame, normalizeContentAccess } from '../../../domain/content/access';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import { CharacterSyncJournal } from './CharacterSyncStatus';
import { HeroPreparationLink } from './HeroPreparationLink';
import { inferBasePathFromWorkspacePath, parsePlayerSessionLocation } from '../../../domain/p2p/sessionLinks';
import type { P2PSessionState } from '../../../services/P2PSessionService';
import type { Character, GameState } from '../../../domain/rules/types';
import type { TableParticipant } from '../../../domain/tabletop/types';
import {
  gameService,
  gmLobbyService,
  p2pSessionService,
  sceneTableService
} from '../../../services/serviceRegistry';
import { toastService } from '../../../services/ToastService';
import {
  currentSettingsInviteContext,
  p2pStatusLabel
} from './helpers';
import { Button } from '../../components/common/Button';
import { Badge, type BadgeTone } from '../../components/common/Badge';
import { Card } from '../../components/common/Card';
import { Checkbox } from '../../components/common/Checkbox';
import { SelectControl, SelectField, TextControl, TextField } from '../../components/common/Field';
import { IconButton } from '../../components/common/IconButton';
import { SegmentedControl } from '../../components/common/SegmentedControl';
import type { TableViewRole } from './types';
import { NamedPlayerConnections } from './NamedPlayerConnections';
import { OfflineSettings } from './sharedTools/OfflineSettings';

export function SharedToolsGameSettingsPanel({ game }: { game: GameState }) {
  return (
    <section className="player-tools-settings-panel">
      <div className="player-tools-setting-choices">
        <Checkbox
          layout="row"
          checked={game.autoApplyRollConsequences}
          label={<SettingChoiceLabel title="Применять последствия бросков автоматически" body="Страх и другие результаты сразу меняют состояние игры." />}
          onChange={(event) => gameService.updateSettings({ autoApplyRollConsequences: event.currentTarget.checked })}
        />
        <Checkbox
          layout="row"
          checked={game.showCoins}
          label={<SettingChoiceLabel title="Использовать монеты" body="Показывать кошелёк и учитывать монеты в листах героев." />}
          onChange={(event) => gameService.updateSettings({ showCoins: event.currentTarget.checked })}
        />
      </div>
      <SelectField
        label="Доступные материалы"
        hint="The Void — тестовые материалы."
        value={contentAccessForGame(game)}
        onChange={(event) => gameService.updateSettings({ contentAccess: normalizeContentAccess(event.currentTarget.value) })}
      >
        <option value="core">Только Corebook</option>
        <option value="hope-and-fear">Corebook + Hope &amp; Fear</option>
        <option value="all">Все материалы, включая The Void</option>
      </SelectField>
      <OfflineSettings />
    </section>
  );
}

function SettingChoiceLabel({ title, body }: { title: string; body: string }) {
  return (
    <span className="player-tools-setting-copy" title={body}>
      <strong>{title}</strong>
    </span>
  );
}

export function SharedToolsPlayersSettingsPanel({
  characterOptions,
  playerSeats
}: {
  characterOptions: Character[];
  playerSeats: TableParticipant[];
}) {
  return (
    <section className="player-tools-settings-panel">
      <div className="player-tools-section-actions">
        <Button size="sm" type="button" iconBefore={<Plus size={15} aria-hidden="true" />} onClick={() => sceneTableService.createPlayerSeat({ name: `Игрок ${playerSeats.length + 1}`, characterId: characterOptions[playerSeats.length]?.id })}>
          Добавить игрока
        </Button>
      </div>
      <div className="player-tools-player-list">
        {playerSeats.map((seat) => (
          <article className="player-tools-player-row" key={seat.id}>
            <TextField label="Имя" value={seat.name} onInput={(event) => sceneTableService.updatePlayerSeat(seat.id, { name: event.currentTarget.value })} />
            <label className="dh-label">
              <span>Персонаж</span>
              <SelectControl value={seat.actorIds[0] ?? ''} onChange={(event) => sceneTableService.updatePlayerSeat(seat.id, { characterId: event.currentTarget.value || null })}>
                <option value="">Не назначен</option>
                {characterOptions.map((character) => (
                  <option key={character.id} value={character.id}>{character.name}</option>
                ))}
              </SelectControl>
            </label>
            <IconButton variant="danger" size="sm" type="button" title="Удалить игрока" aria-label={`Удалить игрока ${seat.name}`} onClick={() => sceneTableService.removePlayerSeat(seat.id)}>
              <Trash2 size={15} aria-hidden="true" />
            </IconButton>
          </article>
        ))}
        {playerSeats.length === 0 && <p className="player-tools-empty">Игроки еще не созданы.</p>}
      </div>
    </section>
  );
}

export function SharedToolsConnectionSettingsPanel({
  game,
  role
}: {
  game: GameState;
  role: TableViewRole;
}) {
  const {
    connected: p2pConnected,
    lastSnapshotAt: p2pLastSnapshotAt,
    message: p2pMessage,
    peers: p2pPeers,
    roomId: p2pActiveRoomId,
    status: p2pStatus,
    preloadRoomMedia
  } = useStream(p2pSessionService.session$);
  const [playerRoomId, setPlayerRoomId] = useState(() => initialPlayerRoomId());
  const [preloadDraft, setPreloadDraft] = useState(true);
  const settingsInviteContext = currentSettingsInviteContext();
  const displayedInviteLink = role === 'gm' && p2pConnected ? p2pSessionService.previewInviteUrl(settingsInviteContext) : '';
  const syncRoomId = role === 'gm' ? p2pSessionService.getGmRoomId() : playerRoomId;
  const canDisconnectP2P = p2pConnected && role !== 'gm';
  const hasConnectedPlayers = role !== 'gm' || p2pPeers.length > 0;
  const canPublishSnapshot = role === 'gm' && p2pSessionService.canPublishSnapshotToPlayers();
  const displayedP2PStatus = role === 'gm' && p2pConnected && !hasConnectedPlayers ? 'Ожидает игроков' : p2pStatusLabel(p2pStatus);
  useEffect(() => {
    if (role !== 'player' || !p2pActiveRoomId) return;
    setPlayerRoomId(p2pActiveRoomId);
  }, [p2pActiveRoomId, role]);

  const createInvite = async () => {
    try {
      await p2pSessionService.createGmInviteFromDraft({
        participantName: game.gmName,
        preloadRoomMedia: preloadDraft,
        ...currentSettingsInviteContext()
      });
    } catch {
      // Error message is stored in the invite store by P2PSessionService.
    }
  };

  const copyInvite = () => gmLobbyService.copyInvite(displayedInviteLink, {
    copied: 'Ссылка скопирована.',
    manual: 'Скопируйте ссылку вручную.'
  });

  const reconnect = async () => {
    if (!syncRoomId) return;
    await p2pSessionService.stop({ forgetSession: false });
    if (role === 'gm') {
      await p2pSessionService.startGmRoom({ roomId: syncRoomId, participantName: game.gmName, connectionMode: 'server', preloadRoomMedia });
      return;
    }
    await p2pSessionService.startPlayerRoom({ roomId: playerRoomId || syncRoomId, connectionMode: 'server' });
  };

  return (
    <section className="player-tools-settings-panel">
      {p2pStatus !== 'disconnected' && p2pMessage && <p className="player-tools-status" role="status">{p2pMessage}</p>}
      {role === 'gm' && (
        <div className="player-tools-invite">
          <strong>Подготовка героев</strong>
          <small>Игроки смогут создать героев заранее, даже если комната закрыта.</small>
          <HeroPreparationLink />
          <Checkbox
            layout="row"
            checked={p2pConnected ? preloadRoomMedia === true : preloadDraft}
            label="Загрузить медиа заранее"
            disabled={p2pStatus === 'connecting'}
            onChange={event => p2pConnected
              ? p2pSessionService.setGmRoomMediaPreload(event.currentTarget.checked)
              : setPreloadDraft(event.currentTarget.checked)}
          />
          <small>Для доверенной группы: игроки заранее получат файлы будущих сцен, противников и открытой раздатки без их названий и заметок. Изображения могут содержать спойлеры. Уже скачанные файлы нельзя отозвать.</small>
          {!p2pConnected ? (
            <div className="player-tools-actions">
              <Button variant="primary" size="sm" type="button" disabled={p2pStatus === 'connecting'} onClick={() => void createInvite()}>
                Запустить сетевую игру
              </Button>
            </div>
          ) : null}
          {p2pConnected && (
            <>
              <strong>Ссылка-приглашение</strong>
              <div className="player-tools-invite-link">
                <TextControl readOnly aria-label="Ссылка приглашения" value={displayedInviteLink} />
                <IconButton
                  size="md"
                  type="button"
                  disabled={!displayedInviteLink}
                  aria-label="Скопировать ссылку"
                  title="Скопировать ссылку"
                  onClick={() => void copyInvite()}
                >
                  <Copy size={18} aria-hidden="true" />
                </IconButton>
              </div>
            </>
          )}
        </div>
      )}
      {role === 'player' && (
        <div className="player-tools-edit-grid">
          <TextField
            label="Комната"
            value={syncRoomId}
            onInput={(event) => setPlayerRoomId(event.currentTarget.value)}
          />
        </div>
      )}
      <div className="player-tools-sync__summary">
        <div>
          <span>Статус</span>
          <strong>{displayedP2PStatus}</strong>
        </div>
        {role === 'player' && (
          <div>
            <span>Подключения</span>
            <strong>{p2pPeers.length}</strong>
          </div>
        )}
        <div>
          <span>Обновлено</span>
          <strong>{p2pLastSnapshotAt ? new Date(p2pLastSnapshotAt).toLocaleTimeString() : 'нет'}</strong>
        </div>
      </div>
      {role === 'gm' && (p2pConnected || p2pStatus !== 'disconnected') && <NamedPlayerConnections />}
      <div className="player-tools-actions">
        {role === 'player' && !p2pConnected && (
          <Button variant="primary" type="button" onClick={() => void p2pSessionService.startPlayerRoom({ roomId: playerRoomId })}>
            Подключиться
          </Button>
        )}
        {p2pConnected && (
          <Button type="button" onClick={() => void reconnect()}>
            Переподключиться
          </Button>
        )}
        {role === 'gm' && p2pConnected && (
          <Button type="button" disabled={!canPublishSnapshot} title={!hasConnectedPlayers ? 'Сначала должен подключиться игрок.' : undefined} onClick={() => void p2pSessionService.publishSnapshot({ requirePeers: true })}>
            Обновить игроков
          </Button>
        )}
        {role === 'gm' && p2pConnected && (
          <Button type="button" variant="ghost" onClick={() => void p2pSessionService.stop()}>
            Остановить сетевую игру
          </Button>
        )}
        {role === 'player' && (
          <Button
            type="button"
            disabled={!canDisconnectP2P}
            onClick={() => void p2pSessionService.leavePlayerRoom()}
          >
            Отключиться
          </Button>
        )}
      </div>
    </section>
  );
}

export function SharedToolsDiagnosticsSettingsPanel({ compact = false, role, actorId }: { compact?: boolean; role: TableViewRole; actorId?: string | null }) {
  const liveSession = useStream(p2pSessionService.session$);
  const session = e2eP2PDiagnosticsFixture() ?? liveSession;
  const {
    peerId: p2pPeerId,
    peers: p2pPeers,
    role: p2pRole,
    roomId: p2pActiveRoomId,
  } = session;
  const [diagnosticNow, setDiagnosticNow] = useState(Date.now());
  const stages = orderedConnectionStages(session.connectionDiagnostics ?? []);
  const journal = getTechnicalJournal();
  const attentionStages = stages.filter(stage => ['failed', 'timed-out'].includes(stage.status));
  const technicalReport = JSON.stringify(createSafeDiagnosticReport(session, diagnosticNow, __APP_RELEASE__, navigator.onLine, journal), null, 2);

  const copyTechnicalReport = async () => {
    try {
      await navigator.clipboard.writeText(technicalReport);
      toastService.confirm('Технический отчёт скопирован.');
    } catch {
      toastService.show('Не удалось скопировать технический отчёт.', 'warning');
    }
  };

  useEffect(() => {
    const timer = window.setInterval(() => setDiagnosticNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <section className={`player-tools-settings-panel player-tools-diagnostics ${compact ? 'player-tools-diagnostics--compact' : ''}`}>
      <section className="player-tools-diagnostics__overview" aria-label="Состояние подключения">
        <p role="status">{connectionDiagnosticHint(session)}</p>
        <span>Roomstep синхронизирует открытый стол. Полный мир хранится у мастера.</span>
      </section>
      {attentionStages.length > 0 && (
        <details className="player-tools-scene-framing__advanced" aria-label="Ошибки подключения">
          <summary>{session.connected && session.status === 'connected' ? 'Прошлые неудачные этапы' : 'Неудачные этапы'}: {attentionStages.length}</summary>
          <p className="player-tools-diagnostics__route-note">Это результаты попыток, а не проверка текущей работоспособности. После восстановления старые ошибки могут оставаться в истории.</p>
          <ConnectionStageList stages={attentionStages} now={diagnosticNow} />
        </details>
      )}
      <details className="player-tools-scene-framing__advanced">
        <summary>Этапы подключения: {stages.length}</summary>
        <p className="player-tools-diagnostics__route-note">Последний результат каждого этапа. Успешное завершение не означает, что соединение работает сейчас.</p>
        <section aria-label="Этапы подключения"><ConnectionStageList stages={stages} now={diagnosticNow} /></section>
      </details>
      <details className="player-tools-scene-framing__advanced">
        <summary>Журнал событий: {journal.length}</summary>
        <p className="player-tools-diagnostics__route-note">Запуск, локальное сохранение, импорт, сеть и передача музыки, новые сверху. До 500 записей и 256 КиБ за 24 часа. {technicalJournalSurvivesReload() ? 'Сохраняются при перезагрузке этой вкладки.' : 'Хранилище вкладки недоступно: при перезагрузке записи потеряются.'} Сохранение после закрытия вкладки не гарантируется. Это не резервная копия игры. Без содержимого игры и личных данных. </p>
        <Button size="sm" variant="ghost" disabled={journal.length === 0} onClick={() => { clearTechnicalJournal(); setDiagnosticNow(Date.now()); }}>Очистить журнал</Button>
        <ol className="player-tools-event-journal" aria-label="Технические события">
          {[...journal].reverse().map((event, index) => <li key={`${event.at}:${index}`}>
            <time dateTime={new Date(event.at).toISOString()}>{new Date(event.at).toLocaleTimeString('ru-RU')}</time>
            <div><strong>{technicalJournalOperationLabel(event)}</strong>
              <small>{JOURNAL_EVENT_LABELS[event.phase]}{event.attempt ? ` — попытка ${event.attempt}` : ''}{event.durationMs !== undefined ? ` — ${(event.durationMs / 1000).toFixed(1)} с` : ''}{event.byteSize !== undefined ? ` — ${Math.round(event.byteSize / 1024)} КиБ${event.limitBytes !== undefined ? ` / ${Math.round(event.limitBytes / 1024)} КиБ` : ''}` : ''}{event.httpStatus ? ` — HTTP ${event.httpStatus}` : ''}{event.errorCode ? ` — ${technicalJournalErrorLabel(event.errorCode)}` : ''}</small>
            </div>
          </li>)}
        </ol>
        {journal.length === 0 && <p className="player-tools-diagnostics__route-note">В этой вкладке ещё нет записанных событий.</p>}
      </details>
      <CharacterSyncJournal role={role} actorId={actorId} />
      <details className="player-tools-scene-framing__advanced">
        <summary>Технические данные</summary>
        <div className="player-tools-scene-framing__controls player-tools-technical-report__content">
          <dl className="player-tools-sync__meta">
            <div><dt>Комната</dt><dd aria-label="Активная комната">{p2pActiveRoomId || 'нет'}</dd></div>
            <div><dt>Участники</dt><dd aria-label="Логических подключений">{p2pPeers.length}</dd></div>
            <div><dt>Статус</dt><dd aria-label="Статус">{role === 'gm' && session.connected && p2pPeers.length === 0 ? 'Ожидает игроков' : p2pStatusLabel(session.status)}</dd></div>
            <div><dt>Режим</dt><dd aria-label="Режим">Roomstep</dd></div>
            <div><dt>Роль</dt><dd aria-label="Роль">{p2pRole ?? 'нет'}</dd></div>
            <div><dt>ID подключения</dt><dd aria-label="ID подключения">{p2pPeerId ?? 'нет'}</dd></div>
          </dl>
          <small>Отчёт без имён, кодов комнат и токенов. Его можно отправить для разбора проблемы.</small>
          <details className="player-tools-scene-framing__advanced"><summary>Исходный JSON отчёта</summary><pre className="player-tools-technical-report">{technicalReport}</pre></details>
        </div>
      </details>
      <div className="player-tools-actions">
        <Button size="sm" type="button" iconBefore={<Copy size={15} aria-hidden="true" />} onClick={() => void copyTechnicalReport()}>
          Скопировать отчёт
        </Button>
      </div>

    </section>
  );
}

const JOURNAL_EVENT_LABELS: Record<TechnicalJournalEntry['phase'], string> = {
  pending: 'Поставлено в очередь', running: 'Начато', succeeded: 'Завершено',
  failed: 'Завершено с ошибкой', 'timed-out': 'Истекло время ожидания', cancelled: 'Отменено'
};

function ConnectionStageList({ stages, now }: { stages: ConnectionStageDiagnostic[]; now: number }) {
  return (
    <dl className="player-tools-sync__meta player-tools-connection-stages">
      {stages.map((stage) => (
        <div key={stage.id}>
          <dt>{CONNECTION_STAGE_LABELS[stage.id]}</dt>
          <dd>
            <Badge tone={stage.status === 'failed' || stage.status === 'timed-out' ? 'danger' : stage.status === 'succeeded' ? 'success' : stage.status === 'running' ? 'blue' : 'neutral'}>
              {CONNECTION_STAGE_STATUS_LABELS[stage.status]}
            </Badge>
            {stage.startedAt !== null && ` — ${((stageElapsedMs(stage, now) ?? 0) / 1000).toFixed(1)} с`}
            {stage.status === 'running' && ` из ${Math.round(stage.timeoutMs / 1000)} с`}
            {stage.httpStatus !== undefined && ` — HTTP ${stage.httpStatus}`}
            {connectionStageErrorLabel(stage.errorCode) && <small>{connectionStageErrorLabel(stage.errorCode)}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function e2eP2PDiagnosticsFixture(): P2PSessionState | null {
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || !navigator.webdriver) return null;
  return (window as typeof window & { __DAGGERHEART_E2E_P2P_DIAGNOSTICS__?: P2PSessionState }).__DAGGERHEART_E2E_P2P_DIAGNOSTICS__ ?? null;
}

function initialPlayerRoomId(): string {
  if (typeof window === 'undefined') return '';
  return parsePlayerSessionLocation(window.location.pathname, inferBasePathFromWorkspacePath(window.location.pathname), window.location.hash)?.roomId ?? '';
}
