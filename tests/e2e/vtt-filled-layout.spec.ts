import { expect, test, type Locator } from '@playwright/test';
import { filledAdversaryName, filledCharacterName, filledCharacterResources, filledEnvironmentName, openFilledGmGame } from './filled-game-helpers';
import { openPlayerGame } from './game-route-helpers';
import { expectInsideViewport, expectNoOverlap, rect } from './layout-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

async function waitForStoredSceneFraming(page: import('@playwright/test').Page, expected: { zoom: number; offsetX: number; offsetY: number }): Promise<void> {
  await expect.poll(() => page.evaluate(async (framing) => {
    const project = await new Promise<any>((resolve, reject) => {
      const request = indexedDB.open('daggerheart-play-game');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('documents', 'readonly');
        const read = transaction.objectStore('documents').get('current-game');
        read.onerror = () => reject(read.error);
        read.onsuccess = () => resolve(read.result);
        transaction.oncomplete = () => db.close();
      };
    });
    const world = project?.worlds?.[project.activeWorldId] ?? project;
    const game = world?.games?.[world.activeGameId];
    const sceneTable = game?.state?.sceneTable;
    const stored = sceneTable?.scenes?.[sceneTable.liveSceneId]?.backgroundFraming;
    return stored?.zoom === framing.zoom && stored?.offsetX === framing.offsetX && stored?.offsetY === framing.offsetY;
  }, expected)).toBe(true);
}

test.describe('filled VTT layout regressions', () => {
  test.describe.configure({ timeout: 90_000 });

  test('keeps a populated scene usable on a 1024px laptop', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await openFilledGmGame(page);

    const root = page.locator('.player-view--gm');
    const board = page.locator('.player-scene-stage__board');
    const feed = page.getByLabel('Чат игры');
    const panel = page.getByLabel('Инструменты сцены');

    await expect(root).not.toHaveClass(/player-view--activity-open/);
    await expect(root).toHaveClass(/player-view--panel-open/);
    await expect(panel).toBeVisible();
    await expect(feed).toHaveAttribute('aria-hidden', 'true');
    expect((await rect(board)).width).toBeGreaterThan(600);
    await expectNoOverlap(board, panel);
    await expect(page.locator('.player-token')).toHaveCount(6);
    await expect(page.locator('.player-scene-stage__board > .player-scene-stage__background')).toHaveCount(1);
  });

  test('keeps token animation disabled for the whole master drag', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openFilledGmGame(page);

    const token = page.locator('.player-token').first();
    const box = await token.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await expect(token).toHaveClass(/dh-is-dragging/);
    await expect(token).toHaveCSS('transition-duration', '0s');
    await page.mouse.move(box!.x + box!.width / 2 + 180, box!.y + box!.height / 2 + 80, { steps: 4 });
    await expect(token).toHaveClass(/dh-is-dragging/);
    await expect(token).toHaveCSS('transition-duration', '0s');
    await page.mouse.up();
    await expect(token).not.toHaveClass(/dh-is-dragging/);
  });

  test('keeps the dice dock centered and the complete character sheet scrollable on desktop and mobile', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openFilledGmGame(page);

    const root = page.locator('.player-view--gm');
    const dice = page.locator('.mini-dice-launcher');
    const quickDice = page.locator('.mini-dice-launcher__quick');
    const health = page.getByLabel('Чат игры').getByRole('button', { name: /Сетевая игра:/ });
    const diceBox = await rect(dice);
    const quickDiceBox = await rect(quickDice);
    expect(Math.abs(diceBox.x + diceBox.width / 2 - 720)).toBeLessThanOrEqual(1);
    expect(Math.abs(quickDiceBox.x + quickDiceBox.width / 2 - 720)).toBeLessThanOrEqual(1);
    await expect(health).toBeVisible();
    await expectNoOverlap(dice, health);
    await expect(page.getByLabel('Чат игры')).toBeVisible();
    await expect(page.getByLabel('Инструменты сцены')).toBeVisible();
    await expect(page.locator('.player-token')).toHaveCount(6);
    await expect(page.locator('.player-scene-stage__board > .player-scene-stage__background')).toHaveCount(1);

    const desktopRosterItem = page.getByLabel('Участники сцены').locator('.player-roster__item').filter({ hasText: filledCharacterName }).first();
    await desktopRosterItem.click({ position: { x: 18, y: 28 } });
    const sheet = page.getByLabel('Персонаж игрока');
    const cardList = sheet.getByRole('button', { name: 'Карты и способности', exact: true });
    await expect(sheet.locator('.player-sheet-section')).toHaveCount(6);
    const hopePips = sheet.getByRole('group', { name: 'Надежда', exact: true }).getByRole('button');
    await expect(hopePips).toHaveCount(filledCharacterResources.hope.max);
    await expect(hopePips.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(hopePips.last()).toHaveAttribute('aria-pressed', 'false');
    const hopeColors = await hopePips.evaluateAll((buttons) => buttons.map((button) => getComputedStyle(button).backgroundColor));
    expect(hopeColors[0]).not.toBe(hopeColors.at(-1));
    await expect(sheet.getByRole('group', { name: 'Раны', exact: true }).getByRole('button')).toHaveCount(filledCharacterResources.hp.max);
    await expect(sheet.getByRole('group', { name: 'Стресс', exact: true }).getByRole('button')).toHaveCount(filledCharacterResources.stress.max);
    const desktopDefenseRows = sheet.getByLabel('Защита').locator(':scope > div');
    await expect(desktopDefenseRows).toHaveCount(2);
    const desktopDefenseBoxes = await desktopDefenseRows.evaluateAll((elements) => elements.map((element) => {
      const box = element.getBoundingClientRect();
      return { y: box.y, width: box.width, height: box.height };
    }));
    expect(desktopDefenseBoxes.every((box) => box.width > 130 && box.height <= 64)).toBe(true);
    expect(Math.abs(desktopDefenseBoxes[0].y - desktopDefenseBoxes[1].y)).toBeLessThanOrEqual(1);
    const desktopTraitCards = sheet.locator('.player-trait-grid .dh-choice-card');
    await expect(desktopTraitCards).toHaveCount(6);
    const desktopTraitBoxes = await desktopTraitCards.evaluateAll((elements) => elements.map((element) => {
      const box = element.getBoundingClientRect();
      return { y: box.y, height: box.height };
    }));
    expect(Math.abs(desktopTraitBoxes[0].y - desktopTraitBoxes[2].y)).toBeLessThanOrEqual(1);
    expect(desktopTraitBoxes[3].y).toBeGreaterThan(desktopTraitBoxes[0].y + desktopTraitBoxes[0].height);
    const desktopScroll = await sheet.evaluate((element) => ({ client: element.clientHeight, scroll: element.scrollHeight }));
    expect(desktopScroll.scroll).toBeGreaterThan(desktopScroll.client + 400);
    const rootTopBefore = (await rect(root)).y;
    await expect(cardList).toHaveAttribute('aria-expanded', 'true');
    await cardList.click();
    await expect(sheet.locator('#player-sheet-card-list')).toBeHidden();
    await cardList.click();
    await expect(sheet.locator('#player-sheet-domain-cards')).toBeVisible();
    await page.waitForTimeout(350);
    expect(await page.evaluate(() => ({
      document: document.scrollingElement?.scrollTop ?? 0,
      body: document.body.scrollTop,
      root: document.querySelector<HTMLElement>('#root')?.scrollTop ?? 0,
      shell: document.querySelector<HTMLElement>('.superapp-shell')?.scrollTop ?? 0,
      content: document.querySelector<HTMLElement>('.superapp-content')?.scrollTop ?? 0,
      game: document.querySelector<HTMLElement>('.player-view')?.scrollTop ?? 0
    }))).toEqual({ document: 0, body: 0, root: 0, shell: 0, content: 0, game: 0 });
    expect((await rect(root)).y).toBe(rootTopBefore);
    const domainCards = sheet.locator('.dh-list-item').filter({ hasText: 'Заклинание' });
    await expect(domainCards).toHaveCount(7);
    await domainCards.last().evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await expect.poll(() => domainCards.last().evaluate((element) => {
      const card = element.getBoundingClientRect();
      const container = element.closest('[aria-label="Персонаж игрока"]')?.getBoundingClientRect();
      return Boolean(container && card.top >= container.top && card.bottom <= container.bottom);
    })).toBe(true);
    const inventory = sheet.locator('#player-sheet-gear');
    await inventory.scrollIntoViewIfNeeded();
    await expect(inventory).toBeInViewport();
    await expect.poll(() => sheet.evaluate((element) => element.scrollTop)).toBeGreaterThan(600);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();

    const mobileDice = page.locator('.mini-dice-launcher');
    const mobileHealth = page.getByLabel('Чат игры').getByRole('button', { name: /Сетевая игра:/ });
    await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Сцена' }).click();
    await expect(mobileDice).toBeVisible();
    const mobileQuick = await rect(quickDice);
    expect(Math.abs(mobileQuick.x + mobileQuick.width / 2 - 195)).toBeLessThanOrEqual(1);
    await expect(mobileHealth).toBeHidden();
    await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Лист' }).click();
    const mobileRosterItem = page.getByLabel('Участники сцены').locator('.player-roster__item').filter({ hasText: filledCharacterName }).first();
    await mobileRosterItem.click({ position: { x: 18, y: 28 } });

    const mobileSheet = page.getByLabel('Персонаж игрока');
    const mobileRail = page.getByLabel('Разделы листа персонажа');
    await expect(mobileRail).toBeVisible();
    expect((await rect(mobileRail)).height).toBeGreaterThanOrEqual(36);
    await expect(mobileRail.getByRole('button')).toHaveCount(6);
    await expect(mobileRail.getByRole('button', { name: 'Инвентарь' })).toBeVisible();
    await expect(mobileSheet.locator('.player-sheet-section')).toHaveCount(6);
    const defense = mobileSheet.getByLabel('Защита');
    await defense.scrollIntoViewIfNeeded();
    const defenseRows = defense.locator(':scope > div');
    await expect(defenseRows).toHaveCount(2);
    const defenseBoxes = await defenseRows.evaluateAll((elements) => elements.map((element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    }));
    expect(defenseBoxes.every((box) => box.width > 130 && box.height <= 64)).toBe(true);
    expect(Math.abs(defenseBoxes[0].y - defenseBoxes[1].y)).toBeLessThanOrEqual(1);

    const traitCards = mobileSheet.locator('.player-trait-grid .dh-choice-card');
    await expect(traitCards).toHaveCount(6);
    const traitBoxes = await traitCards.evaluateAll((elements) => elements.map((element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    }));
    expect(Math.abs(traitBoxes[0].y - traitBoxes[2].y)).toBeLessThanOrEqual(1);
    expect(traitBoxes[3].y).toBeGreaterThan(traitBoxes[0].y + traitBoxes[0].height);
    await mobileRail.getByRole('button', { name: 'Инвентарь' }).click();
    await expect.poll(() => mobileSheet.evaluate((element) => element.scrollTop)).toBeGreaterThan(600);
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
  });

  test('keeps combat and compendium usable after opening populated details', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await openFilledGmGame(page);
    await openGameLibrary(page);

    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    const primaryNav = workspace.getByRole('group', { name: 'Разделы библиотеки' });
    const body = workspace.getByLabel('Содержимое библиотеки');
    await primaryNav.getByRole('button', { name: 'Бой' }).click();
    expect((await rect(primaryNav)).height).toBeGreaterThanOrEqual(36);

    const combatCards = workspace.locator('.player-combat-card');
    await expect.poll(() => combatCards.count()).toBeGreaterThan(10);
    const firstCombatCard = combatCards.first();
    await firstCombatCard.locator('.player-combat-card__add').click();
    await firstCombatCard.locator('.player-combat-card__open').click();

    const combatSection = workspace.getByRole('region', { name: 'Бой' });
    const catalog = workspace.locator('.player-combat-catalog');
    const detail = workspace.locator('.player-combat-detail');
    const encounter = workspace.locator('.player-combat-encounter');
    await expect(catalog).toBeHidden();
    await expect(detail).toBeVisible();
    expect((await rect(detail)).height).toBeGreaterThanOrEqual(500);
    const combatScroll = await combatSection.evaluate((element) => ({ overflow: getComputedStyle(element).overflow }));
    const bodyScroll = await body.evaluate((element) => ({ client: element.clientHeight, scroll: element.scrollHeight }));
    expect(bodyScroll.scroll).toBeGreaterThan(bodyScroll.client);
    expect(combatScroll.overflow).not.toBe('hidden');
    await expect(encounter).toBeHidden();
    await workspace.getByRole('button', { name: 'Состав боя', exact: true }).click();
    await expect(encounter).toBeVisible();
    await encounter.scrollIntoViewIfNeeded();
    await expectInsideViewport(page, encounter, 2);
    await workspace.getByRole('button', { name: 'К подбору', exact: true }).click();
    await expect(detail).toBeVisible();
    await workspace.getByRole('button', { name: 'Закрыть описание' }).click();
    await expect(catalog).toBeVisible();
    expect((await rect(catalog)).height).toBeGreaterThanOrEqual(640);

    await page.setViewportSize({ width: 390, height: 844 });
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Справочник');
    const primarySelect = workspace.getByRole('combobox', { name: 'Разделы библиотеки' });
    const collections = workspace.getByRole('combobox', { name: 'Коллекции справочника' });
    await expectInsideViewport(page, primarySelect);
    await expectInsideViewport(page, collections);
    expect((await rect(primarySelect)).height).toBeGreaterThanOrEqual(44);
    const contextNav = collections.locator('../..');
    expect((await rect(contextNav)).height).toBeGreaterThanOrEqual(48);
    expect((await rect(collections)).height).toBeGreaterThanOrEqual(44);
    await expectNoOverlap(primarySelect, collections);
    await expectNoOverlap(contextNav, body);
    await expectNoOverlap(collections, body);
    for (const section of ['Сцены', 'Настройки', 'Справочник']) {
      await selectWorkspaceOption(workspace, 'Разделы библиотеки', section);
      if (section === 'Настройки') {
        const settings = workspace.getByRole('combobox', { name: 'Разделы настроек' });
        await expectInsideViewport(page, settings);
        expect((await rect(settings)).height).toBeGreaterThanOrEqual(44);
      }
    }
    for (const collection of ['Звероформы', 'Правила']) {
      await selectWorkspaceOption(workspace, 'Коллекции справочника', collection);
    }

    const libraryCards = workspace.locator('.player-library-card');
    await expect.poll(() => libraryCards.count()).toBeGreaterThan(10);
    await libraryCards.first().click();
    const libraryList = workspace.locator('.player-library-list');
    const libraryDetail = workspace.locator('.player-library-detail');
    const libraryLayout = workspace.locator('.dh-list-detail-layout');
    await expect(libraryList).toBeHidden();
    await expect(libraryDetail).toBeVisible();
    const detailBox = await rect(libraryDetail);
    const layoutBox = await rect(libraryLayout);
    expect(detailBox.height).toBeGreaterThan(500);
    expect(Math.abs(detailBox.height - layoutBox.height)).toBeLessThanOrEqual(2);
    await workspace.getByRole('button', { name: 'Закрыть описание' }).click();
    await expect(libraryList).toBeVisible();
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
  });

  test('ranks compendium search results and opens the best match', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openFilledGmGame(page);
    await openGameLibrary(page);

    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Справочник');
    await selectWorkspaceOption(workspace, 'Коллекции справочника', 'Правила');
    const search = workspace.getByLabel('Поиск по справочнику');
    const cards = workspace.locator('.player-library-card');

    await search.fill('Уяз');
    await expect(cards.first().locator('strong')).toHaveText('Уязвимость');
    await expect(cards.first()).toContainText(/Уязвим/i);
    const vulnerableDetail = workspace.getByLabel('Полная запись компендиума');
    await expect(vulnerableDetail.getByRole('heading', { name: 'Уязвимость' })).toBeVisible();
    await expect(vulnerableDetail.locator('.player-library-richtext strong').first()).toHaveText('Уязвим');
    await expect(vulnerableDetail).not.toContainText('*Уязвим');

    await search.fill('уязвимсоть');
    await expect(cards.first().locator('strong')).toHaveText('Уязвимость');
    await expect(workspace.getByLabel('Полная запись компендиума').getByRole('heading', { name: 'Уязвимость' })).toBeVisible();

    await search.fill('Скрытность');
    const hiddenDetail = workspace.getByLabel('Полная запись компендиума');
    await expect(hiddenDetail.getByRole('heading', { name: 'Скрытность' })).toBeVisible();
    await expect(hiddenDetail.locator('.player-library-richtext em').last()).toContainText('Разведывая храм Падших Богов');
    await expect(hiddenDetail.locator('.player-library-richtext em').last().locator('strong')).toHaveText('Пример:');
    await expect(hiddenDetail).not.toContainText('*Пример:');
  });

  test('uses the workspace scroll for an opened combat opponent on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openFilledGmGame(page);
    await openGameLibrary(page);

    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    const body = workspace.getByLabel('Содержимое библиотеки');
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Бой');

    const combatCards = workspace.locator('.player-combat-card');
    await expect.poll(() => combatCards.count()).toBeGreaterThan(10);
    await combatCards.first().locator('.player-combat-card__open').click();

    const detail = workspace.locator('.player-combat-detail');
    const detailBody = detail.locator('.player-library-detail__body');
    const encounter = workspace.locator('.player-combat-encounter');
    await expect(detail).toBeVisible();
    expect((await rect(detail)).height).toBeGreaterThan(600);
    const [workspaceScroll, detailBodyScroll, encounterEntriesScroll] = await Promise.all([
      scrollState(body),
      scrollState(detailBody),
      scrollState(encounter.locator('.player-combat-entries'))
    ]);
    expect(workspaceScroll.scrollHeight).toBeGreaterThan(workspaceScroll.clientHeight + 400);
    expect(detailBodyScroll.overflowY).toBe('visible');
    expect(encounterEntriesScroll.overflowY).toBe('visible');

    const scrollTopBefore = await body.evaluate((element) => element.scrollTop);
    await detailBody.hover({ position: { x: 28, y: 300 } });
    await page.mouse.wheel(0, 1_000);
    await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeGreaterThan(scrollTopBefore + 200);
    await expect(encounter).toBeHidden();
    await workspace.getByRole('button', { name: 'Состав боя', exact: true }).click();
    await expect(encounter).toBeVisible();
    await encounter.scrollIntoViewIfNeeded();
    await expectInsideViewport(page, encounter, 2);
    await workspace.getByRole('button', { name: 'К подбору', exact: true }).click();
    await expect(detail).toBeVisible();
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
  });

  test('keeps the player Tools → Compendium list and detail scroll owners stable on desktop and mobile', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPlayerGame(page);
    await openGameLibrary(page);
    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Справочник');
    const body = workspace.getByLabel('Содержимое библиотеки');
    const layout = workspace.locator('.dh-list-detail-layout');
    const list = workspace.locator('.player-library-list');
    const cards = list.locator('.player-library-card');
    await expect.poll(() => cards.count()).toBeGreaterThan(10);

    await list.evaluate((element) => element.scrollTo({ top: 220 }));
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
    const desktopListScrollTop = await list.evaluate((element) => element.scrollTop);
    await expectStableGeometry([workspace, body, layout, list]);
    await cards.nth(await firstFullyVisibleIndex(cards)).click();
    const detail = workspace.locator('.player-library-detail');
    const detailBody = detail.locator('.player-library-detail__body');
    await expect(detail).toBeVisible();
    await expect(list).toBeVisible();
    await expectStableGeometry([workspace, body, layout, list, detail]);
    await expectSingleScrollOwner(body, list, detailBody);
    expect(await body.evaluate((element) => element.scrollTop)).toBe(0);
    expect(await list.evaluate((element) => element.scrollTop)).toBe(desktopListScrollTop);
    await workspace.getByRole('button', { name: 'Закрыть описание' }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(list).toBeVisible();
    await list.evaluate((element) => element.scrollTo({ top: 420 }));
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(250);
    const mobileListScrollTop = await list.evaluate((element) => element.scrollTop);
    await expectStableGeometry([workspace, body, layout, list]);
    const visibleMobileCardIndex = await firstFullyVisibleIndex(cards);
    await cards.nth(visibleMobileCardIndex).click();
    const retainedMobileListScrollTop = await list.evaluate((element) => element.scrollTop);
    await expect(list).toBeHidden();
    await expect(detail).toBeVisible();
    await expectStableGeometry([workspace, body, layout, detail]);
    await expectSingleScrollOwner(body, detailBody);
    expect(await body.evaluate((element) => element.scrollTop)).toBe(0);
    await workspace.getByRole('button', { name: 'Закрыть описание' }).click();
    await expect(list).toBeVisible();
    expect(retainedMobileListScrollTop).toBeGreaterThanOrEqual(mobileListScrollTop - 1);
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(retainedMobileListScrollTop);
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
  });

  test('keeps compendium actions fixed below a scrolling environment detail', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 720 });
    await openFilledGmGame(page);
    await openGameLibrary(page);

    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Справочник');
    await selectWorkspaceOption(workspace, 'Коллекции справочника', 'Окружения');
    const environmentCard = workspace.locator('.player-library-card').filter({ hasText: filledEnvironmentName }).first();
    await expect(environmentCard).toBeVisible();
    await environmentCard.click();

    const detail = workspace.getByLabel('Полная запись компендиума');
    const detailBody = detail.locator('.player-library-detail__body');
    const footer = detail.locator('.player-library-detail__footer');
    await expect(detail.getByRole('button', { name: 'Подготовить' })).toBeVisible();
    await expect(detail.getByRole('button', { name: 'Создать сцену' })).toBeVisible();
    await detailBody.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
    await expect.poll(() => detailBody.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    const desktopDetail = await rect(detail);
    const desktopFooter = await rect(footer);
    expect(Math.abs(desktopDetail.bottom - desktopFooter.bottom)).toBeLessThanOrEqual(2);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(footer).toBeVisible();
    const mobileDetail = await rect(detail);
    const mobileFooter = await rect(footer);
    expect(Math.abs(mobileDetail.bottom - mobileFooter.bottom)).toBeLessThanOrEqual(2);
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
  });

  test('scrolls the exact GM workspace character route through all seven cards with one scroll owner', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openFilledGmGame(page);
    await openGameLibrary(page);

    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    const body = workspace.getByLabel('Содержимое библиотеки');
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Персонажи');
    await workspace.getByLabel('Ростер персонажей').getByRole('button', { name: new RegExp(filledCharacterName) }).first().click();

    const editor = workspace.getByLabel('Редактор персонажа');
    await expect(editor).toBeVisible();
    await selectWorkspaceOption(editor, 'Разделы листа персонажа', 'Снаряжение');
    const cards = editor.locator('.dh-list-item').filter({ hasText: 'Заклинание' });
    await expect(cards).toHaveCount(7);
    const lastCard = cards.last();
    const before = await editor.evaluate((element) => element.scrollTop);
    await editor.hover();
    await page.mouse.wheel(0, 1_600);
    await expect.poll(() => editor.evaluate((element) => element.scrollTop)).toBeGreaterThan(before + 150);
    await expectInsideScrollport(editor, lastCard);
    expect(await body.evaluate((element) => element.scrollTop)).toBe(0);
    await expectSingleScrollOwner(body, editor);
    await expectStableGeometry([workspace, body, editor]);
  });

  test('keeps compact scene framing composable, saved, and rendered', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openFilledGmGame(page);
    await openGameLibrary(page);

    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Сцены');
    const placement = workspace.getByLabel('Привязка');
    const zoom = workspace.getByLabel('Масштаб фона');
    const horizontal = workspace.getByLabel('Положение фона по горизонтали');
    const vertical = workspace.getByLabel('Положение фона по вертикали');
    const preview = workspace.locator('.player-tools-scene-display-preview__image');

    await expect(placement).toHaveValue('tactical');
    await expect(zoom).toBeVisible();
    await expect(workspace.locator('.player-tools-scene-framing__sliders .dh-range-field')).toHaveCount(3);
    await expect(workspace.getByLabel('Базовый размер')).toHaveCount(0);
    await expect(preview).toHaveCSS('background-size', 'contain');
    await horizontal.fill('0.5');
    await expect.poll(() => preview.evaluate((element) => getComputedStyle(element).transform)).not.toBe('matrix(1, 0, 0, 1, 0, 0)');
    await zoom.fill('1.5');
    await vertical.fill('-0.25');
    await expect(preview).toHaveCSS('transform', /matrix\(1\.5, 0, 0, 1\.5,/);

    await workspace.getByRole('button', { name: 'Сбросить' }).click();
    await expect(preview).toHaveCSS('background-size', 'contain');
    await expect(zoom).toHaveValue('1');
    await expect(horizontal).toHaveValue('0');
    await expect(vertical).toHaveValue('0');
    await expect(workspace.getByRole('button', { name: 'Сбросить' })).toHaveCount(0);

    await zoom.fill('1.5');
    await horizontal.fill('0.5');
    await vertical.fill('-0.25');
    await workspace.getByRole('button', { name: 'Закрыть библиотеку' }).click();

    const renderedBackground = page.locator('.player-scene-stage__board > .player-scene-stage__background');
    await expect(renderedBackground).toHaveCSS('background-size', 'contain');
    await expect(renderedBackground).toHaveCSS('background-repeat', 'no-repeat');
    await expect(renderedBackground).toHaveCSS('transform', /matrix\(1\.5, 0, 0, 1\.5,/);

    await waitForStoredSceneFraming(page, { zoom: 1.5, offsetX: 0.5, offsetY: -0.25 });
    await page.reload();
    await expect(page.locator('[data-vtt-root]')).toBeVisible();
    await expect(page.locator('.player-scene-stage__board > .player-scene-stage__background')).toHaveCSS('background-size', 'contain');
    await expect(page.locator('.player-scene-stage__board > .player-scene-stage__background')).toHaveCSS('transform', /matrix\(1\.5, 0, 0, 1\.5,/);
    await openGameLibrary(page);
    const reopenedWorkspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await selectWorkspaceOption(reopenedWorkspace, 'Разделы библиотеки', 'Сцены');
    await expect(reopenedWorkspace.getByLabel('Базовый размер')).toHaveCount(0);
    await expect(reopenedWorkspace.getByLabel('Масштаб фона')).toHaveValue('1.5');
    await expect(reopenedWorkspace.getByLabel('Положение фона по горизонтали')).toHaveValue('0.5');
    await expect(reopenedWorkspace.getByLabel('Положение фона по вертикали')).toHaveValue('-0.25');
  });

  test('asks before removing a populated character and preserves it on cancel', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openFilledGmGame(page);
    await openGameLibrary(page);

    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Персонажи');
    await workspace.getByRole('button', { name: 'Править' }).click();
    await workspace.getByRole('button', { name: `Удалить персонажа ${filledCharacterName}` }).first().click();

    const confirmation = page.getByRole('dialog', { name: `Удалить персонажа «${filledCharacterName}»?` });
    await expect(confirmation).toBeVisible();
    await expect(confirmation.getByRole('button', { name: 'Отмена' })).toBeFocused();
    await confirmation.getByRole('button', { name: 'Отмена' }).click();
    await expect(confirmation).toHaveCount(0);
    await expect(workspace.getByRole('button', { name: `Удалить персонажа ${filledCharacterName}` }).first()).toBeVisible();
  });

  test('uses a focused list to editor journey for populated characters on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openFilledGmGame(page);
    await openGameLibrary(page);

    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Персонажи');
    const roster = workspace.getByLabel('Ростер персонажей');
    const editor = workspace.getByLabel('Редактор персонажа');
    await expect(roster).toBeVisible();
    await expect(editor).toBeHidden();
    await expect(roster.locator('.player-tools-character-card')).toHaveCount(3);

    await roster.getByRole('button', { name: new RegExp(filledCharacterName) }).first().click();
    await expect(roster).toBeHidden();
    await expect(editor).toBeVisible();
    await expect(workspace.getByRole('button', { name: 'Вернуться к ростеру персонажей' })).toBeVisible();
    expect((await rect(editor)).height).toBeGreaterThan(560);
    await expectInsideViewport(page, editor.getByRole('group', { name: 'Разделы листа персонажа' }).or(editor.getByRole('combobox', { name: 'Разделы листа персонажа' })));

    await workspace.getByRole('button', { name: 'Вернуться к ростеру персонажей' }).click();
    await expect(roster).toBeVisible();
    await expect(editor).toBeHidden();
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
  });

  test('opens adversary and environment sheets from the free area of their cards', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await openFilledGmGame(page);

    const adversaryCard = page.getByLabel('Участники сцены').locator('.player-roster__item').filter({ hasText: filledAdversaryName });
    await adversaryCard.getByRole('button', { name: /^(Показать|Скрыть).*игрок/ }).click();
    await expect(page.getByLabel('Противник мастера')).toHaveCount(0);
    await adversaryCard.click({ position: { x: 12, y: 14 } });
    await expect(page.getByLabel('Противник мастера')).toBeVisible();
    await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Участники' }).click();
    await expect(page.getByLabel('Противник мастера')).toHaveCount(0);
    await page.getByLabel('Контекст мастера').getByRole('button', { name: /Лист: / }).click();
    await expect(page.getByLabel('Противник мастера')).toBeVisible();
    await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Участники' }).click();

    const environmentCard = page.getByLabel('Участники сцены').locator('.player-roster__item').filter({ hasText: filledEnvironmentName });
    await environmentCard.click({ position: { x: 16, y: 24 } });
    await expect(page.getByLabel('Окружение мастера')).toBeVisible();
  });

  test('opens contextual editors and global tools without routing through the reference', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await openFilledGmGame(page);

    const context = page.getByLabel('Контекст мастера');
    await context.getByRole('button', { name: 'Сцены' }).click();
    await page.getByRole('button', { name: 'Настроить', exact: true }).click();

    let workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await expect(workspace.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Сцены' })).toHaveAttribute('aria-pressed', 'true');
    await workspace.getByRole('button', { name: 'Закрыть библиотеку' }).click();

    const chat = page.getByLabel('Чат игры');
    await chat.getByRole('button', { name: 'Ещё', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Заметки' }).click();
    workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await expect(workspace.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Заметки' })).toHaveAttribute('aria-pressed', 'true');
    await workspace.getByRole('button', { name: 'Закрыть библиотеку' }).click();

    await chat.getByRole('button', { name: 'Ещё', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Настройки' }).click();
    workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await expect(workspace.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Настройки' })).toHaveAttribute('aria-pressed', 'true');
  });
});

async function expectStableGeometry(locators: Locator[]): Promise<void> {
  for (const locator of locators) {
    const samples = await locator.evaluate(async (element) => {
      const values: Array<{ x: number; y: number; width: number; height: number; scrollTop: number }> = [];
      for (let frame = 0; frame < 12; frame += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const rect = element.getBoundingClientRect();
        values.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height, scrollTop: element.scrollTop });
      }
      return values;
    });
    for (const key of ['x', 'y', 'width', 'height', 'scrollTop'] as const) {
      const values = samples.map((sample) => sample[key]);
      expect(Math.max(...values) - Math.min(...values), `${key} changed for ${await locator.getAttribute('class')}`).toBeLessThanOrEqual(1);
    }
  }
}

async function expectSingleScrollOwner(outer: Locator, ...inner: Locator[]): Promise<void> {
  const outerState = await scrollState(outer);
  expect(outerState.scrollHeight - outerState.clientHeight).toBeLessThanOrEqual(1);
  const innerStates = await Promise.all(inner.map(scrollState));
  expect(innerStates.map((state) => state.overflowY)).toEqual(innerStates.map(() => 'auto'));
}

async function scrollState(locator: Locator) {
  return locator.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    overflowY: getComputedStyle(element).overflowY
  }));
}

async function expectInsideScrollport(scrollport: Locator, item: Locator): Promise<void> {
  const [viewport, child] = await Promise.all([scrollport.boundingBox(), item.boundingBox()]);
  expect(viewport).not.toBeNull();
  expect(child).not.toBeNull();
  expect(child!.y).toBeGreaterThanOrEqual(viewport!.y);
  expect(child!.y + child!.height).toBeLessThanOrEqual(viewport!.y + viewport!.height);
}

async function firstFullyVisibleIndex(items: Locator): Promise<number> {
  return items.evaluateAll((elements) => {
    const list = elements[0]?.closest('.player-library-list');
    if (!list) throw new Error('Missing compendium scrollport');
    const scrollport = list.getBoundingClientRect();
    // Avoid the sticky column headings and the scroll padding reserved for them on focus.
    const top = scrollport.top + (parseFloat(getComputedStyle(list).scrollPaddingTop) || 0);
    const index = elements.findIndex((element) => {
      const rect = element.getBoundingClientRect();
      return rect.top >= top && rect.bottom <= scrollport.bottom
        && element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + 1));
    });
    if (index < 0) throw new Error('No fully visible compendium card');
    return index;
  });
}
