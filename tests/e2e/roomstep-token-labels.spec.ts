import { expect, test, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';
import { createTokenState } from '../../src/domain/tabletop/factories';

test.use({video:'off',trace:'off'});
const baseline = process.env.TOKEN_LABEL_BASELINE === '1';

async function inspect(page: Page) {
  return page.locator('.player-token').evaluateAll(tokens => {
    const overlap = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const visible = tokens.filter(token => {
      const style = getComputedStyle(token.querySelector('footer')!);
      return style.display !== 'none' && style.visibility !== 'hidden';
    });
    return {
      total: tokens.length,
      names: visible.map(t => t.getAttribute('aria-label')),
      clashes: visible.flatMap((token, i) => {
        const label = token.querySelector('footer')!.getBoundingClientRect();
        return [
          ...tokens.filter(other => other !== token && overlap(label, other.getBoundingClientRect())).map(other=>[token.getAttribute('aria-label'), other.getAttribute('aria-label')]),
          ...visible.slice(i+1).filter(other => overlap(label, other.querySelector('footer')!.getBoundingClientRect())).map(other=>[token.getAttribute('aria-label'), other.getAttribute('aria-label')])
        ];
      })
    };
  });
}

test('clustered tabletop names stay visible only where they fit, with hover, focus and drag', async ({browser},info) => {
  test.skip(!process.env.ROOMSTEP_QA_PORT,'disposable Roomstep QA');
  test.setTimeout(90000);
  const contexts=await Promise.all([0,1].map(()=>browser.newContext({viewport:{width:1600,height:1000},reducedMotion:'no-preference'})));
  for(const c of contexts){
    await c.route('**/*',r=>{const u=new URL(r.request().url());return u.hostname==='127.0.0.1'||r.request().url().startsWith('blob:http://127.0.0.1:')||u.protocol==='data:'?r.continue():r.abort();});
    await c.addInitScript(()=>{HTMLMediaElement.prototype.play=async()=>{};});
  }
  const [gm,player]=await Promise.all(contexts.map(c=>c.newPage()));
  const room=randomBytes(3).toString('hex').toUpperCase();
  try{
    const doc=createPopulatedGameDocument();
    const table=doc.files['data/scene-table.json'];
    const scene=table.scenes[table.activeSceneId!];
    const types = scene.tokens.map(t=>t.actor);
    const actors=[types[0],types[3],types[1],types[4],types[2],types[3],types[4],types[5]];
    const locations=[[420,300],[500,300],[580,300],[420,390],[500,390],[580,390],[130,120],[810,650]];
    scene.tokens=actors.map((actor,i)=>createTokenState(actor,{id:'cluster-'+i,x:locations[i][0],y:locations[i][1]}));
    await openSharedGmGame(gm,room);
    await importGameDocument(gm,doc,'clustered-tokens.dhgame');
    await openSharedPlayerGame(player,room);
    await player.getByRole('region',{name:'Выбор игрока'}).getByRole('button',{name:`Игрок 1 ${filledCharacterName}`}).click({timeout:30000});
    for(const [role,page] of [['gm',gm],['player',player]] as const){
      await expect(page.locator('.player-token')).toHaveCount(8);
      for(const [width,height] of [[1600,1000],[1024,860],[390,844]]){
        await page.setViewportSize({width,height});
        await page.evaluate(()=>document.fonts.ready);
        await page.mouse.move(0,0);
        await page.waitForTimeout(300);
        const metrics=await inspect(page);
        console.log(role,width,JSON.stringify(metrics));
        if(!baseline){
          expect(metrics.clashes).toEqual([]);
          expect(metrics.names.length).toBeGreaterThan(0);
          expect(metrics.names.length).toBeLessThan(8);
        }
        await page.screenshot({path:info.outputPath(`${baseline?'before':'after'}-${role}-${width}.png`)});
      }
    }
    if(!baseline) for(const [role,page] of [['gm',gm],['player',player]] as const){
      await page.setViewportSize({width:1600,height:1000});
      await page.mouse.move(0,0);
      const obstructed=page.locator('.player-token[data-label-obscured]').first();
      await expect(obstructed.locator('footer')).toBeHidden();
      const id=await obstructed.getAttribute('data-token-id');
      const token=page.locator(`[data-token-id="${id}"]`);
      await token.hover();
      await expect(token.locator('footer')).toBeVisible();
      expect(await token.evaluate(el=>Number(getComputedStyle(el).zIndex))).toBeGreaterThan(3);
      await page.screenshot({path:info.outputPath(`after-${role}-hover-1600.png`)});
      await page.mouse.move(0,0);
      await expect(token.locator('footer')).toBeHidden();
      if(role==='gm'){
        await page.keyboard.press('Tab');
        await token.focus();
        await expect(token.locator('footer')).toBeVisible();
        await token.click();
        await page.mouse.move(0,0);
        await expect(token).toHaveClass(/dh-is-selected/);
        await expect(token.locator('footer')).toBeVisible();
        const from=await token.boundingBox();
        const board=await page.locator('.player-scene-stage__board').boundingBox();
        await page.mouse.move(from!.x+from!.width/2,from!.y+from!.height/2);
        await page.mouse.down();
        await page.mouse.move(board!.x+board!.width*.22,board!.y+board!.height*.7,{steps:5});
        await page.mouse.up();
        await expect.poll(async()=> (await token.boundingBox())!.x).not.toBe(from!.x);
        await expect(token.locator('footer')).toBeVisible();
        const remote=player.locator(`[data-token-id="${id}"]`);
        await expect.poll(async()=>remote.evaluate(el=>parseFloat((el as HTMLElement).style.left)),{timeout:15000}).toBeCloseTo(22,0);
        await player.waitForTimeout(400);
        await expect.poll(async()=>(await inspect(player)).clashes).toEqual([]);
      }
    }
  }finally{await Promise.all(contexts.map(c=>c.close()));}
});
