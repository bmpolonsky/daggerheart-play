/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks';
import { CloudDownload, Download, Ellipsis, FolderOpen, Globe2, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import type { StoredGameSummary, StoredWorldSummary } from '../../core/persistence/gameDocumentStore';
import { useStream } from '../../core/hooks/useStream';
import { formatDateTime } from '../../core/utils/date';
import { readSupabaseSessionConfig } from '../../domain/p2p/supabaseSession';
import { CompareBackup } from './CompareBackup';
import { LegacyDrafts } from './LegacyDrafts';
import type { BackupPreview } from '../../services/BackupComparisonService';
import { backupComparisonService, importExportService, localWorldBackupService, persistenceService, worldBackupService } from '../../services/serviceRegistry';
import { supabaseMasterAuth$ } from '../../services/supabaseClient';
import type { ServerWorldSummary } from '../../services/WorldBackupService';
import { ActionMenu, Badge, Button, ConfirmDialog, EmptyState, IconButton, ListItem, Notice, SectionHeader, Surface, Toolbar } from '../components/common';
import { BackupOptions } from './BackupOptions';
import { RenameDialog } from './RenameDialog';
import styles from './WorldLibraryPanel.module.css';

type PendingDelete =
  | { kind: 'world'; item: StoredWorldSummary }
  | { kind: 'game'; item: StoredGameSummary }
  | { kind: 'server'; item: ServerWorldSummary };

export function WorldLibraryPanel({ onOpen, backups = false }: { onOpen?: () => void; backups?: boolean }) {
  const worlds = useStream(persistenceService.storedWorlds$);
  const auth = useStream(supabaseMasterAuth$);
  const config = readSupabaseSessionConfig();
  const worldImportRef = useRef<HTMLInputElement | null>(null);
  const gameImportRef = useRef<HTMLInputElement | null>(null);
  const [serverWorlds, setServerWorlds] = useState<ServerWorldSummary[] | null>(null);
  const [serverError, setServerError] = useState('');
  const listRequest = useRef(0);
  const [gameImportWorldId, setGameImportWorldId] = useState('');
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [busyId, setBusyId] = useState('');
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [pendingRename, setPendingRename] = useState<StoredWorldSummary | StoredGameSummary | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);

  useEffect(() => { void refreshLocal().catch(error => setMessage({ tone: 'error', text: errorMessage(error) })); }, []);
  useEffect(() => {
    setPreview(null);
    if (backups && auth.status === 'signedIn') void refreshServer();
    return () => { listRequest.current += 1; };
  }, [backups, auth.status, auth.userId]);

  const refreshLocal = async () => {
    await Promise.all([persistenceService.refreshStoredWorlds(), persistenceService.refreshStoredGames()]);
  };
  const refreshServer = async () => {
    if (!worldBackupService) return;
    const request = ++listRequest.current;
    setServerError('');
    setServerWorlds(null);
    try {
      const items = await worldBackupService.list();
      if (request === listRequest.current) setServerWorlds(items);
    } catch (error) {
      if (request === listRequest.current) setServerError(errorMessage(error));
    }
  };
  const run = async (id: string, action: () => Promise<void>) => {
    setBusyId(id);
    setMessage(null);
    try {
      await action();
    } catch (error) {
      setMessage({ tone: 'error', text: errorMessage(error) });
    } finally {
      setBusyId('');
    }
  };
  const createWorld = () => run('new-world', async () => {
    if (!await persistenceService.createStoredWorld()) throw new Error('Не удалось создать мир.');
    await refreshLocal();
    setMessage({ tone: 'success', text: 'Новый мир создан.' });
  });
  const createGame = (world: StoredWorldSummary) => run(`new-game:${world.id}`, async () => {
    if (!world.active && !await persistenceService.switchStoredWorld(world.id)) throw new Error('Не удалось открыть мир.');
    if (!await persistenceService.createStoredGame()) throw new Error('Не удалось создать игру.');
    await refreshLocal();
    setMessage({ tone: 'success', text: 'Новая игра создана.' });
  });
  const openWorld = (world: StoredWorldSummary) => run(world.id, async () => {
    if (!world.active && !await persistenceService.switchStoredWorld(world.id)) throw new Error('Не удалось открыть мир.');
    await refreshLocal();
    setMessage({ tone: 'success', text: 'Мир открыт.' });
    onOpen?.();
  });
  const openGame = (world: StoredWorldSummary, game: StoredGameSummary) => run(game.id, async () => {
    if (!world.active && !await persistenceService.switchStoredWorld(world.id)) throw new Error('Не удалось открыть мир.');
    if (!await persistenceService.switchStoredGame(game.id)) throw new Error('Не удалось открыть игру.');
    await refreshLocal();
    setMessage({ tone: 'success', text: 'Игра открыта.' });
    onOpen?.();
  });
  const rename = async (target: StoredWorldSummary | StoredGameSummary, name: string) => {
    await run(`rename:${target.id}`, async () => {
      if ('worldId' in target) {
        if (!await persistenceService.renameStoredGame(target, name)) throw new Error('Не удалось переименовать игру.');
      } else if (!await persistenceService.renameStoredWorld(target.id, name)) {
        throw new Error('Не удалось переименовать мир.');
      }
      await refreshLocal();
      setPendingRename(null);
    });
  };
  const download = (world: StoredWorldSummary) => run('download', async () => {
    await importExportService.downloadWorldArchive(world.id);
    setMessage({ tone: 'success', text: 'Архив готов к скачиванию.' });
  });
  const saveToServer = (world: StoredWorldSummary) => run(`backup:${world.id}`, async () => {
    if (!worldBackupService) throw new Error('Серверные копии недоступны.');
    if (serverWorlds?.some(item => item.id === world.id)) {
      const file = await worldBackupService.download(world.id);
      setPreview(await backupComparisonService.preview({ file, expectedId: world.id, source: 'Облако', replace: world, account: auth.userId }));
      return;
    }
    await worldBackupService.save(world);
    setMessage({ tone: 'success', text: `Мир «${world.name}» сохранён на сервере.` });
    await refreshServer();
  });
  const restoreVersion = (id: string, name: string) => run('restore-version', async () => {
    const file = await localWorldBackupService.readVersion(id, name);
    setPreview(await backupComparisonService.preview({ file, source: 'Папка', expectedId: id }));
  });
  const restoreFromServer = (world: ServerWorldSummary) => run(`restore:${world.id}`, async () => {
    if (!worldBackupService) throw new Error('Серверные копии недоступны.');
    const file = await worldBackupService.download(world.id);
    setPreview(await backupComparisonService.preview({ file, source: 'Облако', expectedId: world.id, account: auth.userId }));
  });
  const applyPreview = (current: BackupPreview) => run('apply-preview', async () => {
    if (current.source === 'Облако' && current.account !== auth.userId) throw new Error('Аккаунт изменился.');
    if (current.replace) {
      if (!worldBackupService || !current.exact) throw new Error('Сначала выберите исходный мир.');
      if (!current.account) throw new Error('Войдите в аккаунт мастера.');
      const file = await importExportService.exportWorldBundle(current.replace.id);
      const prepared = await backupComparisonService.preview({ file, source: 'Файл', expectedId: current.replace.id });
      if (!prepared.comparison.same || prepared.comparison.backup.fingerprint !== current.comparison.local?.fingerprint) {
        throw new Error('Мир изменился после сравнения. Сравните версии ещё раз.');
      }
      await worldBackupService.replaceChecked(current.replace, current.file, file, current.account);
      setMessage({ tone: 'success', text: 'Облачная копия обновлена.' });
      await refreshServer();
    } else {
      await backupComparisonService.restore(current);
      await refreshLocal();
      setMessage({ tone: 'success', text: current.source === 'Файл' && current.file instanceof File
        ? 'Мир импортирован: ' + current.file.name : 'Копия восстановлена как отдельный мир.' });
    }
    setPreview(null);
  });
  const importFile = async (event: Event, kind: 'world' | 'game') => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    await run(`import-${kind}`, async () => {
      if (kind === 'world' && backups) {
        setPreview(await backupComparisonService.preview({ file, source: 'Файл' }));
        return;
      }
      if (kind === 'game') {
        const world = worlds.find((item) => item.id === gameImportWorldId);
        if (!world) throw new Error('Мир для импорта не найден.');
        if (!world.active && !await persistenceService.switchStoredWorld(world.id)) throw new Error('Не удалось открыть мир.');
      }
      const result = await importExportService.importFile(file, kind === 'game'
        ? { asNewGame: true, regenerateGameId: true, expectedKind: 'game' }
        : { expectedKind: 'world', gameAsNewWorld: true });
      if (!result.ok) throw new Error(result.message);
      await refreshLocal();
      setMessage({ tone: 'success', text: kind === 'game' ? `Игра импортирована: ${file.name}` : `Мир импортирован: ${file.name}` });
    });
    input.value = '';
    setGameImportWorldId('');
  };
  const removePending = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    await run(`delete:${target.item.id}`, async () => {
      if (target.kind === 'server') {
        if (!worldBackupService) throw new Error('Серверные копии недоступны.');
        await worldBackupService.remove(target.item.id);
        await refreshServer();
        setMessage({ tone: 'success', text: 'Серверная копия удалена.' });
      } else if (target.kind === 'world') {
        if (!await persistenceService.removeStoredWorld(target.item.id)) throw new Error('Не удалось удалить мир.');
        await refreshLocal();
        setMessage({ tone: 'success', text: 'Мир удалён.' });
      } else {
        if (!await persistenceService.removeStoredGame(target.item.id)) throw new Error('Не удалось удалить игру.');
        await refreshLocal();
        setMessage({ tone: 'success', text: 'Игра удалена.' });
      }
    });
  };
  const serverEnabled = auth.status === 'signedIn' && Boolean(worldBackupService);

  return (
    <section className={styles.root} aria-label={backups ? 'Резервные копии' : 'Миры'}>
      {!backups && (
        <section className={styles.section} aria-labelledby="local-worlds-title">
          <SectionHeader
            title={<span id="local-worlds-title">Миры на устройстве</span>}
            subtitle="Игры одного мира используют общие материалы и файлы"
            actions={(
              <Toolbar className={styles.actions} aria-label="Действия с мирами">
                <Button size="sm" disabled={busyId === 'new-world'} iconBefore={<Plus size={15} aria-hidden="true" />} onClick={() => void createWorld()}>Новый мир</Button>
                <Button size="sm" disabled={busyId === 'import-world'} iconBefore={<Upload size={15} aria-hidden="true" />} onClick={() => worldImportRef.current?.click()}>Импорт</Button>
              </Toolbar>
            )}
          />
          <div className={styles.worlds}>
            {worlds.map((world) => (
              <Surface className={styles.world} key={world.id} tone="subtle" padding="sm">
                <ListItem
                  density="compact"
                  lines={2}
                  tone={world.active ? 'featured' : 'default'}
                  title={<span className={`${styles.title} ${styles.worldTitle}`}>{world.name || 'Без названия'}{world.active && <Badge size="xs" tone="gold">Текущий</Badge>}</span>}
                  subtitle={`Игр: ${world.gameCount}${world.updatedAt ? `, обновлено: ${formatDateTime(world.updatedAt)}` : ''}`}
                  leftAccessory={<Globe2 size={17} aria-hidden="true" />}
                  rightAccessory={(
                    <Toolbar className={styles.rowActions}>
                      {!world.active && <Button size="xs" disabled={busyId === world.id} onClick={() => void openWorld(world)}>Открыть</Button>}
                      <ActionMenu
                        ariaLabel={`Действия с миром ${world.name || 'Без названия'}`}
                        items={[
                          { id: 'new-game', label: 'Новая игра', icon: <Plus size={14} />, onSelect: () => void createGame(world) },
                          { id: 'import-game', label: 'Импорт игры', icon: <Upload size={14} />, onSelect: () => { setGameImportWorldId(world.id); gameImportRef.current?.click(); } },
                          { id: 'rename', label: 'Переименовать', icon: <Pencil size={14} />, onSelect: () => { setMessage(null); setPendingRename(world); } },
                          { id: 'export', label: 'Экспортировать', icon: <Download size={14} />, onSelect: () => void download(world) },
                          { id: 'delete', label: 'Удалить с устройства', icon: <Trash2 size={14} />, onSelect: () => setPendingDelete({ kind: 'world', item: world }) }
                        ]}
                        renderTrigger={(props) => <IconButton {...props} variant="ghost" size="sm" title="Ещё" aria-label={`Действия с миром ${world.name || 'Без названия'}`}><Ellipsis size={15} aria-hidden="true" /></IconButton>}
                      />
                    </Toolbar>
                  )}
                />
                <div className={styles.games} aria-label={`Игры мира ${world.name || 'Без названия'}`}>
                  {world.games.map((game) => (
                    <ListItem
                      className={styles.game}
                      density="compact"
                      key={game.id}
                      tone={game.active ? 'featured' : 'default'}
                      title={<span className={`${styles.title} ${styles.gameTitle}`}>{game.name || 'Без названия'}{game.active && <Badge size="xs" tone="gold">Текущая</Badge>}</span>}
                      subtitle={game.updatedAt ? formatDateTime(game.updatedAt) : 'Без сохранения'}
                      leftAccessory={<FolderOpen size={15} aria-hidden="true" />}
                      rightAccessory={(
                        <Toolbar className={styles.rowActions}>
                          {!game.active && <Button size="xs" disabled={busyId === game.id} onClick={() => void openGame(world, game)}>Открыть</Button>}
                          <ActionMenu
                            ariaLabel={`Действия с игрой ${game.name || 'Без названия'}`}
                            items={[
                              { id: 'rename', label: 'Переименовать', icon: <Pencil size={14} />, onSelect: () => { setMessage(null); setPendingRename(game); } },
                              ...(world.active ? [{ id: 'delete', label: 'Удалить', icon: <Trash2 size={14} />, onSelect: () => setPendingDelete({ kind: 'game', item: game }) }] : [])
                            ]}
                            renderTrigger={(props) => <IconButton {...props} variant="ghost" size="sm" title="Ещё" aria-label={`Действия с игрой ${game.name || 'Без названия'}`}><Ellipsis size={15} aria-hidden="true" /></IconButton>}
                          />
                        </Toolbar>
                      )}
                    />
                  ))}
                </div>
              </Surface>
            ))}
            {worlds.length === 0 && <EmptyState className={styles.empty} size="sm" title="Миров пока нет" body="Создайте новый мир или импортируйте архив." />}
          </div>
        </section>
      )}
      {backups && <LegacyDrafts />}
      {backups && (
        <BackupOptions worlds={worlds} config={config} signedIn={serverEnabled} busyId={busyId}
          onRestoreVersion={restoreVersion} onDownload={download} onImport={() => worldImportRef.current?.click()} onSave={saveToServer}>
          {serverEnabled && (
            <section className={styles.section} aria-labelledby="server-worlds-title">
              <SectionHeader title={<span id="server-worlds-title">Копии в облаке</span>} />
              <div className={styles.serverWorlds}>
                {serverError && <Notice tone="error" role="alert">{serverError} <Button size="xs" onClick={() => void refreshServer()}>Повторить</Button></Notice>}
                {!serverError && !serverWorlds && <Notice role="status">Загружаем копии…</Notice>}
                {serverWorlds?.map((world) => (
                  <ListItem
                    density="compact"
                    lines={2}
                    key={world.id}
                    title={world.name}
                    subtitle={`Игр: ${world.gameCount}${world.updatedAt ? `, обновлено: ${formatDateTime(world.updatedAt)}` : ''}${world.byteSize ? `, размер: ${formatBytes(world.byteSize)}` : ''}`}
                    leftAccessory={<CloudDownload size={17} aria-hidden="true" />}
                    rightAccessory={(
                      <Toolbar className={styles.rowActions}>
                        <Button size="xs" disabled={!!busyId} iconBefore={<CloudDownload size={14} aria-hidden="true" />} onClick={() => void restoreFromServer(world)}>Сравнить</Button>
                        <ActionMenu
                          ariaLabel={`Действия с серверной копией ${world.name}`}
                          items={[{ id: 'delete', label: 'Удалить с сервера', icon: <Trash2 size={14} />, onSelect: () => setPendingDelete({ kind: 'server', item: world }) }]}
                          renderTrigger={(props) => <IconButton {...props} variant="ghost" size="sm" title="Ещё" aria-label={`Действия с серверной копией ${world.name}`}><Ellipsis size={15} aria-hidden="true" /></IconButton>}
                        />
                      </Toolbar>
                    )}
                  />
                ))}
                {serverWorlds?.length === 0 && <EmptyState className={styles.empty} size="sm" title="Копий пока нет" body="Сохраните локальный мир на сервере." />}
              </div>
            </section>
          )}
        </BackupOptions>
      )}

      <input ref={worldImportRef} hidden type="file" accept={backups ? '.dhworld' : 'application/json,application/zip,.json,.zip,.dhworld,.dhgame'} onChange={(event) => void importFile(event, 'world')} />
      <input ref={gameImportRef} hidden type="file" accept="application/json,application/zip,.json,.zip,.dhgame" onChange={(event) => void importFile(event, 'game')} />
      {preview && <CompareBackup preview={preview} busy={!!busyId} cancel={() => { setPreview(null); setMessage(null); }}
        error={message?.tone === 'error' ? message.text : undefined}
        select={id => void run('compare', async () => setPreview(await backupComparisonService.preview(preview, id)))}
        apply={() => void applyPreview(preview)} />}
      {!preview && message && <Notice role="status" tone={message.tone}>{message.text}</Notice>}
      {pendingRename && (
        <RenameDialog
          key={pendingRename.id}
          kind={'worldId' in pendingRename ? 'game' : 'world'}
          name={pendingRename.name}
          busy={busyId === `rename:${pendingRename.id}`}
          error={message?.tone === 'error' ? message.text : undefined}
          onCancel={() => setPendingRename(null)}
          onRename={(name) => void rename(pendingRename, name)}
        />
      )}
      {pendingDelete && (
        <ConfirmDialog
          title={`Удалить ${pendingDelete.kind === 'game' ? 'игру' : pendingDelete.kind === 'server' ? 'серверную копию' : 'мир'} «${pendingDelete.item.name || 'Без названия'}»?`}
          body={pendingDelete.kind === 'server'
            ? 'Локальный мир останется на устройстве.'
            : pendingDelete.kind === 'world'
              ? 'Игры этого мира будут удалены. Файлы, нужные другим мирам и героям, сохранятся.'
              : 'Игра будет удалена с этого устройства.'}
          confirmLabel="Удалить"
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void removePending()}
        />
      )}
    </section>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 ** 2) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / 1024 ** 2).toFixed(1)} МБ`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Операция не выполнена.';
}
