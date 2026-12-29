import { expect, test, type Page } from '@playwright/test';
import { createIsolatedDeterministicP2PRelay, openGmGame, openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';
import { expectHiddenSurface, expectInsideViewport } from './layout-helpers';
import { createPopulatedGameDocument, importGameDocument } from './filled-game-helpers';
import { openGameLibrary } from './tools-helpers';

// A remembered room without a snapshot is a loading state. Exercise the empty
// seat only after a GM has actually delivered a roster with no assigned hero.
const emptySeatTest = test.extend<{ emptySeat: Page }>({
  emptySeat: async ({ browser }, use) => {
    const relay = await createIsolatedDeterministicP2PRelay(browser, ['empty-gm', 'empty-player']);
    const [gm, player] = relay.clients.map(client => client.page);
    try {
      await openSharedGmGame(gm);
      const world = createPopulatedGameDocument();
      world.files['data/scene-table.json'].participants['e2e-seat-1'].actorIds = [];
      await importGameDocument(gm, world, 'empty-seat.dhgame');
      await openSharedPlayerGame(player);
      await player.getByRole('region', { name: 'Выбор игрока' })
        .getByRole('button', { name: 'Игрок 1 Персонаж не назначен' }).click();
      await use(player);
    } finally {
      await relay.close();
    }
  }
});

test.describe('Player View empty state', () => {
  test('fresh browser context starts with no hidden campaign data', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (value: string) => window.sessionStorage.setItem('e2e-copied-invite', value)
        }
      });
    });
    await page.goto('/');

    const gmLobby = page.getByLabel('Рабочее пространство мастера');
    await expect(gmLobby.getByText('Добавьте игроков')).toBeVisible();
    await expect(gmLobby.getByLabel('Имя игрока')).toHaveCount(0);
    const currentGame = page.getByLabel('Текущая игра');
    await expect(currentGame).toContainText('Без названия');
    await expect(currentGame).toContainText('Выберите или создайте игру');
    await expect(currentGame.getByRole('button', { name: 'Сменить' })).toBeVisible();
    await expect(gmLobby.getByRole('button', { name: 'Копировать ссылку игрока' })).toHaveCount(0);

    await openGmGame(page);
    await expect(page.locator('.player-token')).toHaveCount(0);
    await expect(page.getByLabel('Чат игры')).toContainText('Чат пока пуст');
    const sceneTools = page.getByLabel('Инструменты сцены');
    await expect(sceneTools.getByLabel('Игроки')).toContainText('Никто не подключён');
    await expect(sceneTools.getByLabel('Герои')).toContainText('На сцене нет героев');
    await expect(sceneTools.getByLabel('Противники')).toContainText('На сцене нет противников');
    await expect(sceneTools.getByLabel('Окружение')).toContainText('Окружение не добавлено');
    await expect(sceneTools.getByRole('button', { name: 'Настроить', exact: true })).toHaveCount(0);

    await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Подготовлено' }).click();
    const prepared = page.getByRole('region', { name: 'Подготовлено' });
    await expect(prepared.getByText('Пока ничего не подготовлено.')).toHaveCount(4);
    await prepared.getByLabel('Поиск подготовленных ресурсов').fill('нет совпадений');
    await expect(prepared.getByText('Ничего не найдено.')).toHaveCount(4);

    await openGameLibrary(page);
    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await workspace.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Персонажи' }).click();
    await expect(workspace.locator('.player-tools-character-card')).toHaveCount(0);
    await expect(workspace.getByRole('button', { name: 'Создать героя' })).toBeVisible();
  });

  emptySeatTest('assigned desktop player sees a character sheet lane, not GM controls', async ({ emptySeat: page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });

    const panel = page.getByLabel('Персонаж игрока');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Персонаж не назначен');
    await expect(page.locator('body')).not.toContainText('Атака мастера');
    await expect(page.locator('body')).not.toContainText('Цель');
    await expect(page.locator('.superapp-tabs')).toHaveCount(0);
    await expect(page.locator('.player-title-stack')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'К ростеру' })).toHaveCount(0);
    await expect(page.getByLabel(/Страх \d+ из 12/).first().getByRole('button')).toHaveCount(0);
    await expectInsideViewport(page, panel);
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 1280);
  });

  emptySeatTest('desktop sheet section rail stays visible beside the right sheet', async ({ emptySeat: page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    const panel = page.getByLabel('Персонаж игрока');

    await expect(panel).toBeVisible();
    await expectInsideViewport(page, panel);
  });

  emptySeatTest('desktop explains the missing character and opens character creation', async ({ emptySeat: page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    const panel = page.getByLabel('Персонаж игрока');
    const cta = panel.getByRole('button', { name: 'Создать персонажа' });

    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Персонаж не назначен');
    // The empty seat initially offers creation only. Wait for the transfer handshake.
    const choose = panel.getByRole('button', { name: 'Выбрать своего героя', exact: true });
    await expect(choose).toBeVisible();
    await expectInsideViewport(page, choose);
    await expect(panel).toContainText('Создайте нового героя или предложите мастеру готового из этого браузера или файла.');
    await expect(cta).toBeVisible();
    await expectInsideViewport(page, panel);

    await cta.click();
    await expect(page.getByRole('dialog', { name: 'Новый герой' })).toBeVisible();
  });

  emptySeatTest('mobile keeps the empty state readable and actionable', async ({ emptySeat: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Лист' }).click();

    const panel = page.getByLabel('Персонаж игрока');
    const cta = panel.getByRole('button', { name: 'Создать персонажа' });

    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Персонаж не назначен');
    // The empty seat initially offers creation only. Wait for the transfer handshake.
    const choose = panel.getByRole('button', { name: 'Выбрать своего героя', exact: true });
    await expect(choose).toBeVisible();
    await expectInsideViewport(page, choose);
    await expect(panel).toContainText('Создайте нового героя или предложите мастеру готового из этого браузера или файла.');
    await expect(cta).toBeVisible();
    await expectInsideViewport(page, panel);
    await expectInsideViewport(page, cta);
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);

    await cta.click();
    await expect(page.getByRole('dialog', { name: 'Новый герой' })).toBeVisible();
  });

  test('GM can adjust Fear from the VTT top bar', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openGmGame(page);

    const fearTrack = page.getByLabel(/Страх \d+ из 12/).first();
    await expect(fearTrack).toContainText('0/12');
    await expect(fearTrack).toHaveCSS('grid-template-areas', '"label pips value"');

    await fearTrack.getByRole('button', { name: 'Страх 3' }).click();
    await expect(fearTrack).toContainText('3/12');

    const activeFear = fearTrack.getByRole('button', { name: 'Страх 3' });
    const emptyFear = fearTrack.getByRole('button', { name: 'Страх 4' });
    const visualState = (locator: typeof activeFear) => locator.evaluate((element) => ({
      background: getComputedStyle(element).backgroundColor,
      boxShadow: getComputedStyle(element).boxShadow,
      transform: getComputedStyle(element).transform
    }));
    const activeBeforeHover = await visualState(activeFear);
    await activeFear.hover();
    expect(await visualState(activeFear)).toEqual(activeBeforeHover);
    const emptyBeforeHover = await visualState(emptyFear);
    await emptyFear.hover();
    expect(await visualState(emptyFear)).toEqual(emptyBeforeHover);

    await fearTrack.getByRole('button', { name: 'Страх 3' }).click();
    await expect(fearTrack).toContainText('2/12');
  });

  test('GM creates and manages countdown from the feed composer', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openGmGame(page);

    await page.getByRole('button', { name: 'Скрыть чат' }).click();
    const chronicle = page.getByLabel('Чат игры');
    await expectHiddenSurface(chronicle);
    await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Действия' }).click();
    await page.getByRole('button', { name: 'Создать отсчет' }).click();

    const composer = page.getByLabel('Создать отсчет');
    await expect(chronicle).toHaveCSS('opacity', '1');
    await expect(chronicle).not.toHaveAttribute('inert', '');
    const composerEvent = composer.locator('xpath=ancestor::article[contains(@class, "player-activity-event--countdownComposer")]');
    await expect(composer).toBeVisible();
    await expect(composerEvent).toBeVisible();
    await expect(composer.getByRole('button', { name: 'Запустить' })).toBeDisabled();
    await expect(page.getByLabel('Название отсчета')).toHaveCount(0);
    await composer.getByLabel('Название').fill('Ритуал');
    await composer.getByRole('button', { name: 'Запустить' }).click();
    await expect(composer).toHaveCount(0);

    const countdownName = page.getByLabel('Название отсчета');
    await expect(countdownName).toHaveValue('Ритуал');
    const countdown = countdownName.locator('xpath=ancestor::article[contains(@class, "player-countdown-card")]');
    await expect(countdown).toBeVisible();
    await countdown.getByTitle('Вперед').click();
    await expect(countdown).toContainText('1/4');
    await countdown.getByTitle('Показать игрокам').click();
    await countdown.getByTitle('Удалить отсчет').click();
    await expect(countdown).toHaveCount(0);
  });
});
