import { expect, test, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';

test('a player can edit and save skipped character connections after joining', async ({ browser }, testInfo) => {
  test.skip(process.env.RUN_ROOMSTEP_E2E !== '1', 'Requires local Roomstep');
  test.setTimeout(90000);
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  for (const context of contexts) await context.route('**/*', route =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const [gm, player] = await Promise.all(contexts.map(context => context.newPage()));
  const room = randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
  const question = 'Как вы оказались в одной группе?';
  const answer = 'Ран помог мне найти потерянные карты.';
  const edit = async (page: Page, role: 'gm' | 'player') => {
    await page.getByRole('button', { name: 'Редактировать', exact:true }).click();
    const editor = page.getByRole('dialog', {name: role === 'gm' ? 'Редактор персонажа' : 'Редактор моего персонажа'});
    await editor.getByLabel('Разделы листа персонажа').getByRole('button', {name:'Связи',exact:true}).click();
    return editor;
  };
  try {
    await gm.setViewportSize({width:1440,height:900});
    await player.setViewportSize({width:1440,height:900});
    const fixture = createPopulatedGameDocument();
    fixture.files['data/characters.json'].entities['e2e-character-cadsuane'].connections = [{ id:'connection-1', prompt:question, answer:'' }];
    await openSharedGmGame(gm,room);
    await importGameDocument(gm,fixture,'connections.dhworld');
    await openSharedPlayerGame(player,room);
    await player.getByRole('region',{name:'Выбор игрока'}).getByRole('button',{name:`Игрок 1 ${filledCharacterName}`}).click({timeout:30000});
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName,{timeout:30000});
    let editor = await edit(player,'player');
    const row = editor.getByRole('region',{name:'Связь 1',exact:true});
    await expect(row.getByLabel('Вопрос / связь')).toHaveValue(question);
    await expect(editor.getByRole('button',{name:'Свободное редактирование'})).toBeVisible();
    await row.getByLabel('Персонаж',{exact:true}).fill('Ран');
    await expect(row.getByLabel('Персонаж',{exact:true})).toHaveValue('Ран');
    await row.getByLabel('Ответ',{exact:true}).fill(answer);
    await expect(row.getByLabel('Персонаж',{exact:true})).toHaveValue('Ран');
    await expect(editor.getByRole('button',{name:'Сохранить связи'})).toBeEnabled();
    await player.screenshot({path:testInfo.outputPath('connections-player.png')});
    await editor.getByRole('button',{name:'Сохранить связи'}).click();
    await expect(editor.getByRole('button',{name:'Сохранить связи'})).toBeDisabled();
    await editor.getByRole('button',{name:'Закрыть редактор персонажа'}).click();
    await expect(player.getByLabel('Синхронизация персонажа').getByRole('status')).toContainText('Подтверждено мастером',{timeout:30000});
    await gm.getByLabel('Игровая сцена').getByRole('button',{name:filledCharacterName,exact:true}).click();
    const gmEditor = await edit(gm,'gm');
    await expect(gmEditor.getByRole('region',{name:'Связь 1',exact:true}).getByLabel('Ответ')).toHaveValue(answer,{timeout:30000});
    await expect(gmEditor.getByRole('region',{name:'Связь 1',exact:true}).getByLabel('Персонаж',{exact:true})).toHaveValue('Ран');
    await player.reload();
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName,{timeout:30000});
    editor = await edit(player,'player');
    await expect(editor.getByRole('region',{name:'Связь 1',exact:true}).getByLabel('Ответ')).toHaveValue(answer,{timeout:30000});
  } finally { await Promise.all(contexts.map(context => context.close())); }
});
