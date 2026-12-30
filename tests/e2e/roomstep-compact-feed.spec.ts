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
  const action = list.locator('.player-activity-event--roll').filter({hasText: 'Кадсуанэ'}).filter({hasText:'с Надеждой'});
  const damage = list.locator('.player-activity-event--roll').filter({hasText:'Ран'});
  const privateRoll = list.locator('.player-activity-event--roll').filter({hasText:'Приватно'});
  const customMessage = list.locator('.player-activity-event--message').filter({hasText:'Шёпот'});
  await expect(action.locator('.feed-roll-author')).toContainText('Игрок 1');
  await expect(damage).toContainText('Урон');
  await expect(customMessage).toContainText('Приватно');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await list.evaluate(element => element.scrollTop = element.scrollHeight);
    await page.screenshot({ path: testInfo.outputPath(`feed-${width}.png`) });
  }
  if (process.env.FEED_BASELINE) return;
  await expect(list.locator('.player-activity-event--message').getByText('Сообщение', {exact:true})).toHaveCount(0);
  await expect(action.locator('.feed-roll-author')).toContainText('Успех');
  await expect(damage.locator('.feed-roll-author')).toContainText('Урон');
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
