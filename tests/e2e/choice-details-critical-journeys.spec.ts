import { expect, test, type Locator } from '@playwright/test';
import { selectWorkspaceOption } from './tools-helpers';

async function expectSeparateAction(action: Locator) {
  await action.scrollIntoViewIfNeeded();
  await expect(action).toHaveText('Подробнее');
  const layout = await action.evaluate(button => {
    const card = button.previousElementSibling!;
    const bounds = card.getBoundingClientRect();
    const copy = card.querySelector('.cinematic-card-body') ?? card.querySelector('.cinematic-card-meta') ?? card.lastElementChild!;
    const rect = button.getBoundingClientRect();
    return {
      sibling: card.matches('button.dh-choice-card'),
      below: rect.top >= copy.getBoundingClientRect().bottom - 1,
      right: rect.right <= bounds.right && rect.right >= bounds.right - 12,
      inside: rect.left >= bounds.left && rect.bottom <= bounds.bottom && rect.right <= innerWidth,
      readable: button.scrollWidth <= button.clientWidth + 1 && rect.height >= 36,
    };
  });
  expect(layout).toEqual({ sibling: true, below: true, right: true, inside: true, readable: true });
}

for (const [width, height] of [[320, 568], [390, 844], [1366, 768]]) {
  test('printed choices and mixed ancestry preserve accessible keyboard interactions at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    for (const name of ['Игрок', 'Играть без комнаты', 'Создать персонажа']) {
      await page.getByRole('button', { name, exact: true }).last().click();
    }
    const wizard = page.getByRole('dialog', { name: 'Новый герой', exact: true });
    const go = (step: string) => selectWorkspaceOption(wizard, 'Шаги создания', step);
    const button = (name: string) => wizard.getByRole('button', { name, exact: true });
    const bard = button('Бард');
    await expect(bard).toHaveAttribute('aria-pressed', 'true');
    await expect(button('Картами')).toHaveCount(0);
    if (width < 680) {
      const warrior = button('Описание класса «Воин»');
      await warrior.press('Enter');
      await expect(wizard.getByLabel('Описание выбора')).toContainText('Воин');
      await page.keyboard.press('Escape');
      await expect(warrior).toBeFocused();
      await expect(bard).toHaveAttribute('aria-pressed', 'true');
    } else {
      await button('Воин').click();
      await expect(wizard.getByLabel('Описание выбора')).toContainText('Воин');
      await bard.click();
    }
    await go('Подкласс');
    await button('Трубадур').click();
    await expect(button('Трубадур')).toHaveAttribute('aria-pressed','true');
    await expect(wizard.locator('article:has(button[aria-label="Оратор"]) .description')).toBeVisible();
    await go('Родословная');
    const giant = button('Великан');
    await giant.press('Enter');
    const lore = wizard.getByRole('region',{name:'Великан',exact:true});
    await expect(lore).toBeVisible();
    await expect(wizard.locator('article:has(button[aria-label="Великан"]) .description')).toContainText('Выносливость');
    await expect(wizard.locator('article:has(button[aria-label="Великан"]) .description')).toContainText('Размах');
    await page.keyboard.press('Escape');
    await expect(giant).toBeFocused();
    await expect(giant).toHaveAttribute('aria-pressed','true');
    const modal = page.getByRole('dialog', { name: 'Великан', exact: true });
    const inline = width === 1366;
    await button('Смешанная').click();
    const selected = wizard.getByRole('status', { name: 'Выбранные свойства родословной' });
    const pair = await selected.innerText();
    const feature = button(inline ? 'Подробнее о свойстве «Быстрые рефлексы» родословной «Эльф»' : 'Подробнее о свойстве «Выносливость» родословной «Великан»');
    await expectSeparateAction(feature);
    await feature.click();
    const panel = inline ? wizard.getByRole('region', { name: 'Описание свойств' }) : modal;
    const previewFeature = inline ? panel.getByLabel('Описание первого свойства').first() : panel;
    await expect(previewFeature).toContainText(inline ? 'Быстрые рефлексы' : 'Выносливость');
    if (inline) await expect(modal).toHaveCount(0);
    await panel.getByRole('button', { name: inline ? 'Закрыть просмотр' : 'К списку' }).click();
    await expect(feature).toBeFocused();
    await expect(selected).toHaveText(pair, { useInnerText: true });
    await go('Карты');
    const card = button('Вдохновляющие слова');
    await expect(wizard.locator('article:has(button[aria-label="Вдохновляющие слова"]) .description')).toBeVisible();
    await expect(wizard.locator('.dh-choice-card[aria-pressed=true]')).toHaveCount(0);
    await card.press('Space');
    await expect(card).toHaveAttribute('aria-pressed','true');
    await expect(wizard.locator('.dh-choice-card[aria-pressed=true]')).toHaveCount(1);
  });
}
