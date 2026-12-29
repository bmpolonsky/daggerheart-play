import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { mapRawEquipmentItem } from '../../src/domain/content/mappers';
import { equipmentItemToWeaponOption, weaponToInput } from '../../src/domain/rules/equipment';
import { createWeapon } from '../../src/domain/rules/factories';
import { createPopulatedGameDocument, filledCharacterName } from './filled-game-helpers';

test('rapier and whip reserve room for stats, rules and macros at the same card size', async ({ page }) => {
  const game = createPopulatedGameDocument();
  const hero = game.files['data/characters.json'].entities['e2e-character-cadsuane'];
  const equipment = JSON.parse(readFileSync('public/data/equipment.json', 'utf8')).data;
  hero.weapons = ['rapier', 'whip'].map((slug) => {
    const raw = equipment.find((item: { slug: string }) => item.slug === slug);
    const option = equipmentItemToWeaponOption(mapRawEquipmentItem(raw))!;
    return createWeapon(weaponToInput(option));
  });
  hero.domainCards = [];
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Сменить').click();
  const [file] = await Promise.all([page.waitForEvent('filechooser'), button('Импорт').click()]);
  await file.setFiles({ name: 'weapons.dhgame', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(game)) });
  await expect(page.getByText('Мир импортирован: weapons.dhgame')).toBeVisible();
  await button('Закрыть миры').click();
  await button('Открыть игру').click();
  await page.getByRole('region', { name: 'Игровая сцена' }).getByRole('button', { name: filledCharacterName }).click();
  await button('Показать колоду').click();

  const tray = page.getByRole('region', { name: 'Карты персонажа' });
  for (const [width, height] of [[1280, 800], [1024, 650], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    if (width === 390) await page.getByText('Сцена', { exact: true }).first().click();
    for (const name of ['Рапира', 'Хлыст']) {
      const card = tray.getByRole('button', { name, exact: true });
      await card.hover();
      const reader = page.getByRole('article', { name, exact: true });
      const paper = reader.getByLabel('Текст карты');
      await expect(reader).toHaveAttribute('data-pinned', 'false');
      await expect(paper.locator('.player-domain-card-macro').first()).toBeVisible();
      const box = await paper.boundingBox();
      await card.click();
      await expect(reader).toHaveAttribute('data-pinned', 'true');
      expect(await paper.boundingBox()).toEqual(box);
      expect(await paper.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
      if (width === 320) {
        // On short screens the artwork and rules scroll together, independently of the controls.
        const face = paper.locator('..');
        const overflow = await face.evaluate((el) => el.scrollHeight - el.clientHeight);
        expect(overflow).toBeGreaterThan(0);
        await paper.press('End');
        await expect.poll(() => face.evaluate((el) => el.scrollTop)).toBeGreaterThanOrEqual(overflow - 1);
        await expect(paper.locator('.player-domain-card-macro').last()).toBeInViewport();
        await expect(reader.getByRole('button', { name: 'Атака', exact: true })).toBeInViewport();
        await paper.press('Home');
        await expect.poll(() => face.evaluate((el) => el.scrollTop)).toBe(0);
      }
      const label = reader.getByText('Оружие', { exact: true });
      const close = await button('Закрыть карту').boundingBox();
      expect((await label.boundingBox())!.y).toBeGreaterThan(close!.y + close!.height);
      const center = await label.evaluate((el) => {
        const plaque = el.parentElement!.querySelector('img')!.getBoundingClientRect();
        const text = el.getBoundingClientRect();
        return [(text.x + text.width / 2 - plaque.x) / plaque.width, (text.y + text.height / 2 - plaque.y) / plaque.height];
      });
      expect(center[0]).toBeCloseTo(0.783, 2);
      expect(center[1]).toBeCloseTo(0.642, 1);
      await expect(reader.getByRole('button', { name: 'Атака', exact: true })).toBeInViewport();
      await button('Закрыть карту').click();
    }
  }
});
