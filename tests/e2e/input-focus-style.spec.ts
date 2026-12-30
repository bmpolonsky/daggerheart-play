import { expect, test } from '@playwright/test';
import { installDeterministicP2PTransport } from './game-route-helpers';

test.use({deviceScaleFactor:2});
for (const width of [1440,390]) test('lobby inputs use 14px text and a visible neutral focus at '+width,async({page},info)=>{
  await page.setViewportSize({width,height:width===390?844:900});
  await installDeterministicP2PTransport(page);
  await page.goto('/');
  await page.getByRole('button',{name:'Мастер',exact:true}).click();
  const add=page.getByRole('button',{name:'Добавить',exact:true});
  for(let i=0;i<4;i++) await add.click();
  const rows=page.getByLabel('Список игроков');
  const name=rows.getByRole('textbox',{name:'Имя игрока'}).first();
  const select=rows.getByRole('combobox',{name:'Персонаж игрока'}).first();
  await expect(name).toHaveCSS('font-size','14px');
  await expect(select).toHaveCSS('font-size','14px');
  const normal=await name.evaluate(el=>getComputedStyle(el).backgroundColor);
  await name.focus();
  await expect(name).toBeFocused();
  await expect(name).toHaveCSS('background-color','rgb(48, 51, 54)');
  await expect(name).toHaveCSS('outline-style','none');
  expect(await name.evaluate(el=>getComputedStyle(el).backgroundColor)).not.toBe(normal);
  await page.screenshot({path:info.outputPath('name-focus.png'),animations:'disabled',caret:'initial'});
  await page.keyboard.press('Tab');
  await expect(select).toBeFocused();
  await expect(select).toHaveCSS('background-color','rgb(48, 51, 54)');
  await expect(select).toHaveCSS('outline-style','none');
});
