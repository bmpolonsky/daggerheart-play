import { cardReader } from './card-reader-helpers';
import { expect, test } from '@playwright/test';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument, openFilledGmGame } from './filled-game-helpers';
import { openGmGame } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';
import { createInventoryItem, createWeapon } from '../../src/domain/rules/factories';

const name = 'QA Рунический клинок';

test('weapon moves to read-only inventory and back without losing editable attack metadata', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openGmGame(page);
  const document = createPopulatedGameDocument();
  const character = document.files['data/characters.json'].entities['e2e-character-cadsuane'];
  character.weapons = [createWeapon({
    id: 'qa-weapon-roundtrip', name, sourceId: 'custom-qa', sourceSlug: 'qa-runic', category: 'secondary',
    trait: 'finesse', range: 'Close', damageFormula: '2d8+3', damageType: 'mixed',
    burden: 'one-handed', featureText: 'Свойство QA клинка', notes: 'Отдельная заметка QA'
  })];
  character.inventory = [];
  await importGameDocument(page, document, 'weapon-equipment.dhgame');
  await page.getByLabel('Участники сцены').locator('.player-roster__item').filter({ hasText: filledCharacterName }).first().click();
  const sheet = page.getByLabel('Персонаж игрока');
  await sheet.getByRole('button', { name, exact: true }).click();
  const unequip = cardReader(page).getByRole('button', { name: `Снять оружие ${name}`, exact: true });
  await expect(unequip).toHaveCount(1);
  await unequip.click();
  await expect(unequip).toHaveCount(0);
  await sheet.getByRole('button', { name, exact: true }).click();
  await expect(cardReader(page).getByRole('button', { name: `Надеть оружие ${name}`, exact: true })).toHaveCount(1);

  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
  await library.getByRole('navigation', { name: 'Ростер персонажей' }).getByRole('button', { name: filledCharacterName, exact: true }).click();
  const editor = library.getByRole('region', { name: 'Редактор персонажа' });
  await editor.getByRole('button', { name: 'Править', exact: true }).click();
  await selectWorkspaceOption(editor, 'Разделы листа персонажа', 'Снаряжение');
  await expect(editor.getByRole('button', { name: `Надеть оружие ${name}`, exact: true })).toHaveCount(1);
  await expect(editor.getByLabel('Количество', { exact: true })).toHaveCount(0);
  await expect(editor.getByLabel('Название', { exact: true })).toHaveCount(0);
  await editor.getByRole('button', { name: `Надеть оружие ${name}`, exact: true }).click();
  await expect(editor.getByRole('button', { name: `Надеть оружие ${name}`, exact: true })).toHaveCount(0);
  const weaponEditor = editor.locator('details.character-editor-item').filter({ hasText: name });
  await weaponEditor.locator('summary').click();
  await expect(editor.getByRole('button', { name: `Снять оружие ${name}`, exact: true })).toHaveCount(1);
  await expect(weaponEditor.getByRole('combobox', { name: 'Характеристика', exact: true })).toHaveValue('finesse');
  await expect(weaponEditor.getByLabel('Урон', { exact: true })).toHaveValue('2d8+3');
  await expect(weaponEditor.getByRole('combobox', { name: 'Занятость', exact: true })).toHaveValue('one-handed');
  await expect(weaponEditor.getByLabel('Источник', { exact: true })).toHaveValue('qa-runic');
  await expect(weaponEditor.getByLabel('Свойство', { exact: true })).toHaveValue('Свойство QA клинка');
});

test('wizard explicit no-secondary choice survives a two-handed primary and back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFilledGmGame(page);
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
  await library.getByRole('button', { name: 'Создать героя', exact: true }).click();
  const builder = page.getByRole('dialog', { name: 'Новый герой', exact: true });
  await builder.getByRole('button', { name: 'Случайный герой', exact: true }).click();
  await builder.getByRole('button', { name: 'Экипировка', exact: true }).click();
  const equipment = builder.getByRole('group', { name: 'Шаг: Стартовая экипировка', exact: true });
  const chooseHand = (name: RegExp) => equipment.getByRole('group', { name: 'Комплект' }).getByRole('button', { name }).click();
  await chooseHand(/^Оружие/);
  const sword = equipment.getByRole('button', { name: /^Палаш / });
  await sword.click();
  await chooseHand(/^Вторая рука/);
  const none = equipment.getByRole('button', { name: 'Без второго оружия', exact: true });
  await none.click();
  await chooseHand(/^Оружие/);
  await equipment.getByRole('button', { name: /^Длинный Лук / }).click();
  await expect(none).toHaveCount(0);
  await expect(equipment.getByRole('button', { name: /^Вторая рука/ })).toBeDisabled();
  await sword.click();
  await chooseHand(/^Вторая рука/);
  await expect(none).toHaveClass(/dh-is-selected/);
  await builder.getByRole('button', { name: 'Итог', exact: true }).click();
  await expect(builder.getByRole('button', { name: 'Создать', exact: true })).toBeEnabled();
});

test('a beastform attack shows effective damage and cannot be stowed as an inventory weapon', async ({ page }) => {
  await openGmGame(page);
  const document = createPopulatedGameDocument();
  const character = document.files['data/characters.json'].entities['e2e-character-cadsuane'];
  character.proficiency = 2;
  character.activeBeastform = {
    slug: 'qa-beast', name: 'QA Звероформа', tier: 1, level: 1,
    evasionModifier: 0, traitType: 'agility', traitBonus: 0,
    attackTrait: 'agility', attackRange: 'Melee', attackFormula: '1d6+2',
    attackDamageType: 'physical', featureText: '', activatedAt: '2026-10-27T09:00:00.000Z'
  };
  await importGameDocument(page, document, 'beastform-effective-damage.dhgame');
  await page.locator('.player-roster__item').filter({ hasText: filledCharacterName }).first().click();
  const sheet = page.getByLabel('Персонаж игрока');
  const attack = sheet.locator('.dh-list-item').filter({ hasText: 'QA Звероформа: атака' });
  await expect(attack).toContainText('2d6+2');
  await attack.click();
  await expect(cardReader(page).getByRole('button', { name: /^Снять оружие/ })).toHaveCount(0);
  await expect(cardReader(page).getByRole('button', { name: 'Атака', exact: true })).toHaveCount(1);
  await expect(cardReader(page).getByRole('button', { name: 'Урон', exact: true })).toHaveCount(1);
});

test('stored weapon can be discarded directly while both hands are occupied', async ({ page }) => {
  await openGmGame(page);
  const document = createPopulatedGameDocument();
  const character = document.files['data/characters.json'].entities['e2e-character-cadsuane'];
  character.weapons = [createWeapon({ id: 'qa-bow', name: 'QA Двуручный лук', burden: 'two-handed', category: 'primary' })];
  const stowed = createWeapon({ id: 'qa-stowed', name: 'QA Запасной клинок', burden: 'one-handed', category: 'secondary' });
  character.inventory = [createInventoryItem({ id: 'qa-stowed-item', name: stowed.name, quantity: 1, weapon: stowed })];
  await importGameDocument(page, document, 'stored-weapon-delete.dhgame');
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
  await library.getByLabel('Ростер персонажей').getByRole('button', { name: filledCharacterName, exact: true }).click();
  const editor = library.getByLabel('Редактор персонажа');
  await selectWorkspaceOption(editor, 'Разделы листа персонажа', 'Снаряжение');
  await expect(editor).toContainText('Базовый урон:');
  await editor.getByRole('button', { name: 'Править', exact: true }).click();
  const remove = editor.getByRole('button', { name: 'Удалить предмет QA Запасной клинок', exact: true });
  await expect(remove).toHaveCount(1);
  await remove.click();
  await expect(editor.getByRole('button', { name: 'Надеть оружие QA Запасной клинок', exact: true })).toHaveCount(0);
  await editor.locator('details.character-editor-item > summary').filter({ hasText: 'QA Двуручный лук' }).click();
  await expect(editor.getByRole('button', { name: 'Снять оружие QA Двуручный лук', exact: true })).toHaveCount(1);
});
