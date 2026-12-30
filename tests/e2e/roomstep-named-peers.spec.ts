import { expect, test, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { createPopulatedGameDocument, importGameDocument } from './filled-game-helpers';
import { createLocalParticipant } from '../../src/domain/tabletop/factories';

test.use({ serviceWorkers:'block', trace:'off', video:'off', screenshot:'off' });
test('GM sees four named seats, an unclaimed device, delayed signal, loss and reconnection', async ({browser}, info) => {
  test.skip(!process.env.ROOMSTEP_QA_PORT,'Disposable local Roomstep only');
  test.setTimeout(160_000);
  const contexts = await Promise.all(Array.from({length:5}, () => browser.newContext({
    viewport:{width:1440,height:900}, serviceWorkers:'block'
  })));
  const [master,...players] = await Promise.all(contexts.map(context => context.newPage()));
  const names = ['Костя','Рома','Саша','Виолетта'];
  let offline = false;
  try {
    for (const c of contexts) await c.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await contexts[1].route('**/functions/v1/roomstep', route => {
      const action = route.request().postDataJSON().action;
      return offline && action === 'exchange' ? route.abort() : route.fallback();
    });
    await master.goto('/');
    for (const name of ['Мастер','Открыть игру']) await master.getByRole('button',{name,exact:true}).click();
    const doc = createPopulatedGameDocument();
    const table = doc.files['data/scene-table.json'];
    names.slice(0,3).forEach((name,i) => { table.participants['e2e-seat-'+(i+1)].name = name; });
    table.participants['e2e-seat-4'] = createLocalParticipant({id:'e2e-seat-4', name:names[3], role:'player', actorIds:[], connected:false});
    await importGameDocument(master,doc,'named-peers.dhgame');
    const open = master.getByRole('button',{name:/Сетевая игра:/});
    await open.click();
    const dialog = master.getByRole('dialog',{name:'Сетевая игра'});
    const preload = dialog.getByRole('checkbox',{name:'Загрузить медиа заранее'});
    await preload.uncheck();
    const start = dialog.getByRole('button',{name:'Запустить сетевую игру'});
    if (await start.isVisible()) await start.click();
    const invite = dialog.getByRole('textbox',{name:'Ссылка приглашения'});
    await expect(invite).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/#\/join\//,{timeout:20000});
    const url = await invite.inputValue();
    const list = dialog.getByRole('region',{name:'Подключения игроков'});
    await expect(list).toBeVisible();
    const row = (i:number) => list.locator('[data-player-connection="e2e-seat-'+(i+1)+'"]');
    for (let i=0;i<4;i++) await expect(row(i)).toContainText('Не в сети');
    async function enter(page:Page,i:number) {
      await page.getByRole('button',{name:new RegExp(names[i])}).first().click({timeout:25000});
      await page.getByRole('button',{name:'Войти в игру'}).click();
      await expect(page.locator('[data-vtt-root]')).toBeVisible();
    }
    await Promise.all(players.slice(0,3).map((page,i) => page.goto(url).then(()=>enter(page,i))));
    for(let i=0;i<3;i++) {
      await expect(row(i)).toContainText(names[i]);
      await expect(row(i)).toHaveAttribute('data-connection-status','online',{timeout:25000});
    }
    await expect(row(0)).toContainText('Кадсуанэ');
    await expect(row(1)).toContainText('Ран');
    await expect(row(2)).toContainText('Ири');
    const focus = dialog.getByRole('button',{name:'Диагностика',exact:true});
    await focus.focus();
    await players[3].goto(url);
    await expect(players[3].getByRole('button',{name:new RegExp(names[3])})).toBeVisible({timeout:25000});
    await expect(list.getByRole('region',{name:'Устройства без места'})).toContainText('Место не выбрано',{timeout:25000});
    await expect(row(3)).toHaveAttribute('data-connection-status','offline');
    await expect(focus).toBeFocused();
    await enter(players[3],3);
    await expect(row(3)).toContainText('Персонаж не назначен');
    await expect(row(3)).toHaveAttribute('data-connection-status','online',{timeout:25000});
    await expect(list.getByRole('region',{name:'Устройства без места'})).toHaveCount(0);
    await expect(list).toContainText('4 из 4 на связи');
    await expect(focus).toBeFocused();
    await master.screenshot({path:info.outputPath('named-peers-desktop.png')});
    await master.setViewportSize({width:390,height:844});
    await expect(list).toBeVisible();
    const dimensions = await dialog.evaluate(el=>({width:el.clientWidth, scroll:el.scrollWidth}));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width+2);
    await list.scrollIntoViewIfNeeded();
    await master.screenshot({path:info.outputPath('named-peers-mobile.png')});
    await master.setViewportSize({width:1440,height:900});
    offline = true;
    await expect(row(0)).toHaveAttribute('data-connection-status','delayed',{timeout:37000});
    await expect(row(0)).toContainText('Задержка сигнала');
    await expect(row(1)).toHaveAttribute('data-connection-status','online');
    await master.screenshot({path:info.outputPath('named-peers-delayed.png')});
    await expect(row(0)).toHaveAttribute('data-connection-status','offline',{timeout:26000});
    offline = false;
    await expect(row(0)).toHaveAttribute('data-connection-status','online',{timeout:35000});
    await expect(list).toContainText('4 из 4 на связи');
    await dialog.getByRole('button',{name:'Закрыть',exact:true}).click();
    await expect(open).toBeFocused();
  } finally {
    await Promise.all(contexts.map(context=>context.close()));
  }
});
