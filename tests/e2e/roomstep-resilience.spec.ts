import { probeRoomstep } from './roomstep-probe';
import { test, expect, type Page } from '@playwright/test';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { listen, status } from './bard-helpers';
import { silentFile } from './silent-file';
import { setTimeout as delay } from 'node:timers/promises';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const marker = 'QA_ONLY_PRIVATE_TABLE_NOTES';
async function join(page: Page, url: string, name: string) {
  await page.goto(url);
  const lobby = page.getByLabel('Лобби игрока');
  await lobby.getByRole('button', { name: new RegExp(name) }).first().click({ timeout: 30000 });
  await lobby.getByRole('button', { name: 'Войти в игру' }).click();
  await expect(page.locator('[data-vtt-root]')).toBeVisible({ timeout: 15000 });
}
for (const scenario of ['normal','skew','jump']) test('Roomstep network recovery ' + scenario, async ({browser}) => {
  const skew = scenario === 'skew' ? 15000 : 0;
  test.skip(!process.env.ROOMSTEP_QA_PORT, 'Only via local QA runner');
  test.setTimeout(145000);
  const contexts = await Promise.all([0,1,2].map(() => browser.newContext({viewport:{width:1560,height:960}})));
  const stats = contexts.map(() => ({exchanges:0, dropped:0, blocked:0, downloads:0, maxPost:0, leaked:false}));
  let offline = false, lossy = false;
  const metrics: Record<string,unknown> = {scenario, skew, stats};
  try {
    for (const [i,c] of contexts.entries()) {
      const s = stats[i];
      if (scenario === 'jump') await c.clock.setSystemTime(new Date());
      if (i && skew) await c.clock.setSystemTime(new Date(Date.now() + (i === 1 ? skew : -skew)));
      await c.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
      await probeRoomstep(c, async body => {
        s.maxPost = Math.max(s.maxPost, body.size);
        s.leaked ||= body.markerFound;
        if (body.action === 'download') s.downloads++;
        if (body.action === 'exchange') {
          s.exchanges++;
          if (i === 1 && offline) { s.blocked++; return false; }
          if (i === 1 && lossy && s.exchanges % 4 === 0) { s.dropped++; return false; }
          if (i) await delay(i === 1 ? 180 : 60);
        }
      }, marker);
    }
    const [gm, p, late] = await Promise.all(contexts.map(c => c.newPage()));
    for (const page of [gm,p,late]) await listen(page);
    await gm.goto('/');
    await gm.getByRole('button',{name:'Мастер', exact:true}).click();
    await gm.getByRole('button',{name:'Открыть игру', exact:true}).click();
    await expect(gm.locator('[data-vtt-root]')).toBeVisible();
    const doc = createPopulatedGameDocument();
    doc.files['data/game.json'].tableNotes = marker + 'x'.repeat(2*1024*1024);
    const chars = doc.files['data/characters.json'];
    if (!skew) for (let i=0;i<40;i++) {
      const id = 'qa-' + i;
      chars.entities[id] = {...structuredClone(chars.entities[chars.order[0]]), id, name:'Extra '+i, notes:'n'.repeat(8192)};
      chars.order.push(id);
    }
    metrics.worldBytes = Buffer.byteLength(JSON.stringify(doc));
    await importGameDocument(gm, doc, 'synthetic-qa.dhgame');
    await gm.getByRole('button', {name:/Сетевая игра:/}).click();
    const net = gm.getByRole('dialog',{name:'Сетевая игра'});
    const start = net.getByRole('button',{name:'Запустить сетевую игру'});
    if (await start.isVisible()) await start.click();
    const link = net.getByRole('textbox',{name:'Ссылка приглашения'});
    await expect(link).toHaveValue(/^http:\/\/127.0.0.1:\d+\/#\/join\//,{timeout:20000});
    const url = await link.inputValue();
    await net.getByRole('button',{name:'Закрыть', exact:true}).click();
    const t = Date.now();
    await join(p,url,filledCharacterName);
    metrics.joinMs = Date.now()-t;
    await gm.getByLabel('Контекст мастера').getByRole('button',{name:'Музыка'}).click();
    const panel = gm.getByRole('group',{name:'Бард'});
    const button = (name:string) => panel.getByRole('button',{name,exact:true});
    await button('Настроить').click();
    const dialog = gm.getByRole('dialog',{name:'Фонотека Барда'});
    const file = silentFile('Long',skew ? 180 : 1200);
    metrics.audioBytes = file.buffer.length;
    await dialog.getByLabel('Загрузить файлы мира').setInputFiles(file);
    const started = Date.now();
    await expect(dialog.getByRole('checkbox', { name: 'Long.wav' })).toBeChecked();
    await dialog.getByRole('button', { name: 'Готово' }).click();
    await gm.getByRole('group', { name: 'Бард' }).getByRole('button', { name: 'Играть: Long.wav' }).click();
    await expect.poll(async () => (await status(p))[0]?.time,{timeout:30000}).toBeGreaterThan(0.15);
    metrics.startMs = Date.now()-started;
    lossy = true;
    const joined = Date.now();
    await join(late,url,'Ран');
    await expect.poll(async () => (await status(late))[0]?.paused,{timeout:30000}).toBe(false);
    metrics.lateMs = Date.now()-joined;
    const sample = async () => {
      const voices = await Promise.all([gm,p,late].map(status));
      return voices.map(v => Math.round(1000*(v[0].time-voices[0][0].time)));
    };
    await delay(1200);
    metrics.before = await sample();
    const clocks = await Promise.all([gm,p,late].map(page => page.evaluate(() => Date.now())));
    metrics.clocks = clocks.map(t => t-clocks[0]);
    if (scenario === 'jump') {
      await contexts[0].clock.setSystemTime(new Date(Date.now()-15000));
      await contexts[1].clock.setSystemTime(new Date(Date.now()+15000));
      const jumped = await Promise.all([gm,p,late].map(page => page.evaluate(() => Date.now())));
      metrics.jumped = jumped.map(t => t-jumped[0]);
    }
    offline = true;
    await expect.poll(() => stats[1].blocked,{timeout:10000}).toBeGreaterThan(0);
    await button('Пауза').click();
    await panel.getByLabel('Перемотка').fill('65');
    await expect.poll(async () => (await status(late))[0]?.time,{timeout:15000}).toBeCloseTo(65,1);
    await delay(3500);
    expect((await status(p))[0].paused).toBe(false);
    offline = false;
    const back = Date.now();
    await expect.poll(async () => (await status(p))[0]?.time,{timeout:30000}).toBeCloseTo(65,1);
    expect((await status(p))[0].paused).toBe(true);
    metrics.recoveryMs = Date.now()-back;
    await button('Играть').click();
    await expect.poll(async () => (await status(p))[0]?.paused,{timeout:20000}).toBe(false);
    await expect.poll(() => stats[1].dropped,{timeout:12000}).toBeGreaterThan(0);
    await delay(2000);
    const after = await sample();
    metrics.after = after;
    expect.soft(Math.max(...(metrics.before as number[]).map(Math.abs))).toBeLessThan(350);
    expect(stats.some(s => s.leaked)).toBe(false);
    expect(Math.max(...after.map(Math.abs))).toBeLessThan(350);
  } finally {
    console.log('QA',JSON.stringify(metrics));
    await Promise.all(contexts.map(c => c.close()));
  }
});
