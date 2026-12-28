import { listen, status } from './bard-helpers';
import { silentFile } from './silent-file';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import type { P2PSessionState } from '../../src/services/P2PSessionService';
import { createSheetCard } from '../../src/domain/rules/factories';
import { createIsolatedDeterministicP2PRelay, installDeterministicP2PTransport, openGmGame, openPlayerGame, openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { expectInsideBounds, expectInsideViewport, expectNoOverlap, expectTopLayerAtPoint, rect } from './layout-helpers';
import { openGameLibrary } from './tools-helpers';

async function openSharedSettings(page: Page, role: 'gm' | 'player', section: 'Игра' | 'Подключение' | 'Диагностика' | 'Миры'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  if (role === 'gm') {
    await openGmGame(page);
  } else {
    await openPlayerGame(page);
  }
  await openCurrentSettings(page, section);
}

async function openCurrentSettings(page: Page, section: 'Игра' | 'Подключение' | 'Диагностика' | 'Миры' = 'Подключение'): Promise<void> {
  const modal = page.getByRole('dialog', { name: 'Библиотека игры' });
  if (!(await modal.isVisible())) {
    await openGameLibrary(page);
  }
  await expect(modal).toBeVisible();
  await modal.getByRole('button', { name: 'Настройки' }).click();
  const sectionButton = modal.getByLabel('Разделы настроек').getByRole('button', { name: section });
  await sectionButton.click();
  await expect(sectionButton).toHaveAttribute('aria-pressed', 'true');
  await expect(modal.getByLabel('Содержимое библиотеки')).toBeVisible();
}

function sessionMeta(page: Page, label: string) {
  return page.locator(`dd[aria-label="${label}"]`);
}

async function createLobbyInvite(page: Page): Promise<string> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Мастер', exact: true }).click();
  const gmLobby = page.getByLabel('Рабочее пространство мастера');
  await gmLobby.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(gmLobby.getByLabel('Имя игрока')).toHaveValue('Игрок 1');
  await gmLobby.getByRole('button', { name: 'Открыть игру' }).click();
  await expect(page.getByRole('button', { name: 'Справочник', exact: true })).toBeVisible();
  await openCurrentSettings(page, 'Подключение');
  const settings = page.getByRole('dialog', { name: 'Библиотека игры' });
  await settings.getByRole('button', { name: 'Запустить сетевую игру' }).click();
  const invite = settings.getByRole('textbox', { name: /^Ссылка приглашения/ });
  await expect(invite).toHaveValue(/\/join\/[A-Z0-9]{6}$/);
  const roomId = (await invite.inputValue()).split('/').pop() ?? '';
  expect(roomId).not.toBe('');
  await expect(invite).toHaveValue(new RegExp(`/#/join/${roomId}$`));
  return invite.inputValue();
}

async function newSharedPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  return context.newPage();
}

const diagnosticStrategies = ['supabase', 'nostr', 'torrent'] as const;

function connectedDiagnosticsFixture(peerIds: string[]): P2PSessionState {
  const activeStrategies = diagnosticStrategies;
  return {
    connected: true,
    status: 'connected',
    role: 'gm',
    roomId: 'E2ETEST',
    peerId: 'peer-local-gm',
    peers: peerIds,
    lastSnapshotAt: '2026-07-14T10:00:00.000Z',
    latestRollAnimationId: null,
    lastRequestAt: null,
    message: 'Подключено.',
    routes: diagnosticStrategies.map((strategy) => ({
      strategy,
      status: 'ready',
      activePeers: peerIds,
      lastSeenAt: Date.parse('2026-07-14T10:00:00.000Z'),
      rttMs: 20
    })),
    routePeers: peerIds.map((peerId, peerIndex) => {
      const activeStrategy = activeStrategies[peerIndex % activeStrategies.length];
      return {
        peerId,
        activeStrategy,
        routes: diagnosticStrategies.map((strategy, strategyIndex) => ({
          strategy,
          status: strategy === activeStrategy ? 'active' as const : peerIndex === 1 && strategyIndex === 0 ? 'lost' as const : 'available' as const,
          physicalPeerId: `${peerId}-${strategy}-physical-route`,
          lastSeenAt: Date.parse('2026-07-14T10:00:00.000Z') - strategyIndex * 1000,
          rttMs: 18 + peerIndex * 10 + strategyIndex
        }))
      };
    })
  };
}

async function seedConnectedDiagnostics(page: Page, peerIds: string[]): Promise<void> {
  await page.addInitScript((fixture) => {
    (window as typeof window & { __DAGGERHEART_E2E_P2P_DIAGNOSTICS__?: P2PSessionState }).__DAGGERHEART_E2E_P2P_DIAGNOSTICS__ = fixture;
  }, connectedDiagnosticsFixture(peerIds));
}

async function openGameDiagnostics(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /Сетевая игра:/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Сетевая игра' });
  await dialog.getByRole('button', { name: 'Диагностика', exact: true }).click();
  return dialog;
}

test.describe('P2P session workflow', () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 320, height: 568 }]) {
    test(`repeated invite copies share one floating confirmation at ${viewport.width}px`, async ({ page }, info) => {
      await page.setViewportSize(viewport);
      const start = Date.now();
      await page.clock.install({ time: start });
      const copies: string[] = [];
      await page.exposeFunction('recordCopy', (text: string) => { copies.push(text); });
      await openGmGame(page);
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          writeText: (window as typeof window & { recordCopy: (text: string) => Promise<void> }).recordCopy
        } });
      });
      if (viewport.width < 600) await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Чат' }).click();
      await page.getByRole('button', { name: /Сетевая игра:/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Сетевая игра' });
      await dialog.getByRole('button', { name: 'Запустить сетевую игру' }).click();
      const invite = await dialog.getByRole('textbox', { name: 'Ссылка приглашения' }).inputValue();
      const copy = dialog.getByRole('button', { name: 'Скопировать ссылку' });
      const diagnostics = dialog.getByRole('button', { name: 'Диагностика', exact: true });
      const toast = dialog.getByRole('status').filter({ hasText: 'Ссылка скопирована.' });
      await page.evaluate(() => document.fonts.ready);
      // Freeze after setup so screenshots and layout checks cannot consume the toast's lifetime.
      await page.clock.pauseAt(start + 60_000);
      await copy.focus();
      const geometry = () => Promise.all([rect(dialog.locator('.p2p-health-dialog')), rect(copy), rect(diagnostics)]);
      const before = await geometry();
      await page.keyboard.press('Enter');
      await expect(toast).toBeVisible();
      await expect(copy).toBeFocused();
      await expect(toast).toHaveCSS('pointer-events', 'none');
      await expect(dialog.locator('[aria-live="polite"][aria-atomic="true"]')).toContainText('Ссылка скопирована.');
      expect(await geometry()).toEqual(before);
      await page.clock.fastForward(2000);
      for (let i = 0; i < 4; i++) await copy.click();
      await expect.poll(() => copies).toEqual(Array(5).fill(invite));
      await page.screenshot({ path: info.outputPath('invite-copied.png') });
      await expect(page.locator('.dh-toast')).toHaveCount(1);
      await expectInsideViewport(page, toast);
      await expectNoOverlap(toast, diagnostics);
      expect(await geometry()).toEqual(before);
      await page.clock.fastForward(2999);
      await expect(toast).toBeVisible();
      await page.clock.fastForward(1);
      await expect(page.locator('.dh-toast')).toHaveCount(0);
      expect(await geometry()).toEqual(before);

      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
      await copy.click();
      await expect(dialog.locator('[data-dh-toast-host]')).toContainText('Скопируйте ссылку вручную.');
      await expect(toast).toHaveCount(0);
    });

    for (const scenario of ['auth-stalled', 'cloud-ready', 'p2p-fallback', 'optional-direct-failed'] as const) {
      test(`connection stage report ${scenario} at ${viewport.width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize(viewport);
        const fixture = connectedDiagnosticsFixture([]);
        fixture.roomId = 'PRIVATE-ROOM-SENTINEL';
        fixture.peerId = 'PRIVATE-PEER-SENTINEL';
        fixture.message = 'PRIVATE-MESSAGE-SENTINEL';
        fixture.transportMode = scenario === 'p2p-fallback' ? 'p2p' : 'hybrid';
        fixture.connected = scenario !== 'auth-stalled';
        fixture.status = scenario === 'auth-stalled' ? 'connecting' : 'connected';
        fixture.connectionDiagnostics = [{
          id: scenario === 'auth-stalled' ? 'auth-session' : scenario === 'p2p-fallback' ? 'room-join' : 'state',
          status: scenario === 'auth-stalled' ? 'running' : scenario === 'p2p-fallback' ? 'failed' : 'succeeded',
          startedAt: 0, finishedAt: scenario === 'auth-stalled' ? null : 1200, timeoutMs: 15_000,
          ...(scenario === 'p2p-fallback' ? { errorCode: 'room_not_found' as const, httpStatus: 404 } : {})
        }];
        if (scenario === 'optional-direct-failed') fixture.connectionDiagnostics.push({
          id: 'p2p-supabase', status: 'timed-out', startedAt: 0, finishedAt: 15_000,
          timeoutMs: 15_000, errorCode: 'timeout'
        });
        await page.addInitScript((state) => {
          const now = Date.now();
          state.connectionDiagnostics?.forEach(stage => {
            stage.startedAt = now - 1500;
            if (stage.finishedAt !== null) stage.finishedAt = stage.startedAt + stage.finishedAt;
          });
          const scope = window as typeof window & {
            __DAGGERHEART_E2E_P2P_DIAGNOSTICS__?: typeof state;
            __copiedDiagnosticReport?: string;
          };
          scope.__DAGGERHEART_E2E_P2P_DIAGNOSTICS__ = state;
          Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
            writeText: async (text: string) => { scope.__copiedDiagnosticReport = text; }
          } });
        }, fixture);
        await openGmGame(page);
        if (viewport.width < 600) await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Чат' }).click();
        const dialog = await openGameDiagnostics(page);
        const stages = dialog.getByLabel('Этапы подключения');
        await expect(stages).not.toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Скопировать отчёт', exact: true })).toBeVisible();
        await expect(dialog.getByText('Где находится подключение', { exact: true })).toHaveCount(0);
        await dialog.locator('.player-tools-diagnostics').screenshot({ path: testInfo.outputPath('diagnostic-overview.png') });
        if (scenario === 'optional-direct-failed' || scenario === 'p2p-fallback') {
          await expect(dialog.getByLabel('Ошибки подключения')).toBeVisible();
        }
        const disclosure = dialog.locator('summary').filter({ hasText: /^Этапы подключения:/ });
        await disclosure.focus();
        await page.keyboard.press('Enter');
        await expect(stages).toBeVisible();
        await expectInsideViewport(page, dialog.locator('.p2p-health-dialog'));
        const hint = dialog.getByLabel('Состояние подключения').getByRole('status');
        if (scenario === 'auth-stalled') {
          await expect(hint).toContainText('Сейчас: Проверка входа в Supabase');
          const row = stages.locator('dd').first();
          await expect(row).toContainText('из 15 с');
          const initial = await row.innerText();
          await expect.poll(() => row.innerText()).not.toBe(initial);
          await page.evaluate(() => {
            const state = (window as any).__DAGGERHEART_E2E_P2P_DIAGNOSTICS__;
            const stage = state.connectionDiagnostics[0];
            stage.status = 'timed-out'; stage.errorCode = 'timeout';
            stage.finishedAt = stage.startedAt + 15000;
          });
          await expect(hint).toContainText('Supabase не ответил вовремя');
          await expect(hint).toContainText('Это не доказывает блокировку');
          await expect(row).toContainText('15.0 с');
        } else if (scenario === 'p2p-fallback') {
          await expect(hint).toContainText('подключение продолжено по P2P');
          await expect(stages).toContainText('HTTP 404');
        } else {
          await expect(hint).toContainText('Облачное подключение готово');
          await expect(hint).toContainText('Мастер ожидает игроков');
          if (scenario === 'optional-direct-failed') await expect(stages).toContainText('время ожидания истекло');
        }
        await dialog.locator('summary').filter({ hasText: /^Технические данные$/ }).click();
        await dialog.locator('summary').filter({ hasText: /^Исходный JSON отчёта$/ }).click();
        const report = dialog.locator('.player-tools-technical-report');
        const text = await report.innerText();
        expect(text).not.toContain('PRIVATE-');
        const parsed = JSON.parse(text);
        expect(parsed.schemaVersion).toBe(2);
        expect(parsed.session.peers).toBe(0);
        expect(parsed.session.transportMode).toBe(fixture.transportMode);
        expect(parsed.session.connectionDiagnostics).toHaveLength(fixture.connectionDiagnostics.length);
        expect(Array.isArray(parsed.journal)).toBe(true);
        await dialog.getByRole('button', { name: 'Скопировать отчёт', exact: true }).click();
        await expect(dialog.getByRole('status').filter({ hasText: 'Технический отчёт скопирован.' })).toBeVisible();
        const copied = await page.evaluate(() => (window as any).__copiedDiagnosticReport);
        expect(copied).not.toContain('PRIVATE-');
        expect(JSON.parse(copied).session).toEqual(parsed.session);
        for (const row of await stages.locator('dd').all()) {
          await expect(row).toHaveCSS('white-space', 'normal');
          expect(await row.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
          for (const badge of await row.locator('.dh-badge').all()) {
            expect(await badge.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
          }
        }
        await stages.scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath('diagnostic-state.png') });
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
      });
    }
  }

  test('mobile diagnostics live in Chronicle and portal above every active VTT layer', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await openGmGame(page);

    const root = page.locator('.player-view--gm');
    const layerTabs = page.getByLabel('Слой интерфейса');
    const chronicleTab = layerTabs.getByRole('button', { name: /Чат\. Соединение:/ });
    const chronicle = page.getByLabel('Чат игры');
    await expect(chronicleTab.locator('.player-connection-status-dot')).toBeVisible();
    await chronicleTab.click();
    await expect(root).toHaveClass(/player-view--mobile-feed/);
    await expect(chronicle).toBeVisible();
    await page.getByLabel('Сообщение в чат').fill('Заполненный чат для проверки заголовка');
    await page.getByRole('button', { name: 'Отправить сообщение' }).click();
    await chronicle.getByRole('button', { name: 'Ещё', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Заметки' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Настройки' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Очистить чат' })).toBeVisible();

    const chronicleHeader = chronicle.locator('.player-chronicle-header');
    const networkTrigger = chronicleHeader.getByRole('button', { name: /Сетевая игра:/ });
    await expect(networkTrigger).toBeVisible();
    await expect(networkTrigger).toHaveCSS('position', 'static');
    await expectInsideBounds(chronicleHeader, networkTrigger);
    await expect(page.locator('.p2p-health-indicator')).toHaveCount(1);
    await expect(chronicleHeader.locator('.p2p-health-indicator')).toHaveCount(1);

    await networkTrigger.click();
    const dialog = page.getByRole('dialog', { name: 'Сетевая игра' });
    await dialog.getByRole('button', { name: 'Диагностика', exact: true }).click();
    const panel = dialog.locator('.p2p-health-dialog');
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((element) => element.parentElement === document.body)).toBe(true);

    const panelBox = await rect(panel);
    await expectInsideViewport(page, panel);
    await expect(panel).toHaveCSS('overflow-y', 'auto');
    const tabsBox = await rect(layerTabs);
    const chronicleBox = await rect(chronicle);
    await expectTopLayerAtPoint(page, dialog, panelBox.x + panelBox.width / 2, panelBox.y + panelBox.height / 2);
    await expectTopLayerAtPoint(page, dialog, tabsBox.x + tabsBox.width / 2, tabsBox.y + tabsBox.height / 2);
    await expectTopLayerAtPoint(page, dialog, chronicleBox.x + 8, chronicleBox.y + chronicleBox.height / 2);

    const close = dialog.getByRole('button', { name: 'Закрыть' });
    await close.focus();
    await page.keyboard.press('Shift+Tab');
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(networkTrigger).toBeFocused();

    await networkTrigger.click();
    const backdropDialog = page.getByRole('dialog', { name: 'Сетевая игра' });
    await backdropDialog.click({ position: { x: 2, y: 2 } });
    await expect(backdropDialog).toHaveCount(0);
    await expect(networkTrigger).toBeFocused();

    await networkTrigger.click();
    const closeDialog = page.getByRole('dialog', { name: 'Сетевая игра' });
    await closeDialog.getByRole('button', { name: 'Закрыть' }).click();
    await expect(closeDialog).toHaveCount(0);
    await expect(networkTrigger).toBeFocused();
    await layerTabs.getByRole('button', { name: 'Сцена' }).click();
    await expect(root).toHaveClass(/player-view--mobile-scene/);
    await expect(page.getByRole('button', { name: /Сетевая игра:/ })).toHaveCount(0);
    await expect(chronicleTab.locator('.player-connection-status-dot')).toBeVisible();
    await layerTabs.getByRole('button', { name: 'Лист' }).click();
    await expect(root).toHaveClass(/player-view--mobile-sheet/);
    await expect(page.getByRole('button', { name: /Сетевая игра:/ })).toHaveCount(0);
    await expect(chronicleTab.locator('.player-connection-status-dot')).toBeVisible();
  });

  test('Roomstep diagnostics show the player count and no direct routes', async ({ page }) => {
    await seedConnectedDiagnostics(page, ['peer-alpha', 'peer-beta']);
    await openGmGame(page);
    const dialog = await openGameDiagnostics(page);
    await expect(dialog.getByLabel('Состояние подключения')).toContainText('Roomstep');
    await dialog.getByText('Технические данные', { exact: true }).click();
    await expect(dialog.getByLabel('Логических подключений')).toHaveText('2');
    await expect(dialog.getByLabel('Режим', { exact: true })).toHaveText('Roomstep');
    await expect(dialog.locator('.player-tools-peer-card')).toHaveCount(0);
  });

  test('connected diagnostics stay usable at 320x568 with scroll and expanded details', async ({ page }) => {
    await seedConnectedDiagnostics(page, ['peer-alpha', 'peer-beta', 'peer-gamma', 'peer-delta']);
    await page.setViewportSize({ width: 320, height: 568 });
    await openGmGame(page);
    await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Чат' }).click();
    const dialog = await openGameDiagnostics(page);
    const panel = dialog.locator('.p2p-health-dialog');
    await expectInsideViewport(page, panel);
    await dialog.getByText('Технические данные', { exact: true }).click();
    const count = dialog.getByLabel('Логических подключений');
    await count.scrollIntoViewIfNeeded();
    await expect(count).toHaveText('4');
    await expectInsideViewport(page, count);
    await expectInsideViewport(page, dialog.getByRole('button', { name: 'Закрыть' }));
  });

  test('connection health opens a compact peer-centric diagnostic', async ({ page }) => {
    await seedConnectedDiagnostics(page, []);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openGmGame(page);

    const dialog = await openGameDiagnostics(page);
    const panel = dialog.locator('.p2p-health-dialog');

    await expect(dialog).toBeVisible();
    expect((await rect(panel)).width).toBeLessThanOrEqual(760);
    await expect(dialog.locator('table')).toHaveCount(0);
    await dialog.getByText('Технические данные', { exact: true }).click();
    await expect(dialog.getByLabel('Режим', { exact: true })).toHaveText('Roomstep');
    await expect(dialog.getByLabel('Логических подключений')).toHaveText('0');
    await expect(panel).toHaveCSS('overflow-y', 'auto');
  });

  test('settings keep file import/export without manual JSON fallback', async ({ browser }) => {
    test.setTimeout(90_000);
    const gm = await newSharedPage(browser);

    await openSharedSettings(gm, 'gm', 'Миры');
    const gmModal = gm.getByRole('dialog', { name: 'Библиотека игры' });
    await gmModal.getByRole('button', { name: 'Новый мир' }).click();
    await expect(gmModal.getByRole('button', { name: /Действия с миром/ })).toBeVisible();
    await expect(gmModal.getByRole('button', { name: 'Импорт' })).toBeVisible();
    await expect(gm.getByText('Ручной JSON-архив')).toHaveCount(0);
    await gm.context().close();

    const player = await newSharedPage(browser);
    await openSharedSettings(player, 'player', 'Подключение');
    await expect(player.getByText('Ручной JSON-архив')).toHaveCount(0);
    await player.context().close();
  });

  test('GM opens the room explicitly while an invited player reconnects automatically', async ({ browser }) => {
    const gm = await newSharedPage(browser);
    await installDeterministicP2PTransport(gm);
    await gm.goto('/#/game');
    await expect(gm.getByRole('button', { name: /Сетевая игра: Не подключено/ })).toBeVisible();
    await gm.getByRole('button', { name: /Сетевая игра:/ }).click();
    const networkDialog = gm.getByRole('dialog', { name: 'Сетевая игра' });
    await networkDialog.getByRole('button', { name: 'Запустить сетевую игру' }).click();
    const invite = networkDialog.getByRole('textbox', { name: 'Ссылка приглашения' });
    await expect(invite).toBeVisible();
    await expect(invite).toHaveValue(/\/join\/[A-Z0-9]{6}$/);
    const roomId = (await invite.inputValue()).split('/').at(-1)!;
    await networkDialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
    await openCurrentSettings(gm, 'Диагностика');
    await expect(sessionMeta(gm, 'Роль')).toHaveText('gm');
    await expect(sessionMeta(gm, 'Статус')).toHaveText('Ожидает игроков');
    await expect(sessionMeta(gm, 'ID подключения')).toHaveText('local-gm');
    await expect.poll(() => gm.evaluate(() => window.sessionStorage.getItem('e2e-p2p-connected-room'))).toBe(roomId);
    await gm.context().close();

    const player = await newSharedPage(browser);
    await openPlayerGame(player, roomId);
    await openCurrentSettings(player, 'Диагностика');
    await expect(sessionMeta(player, 'Роль')).toHaveText('player');
    await expect(sessionMeta(player, 'ID подключения')).not.toHaveText('нет');
    await expect.poll(() => player.evaluate(() => window.sessionStorage.getItem('e2e-p2p-connected-room'))).toBe(roomId);
    await player.context().close();
  });

  test('entering the GM game does not announce routine invite creation', async ({ page }) => {
    await installDeterministicP2PTransport(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Открыть игру' }).click();
    await expect(page.locator('[data-vtt-root]')).toBeVisible();
    await expect(page.getByText('Готовим ссылку...')).toHaveCount(0);
    await expect(page.getByText('Ссылка готова. Игрок подключится автоматически.')).toHaveCount(0);
  });

  test('isolated players animate a public GM roll despite ±5 minute clock skew without replaying it after reload', async ({ browser }) => {
    test.setTimeout(90_000);
    const relay = await createIsolatedDeterministicP2PRelay(browser, ['e2e-gm-dice', 'e2e-player-dice-ahead', 'e2e-player-dice-behind']);
    const [gm, playerAhead, playerBehind] = relay.clients.map((client) => client.page);
    const roomId = `DICE${Date.now().toString().slice(-6)}`;
    try {
      await playerAhead.addInitScript(() => {
        const actualNow = Date.now.bind(Date);
        Date.now = () => actualNow() + 5 * 60_000;
      });
      await playerBehind.addInitScript(() => {
        const actualNow = Date.now.bind(Date);
        Date.now = () => actualNow() - 5 * 60_000;
      });
      await openSharedGmGame(gm, roomId);
      await gm.getByRole('button', { name: 'Открыть панель костей' }).click();
      await gm.getByRole('button', { name: 'Бросить', exact: true }).click();

      // The roll exists before the player application mounts. It must not be
      // classified by comparing clocks from two different devices.
      await Promise.all([openSharedPlayerGame(playerAhead, roomId), openSharedPlayerGame(playerBehind, roomId)]);
      await Promise.all([playerAhead, playerBehind].map(async (player) => {
        await expect(player.locator('.player-dice-overlay .polyhedral-dice-stage')).toBeVisible({ timeout: 15_000 });
        await expect.poll(() => player.evaluate(() => JSON.parse(window.sessionStorage.getItem('daggerheart-seen-dice-rolls') ?? '[]').length), { timeout: 15_000 }).toBeGreaterThan(0);
      }));
      await Promise.all([playerAhead, playerBehind].map(async (player) => {
        await player.reload();
        await expect(player.locator('.player-dice-overlay .polyhedral-dice-stage')).toHaveCount(0, { timeout: 4_000 });
      }));

      const gmStorage = await gm.evaluate(() => window.localStorage.getItem('daggerheart-play'));
      const playerAheadStorage = await playerAhead.evaluate(() => window.localStorage.getItem('daggerheart-play'));
      const playerBehindStorage = await playerBehind.evaluate(() => window.localStorage.getItem('daggerheart-play'));
      expect(gmStorage).not.toBe(playerAheadStorage);
      expect(gmStorage).not.toBe(playerBehindStorage);
    } finally {
      await relay.close();
    }
  });

  test('an isolated player sees their own GM-authoritative private roll while another player does not', async ({ browser }) => {
    test.setTimeout(90_000);
    const relay = await createIsolatedDeterministicP2PRelay(browser, ['e2e-gm-self-roll', 'e2e-player-self-roll', 'e2e-player-observer']);
    const [gm, player, observer] = relay.clients.map((client) => client.page);
    const roomId = `SELF${Date.now().toString().slice(-6)}`;
    try {
      await openSharedGmGame(gm, roomId);
      const document = createPopulatedGameDocument();
      const ownedCharacter = document.files['data/characters.json'].entities['e2e-character-cadsuane'];
      ownedCharacter.sheetCards.push(
        createSheetCard({
          id: 'e2e-feature-limited',
          kind: 'classFeature',
          name: 'Высвобождение хаоса',
          text: 'Эту способность можно использовать один раз до следующего продолжительного отдыха.'
        }),
        createSheetCard({
          id: 'e2e-feature-passive',
          kind: 'ancestryFeature',
          name: 'Каменная кожа',
          text: 'Получаете бонус +1 к показателю Брони и порогам урона.'
        })
      );
      document.files['data/roll-log.json'].push({
        id: 'historical-visible-roll',
        type: 'manual',
        createdAt: '2020-01-01T00:00:00.000Z',
        title: 'Старый бросок',
        text: 'Он не должен блокировать следующий бросок игрока.'
      });
      await importGameDocument(gm, document, 'e2e-player-roll-history.dhgame');

      await openGameLibrary(gm);
      const gmWorkspace = gm.getByRole('dialog', { name: 'Библиотека игры' });
      await gmWorkspace.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Персонажи' }).click();
      await gmWorkspace.getByLabel('Ростер персонажей').getByRole('button', { name: new RegExp(filledCharacterName) }).first().click();
      const gmEditor = gmWorkspace.getByLabel('Редактор персонажа');
      await gmEditor.getByLabel('Разделы листа персонажа').getByRole('button', { name: 'Свойства' }).click();
      await gmEditor.getByRole('button', { name: 'Редактировать', exact: true }).click();
      await gmEditor.getByRole('button', { name: 'Добавить свойство', exact: true }).click();
      const customFeatureDialog = gm.getByRole('dialog', { name: 'Новое свойство' });
      await gm.setViewportSize({ width: 390, height: 568 });
      await expectInsideViewport(gm, customFeatureDialog);
      await expectInsideViewport(gm, customFeatureDialog.getByRole('button', { name: 'Сохранить', exact: true }));
      const customFeatureBody = customFeatureDialog.locator('.character-custom-feature-dialog__body');
      const customFeatureBodySize = await customFeatureBody.evaluate((element) => ({
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight
      }));
      expect(customFeatureBodySize.scrollHeight).toBeGreaterThan(customFeatureBodySize.clientHeight);
      await customFeatureDialog.getByLabel('Название').fill('Домашняя выучка');
      await customFeatureDialog.getByLabel('Источник или тип').fill('Домашнее правило');
      await customFeatureDialog.getByLabel('Текст правила').fill('Получаете постоянный бонус +1 к Уклонению.');
      await expect(customFeatureDialog.getByLabel('Распознанные эффекты свойства')).toContainText('Уклонение: +1');
      await expect(customFeatureDialog.getByLabel('Распознанные эффекты свойства')).toContainText('Применено');
      await customFeatureDialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
      await gm.setViewportSize({ width: 1440, height: 900 });
      await expect(gmEditor.getByLabel('Ключевые параметры').getByText('12', { exact: true })).toBeVisible();
      await gmEditor.getByRole('button', { name: 'Готово', exact: true }).click();
      const gmLimitedFeature = gmEditor.locator('.character-rule-feature').filter({ hasText: 'Высвобождение хаоса' });
      await expect(gmLimitedFeature).toContainText('Эту способность можно использовать один раз до следующего продолжительного отдыха.');
      await expect(gmLimitedFeature.locator('[aria-describedby]')).toHaveCount(1);
      await gmWorkspace.getByRole('button', { name: 'Закрыть библиотеку' }).click();

      await openSharedPlayerGame(player, roomId);
      await openSharedPlayerGame(observer, roomId);

      const seatPicker = player.getByRole('region', { name: 'Выбор игрока' });
      await expect(seatPicker).toBeVisible({ timeout: 15_000 });
      await seatPicker.getByRole('button', { name: `Игрок 1 ${filledCharacterName}` }).click();
      await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName, { timeout: 15_000 });
      await expect(player.getByText('Эффекты правил', { exact: true })).toHaveCount(0);

      await player.setViewportSize({ width: 390, height: 844 });
      await openGameLibrary(player);
      const workspace = player.getByRole('dialog', { name: 'Библиотека игры' });
      await workspace.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Персонажи' }).click();
      const ownEditor = workspace.getByLabel('Мой персонаж');
      await expect(ownEditor).toContainText(filledCharacterName);
      await expect(ownEditor.getByRole('button', { name: 'Свободное редактирование' })).toBeVisible();
      await ownEditor.getByLabel('Разделы листа персонажа').getByRole('button', { name: 'Свойства' }).click();
      await expect(ownEditor).toContainText('Домашняя выучка');
      await expect(ownEditor).toContainText('Уклонение: +1');
      await expect(workspace.getByText('Ран', { exact: true })).toHaveCount(0);
      await expect(workspace.getByText('Ири', { exact: true })).toHaveCount(0);
      await expect(workspace.getByRole('button', { name: 'Создать героя' })).toHaveCount(0);
      await expect(ownEditor.getByText('Эффекты правил', { exact: true })).toBeVisible();
      await expect(ownEditor.getByText('Оба порога: +1', { exact: true })).toHaveCount(1);
      await expect(player.locator('body')).toHaveJSProperty('scrollWidth', 390);
      await workspace.getByRole('button', { name: 'Закрыть библиотеку' }).click();
      await player.setViewportSize({ width: 1440, height: 900 });

      await player.getByRole('button', { name: 'Открыть панель костей' }).click();
      await player.getByRole('button', { name: 'Сделать бросок приватным', exact: true }).click();
      await expect(player.getByRole('button', { name: 'Сделать бросок публичным', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(player.getByRole('button', { name: 'Сделать бросок публичным', exact: true })).toHaveText('Приватный бросок');
      await player.getByRole('button', { name: 'Бросить', exact: true }).click();

      await expect(player.locator('.player-dice-overlay .polyhedral-dice-stage')).toBeVisible({ timeout: 15_000 });
      await expect(gm.locator('.player-dice-overlay .polyhedral-dice-stage')).toBeVisible({ timeout: 15_000 });
      await expect(player.locator('.feed-roll-total--pending')).toHaveCount(0, { timeout: 15_000 });
      await expect(observer.locator('.player-dice-overlay .polyhedral-dice-stage')).toHaveCount(0, { timeout: 4_000 });
      await Promise.all([player, gm].map((page) => (
        expect(page.locator('.player-dice-overlay .polyhedral-dice-stage')).toHaveCount(0, { timeout: 12_000 })
      )));
    } finally {
      await relay.close();
    }
  });

  test('download mode transfers scene music across isolated storage and resumes at current time after a delayed asset', async ({ browser }) => {
    test.setTimeout(90_000);
    const relay = await createIsolatedDeterministicP2PRelay(browser, ['e2e-gm-music', 'e2e-player-music'], { binaryDelayMs: 2_000 });
    const [gm, player] = relay.clients.map((client) => client.page);
    const roomId = `MUSIC${Date.now().toString().slice(-6)}`;
    try {
      await listen(player, true);
      await openSharedGmGame(gm, roomId);
      await openSharedPlayerGame(player, roomId);
      await expect(gm.getByRole('button', { name: /Сетевая игра: Подключено \(1\)/ })).toBeVisible({ timeout: 15_000 });

      await openGameLibrary(gm);
      const workspace = gm.getByRole('dialog', { name: 'Библиотека игры' });
      await workspace.getByRole('button', { name: 'Настройки' }).click();
      await workspace.getByLabel('Разделы настроек').getByRole('button', { name: 'Игра', exact: true }).click();
      await expect(workspace.getByLabel('Передача музыки сцены')).toHaveCount(0);
      await workspace.getByRole('button', { name: 'Закрыть библиотеку' }).click();
      await gm.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
      const panel = gm.getByRole('group', { name: 'Бард' });
      await expect(panel.getByRole('group', { name: 'Способ доставки музыки игрокам' })).toHaveCount(0);
      await panel.getByRole('button', { name: 'Настроить' }).click();
      const picker = gm.getByRole('dialog', { name: 'Фонотека Барда' });
      await picker.getByLabel('Загрузить файлы мира').setInputFiles(silentFile('session-tone', 30));
      await expect(picker.getByRole('checkbox', { name: 'session-tone.wav' })).toBeChecked();
      await picker.getByRole('button', { name: 'Готово' }).click();
      await panel.getByRole('button', { name: 'Играть: session-tone.wav' }).click();
      const unlock = player.getByRole('button', { name: 'Включить звук', exact: true });
      await expect(unlock).toBeVisible({ timeout: 15000 });
      expect(relay.messages.some(message => message.type === 'binary' && JSON.stringify(message.metadata).includes('audio/wav'))).toBe(true);
      await unlock.click();
      await expect.poll(async () => (await status(player))[0]?.time).toBeGreaterThan(1.5);
      await panel.getByLabel('Громкость музыки').fill('31');
      await expect.poll(async () => (await status(player))[0]?.volume).toBeCloseTo(0.31 * 0.8, 2);
      await panel.getByRole('button', { name: 'Пауза', exact: true }).click();
      await expect.poll(async () => (await status(player))[0]?.paused).toBe(true);
      const pausedAt = (await status(player))[0].time;
      expect(pausedAt).toBeGreaterThan(1.5);
      await panel.getByRole('button', { name: 'Играть', exact: true }).click();
      await expect.poll(async () => (await status(player))[0]?.time).toBeGreaterThan(pausedAt);
    } finally {
      await relay.close();
    }
  });

  test('@live-roomstep joins a configured seat and syncs chat after reload', async ({ browser, browserName }) => {
    test.skip(process.env.RUN_ROOMSTEP_E2E !== '1', 'Requires the local relay and a loopback test build.');
    test.skip(browserName !== 'chromium', 'Run the SQL room once in Chromium.');
    test.setTimeout(150_000);

    const gm = await newSharedPage(browser);
    const player = await newSharedPage(browser);

    await listen(player);
    const inviteLink = await createLobbyInvite(gm);
    await gm.getByRole('dialog', { name: 'Библиотека игры' }).getByRole('button', { name: 'Закрыть библиотеку' }).click();
    await gm.getByRole('button', { name: /Сетевая игра:/ }).click();
    const networkDialog = gm.getByRole('dialog', { name: 'Сетевая игра' });
    const copyInvite = networkDialog.getByRole('button', { name: 'Скопировать ссылку' });
    await expect(copyInvite).toBeEnabled();
    // Transport smoke consumes the displayed invite, not the host OS clipboard.
    await expect(networkDialog.getByRole('textbox', { name: 'Ссылка приглашения' })).toHaveValue(inviteLink);
    await networkDialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
    await openCurrentSettings(gm, 'Диагностика');
    await player.goto(inviteLink);
    const seatButton = player.getByRole('button', { name: /Игрок 1/ });
    await expect(seatButton).toBeVisible({ timeout: 30_000 });
    await seatButton.click();
    await player.getByRole('button', { name: 'Войти в игру' }).click();
    await openCurrentSettings(player, 'Диагностика');
    await expect(sessionMeta(player, 'Роль')).toHaveText('player');

    await expect(sessionMeta(gm, 'Логических подключений')).toHaveText('1', { timeout: 25_000 });
    await expect(sessionMeta(player, 'Логических подключений')).toHaveText('1', { timeout: 15_000 });

    await gm.getByRole('dialog', { name: 'Библиотека игры' }).getByRole('button', { name: 'Закрыть библиотеку' }).click();
    await gm.reload();
    await openCurrentSettings(gm, 'Диагностика');
    await expect(sessionMeta(gm, 'Роль')).toHaveText('gm', { timeout: 15_000 });
    await expect(sessionMeta(gm, 'Логических подключений')).toHaveText('1', { timeout: 25_000 });

    await player.getByRole('dialog', { name: 'Библиотека игры' }).getByRole('button', { name: 'Закрыть библиотеку' }).click();
    await player.reload();
    await openCurrentSettings(player, 'Диагностика');
    await expect(sessionMeta(player, 'Роль')).toHaveText('player', { timeout: 15_000 });
    await expect(sessionMeta(player, 'Логических подключений')).toHaveText('1', { timeout: 15_000 });

    await player.getByRole('dialog', { name: 'Библиотека игры' }).getByRole('button', { name: 'Закрыть библиотеку' }).click();
    await expect(player.getByLabel('Чат игры')).toBeVisible();
    const playerChat = 'сообщение игрока из Roomstep';
    await player.getByLabel('Сообщение в чат').fill(playerChat);
    await player.getByRole('button', { name: 'Отправить сообщение' }).click();
    await expect(gm.getByText(playerChat)).toBeVisible({ timeout: 15_000 });

    await gm.getByRole('dialog', { name: 'Библиотека игры' }).getByRole('button', { name: 'Закрыть библиотеку' }).click();
    await gm.getByRole('button', { name: 'Открыть панель костей' }).click();
    await gm.getByRole('region', { name: 'Подготовка броска', exact: true }).getByRole('button', { name: 'Добавить d6', exact: true }).click();
    await gm.getByRole('button', { name: 'Бросить', exact: true }).click();
    await expect(player.locator('.player-dice-overlay .polyhedral-dice-stage')).toBeVisible({ timeout: 20_000 });

    await gm.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
    await gm.getByRole('group', { name: 'Бард' }).getByRole('button', { name: 'Настроить' }).click();
    const picker = gm.getByRole('dialog', { name: 'Фонотека Барда' });
    await picker.getByLabel('Загрузить файлы мира').setInputFiles(silentFile('roomstep-tone', 15));
    await expect(picker.getByRole('checkbox', { name: 'roomstep-tone.wav' })).toBeChecked();
    await picker.getByRole('button', { name: 'Готово' }).click();
    await gm.getByRole('group', { name: 'Бард' }).getByRole('button', { name: 'Играть: roomstep-tone.wav' }).click();
    await expect.poll(async () => (await status(player))[0]?.duration, { timeout: 15000 }).toBe(15);

    await openCurrentSettings(player, 'Подключение');
    await expect(player.getByText('Заявка мастеру')).toHaveCount(0);
  });
});
