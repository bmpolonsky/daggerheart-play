import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installDeterministicP2PTransport } from './game-route-helpers';

const control = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('unsupported browser keeps file export and safe import on mobile', async ({ page, browserName }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installDeterministicP2PTransport(page);
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  if (browserName === 'chromium') await page.addInitScript(() => Object.defineProperty(window, 'showDirectoryPicker', { value: undefined }));
  await page.goto('/');
  await control(page, 'Мои миры').click();
  await control(page, 'Новый мир').click();
  await expect(page.getByText('Новый мир создан.')).toBeVisible();
  await control(page, 'Резервные копии').click();
  await expect(page.getByText(/Автокопии в папку недоступны/)).toBeVisible();
  await expect(control(page, 'Выбрать папку')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('backup-fallback.png') });
  const download = page.waitForEvent('download');
  await control(page, 'Скачать архив').click();
  const data = await readFile(await (await download).path());
  const damaged = Buffer.from(data);
  damaged[50] ^= 1;
  const restore = async (buffer: Buffer) => {
    const event = page.waitForEvent('filechooser');
    await control(page, 'Из файла').click();
    await (await event).setFiles({ name: 'backup.dhworld', mimeType: 'application/zip', buffer });
  };
  const options = page.locator('select option');
  const before = await options.count();
  await restore(damaged);
  await expect(page.getByText(/CRC32/)).toBeVisible();
  await expect(options).toHaveCount(before);
  await restore(data);
  await expect(page.getByText('Содержимое совпадает')).toBeVisible();
  await expect(options).toHaveCount(before);
  await control(page, 'Открыть отдельным миром').click();
  await expect(page.getByText(/Мир импортирован/)).toBeVisible();
  await expect(options).toHaveCount(before + 1);
});
