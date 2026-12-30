import { expect, test } from '@playwright/test';
import { openGmGame } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

test.use({ deviceScaleFactor: 2, launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test('compendium metadata, selection and both scrollports use the neutral UI treatment', async ({ page }, info) => {
  await page.setViewportSize({width:1440,height:900});
  await page.addInitScript(() => { HTMLMediaElement.prototype.play = async () => {}; });
  await openGmGame(page);
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library,'Разделы библиотеки','Справочник');
  await selectWorkspaceOption(library,'Коллекции справочника','Подклассы');
  const list = library.locator('.player-library-list');
  const choice = list.getByRole('button',{name:/Ведунья/});
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed','true');
  await expect(choice).toHaveCSS('border-top-left-radius','8px');
  const detail = library.getByLabel('Полная запись компендиума');
  const body = detail.locator('.player-library-detail__body');
  await expect(detail.getByRole('heading',{name:'Ведунья',exact:true})).toBeVisible();
  const fact = detail.getByText('Заклинание: Знание',{exact:true});
  await expect(fact).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await expect(fact).toHaveCSS('font-weight','400');
  await expect(detail.locator('.player-library-detail__text').first()).toHaveCSS('font-size','12.8px');
  expect(await list.evaluate(el=>getComputedStyle(el).scrollbarColor)).toBe(await body.evaluate(el=>getComputedStyle(el).scrollbarColor));
  await expect(list).toHaveCSS('scrollbar-color','rgb(119, 123, 128) rgba(0, 0, 0, 0)');
  const close = detail.getByRole('button',{name:'Закрыть описание'});
  const before = await close.boundingBox();
  await body.evaluate(el => { el.scrollTop = 200; });
  expect(await close.boundingBox()).toEqual(before);
  await body.evaluate(el => { el.scrollTop = 0; });
  await page.screenshot({path:info.outputPath('compendium-clean.png'),animations:'disabled'});
});
