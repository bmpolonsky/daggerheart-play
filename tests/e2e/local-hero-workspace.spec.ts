import { expect, test } from '@playwright/test';

test('Local hero management is one routed workspace, including export and import', async ({page}, info) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/#/local-player');
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  const sheet = page.getByLabel('Персонаж игрока',{exact:true});
  await sheet.getByRole('button',{name:'Мои персонажи'}).click();
  const workspace = page.getByRole('dialog',{name:'Библиотека игры'});
  const roster = workspace.getByRole('region',{name:'Мои персонажи'});
  await expect(roster).toBeVisible();
  await expect(roster.getByRole('navigation', {name:'Список персонажей'})).toHaveCount(0);
  for (const width of [2048, 1440, 1280, 1024, 390]) {
    await page.setViewportSize({width,height:900});
    const empty = roster.getByText('Персонажей пока нет', {exact:true});
    await expect(empty).toBeVisible();
    const bounds = (await roster.boundingBox())!;
    const text = (await empty.boundingBox())!;
    expect(Math.abs(text.x + text.width / 2 - (bounds.x + bounds.width / 2))).toBeLessThan(25);
    await expect(roster.getByRole('button',{name:'Импорт персонажа'})).toBeInViewport();
    await page.screenshot({path:info.outputPath('empty-' + width + '.png')});
  }
  await page.setViewportSize({width:1440,height:900});
  await expect(page.getByRole('dialog',{name:'Мои персонажи'})).toHaveCount(0);
  await expect(page).toHaveURL(/\/library\/characters$/);
  await roster.getByRole('button',{name:'Создать персонажа'}).click();
  const builder=page.getByRole('dialog',{name:'Новый герой'});
  await builder.getByRole('button',{name:'Случайный герой'}).click();
  await builder.getByRole('button',{name:'Личность',exact:true}).click();
  await builder.getByLabel('Имя',{exact:true}).fill('Тестовый герой');
  await builder.getByRole('button',{name:'Итог',exact:true}).click();
  await builder.getByRole('button',{name:'Создать',exact:true}).click();
  await expect(roster.getByRole('button',{name:'Скачать Тестовый герой'})).toBeVisible();
  await expect(workspace.getByLabel('Мой персонаж')).toContainText('Тестовый герой');
  const download=page.waitForEvent('download');
  await roster.getByRole('button',{name:'Скачать Тестовый герой'}).click();
  await roster.getByLabel('Файл персонажа').setInputFiles(await (await download).path());
  await expect(roster.getByRole('button',{name:'Скачать Тестовый герой'})).toHaveCount(2);
  for (const [width, height] of [[2048,900],[1440,900],[1280,720],[1121,720]]) {
    await page.setViewportSize({width,height});
    const list = (await roster.getByRole('navigation',{name:'Список персонажей'}).boundingBox())!;
    const editor = (await roster.getByLabel('Мой персонаж').boundingBox())!;
    expect(Math.abs(list.y - editor.y)).toBeLessThan(10);
    expect(list.x + list.width).toBeLessThanOrEqual(editor.x + 1);
    await expect(roster.getByRole('button',{name:'Создать персонажа'})).toBeInViewport();
    await page.screenshot({path:info.outputPath('filled-' + width + '.png')});
  }
  await page.setViewportSize({width:1440,height:900});
  await page.screenshot({path:info.outputPath('desktop.png')});
  await button('Открыть лист').click();
  await expect(workspace).toHaveCount(0);
  await expect(sheet).toContainText('Тестовый герой');
  await expect(page.getByRole('button',{name:'Мои персонажи',exact:true})).toHaveCount(1);
  await page.setViewportSize({width:390,height:844});
  await sheet.getByRole('button',{name:'Мои персонажи'}).click();
  await expect(roster).toBeVisible();
  await page.screenshot({path:info.outputPath('mobile.png')});
  await roster.getByRole('button',{name:/^Тестовый герой/}).first().click();
  await expect(workspace.getByLabel('Мой персонаж')).toBeVisible();
  await button('Открыть лист').click();
  await expect(sheet).toBeVisible();
});
