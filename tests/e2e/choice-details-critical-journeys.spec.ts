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
  test('Подробнее preserves selection and restores keyboard focus at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    for (const name of ['Игрок', 'Играть без комнаты', 'Создать персонажа']) {
      await page.getByRole('button', { name, exact: true }).last().click();
    }
    const wizard = page.getByRole('dialog', { name: 'Новый герой', exact: true });
    const go = (step: string) => selectWorkspaceOption(wizard, 'Шаги создания', step);
    const button = (name: string) => wizard.getByRole('button', { name, exact: true });
    const bard = wizard.locator('.dh-choice-card').filter({ hasText: 'Бард' });
    await expect(bard).toHaveAttribute('aria-pressed', 'true');
    const warrior = button('Подробнее о классе «Воин»');
    await expectSeparateAction(warrior);
    await warrior.press('Enter');
    await expect(wizard.getByLabel('Описание выбора')).toContainText('Воин');
    await page.keyboard.press('Escape');
    await expect(warrior).toBeFocused();
    await expect(bard).toHaveAttribute('aria-pressed', 'true');
    await go('Подкласс');
    const troubadour = wizard.locator('.dh-choice-card').filter({ hasText: 'Трубадур' });
    await troubadour.click();
    const speaker = button('Подробнее о подклассе «Оратор»');
    await expectSeparateAction(speaker);
    await speaker.click();
    await expect(wizard.getByLabel('Описание выбора')).toContainText('Оратор');
    await page.keyboard.press('Escape');
    await expect(speaker).toBeFocused();
    await expect(troubadour).toHaveAttribute('aria-pressed', 'true');
    await go('Родословная');
    const first = wizard.locator('[data-ancestry-option]').first();
    await first.click();
    const giant = button('Подробнее о родословной «Великан»');
    await expectSeparateAction(giant);
    await giant.press('Enter');
    const modal = page.getByRole('dialog', { name: 'Великан', exact: true });
    const inline = width === 1366;
    const preview = inline ? wizard.getByRole('region', { name: 'Просмотр родословной' }) : modal;
    if (inline) {
      await expect(modal).toHaveCount(0);
      await expect(preview).toContainText('Выбрано');
    }
    await expect(preview).toContainText('Выносливость');
    await expect(preview).toContainText('Размах');
    await expect(inline ? preview : modal.getByRole('button', { name: 'К списку' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(giant).toBeFocused();
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await button('Смешанная').click();
    const selected = wizard.getByRole('status', { name: 'Выбранные свойства родословной' });
    const pair = await selected.innerText();
    const feature = button('Подробнее о свойстве «Выносливость» родословной «Великан»');
    await expectSeparateAction(feature);
    await feature.click();
    const panel = inline ? wizard.getByRole('region', { name: 'Описание свойств' }) : modal;
    await expect(panel).toContainText('Выносливость');
    await expect(panel).not.toContainText('Размах');
    if (inline) await expect(modal).toHaveCount(0);
    await panel.getByRole('button', { name: inline ? 'Закрыть просмотр' : 'К списку' }).click();
    await expect(feature).toBeFocused();
    await expect(selected).toHaveText(pair, { useInnerText: true });
    await go('Карты');
    const card = button('Подробнее о карте «Вдохновляющие слова»');
    await expectSeparateAction(card);
    await card.press('Space');
    await expect(wizard.getByLabel('Описание выбора')).toContainText('Вдохновляющие слова');
    await page.keyboard.press('Escape');
    await expect(card).toBeFocused();
    await expect(wizard.locator('.dh-choice-card[aria-pressed=true]')).toHaveCount(0);
    await wizard.locator('.dh-choice-card').filter({ hasText: 'Вдохновляющие слова' }).click();
    await expect(wizard.locator('.dh-choice-card[aria-pressed=true]')).toHaveCount(1);
  });
}
