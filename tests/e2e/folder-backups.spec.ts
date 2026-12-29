import { test, expect, type Page } from '@playwright/test';
import { installDeterministicP2PTransport } from './game-route-helpers';

const control = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const versions = (page: Page) => page.getByRole('list', { name: 'Проверенные версии' }).getByRole('listitem');

async function lobby(page: Page) {
  await page.goto('/');
  await control(page, 'Мои миры').click();
  await control(page, 'Новый мир').click();
  await expect(page.getByText('Новый мир создан.')).toBeVisible();
  await control(page, 'Резервные копии').click();
}

async function picker(page: Page) {
  // Chromium can exercise the real file, stream and IDB handle implementations
  // in an isolated profile. Substitute only the OS chooser with an OPFS folder.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', {
      value: async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Play QA', { create: true })
    });
  });
}

async function files(page: Page) {
  return page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Play QA');
    const names: string[] = [];
    for await (const name of dir.keys()) names.push(name);
    return names.sort();
  });
}

test.beforeEach(async ({ page }) => {
  await installDeterministicP2PTransport(page);
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
});

test('saved handle, verified rotation, foreign and externally changed files, disconnect', async ({ page }, info) => {
  await picker(page);
  await lobby(page);
  await control(page, 'Выбрать папку').click();
  await expect(versions(page)).toHaveCount(1);
  const [first] = await files(page);
  await page.reload();
  await control(page, 'Мои миры').click();
  await control(page, 'Резервные копии').click();
  await expect(versions(page)).toHaveCount(1);
  for (const count of [2, 3, 3]) {
    await control(page, 'Создать копию сейчас').click();
    await expect(versions(page)).toHaveCount(count);
    await expect(control(page, 'Создать копию сейчас')).toBeEnabled();
  }
  const three = await files(page);
  expect(three).toHaveLength(3);
  expect(three).not.toContain(first);
  await page.screenshot({ path: info.outputPath('backup-desktop.png') });
  await page.evaluate(async (name) => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('Play QA');
    for (const path of [name, 'other.dhworld']) {
      const w = await (await folder.getFileHandle(path, { create: true })).createWritable();
      await w.write('untouched');
      await w.close();
    }
  }, three[0]);
  await versions(page).last().getByRole('button', { name: 'Сравнить' }).click();
  await expect(page.getByText(/Копия была изменена/)).toBeVisible();
  await control(page, 'Создать копию сейчас').click();
  await expect(control(page, 'Создать копию сейчас')).toBeEnabled();
  await expect(versions(page)).toHaveCount(3);
  const after = await files(page);
  expect(after).toHaveLength(5);
  expect(after).toContain(three[0]);
  expect(after).toContain('other.dhworld');
  await versions(page).first().getByRole('button', { name: 'Сравнить' }).click();
  await expect(page.getByText('Содержимое совпадает')).toBeVisible();
  await control(page, 'Открыть отдельным миром').click();
  await expect(page.getByText(/Копия восстановлена как отдельный мир/)).toBeVisible();
  const worlds = page.getByRole('combobox', { name: 'Мир для копирования' });
  await expect(worlds.locator('option')).toHaveCount(2);
  await worlds.selectOption({ index: 1 });
  await control(page, 'Отключить').click();
  await expect(control(page, 'Выбрать папку')).toBeVisible();
  expect(await files(page)).toEqual(after);
});

test('15 minute clock checks persisted changes only, including a world rename', async ({ page }) => {
  await page.clock.install();
  await picker(page);
  await lobby(page);
  await control(page, 'Выбрать папку').click();
  await expect(versions(page)).toHaveCount(1);
  await expect(control(page, 'Создать копию сейчас')).toBeEnabled();
  const initial = await files(page);
  await page.clock.fastForward(901_000);
  await expect(control(page, 'Создать копию сейчас')).toBeEnabled();
  expect(await files(page)).toEqual(initial);
  await control(page, 'Миры').click();
  await page.getByRole('button', { name: /^Действия с миром / }).first().click();
  await page.getByRole('menuitem', { name: 'Переименовать' }).click();
  await page.getByRole('textbox', { name: 'Название мира' }).fill('После сессии');
  await control(page, 'Сохранить').click();
  await expect(control(page, 'Действия с миром После сессии')).toBeVisible();
  await control(page, 'Резервные копии').click();
  await page.clock.fastForward(840_000);
  expect(await files(page)).toEqual(initial);
  await page.clock.fastForward(61_000);
  await expect(versions(page)).toHaveCount(2);
  const updated = (await files(page)).find(name => !initial.includes(name))!;
  const archive = await page.evaluate(async name => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('Play QA');
    return Array.from(new Uint8Array(await (await (await folder.getFileHandle(name)).getFile()).arrayBuffer()));
  }, updated);
  const event = page.waitForEvent('filechooser');
  await control(page, 'Из файла').click();
  await (await event).setFiles({ name: updated, mimeType: 'application/zip', buffer: Buffer.from(archive) });
  await control(page, 'Открыть отдельным миром').click();
  await expect(page.getByText(/Мир импортирован/)).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Мир для копирования' }).locator('option')).toHaveCount(2);
  await expect(control(page, 'Выбрать папку')).toBeVisible();
});

test('lost permission, quota and damaged write never replace a verified copy', async ({ page }, info) => {
  await picker(page);
  await lobby(page);
  await control(page, 'Выбрать папку').click();
  await expect(versions(page)).toHaveCount(1);
  const initial = await files(page);
  await page.evaluate(() => {
    const proto = FileSystemHandle.prototype;
    Object.defineProperty(proto, 'queryPermission', { configurable: true, value: async () => 'prompt' });
    Object.defineProperty(proto, 'requestPermission', { value: async () => {
      Object.defineProperty(proto, 'queryPermission', { value: async () => 'granted' });
      return 'granted';
    } });
  });
  await control(page, 'Создать копию сейчас').click();
  await expect(page.getByText(/Нет доступа к папке/)).toBeVisible();
  await expect(versions(page)).toHaveCount(1);
  expect(await files(page)).toEqual(initial);
  await page.screenshot({ path: info.outputPath('backup-permission.png') });
  await control(page, 'Разрешить доступ').click();
  await expect(versions(page)).toHaveCount(2);
  await page.evaluate(() => {
    const original = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function () {
      FileSystemFileHandle.prototype.createWritable = original;
      throw new DOMException('', 'QuotaExceededError');
    };
  });
  await control(page, 'Создать копию сейчас').click();
  await expect(page.getByText(/Недостаточно места/)).toBeVisible();
  await expect(versions(page)).toHaveCount(2);
  expect(await files(page)).toHaveLength(2);
  await page.evaluate(() => {
    const original = FileSystemWritableFileStream.prototype.write;
    FileSystemWritableFileStream.prototype.write = function () { return original.call(this, 'damaged'); };
  });
  await control(page, 'Создать копию сейчас').click();
  await expect(page.getByText(/Не удалось записать или проверить/)).toBeVisible();
  await expect(versions(page)).toHaveCount(2);
  expect(await files(page)).toContain(initial[0]);
});

test('two tabs make only one scheduled copy of the same edit', async ({ page, context }) => {
  const other = await context.newPage();
  await context.clock.install({ time: new Date('2026-08-30T12:00:00Z') });
  await picker(page);
  await picker(other);
  await other.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await lobby(page);
  await control(page, 'Выбрать папку').click();
  await expect(versions(page)).toHaveCount(1);
  await installDeterministicP2PTransport(other);
  await other.goto('/');
  await control(other, 'Мои миры').click();
  await control(other, 'Резервные копии').click();
  await expect(versions(other)).toHaveCount(1);
  await control(page, 'Миры').click();
  await page.getByRole('button', { name: /^Действия с миром / }).first().click();
  await page.getByRole('menuitem', { name: 'Переименовать' }).click();
  await page.getByRole('textbox', { name: 'Название мира' }).fill('Один мир');
  await control(page, 'Сохранить').click();
  await expect(control(page, 'Действия с миром Один мир')).toBeVisible();
  await control(page, 'Резервные копии').click();
  await context.clock.fastForward(905_000);
  for (const tab of [page, other]) {
    await expect(versions(tab)).toHaveCount(2);
    await expect(control(tab, 'Создать копию сейчас')).toBeEnabled();
  }
  expect(await files(page)).toHaveLength(2);
  await control(other, 'Отключить').click();
  await expect(control(page, 'Выбрать папку')).toBeVisible();
});
