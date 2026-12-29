import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { cardReader, showSheetCards } from './card-reader-helpers';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { openGmGame } from './game-route-helpers';

test.use({ launchOptions: { args: ['--mute-audio'] } });
const classes = JSON.parse(readFileSync('public/data/classes.json', 'utf8')).data;
const druid = classes.find((item: { slug: string }) => item.slug === 'druid');
const rules = druid.features.find((item: { name: string }) => item.name === 'Звериная Форма');

for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) {
  test(`actual druid rules and beastform attack are legible at ${width}x${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openGmGame(page);
    const doc = createPopulatedGameDocument();
    const hero = doc.files['data/characters.json'].entities['e2e-character-cadsuane'];
    hero.className = 'Druid'; hero.classSlug = 'druid'; hero.classSourceId = 'class:druid'; hero.hope.value = 3; hero.stress.marked = 0;
    hero.sheetCards = [
      { id: 'druid-rules', kind: 'classFeature', name: rules.name, text: rules.main_body, imageUrl: druid.image_url, sourceId: rules.id },
      { id: 'short', kind: 'custom', name: 'Короткое свойство', text: 'Вы можете восстановить 1d4 Ран.' }
    ];
    hero.domainCards = [];
    await importGameDocument(page, doc, 'card-reader-fit.dhgame');
    await page.getByLabel('Участники сцены').locator('.player-roster__item').filter({ hasText: filledCharacterName }).first().click();
    const sheet = await showSheetCards(page);
    const reader = cardReader(page);
    const paper = reader.getByLabel('Текст карты');
    const metrics = () => paper.evaluate((element) => {
      const face = element.parentElement!;
      return {
        height: Math.round(face.parentElement!.getBoundingClientRect().height), longRules: face.parentElement!.dataset.longRules, maxHeight: getComputedStyle(face.parentElement!).maxHeight, textLength: element.textContent!.length, font: parseFloat(getComputedStyle(element).fontSize),
        paperOverflow: element.scrollHeight - element.clientHeight,
        cardOverflow: face.scrollHeight - face.clientHeight,
        paperWidthOverflow: element.scrollWidth - element.clientWidth
      };
    });
    const open = async (name: string) => {
      const entry = sheet.getByRole('button', { name, exact: true });
      await entry.scrollIntoViewIfNeeded();
      await entry.click();
      await expect(reader).toHaveAttribute('aria-label', name);
      await expect(paper).toBeVisible();
    };
    const close = async () => reader.getByRole('button', { name: 'Закрыть карту' }).click();

    await open('Звериная форма');
    await reader.getByRole('button', { name: 'Звериная форма', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Выбор: Звериная форма' });
    await picker.getByRole('option', { name: /^Стайный хищник/ }).click();
    await picker.getByRole('button', { name: /^(Выбрать|Выбрано)$/ }).click();
    await reader.getByRole('button', { name: 'Форма', exact: true }).click();
    await close();
    await page.setViewportSize({ width: width!, height: height! });
    const layers = page.getByLabel('Слой интерфейса');
    if (await layers.isVisible()) await layers.getByRole('button', { name: 'Лист', exact: true }).click();

    await open(rules.name);
    await expect.poll(async () => (await metrics()).font).toBeLessThan(14);
    await expect(paper).toContainText('автоматически покинете эту форму');
    const long = await metrics();
    expect(long.font).toBeGreaterThanOrEqual(11.5);
    expect(long.paperWidthOverflow).toBeLessThanOrEqual(1);
    if (width === 1440) expect(long.paperOverflow).toBeLessThanOrEqual(1);
    // If the full official text still cannot fit, the last line must be reachable.
    if (long.paperOverflow > 1 || long.cardOverflow > 1) {
      await paper.press('End');
      await expect.poll(() => paper.evaluate(el => Math.max(el.scrollTop, el.parentElement!.scrollTop))).toBeGreaterThan(0);
      await paper.press('Home');
    }
    await paper.evaluate(el => { el.scrollTop = 0; el.parentElement!.scrollTop = 0; });
    await reader.screenshot({ path: info.outputPath('long-card.png') });
    await close();

    await open('Короткое свойство');
    await expect(paper).toContainText('1d4');
    const ordinary = await metrics();
    if (width > 320) expect(ordinary.font).toBe(14);
    await reader.screenshot({ path: info.outputPath('short-card.png') });
    await close();

    await open('Стайный хищник: атака');
    await expect(paper.getByRole('heading', { name: 'Калечащий удар' })).toBeVisible();
    await expect(paper.getByRole('heading', { name: 'Стайная охота' })).toBeVisible();
    await expect(paper).not.toContainText('###');
    await expect(reader.getByRole('button', { name: 'Атака', exact: true })).toBeInViewport();
    const attack = await metrics();
    expect(attack.font).toBeGreaterThanOrEqual(11.5);
    expect(attack.paperOverflow).toBeLessThanOrEqual(1);
    await expect(paper.getByRole('button', { name: 'отметить Стресс', exact: true })).toBeVisible();
    await reader.screenshot({ path: info.outputPath('pack-attack.png') });
    console.log(JSON.stringify({ width, height, long, ordinary, attack }));
    await info.attach('fit-metrics', { body: JSON.stringify({ long, ordinary, attack }), contentType: 'application/json' });
  });
}
