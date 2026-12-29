import { expect, test, type Page } from '@playwright/test';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { readStoredGameState } from './persistence-helpers';
import { probeRoomstep } from './roomstep-probe';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

const marker = 'Страж переправы';
const seatId = 'e2e-seat-1';

function saved(page: Page) {
  return page.evaluate(name => {
    const keys = Object.keys(localStorage).filter(k => k.startsWith('dh:wizard:') && localStorage[k].includes(name));
    const request = keys.find(k => k.endsWith(':pending'));
    return { form: keys.some(k => k !== request), request: request && JSON.parse(localStorage[request]).message.requestId };
  }, marker);
}

for (const scenario of ['assignment', 'reload', 'recovery', 'stop', 'reassigned', 'missed confirmation'] as const) {
  test('Roomstep first hero survives ' + scenario, async ({ browser }) => {
    test.skip(!process.env.ROOMSTEP_QA_PORT, 'Disposable local Roomstep only');
    test.setTimeout(75000);
    const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
    let blocked = 0;
    let down = false;
    let sent = 0;
    try {
      for (const c of contexts) await c.route('**/*', route =>
        new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
      await probeRoomstep(contexts[1], body => {
        if (scenario === 'missed confirmation' && down && body.action === 'exchange') {
          blocked++;
          return false;
        }
        if (!body.markerFound) return;
        if (down) { blocked++; return false; }
        sent++;
        if (scenario === 'missed confirmation' && sent === 1) down = true;
      }, marker);
      const [gm, player] = await Promise.all(contexts.map(c => c.newPage()));
      await gm.goto('/');
      await gm.getByRole('button', { name: 'Мастер', exact: true }).click();
      await gm.getByRole('button', { name: 'Открыть игру', exact: true }).click();
      await expect(gm.locator('[data-vtt-root]')).toBeVisible();
      const world = createPopulatedGameDocument();
      world.files['data/scene-table.json'].participants[seatId].actorIds = [];
      await importGameDocument(gm, world, 'first-hero.dhgame');
      const heroes = async () => Object.values((await readStoredGameState(gm)).characters.entities).filter(hero => hero.name === marker);
      await gm.getByRole('button', { name: /Сетевая игра:/ }).click();
      const network = gm.getByRole('dialog', { name: 'Сетевая игра' });
      const open = network.getByRole('button', { name: 'Запустить сетевую игру' });
      if (await open.isVisible()) await open.click();
      const invite = network.getByRole('textbox', { name: 'Ссылка приглашения' });
      await expect(invite).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/#\/join\//, { timeout: 15000 });
      await player.goto(await invite.inputValue());
      await network.getByRole('button', { name: 'Закрыть', exact: true }).click();
      const lobby = player.getByLabel('Лобби игрока');
      await lobby.getByRole('button', { name: 'Игрок 1 Персонаж не назначен' }).click({ timeout: 25000 });
      await lobby.getByRole('button', { name: 'Войти в игру' }).click();
      const start = () => player.getByRole('button', { name: 'Создать персонажа', exact: true }).click();
      await start();
      const builder = player.getByRole('dialog', { name: 'Новый герой' });
      const button = (name: string) => builder.getByRole('button', { name, exact: true });
      const name = builder.getByLabel('Имя', { exact: true });
      await button('Случайный герой').click();
      await button('Личность').click();
      await name.fill(marker);
      if (scenario === 'reload') {
        await expect(player).toHaveURL(/#\/game\/create\/identity$/);
        await player.reload();
        await expect(name).toHaveValue(marker, { timeout: 20000 });
        await name.click();
        await expect(name).toBeFocused();
        await expect.poll(() => saved(player)).toEqual({ form: true, request: undefined });
        expect(sent).toBe(0);
      }
      await button('Итог').click();
      await expect(button('Создать')).toBeEnabled();
      await expect.poll(() => saved(player)).toEqual({ form: true, request: undefined });
      const sheet = player.getByLabel('Персонаж игрока');
      if (scenario === 'assignment' || scenario === 'reassigned') {
        if (scenario === 'reassigned') {
          down = true;
          await button('Создать').click();
          await expect.poll(() => blocked, { timeout: 20000 }).toBeGreaterThan(0);
        }
        const lib = await openGameLibrary(gm);
        await selectWorkspaceOption(lib, 'Разделы библиотеки', 'Настройки');
        await selectWorkspaceOption(lib, 'Разделы настроек', 'Игроки');
        const select = lib.locator('.player-tools-player-row').first().getByRole('combobox');
        await select.selectOption({ label: filledCharacterName });
        await expect.poll(async () => (await readStoredGameState(gm)).sceneTable.participants[seatId].actorIds)
          .toEqual(['e2e-character-cadsuane']);
        // Roomstep carries both directions in one exchange. Let the stale packet reach
        // the occupied seat, and require the authoritative assignment to survive.
        down = false;
        await expect(sheet).toContainText(filledCharacterName, { timeout: 20000 });
        if (scenario === 'assignment') {
          await expect(button('Создать')).toBeDisabled();
          await expect(builder.getByText('Мастер уже назначил героя')).toBeVisible();
          await button('Закрыть').click();
        } else {
          await player.reload();
          down = false;
          await expect(sheet).toContainText(filledCharacterName, { timeout: 20000 });
          expect((await saved(player)).form).toBe(true);
        }
        await expect(select).toHaveValue('e2e-character-cadsuane');
        expect(await heroes()).toHaveLength(0);
        if (scenario === 'assignment') expect(sent).toBe(0);
        else expect(sent).toBeGreaterThan(0);
        await select.selectOption('');
        if (scenario === 'assignment') await start();
        else {
          await expect(sheet).toContainText('Отправка приостановлена', { timeout: 20000 });
          await sheet.getByRole('button', { name: 'Вернуться к черновику' }).click();
          await player.getByRole('dialog', { name: 'Вернуться к черновику?' }).getByRole('button', { name: 'Вернуться к черновику' }).click();
        }
        await button('Личность').click();
        await expect(name).toHaveValue(marker);
        return;
      }
      if (scenario === 'missed confirmation') {
        await button('Создать').click();
        await expect.poll(heroes, { timeout: 20000 }).toHaveLength(1);
        await expect.poll(() => blocked).toBeGreaterThan(0);
        const pending = await saved(player);
        expect(pending.form).toBe(true);
        expect((await heroes())[0].id).toBe('pc_' + pending.request);
        await player.reload({ waitUntil: 'commit' });
        down = false;
        await expect(sheet).toContainText(marker, { timeout: 20000 });
        await expect.poll(() => saved(player)).toEqual({ form: false, request: undefined });
        expect(await heroes()).toHaveLength(1);
        return;
      }
      down = true;
      await button('Создать').click();
      await expect(builder).toBeHidden();
      await expect.poll(() => blocked, { timeout: 20000 }).toBeGreaterThanOrEqual(2);
      const before = await saved(player);
      expect(before.form).toBe(true);
      expect(before.request).toBeTruthy();
      expect(await heroes()).toHaveLength(0);
      if (scenario === 'stop') {
        await sheet.getByRole('button', { name: 'Вернуться к черновику' }).click();
        await player.getByRole('dialog', { name: 'Вернуться к черновику?' }).getByRole('button', { name: 'Вернуться к черновику' }).click();
        await button('Личность').click();
        await expect(name).toHaveValue(marker);
        expect(await saved(player)).toEqual({ form: true, request: undefined });
        return;
      }
      if (scenario === 'reload') {
        const attempts = blocked;
        await player.reload();
        await expect.poll(() => blocked, { timeout: 20000 }).toBeGreaterThan(attempts);
        expect(await saved(player)).toEqual(before);
      }
      down = false;
      await expect.poll(heroes, { timeout: 30000 }).toHaveLength(1);
      await expect(sheet).toContainText(marker, { timeout: 20000 });
      await expect.poll(() => saved(player)).toEqual({ form: false, request: undefined });
      const [hero] = await heroes();
      expect(hero.id).toEqual('pc_' + before.request);
      expect((await readStoredGameState(gm)).sceneTable.participants[seatId].actorIds).toEqual([hero.id]);
      await player.reload();
      await expect(sheet).toContainText(marker, { timeout: 20000 });
      await expect(builder).toHaveCount(0);
      expect(await heroes()).toHaveLength(1);
    } finally { await Promise.all(contexts.map(c => c.close())); }
  });
}
