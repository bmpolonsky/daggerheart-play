import { expect, test, type Page } from '@playwright/test';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';
import type { RollFeedEntry } from '../../src/domain/rules/types';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

test.use({video:'off', trace:'off'});
test('table density preserves both roles, card size and mobile sheet', async ({browser}, info) => {
  test.skip(!process.env.ROOMSTEP_QA_PORT, 'disposable local Roomstep');
  test.setTimeout(100000);
  const contexts = await Promise.all([0,1].map(()=>browser.newContext({viewport:{width:1280,height:800}})));
  for (const c of contexts) {
    await c.route('**/*', r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
    await c.addInitScript(()=>{HTMLMediaElement.prototype.play=async()=>{};});
  }
  const [gm,player] = await Promise.all(contexts.map(c=>c.newPage()));
  const measurements: Record<string,unknown> = {};
  const room = randomBytes(3).toString('hex').toUpperCase();
  const prefix=process.env.DENSITY_BASELINE==='1'?'before':'after';
  const filename=(role:string,width:number,detail='')=>info.outputPath(`${prefix}-${role}-${width}${detail}.png`);
  const capture=async(page:Page,role:string,width:number,height:number,detail='')=>{
    await page.setViewportSize({width,height});
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForTimeout(400);
    const values=await page.evaluate(()=>{
      const box=(selector:string)=>{
        const el=document.querySelector<HTMLElement>(selector);
        if(!el) return null;
        const {x,y,width,height}=el.getBoundingClientRect();
        return {x,y,width,height,font:getComputedStyle(el).fontSize,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth};
      };
      return { left:box('.player-left-rail'),right:box('.player-character-panel-shell'),sheet:box('.player-character-panel'),hero:box('.player-character-panel__hero'),overview:box('#player-sheet-overview'),traits:box('#player-sheet-traits'),feedEvent:box('.player-activity-event--roll'),mini:box('[data-card-tray] .dh-choice-card'),reader:box('article[data-hand]'),board:box('.player-scene-stage__board'),root:box('[data-vtt-root]')};
    });
    measurements[`${role}-${width}${detail}`]=values;
    if(!process.env.DENSITY_BASELINE && width>920){
      await expect(page.locator('.player-fear-track')).toBeVisible();
      expect(values.left!.width).toBeLessThanOrEqual(330);
      expect(values.right!.width).toBeLessThanOrEqual(340);
      if(values.mini) expect(values.mini.width).toBe(62);
      expect(values.right!.x).toBeGreaterThan(values.left!.x+values.left!.width);
      expect(values.sheet!.scrollWidth).toBeLessThanOrEqual(values.sheet!.clientWidth+1);
      const traits=page.locator('.player-trait-grid .dh-choice-card > span');
      if(await traits.count()) {
        const wrapped=await traits.evaluateAll(elements=>elements.filter(el=>el.getBoundingClientRect().height>parseFloat(getComputedStyle(el).lineHeight)+1).map(el=>({label:el.textContent,width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height,font:getComputedStyle(el).fontSize,lineHeight:getComputedStyle(el).lineHeight})));
        expect(wrapped).toEqual([]);
      }
    }
    await page.screenshot({path:filename(role,width,detail)});
  };
  try {
    await openSharedGmGame(gm,room);
    const game=createPopulatedGameDocument();
    game.files['data/game.json'].fear=12;
    game.files['data/feed.json']=Array.from({length:8},(_,i):RollFeedEntry=>({
      id:'event-'+i,type:'roll',createdAt:new Date(Date.UTC(2026,11,29,18,i)).toISOString(),visibility:'public',publication:'public',
      participantId:'e2e-seat-1',authorName:'Игрок 1',title:'Бросок действия',body:'',
      roll:{id:'roll-'+i,type:'action',createdAt:new Date(Date.UTC(2026,11,29,18,i)).toISOString(),actorName:filledCharacterName,actorId:'e2e-character-cadsuane',difficulty:12,hopeDie:4+i%4,fearDie:9,advantageRolls:[],disadvantageRolls:[],keptExtraDie:0,modifiers:[{label:'Инстинкт',value:2}],total:15+i%4,success:true,isCritical:false,outcome:'successWithFear',consequenceApplied:true,publication:'public'}
    }));
    await importGameDocument(gm,game,'synthetic-density.dhgame');
    await openSharedPlayerGame(player,room);
    const picker=player.getByRole('region',{name:'Выбор игрока'});
    await picker.getByRole('button',{name:`Игрок 1 ${filledCharacterName}`}).click({timeout:30000});
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName,{timeout:30000});
    await expect(player.locator('.player-activity-event--roll')).toHaveCount(8,{timeout:30000});
    // GM overview before opening a hero.
    for(const [w,h] of [[1280,800],[2048,900]]) await capture(gm,'gm-roster',w,h);
    await gm.getByRole('button',{name:filledCharacterName,exact:true}).first().click();
    await expect(gm.getByLabel('Персонаж игрока')).toBeVisible();
    const show=gm.getByRole('button',{name:'Показать колоду',exact:true});
    if(await show.isVisible()) await show.click();
    for(const [w,h] of [[1280,800],[2048,900]]) {
      await capture(gm,'gm-sheet',w,h);
      await capture(player,'player',w,h);
    }
    await player.setViewportSize({width:1280,height:800});
    await player.getByRole('region',{name:'Карты персонажа'}).getByRole('button',{name:'Заклинание 1',exact:true}).click();
    await expect(player.locator('article[data-hand]')).toBeVisible();
    await capture(player,'player',1280,800,'-card');
    await player.getByRole('button',{name:'Закрыть карту',exact:true}).click();
    await player.setViewportSize({width:390,height:844});
    await player.getByLabel('Слой интерфейса').getByRole('button',{name:'Лист'}).click();
    await capture(player,'player',390,844);
    expect(await player.evaluate(()=>document.body.scrollWidth)).toBe(390);
    await expect(player.getByLabel('Персонаж игрока').getByRole('group',{name:'Раны',exact:true})).toBeVisible();
  } finally {
    await writeFile(info.outputPath(prefix+'-metrics.json'),JSON.stringify(measurements,null,2));
    await Promise.all(contexts.map(c=>c.close()));
  }
});
