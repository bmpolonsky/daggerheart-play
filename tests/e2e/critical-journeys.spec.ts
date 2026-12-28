import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { silentFile } from './silent-file';
import { openGmGame } from './game-route-helpers';
import { openGameLibrary, currentGameRow, renameGameRow, waitForStoredMarker, selectWorkspaceOption } from './tools-helpers';

// A direct /game load has no GM tab intent. Reloading a reference link
// from there intentionally opens the standalone, read-only compendium.
async function openGmFromLobby(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Мастер', exact: true }).click();
  await page.getByRole('button', { name: 'Открыть игру', exact: true }).click();
  await expect(page.locator('[data-vtt-root]')).toBeVisible();
}

async function openWorkspace(page: Page): Promise<Locator> {
  const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
  await openGameLibrary(page);
  await expect(workspace).toBeVisible();
  return workspace;
}

async function selectWorkspaceTab(workspace: Locator, name: string): Promise<void> {
  await selectWorkspaceOption(workspace, 'Разделы библиотеки', name);
}

async function selectSettingsSection(workspace: Locator, name: string): Promise<void> {
  await selectWorkspaceTab(workspace, 'Настройки');
  await selectWorkspaceOption(workspace, 'Разделы настроек', name);
}

async function sourceFilters(workspace: Locator) {
  const filters = workspace.getByRole('button', { name: /^Фильтры/ });
  if (await filters.getAttribute('aria-expanded') === 'false') await filters.click();
  const sources = workspace.getByRole('group', { name: 'Источник материалов' });
  await expect(sources).toBeVisible();
  return sources;
}

async function campaignNotes(workspace: Locator) {
  const edit = workspace.getByRole('button', { name: 'Править', exact: true });
  if (await edit.isVisible()) await edit.click();
  const notes = workspace.getByRole('textbox', { name: 'Заметки кампании' });
  await expect(notes).toBeEditable();
  return notes;
}

async function reloadGamePage(page: Page): Promise<void> {
  await page.reload({ waitUntil: 'domcontentloaded' });
}

async function waitForLiveScene(page: Page, sceneName: string): Promise<void> {
  await expect.poll(async () => page.evaluate(async (expectedName) => {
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
    const world = project?.worlds?.[project?.activeWorldId] ?? project;
    const active = world?.games?.[world?.activeGameId]?.state?.sceneTable;
    return active?.scenes?.[active.liveSceneId]?.name === expectedName;
  }, sceneName)).toBe(true);
}

async function waitForStoredCustomAdversary(page: Page, name: string, present: boolean): Promise<void> {
  await expect.poll(async () => page.evaluate(async ({ name, present }) => {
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
    const world = project?.worlds?.[project?.activeWorldId] ?? project;
    const entries = world?.shared?.customContent?.adversaries ?? [];
    return entries.some((entry: { name?: string }) => entry.name === name) === present;
  }, { name, present })).toBe(true);
}

async function storedCustomAdversarySlug(page: Page, name: string): Promise<string> {
  let slug = '';
  await expect.poll(async () => {
    slug = await page.evaluate(async (expectedName) => new Promise<string>((resolve, reject) => {
      const request = indexedDB.open('daggerheart-play-custom-content');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('documents', 'readonly');
        const read = transaction.objectStore('documents').get('local');
        read.onerror = () => reject(read.error);
        read.onsuccess = () => resolve(read.result?.adversaries?.find((entry: { name?: string }) => entry.name === expectedName)?.slug ?? '');
        transaction.oncomplete = () => db.close();
      };
    }), name);
    return slug;
  }).not.toBe('');
  return slug;
}

async function waitForStoredPreparedAdversary(page: Page, name: string): Promise<void> {
  await expect.poll(async () => page.evaluate(async (expectedName) => {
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
    const world = project?.worlds?.[project?.activeWorldId] ?? project;
    const encounter = world?.games?.[world?.activeGameId]?.state?.encounter;
    return Object.values(encounter?.adversaries ?? {}).some((entry: any) => entry.name === expectedName);
  }, name)).toBe(true);
}

test.describe('critical persisted journeys', () => {
  test.describe.configure({ timeout: 120_000 });

  test('creates, edits and deletes every editable compendium collection', async ({ page }) => {
    await openGmGame(page);
    const workspace = await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Справочник');
    const collections = workspace.getByLabel('Коллекции справочника');
    const cases = [
      { collection: 'Классы', marker: 'Уклонение', name: 'Автотест — класс', profile: ['Уклонение', '11', 'fill'] },
      { collection: 'Подклассы', marker: 'Заклинание', name: 'Автотест — подкласс', profile: ['Заклинание', 'knowledge', 'select'] },
      { collection: 'Родословные', marker: 'Свойства', name: 'Автотест — родословная', profile: ['Краткое описание', 'Наследие автотеста', 'fill', 'Описание'] },
      { collection: 'Сообщества', marker: 'Свойства', name: 'Автотест — сообщество', profile: ['Краткое описание', 'Сообщество автотеста', 'fill', 'Описание'] },
      { collection: 'Домены', marker: 'Уровень', name: 'Автотест — карта домена', profile: ['Домен', 'blade', 'select'] },
      { collection: 'Снаряжение', marker: 'Тип', name: 'Автотест — снаряжение', profile: ['Тип', 'primary-weapon', 'select'] },
      { collection: 'Противники', marker: 'Тип', name: 'Автотест — противник', profile: ['Мотивы и тактика', 'Проверяет границы карты', 'fill'] },
      { collection: 'Окружения', marker: 'Импульсы', name: 'Автотест — окружение', profile: ['Импульсы', 'Разделить героев', 'fill'] },
      { collection: 'Звероформы', marker: 'Атака через', name: 'Автотест — звероформа', profile: ['Атака через', 'strength', 'select'] }
    ] as const;
    const setProfile = async (editor: Locator, profile: typeof cases[number]['profile']) => {
      const [label, value, action, summary] = profile;
      if (summary) await editor.locator('summary', { hasText: summary }).click();
      const field = editor.getByLabel(label, { exact: true });
      if (action === 'select') await field.selectOption(value);
      else await field.fill(value);
    };
    const expectProfile = async (editor: Locator, profile: typeof cases[number]['profile']) => {
      const [label, value, , summary] = profile;
      if (summary) await editor.locator('summary', { hasText: summary }).click();
      await expect(editor.getByLabel(label, { exact: true })).toHaveValue(value);
    };

    for (const { collection, marker, name, profile } of cases) {
      await collections.getByRole('button', { name: collection, exact: true }).click();
      await workspace.getByRole('button', { name: 'Создать', exact: true }).click();
      const editor = workspace.locator('.player-compendium-editor');
      await expect(editor.getByLabel('Название', { exact: true })).toBeVisible();
      await expect(editor.getByLabel(marker, { exact: true }).or(editor.getByText(marker, { exact: true })).first()).toBeVisible();

      await editor.getByLabel('Название', { exact: true }).fill(name);
      if (collection === 'Классы') {
        await editor.getByLabel('Домен').nth(0).selectOption('arcana');
        await editor.getByLabel('Домен').nth(1).selectOption('blade');
        const properties = editor.locator('.player-compendium-editor__section').filter({ hasText: 'Свойства' });
        await properties.getByRole('button', { name: 'Добавить' }).click();
        await properties.getByRole('button', { name: 'Добавить' }).click();
        await editor.getByLabel('Название свойства 1').fill('Первое свойство');
        await editor.getByLabel('Текст свойства 1').fill('Первый текст');
        await editor.getByLabel('Название свойства 2').fill('Второе свойство');
        await editor.getByLabel('Текст свойства 2').fill('Второй текст');
        await editor.getByRole('button', { name: 'Переместить выше: Второе свойство' }).click();
      }
      if (collection === 'Подклассы') await editor.getByLabel('Класс', { exact: true }).selectOption({ index: 1 });
      await setProfile(editor, profile);

      await editor.getByRole('button', { name: 'Сохранить', exact: true }).click();
      // Success follows persistence and a full library refresh, which can exceed 5s under load.
      await expect(editor.getByText('Материал сохранён.')).toBeVisible({ timeout: 15_000 });
      await editor.getByRole('button', { name: 'Отмена', exact: true }).click();
      await expect(editor).toHaveCount(0);

      await (await sourceFilters(workspace)).getByRole('button', { name: 'Свои' }).click();
      const search = workspace.getByLabel('Поиск по справочнику');
      await search.fill(name);
      const card = workspace.locator('.player-library-card').filter({ hasText: name });
      await expect(card).toHaveCount(1);
      await card.click();

      const detail = workspace.getByLabel('Полная запись компендиума');
      await detail.getByRole('button', { name: 'Редактировать', exact: true }).click();
      await expectProfile(editor, profile);
      if (collection === 'Классы') {
        await expect(editor.getByLabel('Название свойства 1')).toHaveValue('Второе свойство');
        await expect(editor.getByLabel('Текст свойства 1')).toHaveValue('Второй текст');
        await expect(editor.getByLabel('Название свойства 2')).toHaveValue('Первое свойство');
      }
      const updatedName = `${name} — изменено`;
      await editor.getByLabel('Название', { exact: true }).fill(updatedName);
      await editor.getByRole('button', { name: 'Сохранить', exact: true }).click();
      await expect(editor.getByText('Материал сохранён.')).toBeVisible({ timeout: 15_000 });
      await editor.getByRole('button', { name: 'Отмена', exact: true }).click();

      await search.fill(updatedName);
      const updatedCard = workspace.locator('.player-library-card').filter({ hasText: updatedName });
      await expect(updatedCard).toHaveCount(1);
      await updatedCard.click();
      await workspace.getByLabel('Полная запись компендиума').getByRole('button', { name: 'Редактировать', exact: true }).click();
      await editor.getByRole('button', { name: 'Удалить материал' }).click();
      await page.getByRole('dialog', { name: `Удалить «${updatedName}»?` }).getByRole('button', { name: 'Удалить' }).click();
      await expect(editor).toHaveCount(0);
      await expect(workspace.locator('.player-library-card').filter({ hasText: updatedName })).toHaveCount(0);
      await search.fill('');
    }

    await collections.getByRole('button', { name: 'Правила', exact: true }).click();
    await expect(workspace.getByRole('button', { name: 'Создать', exact: true })).toHaveCount(0);
  });

  test('persists a subclass and retains it after reload', async ({ page }) => {
    await openGmFromLobby(page);
    const workspace = await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Справочник');
    await workspace.getByLabel('Коллекции справочника').getByRole('button', { name: 'Подклассы', exact: true }).click();
    await workspace.getByRole('button', { name: 'Создать', exact: true }).click();
    const editor = workspace.locator('.player-compendium-editor');
    const name = 'Подкласс — проверка сохранения';
    await editor.getByLabel('Название', { exact: true }).fill(name);
    await editor.getByLabel('Класс', { exact: true }).selectOption({ index: 1 });
    await editor.getByLabel('Заклинание', { exact: true }).selectOption('knowledge');

    await editor.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(editor.getByText('Материал сохранён.', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => page.evaluate(async (expectedName) => {
      const stored = await new Promise<any>((resolve, reject) => {
        const request = indexedDB.open('daggerheart-play-custom-content');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction('documents', 'readonly');
          const read = transaction.objectStore('documents').get('local');
          read.onsuccess = () => resolve(read.result);
          read.onerror = () => reject(read.error);
          transaction.oncomplete = () => db.close();
        };
      });
      return stored?.subclasses?.some((item: any) => item.name === expectedName && item.class_slug && item.spellcast_trait === 'knowledge') ?? false;
    }, name)).toBe(true);
    // The custom catalog commits before the debounced world document. Check
    // the exact subclass payload in both stores before this saved-state reload.
    await expect.poll(() => page.evaluate(async (expectedName) => {
      const project = await new Promise<any>((resolve, reject) => {
        const request = indexedDB.open('daggerheart-play-game');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction('documents', 'readonly');
          const read = transaction.objectStore('documents').get('current-game');
          read.onsuccess = () => resolve(read.result);
          read.onerror = () => reject(read.error);
          transaction.oncomplete = () => db.close();
        };
      });
      const world = project?.worlds?.[project.activeWorldId];
      return world?.shared?.customContent?.subclasses?.some((item: any) => item.name === expectedName && item.class_slug && item.spellcast_trait === 'knowledge') ?? false;
    }, name)).toBe(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(workspace).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Восстановление изменений', exact: true })).toHaveCount(0);
    await selectWorkspaceTab(workspace, 'Справочник');
    await workspace.getByLabel('Коллекции справочника').getByRole('button', { name: 'Подклассы', exact: true }).click();
    await (await sourceFilters(workspace)).getByRole('button', { name: 'Свои', exact: true }).click();
    await workspace.getByLabel('Поиск по справочнику').fill(name);
    const card = workspace.locator('.player-library-card').filter({ hasText: name });
    await expect(card).toHaveCount(1);
    await card.click();
    await workspace.getByLabel('Полная запись компендиума').getByRole('button', { name: 'Редактировать', exact: true }).click();
    await expect(editor.getByLabel('Заклинание', { exact: true })).toHaveValue('knowledge');
  });

  test('keeps a dirty compendium draft when collection change is cancelled', async ({ page }) => {
    await openGmGame(page);
    const workspace = await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Справочник');
    const collections = workspace.getByLabel('Коллекции справочника');
    await collections.getByRole('button', { name: 'Противники' }).click();
    await workspace.getByRole('button', { name: 'Создать', exact: true }).click();
    const editor = workspace.locator('.player-compendium-editor');
    await editor.getByLabel('Название', { exact: true }).fill('Несохранённый противник');

    const rejectDiscard = () => page.waitForEvent('dialog', { timeout: 5_000 }).then(async (dialog) => {
      expect(dialog.message()).toBe('Отменить несохранённые изменения?');
      await dialog.dismiss();
    });
    await Promise.all([rejectDiscard(), collections.getByRole('button', { name: 'Классы', exact: true }).click()]);

    await expect(editor.getByLabel('Название', { exact: true })).toHaveValue('Несохранённый противник');
    await expect(collections.getByRole('button', { name: 'Противники', exact: true })).toHaveAttribute('aria-pressed', 'true');

    const acceptedUrl = page.url();
    await Promise.all([rejectDiscard(), page.goBack()]);
    await expect(editor.getByLabel('Название', { exact: true })).toHaveValue('Несохранённый противник');
    await expect(collections.getByRole('button', { name: 'Противники', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => page.url()).toBe(acceptedUrl);
  });

  test('opens copy intents and normalizes official raw select values', async ({ page }) => {
    await openGmGame(page);
    const workspace = await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Справочник');
    const collections = workspace.getByLabel('Коллекции справочника');
    await collections.getByRole('button', { name: 'Снаряжение' }).click();
    await workspace.getByLabel('Поиск по справочнику').fill('Наручные Руны');
    await workspace.locator('.player-library-card').filter({ hasText: 'Наручные Руны' }).first().click();
    await workspace.getByLabel('Полная запись компендиума').getByRole('button', { name: 'Создать копию' }).click();

    const editor = workspace.locator('.player-compendium-editor');
    await expect(editor.getByLabel('Дистанция')).toHaveValue('very-close');
    await expect(editor.getByLabel('Тип урона')).toHaveValue('magic');

    const origin = new URL(page.url()).origin;
    await page.goto(`${origin}/?copy=red-ooze#/library/compendium/adversaries/red-ooze`);
    const routedWorkspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    const routedEditor = routedWorkspace.locator('.player-compendium-editor');
    await expect(routedEditor.getByLabel('Название', { exact: true }).first()).toHaveValue('Алая Слизь (копия)');
    await expect.poll(() => new URL(page.url()).searchParams.has('copy')).toBe(false);

    await routedEditor.getByRole('button', { name: 'Сохранить' }).click();
    await expect(routedEditor.getByText('Материал сохранён.')).toBeVisible();
    await expect.poll(() => new URL(page.url()).hash).toMatch(/\/custom-/);
    await routedEditor.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(routedEditor).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('dialog', { name: 'Библиотека игры' })).toBeVisible();
    await expect(page.locator('.player-compendium-editor')).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).searchParams.has('copy')).toBe(false);
  });

  test('persists scene creation, editing, publishing and deletion across reloads', async ({ page }) => {
    await openGmGame(page);
    let workspace = await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Сцены');

    await workspace.getByRole('button', { name: 'Новая сцена' }).click();
    const editor = workspace.locator('.player-tools-scene-editor');
    await editor.getByLabel('Название').fill('Маяк во время шторма');
    await editor.getByLabel('Подзаголовок').fill('Колокол звучит сам по себе');

    const sceneList = workspace.getByLabel('Список сцен');
    await sceneList.getByRole('button').first().click();
    const positioningAction = editor.getByRole('button', { name: 'Сделать рабочей' });
    await expect(positioningAction).toBeVisible();
    await positioningAction.click();
    await expect(positioningAction).toHaveCount(0);
    await sceneList.getByRole('button', { name: /Маяк во время шторма/ }).click();
    await expect(positioningAction).toBeVisible();
    await positioningAction.click();
    await expect(positioningAction).toHaveCount(0);

    await editor.getByRole('button', { name: 'Показать игрокам' }).click();
    await expect(editor.getByText('У игроков / Рабочая', { exact: true })).toBeVisible();
    await waitForLiveScene(page, 'Маяк во время шторма');

    await reloadGamePage(page);
    await expect(workspace).toBeVisible();
    await selectWorkspaceTab(workspace, 'Сцены');
    const restoredScene = workspace.getByRole('button', { name: /Маяк во время шторма/ });
    await expect(restoredScene).toBeVisible();
    await restoredScene.click();
    const restoredEditor = workspace.getByRole('region', { name: 'Редактор сцены Маяк во время шторма' });
    await expect(restoredEditor.getByText('У игроков / Рабочая', { exact: true })).toBeVisible();
    await expect(restoredEditor.getByLabel('Подзаголовок')).toHaveValue('Колокол звучит сам по себе');

    await restoredEditor.getByRole('button', { name: 'Действия сцены' }).click();
    await page.getByRole('menuitem', { name: 'Удалить сцену' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Удалить сцену «Маяк во время шторма»?' });
    await expect(confirmation.getByRole('button', { name: 'Отмена' })).toBeFocused();
    await confirmation.getByRole('button', { name: 'Удалить' }).click();
    await expect(confirmation).toHaveCount(0);
    await expect(workspace.getByRole('button', { name: /Маяк во время шторма/ })).toHaveCount(0);
    await waitForStoredMarker(page, 'Колокол звучит сам по себе', false);

    await reloadGamePage(page);
    await expect(workspace).toBeVisible();
    await selectWorkspaceTab(workspace, 'Сцены');
    await expect(workspace.getByRole('button', { name: /Маяк во время шторма/ })).toHaveCount(0);
  });

  test('the GM chat cross ends a handout presentation and keeps player access', async ({ page }) => {
    await openGmGame(page);
    const workspace = await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Раздатка');
    await workspace.getByRole('button', { name: 'Новая раздатка' }).click();
    const editor = workspace.locator('.player-tools-handout-editor');
    await editor.getByLabel('Название').fill('Письмо из пепла');
    await editor.getByRole('button', { name: 'Открыть и показать на столе' }).click();
    await workspace.getByRole('button', { name: 'Закрыть библиотеку' }).click();
    const chat = page.getByLabel('Чат игры');
    await chat.getByRole('button', { name: 'Убрать со стола Письмо из пепла' }).click();
    await expect(chat.getByText('Письмо из пепла', { exact: true })).toHaveCount(0);
    await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Раздатка');
    await expect(editor.getByRole('checkbox')).toBeChecked();
    await expect(editor.getByRole('button', { name: 'Показать на столе', exact: true })).toBeVisible();
  });

  test('persists campaign notes and the complete handout lifecycle', async ({ page }) => {
    await openGmGame(page);
    let workspace = await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Заметки');
    await (await campaignNotes(workspace)).fill('Вернуть капитана в третьем акте.');

    await selectWorkspaceTab(workspace, 'Раздатка');
    await workspace.getByRole('button', { name: 'Новая раздатка' }).click();
    const editor = workspace.locator('.player-tools-handout-editor');
    await editor.getByLabel('Название').fill('Письмо из пепла');
    await editor.getByLabel('Текст').fill('Чернила проявляются только рядом с огнём.');
    await editor.getByRole('checkbox', { name: 'Доступна игрокам' }).check();
    await editor.getByRole('button', { name: 'Показать на столе' }).click();
    await expect(editor.getByRole('button', { name: 'Убрать со стола' })).toBeVisible();
    await waitForStoredMarker(page, 'Чернила проявляются только рядом с огнём.');

    await reloadGamePage(page);
    await expect(workspace).toBeVisible();
    await selectWorkspaceTab(workspace, 'Заметки');
    await expect((await campaignNotes(workspace))).toHaveValue('Вернуть капитана в третьем акте.');
    await selectWorkspaceTab(workspace, 'Раздатка');
    const restoredEditor = workspace.getByRole('region', { name: 'Редактор раздатки Письмо из пепла' });
    await expect(restoredEditor.getByLabel('Текст')).toHaveValue('Чернила проявляются только рядом с огнём.');
    await expect(restoredEditor.getByRole('checkbox', { name: 'Доступна игрокам' })).toBeChecked();
    await expect(restoredEditor.getByRole('button', { name: 'Убрать со стола' })).toBeVisible();

    await restoredEditor.getByRole('button', { name: 'Убрать со стола' }).click();
    await restoredEditor.getByRole('button', { name: 'Действия с раздаткой' }).click();
    await page.getByRole('menuitem', { name: 'Удалить раздатку' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Удалить раздатку «Письмо из пепла»?' });
    await confirmation.getByRole('button', { name: 'Удалить' }).click();
    await expect(workspace.getByRole('button', { name: /Письмо из пепла/ })).toHaveCount(0);
    await waitForStoredMarker(page, 'Письмо из пепла', false);
    await reloadGamePage(page);
    await expect(workspace).toBeVisible();
    await selectWorkspaceTab(workspace, 'Раздатка');
    await expect(workspace.getByRole('button', { name: /Письмо из пепла/ })).toHaveCount(0);
  });

  test('creates and edits a character, then restores it after reload', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openGmGame(page);
    let workspace = await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Персонажи');
    await workspace.getByRole('button', { name: 'Создать героя' }).click();

    const builder = page.getByRole('dialog', { name: 'Новый герой' });
    await builder.getByRole('button', { name: 'Случайный герой' }).click();
    await selectWorkspaceOption(builder, 'Шаги создания', 'Личность');
    await builder.getByLabel('Имя').fill('Эхо Северного ветра');
    await selectWorkspaceOption(builder, 'Шаги создания', 'Итог');
    await builder.getByRole('button', { name: 'Создать', exact: true }).click();
    await expect(builder).toHaveCount(0);

    const editor = workspace.getByLabel('Редактор персонажа');
    await expect(editor.getByRole('heading', { name: 'Эхо Северного ветра', exact: true })).toBeVisible();
    await editor.getByRole('button', { name: 'Править', exact: true }).click();
    await selectWorkspaceOption(editor, 'Разделы листа персонажа', 'Образ');
    const nameField = editor.getByLabel('Имя');
    await nameField.fill('Эхо из Белой башни');
    await expect(nameField).toHaveValue('Эхо из Белой башни');
    await waitForStoredMarker(page, 'Эхо из Белой башни');
    await selectWorkspaceOption(editor, 'Разделы листа персонажа', 'Заметки');
    await editor.getByRole('textbox', { name: 'Заметки персонажа' }).fill('Помнит дорогу, которой больше нет.');
    await waitForStoredMarker(page, 'Помнит дорогу, которой больше нет.');

    await reloadGamePage(page);
    await expect(workspace).toBeVisible();
    await selectWorkspaceTab(workspace, 'Персонажи');
    const backToRoster = workspace.getByRole('button', { name: 'Вернуться к ростеру персонажей', exact: true });
    if (await backToRoster.isVisible()) await backToRoster.click();
    const restoredRoster = workspace.getByLabel('Ростер персонажей');
    const restoredCharacter = restoredRoster.getByRole('button', { name: 'Эхо из Белой башни', exact: true });
    await expect(restoredCharacter).toBeVisible();
    await restoredCharacter.click();
    const restoredEditor = workspace.getByLabel('Редактор персонажа');
    await restoredEditor.getByRole('button', { name: 'Править', exact: true }).click();
    await selectWorkspaceOption(restoredEditor, 'Разделы листа персонажа', 'Заметки');
    await expect(restoredEditor.getByRole('textbox', { name: 'Заметки персонажа' })).toHaveValue('Помнит дорогу, которой больше нет.');
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
  });

  test.describe('controlled no-image class fixture', () => {
    // Routing must stay active after reload rather than being bypassed by the service worker.
    test.use({ serviceWorkers: 'block' });

    test('persists all-materials setting and keeps no-image class choices readable', async ({ page }) => {
      // Keep fallback coverage independent of newly released official artwork.
      await page.route(/\/data\/classes\.json(?:\?|$)/, async route => {
        const response = await route.fetch();
        const payload = await response.json();
        const assassin = payload.data.find((item: { slug: string }) => item.slug === 'playtest-assassin');
        expect(assassin).toBeDefined();
        assassin.image_url = null;
        await route.fulfill({ response, json: payload });
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await openGmGame(page);
      let workspace = await openWorkspace(page);
      await selectSettingsSection(workspace, 'Игра');

      const materialSetting = workspace.getByRole('combobox', { name: 'Доступные материалы', exact: false });
      await materialSetting.selectOption('core');
      await waitForStoredMarker(page, '"contentAccess":"core"');
      await materialSetting.selectOption('all');
      await waitForStoredMarker(page, '"contentAccess":"all"');

      await reloadGamePage(page);
      await expect(workspace).toBeVisible();
      await selectSettingsSection(workspace, 'Игра');
      await expect(materialSetting).toHaveValue('all');

      await selectWorkspaceTab(workspace, 'Персонажи');
      await workspace.getByRole('button', { name: 'Создать героя' }).click();
      const builder = page.getByRole('dialog', { name: 'Новый герой' });
      const classStep = builder.getByRole('group', { name: 'Шаг: Класс' });
      const assassin = classStep.getByRole('button', { name: /^Ассасин / });
      await expect(assassin).toBeVisible();
      await expect(classStep.getByRole('button', { name: /^Боец / })).toBeVisible();
      await expect(classStep.getByRole('button', { name: /^Ведьма / })).toBeVisible();
      await expect(classStep.getByRole('button', { name: /^Колдун / })).toBeVisible();

      await assassin.click();
      const classBody = assassin.locator('.cinematic-card-body');
      const detail = builder.getByLabel('Описание выбора');
      const detailCopy = detail.locator('.cinematic-builder-choice-detail-copy');
      await expect(assassin).toContainText('Клинок + Полночь');
      await expect(assassin.getByText('А', { exact: true })).toBeVisible();
      await expect(detail).toHaveClass(/dh-no-choice-image/);
      expect((await classBody.boundingBox())?.width ?? 0).toBeGreaterThan(120);
      expect(await detailCopy.evaluate((node) => node.clientHeight)).toBeGreaterThan(300);
      await expect(detail).toContainText('Метка Смерти');
    });
  });

  test('exports a campaign and imports the archive back as a real round trip', async ({ page }) => {
    await openGmGame(page);
    let workspace = await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Заметки');
    await (await campaignNotes(workspace)).fill('Контрольная строка из архива.');
    await waitForStoredMarker(page, 'Контрольная строка из архива.');
    await selectSettingsSection(workspace, 'Миры');
    await renameGameRow(page, currentGameRow(workspace), 'Кампания для round-trip');
    await selectSettingsSection(workspace, 'Миры');

    const downloadPromise = page.waitForEvent('download');
    await workspace.getByRole('button', { name: /Действия с миром/ }).click();
    await page.getByRole('menuitem', { name: 'Экспортировать' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.dhworld$/);
    const archivePath = await download.path();
    expect(archivePath).toBeTruthy();

    await selectSettingsSection(workspace, 'Миры');
    await renameGameRow(page, currentGameRow(workspace), 'Испорченная после экспорта');
    await selectWorkspaceTab(workspace, 'Заметки');
    await (await campaignNotes(workspace)).fill('Эта строка должна исчезнуть.');
    await selectSettingsSection(workspace, 'Миры');
    await workspace.locator('input[type="file"][accept*=".dhworld"]').setInputFiles(archivePath!);
    await expect(workspace.getByText(/Мир импортирован:/)).toBeVisible();

    await selectSettingsSection(workspace, 'Миры');
    await expect(currentGameRow(workspace)).toContainText('Кампания для round-trip');
    await selectWorkspaceTab(workspace, 'Заметки');
    await expect((await campaignNotes(workspace))).toHaveValue('Контрольная строка из архива.');
  });

  test('restores a single Bard file into clean storage from a world archive', async ({ page, browser }) => {
    await openGmGame(page);
    await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
    const panel = page.getByRole('group', { name: 'Бард' });
    await panel.getByRole('button', { name: 'Настроить' }).click();
    const dialog = page.getByRole('dialog', { name: 'Фонотека Барда' });
    await dialog.getByRole('checkbox', { name: 'Штурм' }).uncheck();
    await dialog.getByLabel('Загрузить файлы мира').setInputFiles(silentFile('Тишина', 16));
    await expect(dialog.getByRole('checkbox', { name: 'Тишина.wav' })).toBeChecked();
    await dialog.getByRole('button', { name: 'Готово' }).click();
    await panel.getByRole('button', { name: 'Играть: Тишина.wav' }).click();
    await expect(panel.getByText('00:16')).toBeVisible();
    await expect.poll(async () => Number(await panel.getByLabel('Перемотка').getAttribute('max'))).toBeCloseTo(16, 3);
    const workspace = await openWorkspace(page);
    await selectSettingsSection(workspace, 'Миры');
    const downloading = page.waitForEvent('download');
    await workspace.getByRole('button', { name: /Действия с миром/ }).click();
    await page.getByRole('menuitem', { name: 'Экспортировать' }).click();
    const archive = await downloading;
    expect(archive.suggestedFilename()).toMatch(/\.dhworld$/);
    const entries = unzipSync(await readFile((await archive.path())!));
    const archivedAudio = Object.values(entries).filter(bytes => Buffer.from(bytes.subarray(0, 4)).toString() === 'RIFF');
    expect(archivedAudio).toHaveLength(1);
    expect(archivedAudio[0].length).toBe(silentFile('Тишина', 16).buffer.length);
    expect(Object.keys(entries).join(' ')).not.toMatch(/\.(ogg|mp3)|bard:v1:/);
    const clean = await browser.newPage();
    try {
      await openGmGame(clean);
      const target = await openWorkspace(clean);
      await selectSettingsSection(target, 'Миры');
      await target.locator('input[type="file"][accept*=".dhworld"]').setInputFiles((await archive.path())!);
      await expect(target.getByText(/Мир импортирован:/)).toBeVisible();
      await target.getByRole('button', { name: 'Закрыть библиотеку' }).click();
      await clean.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
      const restored = clean.getByRole('group', { name: 'Бард' });
      await expect(restored.getByRole('button', { name: /^Играть: .*\.wav$/ })).toHaveCount(1);
      await expect(restored.getByRole('button', { name: 'Играть: Штурм' })).toHaveCount(0);
      await restored.getByRole('button', { name: 'Играть: Тишина.wav' }).click();
      await expect(restored.getByText('00:16')).toBeVisible();
      await expect.poll(async () => Number(await restored.getByLabel('Перемотка').getAttribute('max'))).toBeCloseTo(16, 3);
    } finally {
      await clean.close();
    }
  });

  test('scene references survive hidden built-ins, reload and switching worlds without copying media', async ({ page }) => {
    await page.route(/\/bard-[A-Za-z0-9]+-[^/]+\.mp3$/, route =>
      route.fulfill({ contentType: 'audio/wav', body: silentFile('standard', 23).buffer }));
    await openGmGame(page);
    const library = await openWorkspace(page);
    await selectWorkspaceTab(library, 'Сцены');
    const choose = library.getByRole('button', { name: 'Из хранилища' });
    const picker = page.getByRole('dialog', { name: 'Выбор файла мира' });
    const checkbox = page.getByRole('checkbox', { name: 'Показывать встроенные ресурсы' });
    await choose.first().click();
    await expect(picker.getByRole('button', { name: /^Выбрать / })).toHaveCount(23);
    await picker.getByLabel('Поиск файлов').fill('Снежный перевал');
    await expect.poll(() => picker.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await picker.getByRole('button', { name: 'Выбрать Снежный перевал' }).click();
    await library.getByRole('button', { name: 'Музыка', exact: true }).click();
    await library.getByRole('button', { name: 'Выбрать трек' }).click();
    await picker.getByRole('button', { name: 'Выбрать Таверна' }).click();
    await waitForStoredMarker(page, 'bard:v1:01');
    await selectSettingsSection(library, 'Файлы');
    await checkbox.uncheck();
    await expect(library.getByText('Файлов пока нет')).toBeVisible();
    await page.reload();
    await expect(checkbox).not.toBeChecked();
    await selectWorkspaceTab(library, 'Сцены');
    await library.getByRole('button', { name: 'Музыка', exact: true }).click();
    await expect(library.getByLabel(/^Редактор сцены /).getByText('Таверна', { exact: true })).toBeVisible();
    await library.getByRole('button', { name: 'Карта', exact: true }).click();
    await choose.first().click();
    await expect(picker.getByText('Файлов пока нет')).toBeVisible();
    await picker.getByRole('button', { name: 'Закрыть выбор файла' }).click();
    await library.getByRole('button', { name: 'Закрыть библиотеку' }).click();
    await expect(page.locator('.player-view__scene-image')).toHaveCSS('background-image', /ridgeborne\.webp/);
    await openWorkspace(page);
    await selectSettingsSection(library, 'Миры');
    const download = page.waitForEvent('download');
    await library.getByRole('button', { name: /Действия с миром/ }).click();
    await page.getByRole('menuitem', { name: 'Экспортировать' }).click();
    const entries = unzipSync(await readFile(await (await download).path()));
    expect(Object.keys(entries).join(' ')).not.toMatch(/\.(ogg|wav|mp3|webp)|bard:v1:/);
    expect(new TextDecoder().decode(entries['data/world.json'])).toContain('bard:v1:01');
    await library.getByRole('button', { name: 'Новый мир', exact: true }).click();
    await expect(library.getByText('Новый мир создан.')).toBeVisible();
    await selectSettingsSection(library, 'Файлы');
    await expect(checkbox).toBeChecked();
    await expect(library.getByRole('heading', { name: 'Таверна', exact: true })).toBeVisible();
    await selectSettingsSection(library, 'Миры');
    await library.getByRole('button', { name: 'Открыть', exact: true }).first().click();
    await expect(library.getByText('Мир открыт.')).toBeVisible();
    await selectSettingsSection(library, 'Файлы');
    await expect(checkbox).not.toBeChecked();
  });

  test('reuses a world image in a scene and protects it while referenced', async ({ page }) => {
    await openGmGame(page);
    const workspace = await openWorkspace(page);
    await selectSettingsSection(workspace, 'Файлы');
    const testMap = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#314b3b"/><path d="M220 -20 Q320 70 230 155 T280 290" fill="none" stroke="#50778a" stroke-width="72"/><path d="M0 135 Q135 105 208 132 T480 160" fill="none" stroke="#b29b70" stroke-width="17"/><rect x="212" y="114" width="85" height="32" rx="4" fill="#885b39"/><g fill="#527451"><circle cx="45" cy="45" r="25"/><circle cx="95" cy="65" r="30"/><circle cx="150" cy="24" r="23"/><circle cx="72" cy="218" r="30"/><circle cx="387" cy="65" r="32"/><circle cx="425" cy="42" r="28"/><circle cx="407" cy="214" r="36"/><circle cx="350" cy="238" r="22"/></g></svg>')).png().toBuffer();
    await workspace.getByLabel('Загрузить файлы мира').setInputFiles([
      {
        name: 'карта-мира.png',
        mimeType: 'image/png',
        buffer: testMap
      },
      { name: 'заметка.txt', mimeType: 'text/plain', buffer: Buffer.from('Контрольный файл') },
      // One silent PCM sample, not a musical recording.
      { name: 'тишина.wav', mimeType: 'audio/wav', buffer: Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000', 'hex') }
    ]);
    await expect(workspace.getByRole('heading', { name: 'заметка.txt' })).toBeVisible();
    await expect(workspace.getByRole('heading', { name: 'тишина.wav' })).toBeVisible();
    await expect(workspace.locator('.dh-card').filter({ hasText: 'карта-мира' }).locator('img')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('world-asset-library.png') });
    const dropped = await page.evaluateHandle(() => {
      const data = new DataTransfer();
      data.items.add(new File(['drag and drop'], 'перенесённый.txt', { type: 'text/plain' }));
      return data;
    });
    await workspace.getByLabel('Файлы локального мира').dispatchEvent('drop', { dataTransfer: dropped });
    await expect(workspace.getByRole('heading', { name: 'перенесённый.txt' })).toBeVisible();
    await workspace.getByRole('button', { name: 'Прочие' }).click();
    await expect(workspace.getByRole('heading', { name: 'заметка.txt' })).toBeVisible();
    await expect(workspace.getByRole('heading', { name: /^карта-мира/ })).not.toBeVisible();
    await workspace.getByRole('button', { name: 'Все', exact: true }).click();
    // WebKit can retain the original PNG when its canvas cannot encode WebP.
    const uploadedImage = workspace.getByRole('heading', { name: /^карта-мира\.(?:png|webp)$/ });
    await expect(uploadedImage).toBeVisible();
    const imageName = (await uploadedImage.textContent())!.trim();

    await selectWorkspaceTab(workspace, 'Сцены');
    await workspace.getByRole('button', { name: 'Из хранилища' }).first().click();
    const picker = page.getByRole('dialog', { name: 'Выбор файла мира' });
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('heading', { name: 'заметка.txt' })).not.toBeVisible();
    await expect(picker.getByRole('heading', { name: 'тишина.wav' })).not.toBeVisible();
    await expect(picker.locator('.dh-card').filter({ hasText: imageName }).locator('img')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('world-asset-picker.png') });
    await picker.getByLabel('Поиск файлов').fill('нет такого файла');
    await expect(picker.getByText('Ничего не найдено')).toBeVisible();
    await picker.getByLabel('Поиск файлов').fill('карта-мира');
    await picker.getByRole('button', { name: `Выбрать ${imageName}` }).click();
    await expect(picker).not.toBeVisible();
    await workspace.getByRole('button', { name: 'Музыка', exact: true }).click();
    await workspace.getByRole('button', { name: 'Выбрать трек' }).click();
    await expect(picker.getByRole('heading', { name: 'тишина.wav' })).toBeVisible();
    await expect(picker.getByRole('heading', { name: imageName })).not.toBeVisible();
    await picker.getByRole('button', { name: 'Выбрать тишина.wav' }).click();
    await expect(picker).not.toBeVisible();
    await selectWorkspaceTab(workspace, 'Раздатка');
    await workspace.getByRole('button', { name: 'Новая раздатка' }).click();
    await workspace.getByRole('button', { name: 'Из хранилища' }).click();
    await picker.getByRole('button', { name: `Выбрать ${imageName}` }).click();
    await expect(picker).not.toBeVisible();
    await expect(workspace.locator('.player-tools-handout-image img')).toHaveAttribute('src', /^blob:/);
    await selectSettingsSection(workspace, 'Файлы');
    await expect(workspace.locator('.dh-card').filter({ hasText: imageName })).toContainText('использований: 2');
    await expect(workspace.getByRole('button', { name: `Удалить ${imageName}` })).toBeDisabled();
    await expect(workspace.getByRole('button', { name: 'Удалить тишина.wav' })).toBeDisabled();
    await workspace.getByRole('button', { name: 'Удалить заметка.txt' }).click();
    await page.getByRole('dialog', { name: 'Удалить «заметка.txt»?' }).getByRole('button', { name: 'Удалить', exact: true }).click();
    await expect(workspace.getByRole('heading', { name: 'заметка.txt' })).not.toBeVisible();
    await reloadGamePage(page);
    const reloaded = page.getByRole('dialog', { name: 'Библиотека игры' });
    await expect(reloaded).toBeVisible();
    await selectSettingsSection(reloaded, 'Файлы');
    await expect(reloaded.getByRole('heading', { name: imageName })).toBeVisible();
    await expect(reloaded.getByRole('button', { name: `Удалить ${imageName}` })).toBeDisabled();
  });

  test('switches between independent project games without mixing their data', async ({ page }) => {
    await openGmGame(page);
    const workspace = await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Заметки');
    await (await campaignNotes(workspace)).fill('Секрет первой кампании');
    await waitForStoredMarker(page, 'Секрет первой кампании');
    await selectSettingsSection(workspace, 'Миры');
    await renameGameRow(page, currentGameRow(workspace), 'Первая кампания');

    await selectSettingsSection(workspace, 'Миры');
    await workspace.getByRole('button', { name: /Действия с миром/ }).click();
    await page.getByRole('menuitem', { name: 'Новая игра' }).click();
    await expect(workspace.getByText('Новая игра создана.')).toBeVisible();
    await selectSettingsSection(workspace, 'Миры');
    await renameGameRow(page, currentGameRow(workspace), 'Вторая кампания');
    await selectWorkspaceTab(workspace, 'Заметки');
    await (await campaignNotes(workspace)).fill('Секрет второй кампании');
    await waitForStoredMarker(page, 'Секрет второй кампании');

    await selectSettingsSection(workspace, 'Миры');
    const games = workspace.getByLabel(/^Игры мира /);
    const firstGame = games.locator('.dh-list-item').filter({ hasText: 'Первая кампания' });
    const secondGame = games.locator('.dh-list-item').filter({ hasText: 'Вторая кампания' });
    await expect(firstGame).toBeVisible();
    await expect(secondGame).toContainText('Текущая');
    await firstGame.getByRole('button', { name: 'Открыть' }).click();
    await expect(workspace.getByText('Игра открыта.')).toBeVisible();

    await selectSettingsSection(workspace, 'Миры');
    await expect(currentGameRow(workspace)).toContainText('Первая кампания');
    await selectWorkspaceTab(workspace, 'Заметки');
    await expect((await campaignNotes(workspace))).toHaveValue('Секрет первой кампании');

    await selectSettingsSection(workspace, 'Миры');
    await secondGame.getByRole('button', { name: 'Действия с игрой Вторая кампания' }).click();
    await page.getByRole('menuitem', { name: 'Удалить' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Удалить игру «Вторая кампания»?' });
    await confirmation.getByRole('button', { name: 'Удалить' }).click();
    await expect(workspace.getByText('Игра удалена.')).toBeVisible();
    await expect(games.locator('.dh-list-item').filter({ hasText: 'Вторая кампания' })).toHaveCount(0);
  });

  test('creates, restores, uses and deletes a homebrew adversary', async ({ page }) => {
    await openGmFromLobby(page);
    const workspace = await openWorkspace(page);
    await selectWorkspaceTab(workspace, 'Справочник');
    const collections = workspace.getByLabel('Коллекции справочника');
    await collections.getByRole('button', { name: 'Противники' }).click();
    await expect.poll(() => workspace.locator('.player-library-card').count()).toBeGreaterThan(0);
    await workspace.getByRole('button', { name: 'Создать' }).click();

    const customEditor = workspace.locator('.player-compendium-editor');
    await customEditor.getByLabel('Кратко').fill('Идёт на звон разбитых обещаний.');
    await customEditor.getByLabel('Сложность').fill('15');
    await customEditor.getByLabel('Название', { exact: true }).fill('Стеклянный паломник');
    await customEditor.getByLabel('Тип', { exact: true }).selectOption('horde');
    await expect(customEditor.getByLabel('Противников на Рану')).toHaveValue('1');
    await expect(customEditor.getByLabel('Название', { exact: true })).toHaveValue('Стеклянный паломник');
    await expect(customEditor.getByLabel('Кратко')).toHaveValue('Идёт на звон разбитых обещаний.');
    await customEditor.getByRole('button', { name: 'Сохранить' }).click();
    await expect(customEditor.getByText('Материал сохранён.')).toBeVisible();
    await waitForStoredCustomAdversary(page, 'Стеклянный паломник', true);
    const customSlug = await storedCustomAdversarySlug(page, 'Стеклянный паломник');

    await workspace.getByRole('button', { name: 'Создать', exact: true }).click();
    await expect(customEditor.getByLabel('Название', { exact: true })).toHaveValue('');
    await customEditor.getByRole('button', { name: 'Отмена', exact: true }).click();

    await page.evaluate((slug) => { window.location.hash = `/library/compendium/adversaries/${slug}`; }, customSlug);
    const routedDetail = workspace.getByLabel('Полная запись компендиума');
    await expect(routedDetail.getByRole('heading', { name: 'Стеклянный паломник' })).toBeVisible();
    await expect((await sourceFilters(workspace)).getByRole('button', { name: 'Все' })).toHaveAttribute('aria-pressed', 'true');
    await (await sourceFilters(workspace)).getByRole('button', { name: 'Свои' }).click();
    await workspace.getByLabel('Поиск по справочнику').fill('Стеклянный паломник');
    await workspace.locator('.player-library-card').filter({ hasText: 'Стеклянный паломник' }).click();
    const createdDetail = workspace.getByLabel('Полная запись компендиума');
    await createdDetail.getByRole('button', { name: 'Подготовить' }).click();
    await expect(createdDetail.getByRole('button', { name: 'Подготовлено' })).toBeDisabled();
    await waitForStoredPreparedAdversary(page, 'Стеклянный паломник');

    await reloadGamePage(page);
    await expect(workspace).toBeVisible();
    await selectWorkspaceTab(workspace, 'Справочник');
    await collections.getByRole('button', { name: 'Противники' }).click();
    await (await sourceFilters(workspace)).getByRole('button', { name: 'Свои' }).click();
    await workspace.getByLabel('Поиск по справочнику').fill('Стеклянный паломник');
    const result = workspace.locator('.player-library-card').filter({ hasText: 'Стеклянный паломник' });
    await expect(result).toHaveCount(1);
    await expect(result).toContainText(/Сложность\s*15/);
    await result.click();
    const detail = workspace.getByLabel('Полная запись компендиума');
    await expect(detail).toContainText(/Сложность\s*15/);
    await expect(detail).toContainText('Идёт на звон разбитых обещаний.');
    await detail.getByRole('button', { name: 'Редактировать' }).click();
    const restoredEditor = workspace.locator('.player-compendium-editor');
    await expect(restoredEditor.getByLabel('Название', { exact: true })).toHaveValue('Стеклянный паломник');
    await restoredEditor.getByRole('button', { name: 'Удалить материал' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Удалить «Стеклянный паломник»?' });
    await confirmation.getByRole('button', { name: 'Удалить' }).click();
    await expect(restoredEditor).toHaveCount(0);
    await waitForStoredCustomAdversary(page, 'Стеклянный паломник', false);
    await waitForStoredPreparedAdversary(page, 'Стеклянный паломник');
    await reloadGamePage(page);
    await expect(workspace).toBeVisible();
    await workspace.getByRole('button', { name: 'Закрыть библиотеку' }).click();
    await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Подготовлено' }).click();
    await expect(page.getByRole('region', { name: 'Подготовлено' }).getByText('Стеклянный паломник')).toBeVisible();
    await openGameLibrary(page);
    await expect(workspace).toBeVisible();
    await selectWorkspaceTab(workspace, 'Справочник');
    await collections.getByRole('button', { name: 'Противники' }).click();
    await (await sourceFilters(workspace)).getByRole('button', { name: 'Свои' }).click();
    await workspace.getByLabel('Поиск по справочнику').fill('Стеклянный паломник');
    await expect(workspace.locator('.player-library-card').filter({ hasText: 'Стеклянный паломник' })).toHaveCount(0);
  });
});
