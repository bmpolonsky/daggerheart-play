import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { readStoredGameState } from './persistence-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

const title = 'Карта переправы';

async function enter(page: Page) {
  await page.goto('/');
  for (const name of ['Мастер', 'Открыть игру']) await page.getByRole('button', { name, exact: true }).click();
  await expect(page.locator('[data-vtt-root]')).toBeVisible();
}

async function imageReady(container: Locator) {
  const img = container.locator('img');
  await expect(img).toBeVisible({ timeout: 15000 });
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]), {
    timeout: 15000
  }).toEqual([312, 186]);
}

async function handouts(page: Page) {
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Раздатка');
  return library;
}

async function worlds(page: Page) {
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Настройки');
  await selectWorkspaceOption(library, 'Разделы настроек', 'Миры');
  return library;
}

test('a private image survives world export, import into a clean profile, reload and explicit presentation', async ({ browser }) => {
  test.skip(!process.env.ROOMSTEP_QA_PORT, 'Disposable local Roomstep only');
  test.setTimeout(90000);
  const contexts = await Promise.all([0, 1, 2].map(() => browser.newContext()));
  try {
    for (const context of contexts) await context.route('**/*', route =>
      new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    const [source, gm, player] = await Promise.all(contexts.map(c => c.newPage()));
    await enter(source);
    await importGameDocument(source, createPopulatedGameDocument());
    const library = await handouts(source);
    await library.getByRole('button', { name: 'Новая раздатка' }).click();
    const draft = library.locator('.player-tools-handout-editor');
    await draft.getByLabel('Название').fill(title);
    const buffer = await sharp({ create: { width: 312, height: 186, channels: 3, background: '#49a084' } }).png().toBuffer();
    await draft.locator('input[type=file]').setInputFiles({ name: 'bridge.png', mimeType: 'image/png', buffer });
    await imageReady(draft);
    const stored = async (page: Page) => (await readStoredGameState(page))?.game.handouts.find(h => h.title === title);
    await expect.poll(async () => (await stored(source))?.imageUrl).toMatch(/^asset:/);
    const original = await stored(source);
    await worlds(source);
    const download = source.waitForEvent('download');
    await library.locator('.dh-list-item').filter({ hasText: 'Текущий' }).getByRole('button', { name: /Действия с миром/ }).click();
    await source.getByRole('menuitem', { name: 'Экспортировать' }).click();
    const archive = await download;
    expect(archive.suggestedFilename()).toMatch(/\.dhworld$/);

    await enter(gm);
    const target = await worlds(gm);
    await target.locator('input[type=file][accept*=".dhworld"]').setInputFiles((await archive.path())!);
    await expect(target.getByText(/Мир импортирован:/)).toBeVisible();
    await selectWorkspaceOption(target, 'Разделы настроек', 'Файлы');
    await imageReady(target.locator('.dh-card').filter({ hasText: 'bridge' }));
    await expect.poll(() => stored(gm)).toMatchObject({ visibleToPlayers: false, imageUrl: expect.stringMatching(/^asset:/) });
    const copy = await stored(gm);
    expect(copy?.imageUrl).not.toEqual(original?.imageUrl);
    await gm.reload();
    await expect(target).toBeVisible();
    await selectWorkspaceOption(target, 'Разделы библиотеки', 'Раздатка');
    expect(await stored(gm)).toEqual(copy);
    const editor = target.getByRole('region', { name: 'Редактор раздатки ' + title });
    await editor.getByRole('button', { name: 'Вид игрока' }).click();
    await imageReady(editor.getByRole('article', { name: title }));
    await expect(editor.getByRole('checkbox')).not.toBeChecked();
    await target.getByRole('button', { name: 'Закрыть библиотеку' }).click();

    await gm.getByRole('button', { name: /Сетевая игра:/ }).click();
    const network = gm.getByRole('dialog', { name: 'Сетевая игра' });
    const start = network.getByRole('button', { name: 'Запустить сетевую игру' });
    if (await start.isVisible()) await start.click();
    const invite = network.getByRole('textbox', { name: 'Ссылка приглашения' });
    await expect(invite).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/#\/join\//, { timeout: 15000 });
    await player.goto(await invite.inputValue());
    await network.getByRole('button', { name: 'Закрыть', exact: true }).click();
    const lobby = player.getByLabel('Лобби игрока');
    await lobby.getByRole('button', { name: 'Игрок 1 ' + filledCharacterName }).click({ timeout: 20000 });
    await lobby.getByRole('button', { name: 'Войти в игру' }).click();
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName, { timeout: 20000 });
    const shared = await handouts(player);
    await expect(shared.getByText('Мастер ещё ничего не открыл')).toBeVisible();
    await expect(shared.getByText(title)).toHaveCount(0);
    await shared.getByRole('button', { name: 'Закрыть библиотеку' }).click();
    await handouts(gm);
    await editor.getByRole('button', { name: 'Открыть и показать на столе' }).click();
    const chat = player.getByLabel('Чат игры');
    if (!(await chat.isVisible())) await player.getByRole('button', { name: /^Открыть чат/ }).click();
    await imageReady(chat.locator('.feed-handout-card').filter({ hasText: title }));
    await handouts(player);
    await imageReady(shared.getByRole('article', { name: title }));
  } finally {
    await Promise.all(contexts.map(c => c.close()));
  }
});
