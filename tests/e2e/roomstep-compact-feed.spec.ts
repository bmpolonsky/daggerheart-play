import { expect, test } from '@playwright/test';
import type { FeedEntry, RollLogEntry } from '../../src/domain/rules/types';
import { createFeedEntriesFromRollLog } from '../../src/domain/tabletop/feed';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { openGmGame } from './game-route-helpers';

test('activity feed preserves authors, roll type, outcome and controls', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openGmGame(page);
  const fixture = createPopulatedGameDocument();
  const createdAt = '2026-05-21T08:05:00.000Z';
  const actorId = 'e2e-character-cadsuane';
  const actorName = filledCharacterName;
  const rolls: RollLogEntry[] = [
    { id: 'private-roll', type: 'manual', createdAt, title: actorName, text: 'd20[14] + 2 = 16', actorId, actorName, formula: '1d20+2',
      terms: [{ sign: 1, count: 1, sides: 20, rolls: [14], subtotal: 14 }, { sign: 1, value: 2, subtotal: 2 }], total: 16, publication: 'private', visibility: 'gm' },
    { id: 'damage-roll', type: 'damage', createdAt, actorId: 'e2e-character-ran', actorName: 'Ран', formula: '1d8+2',
      terms: [{ sign: 1, count: 1, sides: 8, rolls: [6], subtotal: 6 }, { sign: 1, value: 2, subtotal: 2 }], total: 8, critical: false, criticalBonus: 0, damageType: 'physical', publication: 'public' },
    { id: 'action-roll', type: 'action', createdAt, actorId, actorName, trait: 'agility', difficulty: 12, hopeDie: 8, fearDie: 3,
      advantageRolls: [], disadvantageRolls: [], keptExtraDie: 0, modifiers: [{ label: 'Вручную', value: 2 }], total: 13,
      success: true, isCritical: false, outcome: 'successWithHope', consequenceApplied: true, publication: 'public' },
  ];
  const messages: FeedEntry[] = [
    { id: 'message-master', type: 'message', createdAt, authorName: 'Мастер', title: 'Мастер', body: 'Слышите шум со стороны старой мельницы?', publication: 'public', visibility: 'public' },
    { id: 'message-custom', type: 'message', createdAt, authorName: 'Ири', title: 'Шёпот', body: 'Проверю, кто прячется у дороги.', publication: 'private', visibility: 'gm' },
    { id: 'message-friend', type: 'message', createdAt, authorName: 'Ран', title: 'Ран', body: 'Я останусь здесь и прикрою остальных.', publication: 'public', visibility: 'public' }
  ];
  fixture.files['data/roll-log.json'] = rolls;
  fixture.files['data/feed.json'] = [...createFeedEntriesFromRollLog(rolls), ...messages];
  await importGameDocument(page, fixture, 'compact-feed.dhworld');
  const list = page.locator('.player-activity-list');
  if (!(await list.isVisible())) await page.getByRole('button', {name: 'Показать чат'}).click();
  await expect(list.locator('.player-activity-event--roll')).toHaveCount(3);
  await expect(list.locator('.player-activity-event--message')).toHaveCount(3);
  const action = list.locator('.player-activity-event--roll').filter({hasText: 'Кадсуанэ'}).filter({has:page.getByLabel('Итог 13, Успех с Надеждой')});
  const damage = list.locator('.player-activity-event--roll').filter({hasText:'Ран'});
  const privateRoll = list.locator('.player-activity-event--roll').filter({hasText:'Приватно'});
  const customMessage = list.locator('.player-activity-event--message').filter({hasText:'Шёпот'});
  await expect(action.locator('.feed-roll-author')).toContainText('Игрок 1');
  await expect(damage).toContainText('урона');
  await expect(customMessage).toContainText('Приватно');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await list.evaluate(element => element.scrollTop = element.scrollHeight);
    await page.screenshot({ path: testInfo.outputPath(`feed-${width}.png`) });
  }
  if (process.env.FEED_BASELINE) return;
  await expect(list.locator('.player-activity-event--message').getByText('Сообщение', {exact:true})).toHaveCount(0);
  await expect(action.locator('.feed-roll-author')).not.toContainText('Успех');
  await expect(damage.locator('.feed-roll-author')).not.toContainText('Урон');
  await action.getByRole('button',{name:'Подробности броска'}).click();
  await expect(action.locator('.feed-roll-details-panel')).toContainText('Успех с Надеждой');
  await expect(action.locator('.feed-roll-details-panel')).toContainText('Сложность');
  await action.getByRole('button',{name:'Подробности броска'}).click();
  await privateRoll.getByRole('button', {name:'Подробности броска'}).focus();
  await privateRoll.getByRole('button', {name:'Подробности броска'}).press('Enter');
  await expect(privateRoll.getByText('Формула', {exact:true})).toBeVisible();
  await expect(privateRoll.getByRole('button', {name:'Подробности броска'})).toBeFocused();
  await privateRoll.getByRole('button', {name:'Подробности броска'}).click();
  await privateRoll.getByRole('button', {name:/Показать всем бросок/}).click();
  await expect(privateRoll).toHaveCount(0);
  await customMessage.getByRole('button', {name:/Удалить событие/}).click();
  await expect(list.locator('.player-activity-event--message')).toHaveCount(2);
});

test('chronicle header keeps reference icon and all actions on both roles', async ({ browser }, testInfo) => {
  const { createIsolatedDeterministicP2PRelay, openSharedGmGame, openSharedPlayerGame } = await import('./game-route-helpers');
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['feed-header-gm', 'feed-header-player']);
  const [gm, player] = relay.clients.map(client => client.page);
  const room = 'HEAD' + Date.now().toString().slice(-6);
  try {
    await gm.setViewportSize({ width: 1280, height: 900 });
    await player.setViewportSize({ width: 1280, height: 900 });
    await openSharedGmGame(gm, room);
    await importGameDocument(gm, createPopulatedGameDocument(), 'feed-header.dhworld');
    await openSharedPlayerGame(player, room);
    await player.getByRole('region', {name:'Выбор игрока'}).getByRole('button', {name:'Игрок 1 '+filledCharacterName}).click();
    for (const [page, role] of [[gm, 'gm'], [player, 'player']] as const) {
      const rail = page.getByLabel('Чат игры', {exact:true});
      if (!(await rail.isVisible())) await page.getByRole('button', {name:'Показать чат'}).click();
      const header = rail.locator('.player-chronicle-header');
      const reference = header.getByLabel('Справочник', {exact:true});
      for (const width of [1280, 1920]) {
        await page.setViewportSize({width, height:900});
        await expect(reference.locator('svg')).toBeVisible();
        if (width === 1280) await expect(reference.locator('span')).toBeHidden();
        else await expect(reference.locator('span')).toBeVisible();
        for (const name of ['Чат', 'Справочник', ...(role === 'gm' ? ['Имена и названия', 'NPC', 'Ещё'] : [])]) {
          await expect(header.getByLabel(name, {exact:true})).toBeVisible();
        }
        await expect(header.getByRole('button', {name:/Сетевая игра:/})).toBeVisible();
        await expect.poll(() => header.evaluate(element => {
          const bounds = element.getBoundingClientRect();
          return Array.from(element.querySelectorAll('button')).every(button => {
            const box = button.getBoundingClientRect();
            return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
          });
        })).toBe(true);
        await page.screenshot({path:testInfo.outputPath(`header-${role}-${width}.png`)});
      }
      await reference.click();
      const workspace = page.getByRole('dialog', {name:'Библиотека игры'});
      await expect(workspace).toBeVisible();
      await workspace.getByRole('button', {name:'Закрыть библиотеку'}).click();
    }
    const header = gm.getByLabel('Чат игры', {exact:true}).locator('.player-chronicle-header');
    await header.getByLabel('Имена и названия', {exact:true}).click();
    let quickRail = gm.getByLabel('Быстрые инструменты');
    await expect(quickRail).toBeVisible();
    await quickRail.getByLabel('NPC', {exact:true}).click();
    await expect(quickRail.getByLabel('NPC', {exact:true})).toHaveAttribute('aria-pressed','true');
    await quickRail.getByLabel('Чат', {exact:true}).click();
    await header.getByLabel('Ещё', {exact:true}).click();
    for (const name of ['Заметки','Генератор изображений','Настройки','В лобби','Очистить чат']) {
      await expect(gm.getByText(name,{exact:true})).toBeVisible();
    }
  } finally {
    await relay.close();
  }
});

test('compact dice rows cover action, advantage, disadvantage, reaction, damage and formula', async ({page}, info) => {
  test.setTimeout(90000);
  await page.setViewportSize({width:1280,height:900});
  await openGmGame(page);
  const doc=createPopulatedGameDocument();
  const createdAt='2026-12-29T08:05:00.000Z';
  const base={type:'action' as const,createdAt,actorId:'e2e-character-cadsuane',actorName:filledCharacterName,trait:'agility' as const,
    difficulty:12,hopeDie:8,fearDie:3,advantageRolls:[],disadvantageRolls:[],keptExtraDie:0,modifiers:[{label:'Вручную',value:2}],total:13,
    success:true,isCritical:false,outcome:'successWithHope' as const,consequenceApplied:true,publication:'public' as const};
  const rolls:RollLogEntry[]=[
    {...base,id:'hope'},
    {...base,id:'fear',hopeDie:4,fearDie:9,total:15,outcome:'successWithFear'},
    {...base,id:'unknown',difficulty:0,hopeDie:7,fearDie:4,total:11,modifiers:[]},
    {...base,id:'fail',hopeDie:4,fearDie:3,total:9,success:false,outcome:'failureWithHope'},
    {...base,id:'adv',advantageRolls:[2,5],keptExtraDie:5,modifiers:[{label:'Вручную',value:2},{label:'Преимущество',value:5}],total:18,notes:'Заклинание: Ледяной шип'},
    {...base,id:'dis',hopeDie:7,fearDie:9,disadvantageRolls:[4],keptExtraDie:-4,modifiers:[{label:'Вручную',value:2},{label:'Помеха',value:-4}],total:14,outcome:'successWithFear'},
    {...base,id:'many',extraDiceTerms:[{sign:1,count:2,sides:6,rolls:[2,5],subtotal:7},{sign:1,count:1,sides:4,rolls:[3],subtotal:3}],modifiers:[{label:'Вручную',value:2},{label:'Дополнительные кости',value:10}],total:23},
    {...base,id:'crit',hopeDie:9,fearDie:9,total:20,success:true,isCritical:true,outcome:'criticalSuccess'},
    {...base,id:'reaction',type:'reaction',hopeDie:4,fearDie:7,total:12,modifiers:[{label:'Вручную',value:1}],consequenceApplied:false,outcome:'successWithFear'},
    {id:'damage',type:'damage',createdAt,actorId:'e2e-character-ran',actorName:'Ран',formula:'1d8+2',terms:[{sign:1,count:1,sides:8,rolls:[6],subtotal:6},{sign:1,value:2,subtotal:2}],total:8,critical:false,criticalBonus:0,damageType:'physical',publication:'public'},
    {id:'damage-many',type:'damage',createdAt,actorId:'e2e-character-ran',actorName:'Ран',formula:'3d8+2',terms:[{sign:1,count:3,sides:8,rolls:[4,5,6],subtotal:15},{sign:1,value:2,subtotal:2}],total:41,critical:true,criticalBonus:24,damageType:'magic',publication:'public',notes:'Огненный взрыв'},
    {id:'manual',type:'manual',createdAt,title:'Мастер',text:'2d20 + 2',actorName:'Мастер',formula:'2d20+2',terms:[{sign:1,count:2,sides:20,rolls:[11,14],subtotal:25},{sign:1,value:2,subtotal:2}],total:27,publication:'public',visibility:'public'}
  ];
  doc.files['data/roll-log.json']=rolls;
  doc.files['data/feed.json']=createFeedEntriesFromRollLog(rolls);
  const ids=[13,15,11,9,18,14,23,20,12,8,41,27];
  await importGameDocument(page,doc,'compact-dice.dhworld');
  const list=page.locator('.player-activity-list');
  if(!(await list.isVisible()))await page.getByRole('button',{name:'Показать чат'}).click();
  await expect(list.locator('.player-activity-event--roll')).toHaveCount(12);
  const result=(value:number)=>list.locator('.player-activity-event--roll').filter({has:page.getByLabel(new RegExp('^Итог '+value+'(?:[, ]|$)'))});
  for (const width of [1280,1920,390]) {
    await page.setViewportSize({width,height:900});
    if (width < 920) await page.getByLabel('Слой интерфейса').getByRole('button',{name:/^Чат/}).click();
    else if(!(await list.isVisible()))await page.getByRole('button',{name:'Показать чат'}).click();
    await page.evaluate(()=>document.fonts.ready);
    for (const value of ids) {
      const event=result(value); await expect(event).toHaveCount(1); await event.scrollIntoViewIfNeeded();
      await expect.poll(()=>event.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(2);
      await event.screenshot({path:info.outputPath(`roll-${width}-${value}.png`)});
      const row=await event.evaluate(e=>{const badge=e.querySelector('.feed-roll-total')!.getBoundingClientRect(), detail=e.querySelector('.feed-roll-details-toggle')!.getBoundingClientRect();return Math.abs(badge.y+badge.height/2-detail.y-detail.height/2);});
      expect(row).toBeLessThan(4);
    }
    const many=result(23);
    const manyRows=await many.evaluate(e=>new Set([...e.querySelectorAll('.feed-die-chip,.feed-mod-chip,.feed-roll-total')].map(chip=>Math.round(chip.getBoundingClientRect().y/5))).size);
    expect(manyRows).toBeLessThanOrEqual(2);
    for(const value of [13,15,11,9,20,12,8,18,14]) {
      const event=result(value);
      const bounds=await event.evaluate(e=>{const die=e.querySelector('.feed-die-chip')!.getBoundingClientRect(),total=e.querySelector('.feed-roll-total')!.getBoundingClientRect(),detail=e.querySelector('.feed-roll-details-toggle')!.getBoundingClientRect();return {dice:die.y+die.height/2,total:total.y+total.height/2,details:detail.y+detail.height/2};});
      expect(Math.abs(bounds.dice-bounds.total)).toBeLessThan(4);expect(Math.abs(bounds.total-bounds.details)).toBeLessThan(4);
    }
  }
  await expect(result(13).locator('.feed-roll-total')).toHaveClass(/--hope/);
  await expect(result(15).locator('.feed-roll-total')).toHaveClass(/--fear/);
  await expect(result(12).locator('.feed-roll-total')).toHaveClass(/--neutral/);
  await expect(result(20).locator('.feed-roll-total svg')).toHaveCount(1);
  await expect(result(8).locator('.feed-roll-total')).toHaveText('8урона');
  await result(18).getByRole('button',{name:'Подробности броска'}).click();
  await expect(result(18).locator('.feed-roll-details-panel')).toContainText('Ледяной шип');
  await expect(result(18).locator('.feed-roll-details-panel')).toContainText('Успех с Надеждой');
  await expect(result(18).locator('.feed-roll-details-panel')).toContainText('Учтено +5');
  await result(18).screenshot({path:info.outputPath('roll-details.png')});
});

test.describe('chat composer appearance', () => {
  test.use({ deviceScaleFactor: 2 });
  test('chat composer uses a clean neutral focus and common title scale', async ({page,browserName}, info) => {
    await page.setViewportSize({width:1440,height:900});
    await openGmGame(page);
    const doc=createPopulatedGameDocument();
    const createdAt='2026-12-29T08:05:00.000Z';
    const actors=[{actorId:'e2e-character-cadsuane',actorName:filledCharacterName},{actorId:'e2e-character-ran',actorName:'Ран'}];
    doc.files['data/feed.json']=[
      {id:'chat-teamwork',type:'teamwork',createdAt,visibility:'public',authorName:'Мастер',title:'Групповой бросок',body:'',
        teamwork:{id:'chat-request',kind:'groupAction',status:'collecting',requestedAt:createdAt,difficulty:12,
        participants:actors.map((actor,index)=>({...actor,role:index===0?'leader':'support'})),availableActors:actors}},
      {id:'chat-message',type:'message',createdAt:'2026-12-29T08:06:00.000Z',authorName:'Мастер',title:'Мастер',body:'Слышите шум со стороны мельницы?',publication:'public',visibility:'public'}
    ];
    await importGameDocument(page,doc,'chat-focus.dhworld');
    const rail=page.getByLabel('Чат игры',{exact:true});
    if (!(await rail.isVisible())) await page.getByRole('button',{name:'Показать чат'}).click();
    const composer=rail.locator('.player-chat-composer'), input=composer.getByRole('textbox',{name:'Сообщение в чат'});
    const title=rail.locator('.feed-rest-card__title strong');
    const actor=rail.locator('.feed-actor-header strong').first();
    await expect(title).toBeVisible();
    await page.evaluate(()=>document.fonts.ready);
    await rail.screenshot({path:info.outputPath('chat-idle.png'),animations:'disabled'});
    const idleColor=await composer.evaluate(el=>getComputedStyle(el).backgroundColor);
    await composer.screenshot({path:info.outputPath('composer-idle.png'),animations:'disabled'});
    await input.focus();await input.fill('10');
    await expect(composer.getByRole('button',{name:'Отправить сообщение'})).toBeEnabled();
    await expect.poll(()=>composer.evaluate(el=>getComputedStyle(el).backgroundColor)).not.toBe(idleColor);
    await composer.screenshot({path:info.outputPath('composer-focus.png'),animations:'disabled',caret:'initial'});
    const size=await input.evaluate(el=>getComputedStyle(el).fontSize);
    const titleSize=await title.evaluate(el=>getComputedStyle(el).fontSize);
    const actorSize=await actor.evaluate(el=>getComputedStyle(el).fontSize);
    const focus=await composer.evaluate(el=>({border:getComputedStyle(el).borderLeftWidth, color:getComputedStyle(el).borderLeftColor, background:getComputedStyle(el).backgroundColor, iconColor:getComputedStyle(el.querySelector('button')!).color, inner:getComputedStyle(el.querySelector('input')!).outlineStyle, padding:getComputedStyle(el).paddingLeft}));
    console.log('chat geometry',{size,titleSize,actorSize,focus});
    if(process.env.CHAT_FOCUS_BASELINE)return;
    expect(size).toBe(actorSize);expect(titleSize).toBe(actorSize);
    expect(focus.border).toBe('1px');expect(focus.color).toBe('rgba(0, 0, 0, 0)');expect(focus.background).not.toBe(idleColor);expect(focus.iconColor).toBe('rgb(255, 255, 255)');expect(focus.inner).toBe('none');expect(parseFloat(focus.padding)).toBeGreaterThanOrEqual(10);
    await page.keyboard.press(browserName==='webkit' && process.platform==='darwin'?'Alt+Tab':'Tab');
    const send=composer.getByRole('button',{name:'Отправить сообщение'});
    await expect(send).toBeFocused();
    await expect(send).not.toHaveCSS('box-shadow','none');
    await input.focus(); await input.press('Enter');await expect(rail.getByText('10',{exact:true})).toBeVisible();
    await page.setViewportSize({width:390,height:844});
    await page.getByLabel('Слой интерфейса').getByRole('button',{name:/^Чат/}).click();
    await input.focus();await input.fill('Проверка');
    await expect(input).toBeVisible();await expect.poll(()=>composer.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
    await composer.screenshot({path:info.outputPath('composer-mobile.png'),animations:'disabled',caret:'initial'});
  });

});
