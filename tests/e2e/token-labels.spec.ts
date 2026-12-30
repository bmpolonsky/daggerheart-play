import { expect, test } from '@playwright/test';
import { openGmGame } from './game-route-helpers';
import { createPopulatedGameDocument, filledAdversaryName, filledCharacterName, importGameDocument } from './filled-game-helpers';

test('GM sees player names on compact clickable map labels and adversary details only on hover or click', async ({page}) => {
  await page.addInitScript(()=>{HTMLMediaElement.prototype.play=async()=>{};});
  await page.setViewportSize({ width: 1440, height: 900 });
  await openGmGame(page);
  const document = createPopulatedGameDocument();
  document.files['data/characters.json'].entities['e2e-character-cadsuane'].playerName = 'Previous name';
  await importGameDocument(page, document);
  const stage = page.getByLabel('Игровая сцена');
  const hero = stage.getByRole('button', {name: filledCharacterName, exact: true});
  const enemy = stage.getByRole('button', {name: filledAdversaryName, exact: true});
  await expect(hero.locator('footer')).toContainText('Игрок 1');
  await expect(hero.locator('footer')).not.toContainText('Уровень');
  await expect(enemy.locator('footer')).toHaveText(filledAdversaryName);
  await expect(enemy).toHaveAttribute('title', /Ранг/);
  await expect(enemy.locator('footer')).toHaveCSS('pointer-events','none');
  await enemy.click();
  await expect(enemy).toHaveClass(/dh-is-selected/);
  await expect.poll(async()=> Number((await enemy.evaluate(el=>getComputedStyle(el).zIndex)))).toBeGreaterThan(2);
});
