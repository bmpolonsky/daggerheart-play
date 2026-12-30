import { expect, test } from '@playwright/test';
import { createPopulatedGameDocument, filledAdversaryName, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { openGmGame } from './game-route-helpers';

test('GM uses selected enemy attacks and abilities in the same card tray', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openGmGame(page);
  const doc = createPopulatedGameDocument();
  const adversary = doc.files['data/encounter.json'].adversaries['e2e-adversary-ooze'];
  adversary.standardAttack = { name: 'Когти', range: 'Вплотную', damageFormula: '1d8+2', damageType: 'physical' };
  adversary.features = [
    { id: 'qa-feature', name: 'Липкий удар', kind: 'action', text: 'Нанесите 1d6 физического урона.' },
    { id: 'qa-fear', name: 'Деление', kind: 'fear', cost: 'Страх 1', text: 'Потратьте Страх, чтобы разделиться.' },
    { id: 'qa-passive', name: 'Клейкая масса', kind: 'passive', text: 'Противник замедляется.' }
  ];
  await importGameDocument(page, doc, 'enemy-deck.dhgame');
  const scene = page.getByLabel('Игровая сцена', { exact: true });
  await scene.getByRole('button', { name: filledAdversaryName, exact: true }).click();
  const toggle = page.getByRole('button', { name: 'Показать колоду', exact: true });
  if (await toggle.isVisible()) await toggle.click();
  const tray = page.getByRole('region', { name: 'Карты противника' });
  const reader = page.locator('article[data-hand]');
  await expect(tray.getByRole('button', { name: 'Когти', exact: true })).toBeVisible();
  await expect(tray.getByRole('button', { name: 'Липкий удар', exact: true })).toBeVisible();
  await expect(tray.getByRole('button', { name: 'Клейкая масса', exact: true })).toBeVisible();
  await expect(tray.getByRole('button', { name: 'Настроить колоду' })).toHaveCount(0);
  await expect(tray.getByRole('button', { name: 'Набор карт и Хранилище' })).toHaveCount(0);
  await tray.getByRole('button', { name: 'Деление', exact: true }).hover();
  await expect(reader).toContainText('Потратьте Страх');
  await expect(reader).not.toContainText('Страх 1');
  await tray.getByRole('button', { name: 'Липкий удар', exact: true }).hover();
  await expect(reader).toContainText('Нанесите');
  await tray.getByRole('button', { name: 'Липкий удар', exact: true }).click();
  await expect(reader).toHaveAttribute('data-pinned', 'true');
  await page.screenshot({ path: info.outputPath('ability.png') });
  await reader.getByRole('button', { name: /1d6/ }).click();
  await expect(page.getByLabel('Исполнитель броска')).toHaveValue('adversary:e2e-adversary-ooze');
  await expect(page.getByLabel('Подготовленные кости').getByRole('button', { name: 'Убрать d6' })).toBeVisible();
  await page.getByRole('button', { name: 'Скрыть панель костей', exact: true }).click();
  await expect(page.locator('.unified-roll-composer')).not.toBeVisible();
  await tray.getByRole('button', { name: 'Когти', exact: true }).click();
  await expect(reader.locator('dl')).toContainText('Атака+1');
  await expect(reader.locator('dl')).toContainText('ДистанцияВплотную');
  await expect(reader.locator('dl')).toContainText('Урон1d8+2 физический');
  await expect(reader.getByLabel('Действия карты')).toHaveCSS('justify-content', 'flex-start');
  await page.screenshot({ path: info.outputPath('attack-card.png') });
  await reader.getByRole('button', { name: 'Атака', exact: true }).click();
  await expect(page.locator('.unified-roll-composer')).toBeVisible();
  await expect(page.getByLabel('Исполнитель броска')).toHaveValue('adversary:e2e-adversary-ooze');
  await expect(page.getByLabel('Подготовленные кости').getByRole('button', { name: 'Убрать d20' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('attack.png') });
  await page.getByRole('button', { name: 'Скрыть панель костей', exact: true }).click();
  await reader.getByRole('button', { name: 'Урон', exact: true }).click();
  await expect(page.getByLabel('Подготовленные кости').getByRole('button', { name: 'Убрать d8' })).toBeVisible();
  await page.getByRole('button', { name: 'Скрыть панель костей', exact: true }).click();
  await scene.getByRole('button', { name: filledCharacterName, exact: true }).click();
  await expect(page.getByRole('region', { name: 'Карты персонажа' })).toBeVisible();
  await expect(tray).toHaveCount(0);
  await expect(reader).toHaveCount(0);
});
