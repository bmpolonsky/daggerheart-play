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
    for (const context of contexts) {
      await context.addInitScript(() => { HTMLMediaElement.prototype.play = async () => {}; });
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        return url.hostname === '127.0.0.1' || url.protocol === 'data:' ||
          (url.protocol === 'blob:' && url.origin.startsWith('http://127.0.0.1:'))
          ? route.continue() : route.abort();
      });
    }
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
    expect(copy?.imageUrl).toEqual(original?.imageUrl);
    await gm.reload();
    await expect(target).toBeVisible();
    await selectWorkspaceOption(target, 'Разделы библиотеки', 'Раздатка');
    expect(await stored(gm)).toEqual(copy);
    const editor = target.getByRole('region', { name: 'Редактор раздатки ' + title });
    await editor.getByRole('button', { name: 'Вид игрока' }).click();
    await imageReady(editor.getByRole('article', { name: title }));
    await expect(editor.getByText('Черновик',{exact:true})).toBeVisible();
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
    await editor.getByRole('button', { name: 'Поделиться с игроками' }).click();
    const chat = player.getByLabel('Чат игры');
    if (!(await chat.isVisible())) await player.getByRole('button', { name: /^Открыть чат/ }).click();
    await imageReady(chat.locator('.feed-handout-card').filter({ hasText: title }));
    await handouts(player);
    await imageReady(shared.getByRole('article', { name: title }));
  } finally {
    await Promise.all(contexts.map(c => c.close()));
  }
});

test('a legacy oversized public handout does not prevent a fresh room or player reload', async ({ browser }) => {
  test.skip(!process.env.ROOMSTEP_QA_PORT, 'Disposable local Roomstep only');
  test.setTimeout(120000);
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({ serviceWorkers: 'block' })));
  try {
    for (const context of contexts) {
      await context.addInitScript(() => { HTMLMediaElement.prototype.play = async () => {}; });
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        return url.hostname === '127.0.0.1' || url.protocol === 'data:' ||
          (url.protocol === 'blob:' && url.origin.startsWith('http://127.0.0.1:'))
          ? route.continue() : route.abort();
      });
    }
    const [gm, player] = await Promise.all(contexts.map(c => c.newPage()));
    const pixels = Buffer.alloc(512 * 512 * 3);
    let seed = 94521;
    for (let i = 0; i < pixels.length; i++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      pixels[i] = seed & 255;
    }
    const bytes = await sharp(pixels, { raw: { width: 512, height: 512, channels: 3 } }).webp({ lossless: true }).toBuffer();
    expect(bytes.length).toBeGreaterThan(235000);
    const imageUrl = 'data:image/webp;base64,' + bytes.toString('base64');
    const original = { id: 'legacy-map', title: 'Legacy map', body: 'Visible', imageUrl, visibleToPlayers: true, createdAt: '', updatedAt: '' };
    const document = createPopulatedGameDocument();
    document.files['data/game.json'].presentedHandoutId = original.id;
    document.files['data/game.json'].handouts = [original, { ...original, id: 'hidden-map', title: 'Hidden map', visibleToPlayers: false }];
    await enter(gm);
    await importGameDocument(gm, document, 'legacy-handouts.dhgame');
    await expect.poll(async () => (await readStoredGameState(gm))?.game.handouts[0].imageUrl).toMatch(/^asset:/);
    await gm.getByRole('button', { name: /Сетевая игра:/ }).click();
    const network = gm.getByRole('dialog', { name: 'Сетевая игра' });
    const start = network.getByRole('button', { name: 'Запустить сетевую игру' });
    if (await start.isVisible()) await start.click();
    const invite = network.getByRole('textbox', { name: 'Ссылка приглашения' });
    await expect(invite).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/#\/join\//, { timeout: 25000 });
    await player.goto(await invite.inputValue());
    const lobby = player.getByLabel('Лобби игрока');
    await lobby.getByRole('button', { name: 'Игрок 1 ' + filledCharacterName }).click({ timeout: 25000 });
    await lobby.getByRole('button', { name: 'Войти в игру' }).click();
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName, { timeout: 25000 });
    await expect(player.getByLabel('Чат игры').getByText(original.title,{exact:true})).toHaveCount(0);
    const assertImage = async () => {
      const shared = await handouts(player);
      await expect.poll(() => shared.getByRole('article', { name: original.title }).locator('img')
        .evaluate((image: HTMLImageElement) => image.naturalWidth), {timeout: 30000}).toBe(512);
      await expect(shared.getByText('Hidden map', { exact: true })).toHaveCount(0);
    };
    await assertImage();
    await player.reload();
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName, { timeout: 25000 });
    await assertImage();
    expect(await player.evaluate(() => JSON.parse(sessionStorage.getItem('daggerheart.technical-journal.v1') || '[]')))
      .toContainEqual(expect.objectContaining({ operation: 'roomstep-file-download', phase: 'succeeded', byteSize: bytes.length }));
  } finally {
    await Promise.all(contexts.map(c => c.close()));
  }
});
