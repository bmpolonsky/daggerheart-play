import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import sharp from 'sharp';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';
import { readStoredGameState } from './persistence-helpers';
import { openGmGame } from './game-route-helpers';

async function openCombatBuilder(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/tools/combat');
  await expect(page.locator('.combat-builder-app')).toBeVisible();
  return page;
}

async function openGmTable(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await openGmGame(page);
  await expect(page.locator('.player-view--gm')).toBeVisible();
  await expect(page.getByLabel('Контекст мастера')).toBeVisible();
  return page;
}

async function addRedOoze(page: Page): Promise<void> {
  await page.getByLabel('Поиск противников').fill('Алая Слизь');
  const redOoze = page.locator('article').filter({ hasText: 'Алая Слизь' }).first();
  await expect(redOoze).toBeVisible();
  await redOoze.getByTitle('Добавить в бой').click();
}

async function waitForStoredEncounterSize(page: Page, size: number): Promise<void> {
  await expect.poll(() => page.evaluate(async () => {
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
    const activeGame = world?.games?.[world.activeGameId];
    return activeGame?.state?.encounter?.order?.length ?? -1;
  }), { timeout: 15_000 }).toBe(size);
}

test.describe('combat builder sync', () => {
  test('uses active-scene runtime actors as the shared source for builders and the GM roster', async ({ context }) => {
    const builder = await openCombatBuilder(context);

    await addRedOoze(builder);
    await expect(builder.locator('.combat-encounter-panel')).toContainText('В бою 1');
    await waitForStoredEncounterSize(builder, 1);

    const gm = await openGmTable(context);
    const gmAdversary = gm.locator('.player-roster__item').filter({ hasText: 'Алая Слизь' });
    await expect(gmAdversary).toBeVisible();
    await expect(gmAdversary.getByRole('button', { name: /Показать Алая Слизь игрокам/ })).toBeVisible();

    const secondBuilder = await openCombatBuilder(context);
    await expect(secondBuilder.locator('.combat-encounter-panel')).toContainText('Алая Слизь');
    await expect(secondBuilder.locator('.combat-encounter-panel')).toContainText('В бою 1');

    await secondBuilder.getByTitle('Увеличить').first().click();
    await waitForStoredEncounterSize(secondBuilder, 2);
    await expect(builder.locator('.combat-encounter-panel')).toContainText('В бою 2');
    await expect(builder.locator('.combat-encounter-panel')).toContainText('количество: 2');

    await secondBuilder.getByTitle('Уменьшить / Удалить').first().click();
    await secondBuilder.getByTitle('Уменьшить / Удалить').first().click();
    await waitForStoredEncounterSize(secondBuilder, 0);

    await expect(builder.locator('.combat-encounter-panel')).toContainText('В бою 0');
    await expect(gm.getByLabel('Противники')).toContainText('На сцене нет противников');
  });
});

test('combat uses an imported world portrait in the list, token and GM sheet after reload', async ({ page }) => {
  const files = unzipSync(readFileSync('tests/fixtures/synthetic-qa-world.dhworld'));
  const world = JSON.parse(strFromU8(files['data/world.json']));
  const id = 'asset_guard';
  const name = 'Дозорный маяка';
  world.shared.assets[id] = { id, name: 'guard.png', mimeType: 'image/png', storage: 'indexeddb', createdAt: world.createdAt };
  world.shared.customContent.adversaries = [
    { id: -101, name, image_url: 'asset:' + id },
    { id: -102, name: 'Без портрета', image_url: 'asset:asset_missing' }
  ];
  files['data/world.json'] = strToU8(JSON.stringify(world));
  files['resources/images/' + id + '.png'] = new Uint8Array(await sharp({ create: {
    width: 101, height: 131, channels: 3, background: '#3d6858'
  } }).png().toBuffer());
  await openGmGame(page);
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Настройки');
  await selectWorkspaceOption(library, 'Разделы настроек', 'Миры');
  await library.locator('input[type=file][accept*=".dhworld"]').setInputFiles({
    name: 'guard.dhworld', mimeType: 'application/zip', buffer: Buffer.from(zipSync(files, { level: 0 }))
  });
  await expect(library.getByText('Мир импортирован: guard.dhworld')).toBeVisible();
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Бой');
  const card = library.locator('.player-combat-card').filter({ hasText: name });
  const fallback = library.locator('.player-combat-card').filter({ hasText: 'Без портрета' });
  await expect(fallback.locator('.player-combat-card__media svg')).toBeVisible();
  await expect(card.locator('img')).toHaveJSProperty('naturalWidth', 101);
  await card.getByRole('button', { name: 'Добавить ' + name }).click();
  await library.getByRole('button', { name: 'Закрыть библиотеку' }).click();
  const token = page.locator('.player-token--adversary').filter({ hasText: name });
  await expect(token.locator('img')).toHaveJSProperty('naturalWidth', 101);
  await expect.poll(async () => Object.values((await readStoredGameState(page)).encounter.adversaries)
    .find(item => item.name === name)?.imageUrl).toMatch(/^asset:asset_/);
  await page.reload();
  await expect(token.locator('img')).toHaveJSProperty('naturalWidth', 101);
  await token.press('Enter');
  await expect(page.getByLabel('Противник мастера').locator('.player-character-panel__hero img')).toHaveJSProperty('naturalWidth', 101);
});
