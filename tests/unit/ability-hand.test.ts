import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createCharacter, createDomainCard, createInventoryItem, createSheetCard, createWeapon } from '../../src/domain/rules/factories';
import { mapRawClassItem, mapRawEquipmentItem } from '../../src/domain/content/mappers';
import { cardTraySize } from '../../src/ui/vtt/playerView/cardTraySize';
import { abilityHand } from '../../src/domain/tabletop/abilityHand';
import { buildCharacterSummary } from '../../src/domain/tabletop/playerView';

test('reading uses actual loadout and recall rules, preserves order and changes no character state', () => {
  const hero = createCharacter({
    ruleModifiers: [{ kind: 'handSize', id: 'extra', label: 'Слот', source: 'manual', amount: 1 }],
    domainCards: [
      ...Array.from({ length: 6 }, (_, i) => createDomainCard({ id: String(i), domain: 'Codex', cardType: 'spell' })),
      createDomainCard({ id: 'locked', permanentlyVaulted: true, recallCost: 'Стресс 1' }),
      createDomainCard({ id: 'spare', inLoadout: false, recallCost: 'Стресс 2' })
    ]
  });
  const before = structuredClone(hero);
  const summary = buildCharacterSummary(hero);
  const deck = abilityHand(summary);
  assert.equal(summary.handLimit, 6);
  assert.deepEqual(deck.hand.map(({ source }) => source.id), ['0', '1', '2', '3', '4', '5']);
  assert.equal(deck.hand[0].ornament, 'domain/codex');
  assert.equal(summary.domainCards[0].cardType, 'spell');
  assert.deepEqual(deck.vault.map(({ source }) => source.id), ['locked', 'spare']);
  assert.match(deck.vault[0].detail, /навсегда/);
  assert.equal(deck.vault[0].recallCost, undefined);
  assert.equal(deck.vault[1].recallCost, 2);
  assert.deepEqual(hero, before);
});

test('features use sheet grouping and source art with unique keys even for shared ids', () => {
  const hero = createCharacter({
    sheetCards: [
      createSheetCard({ id: 'elf', kind: 'ancestry', sourceId: 'elf', imageUrl: 'elf.webp' }),
      createSheetCard({ id: 'echo', kind: 'ancestryFeature', sourceId: 'elf', name: 'Эхо' }),
      createSheetCard({ id: 'light', kind: 'classFeature', name: 'Свет' })
    ],
    domainCards: [createDomainCard({ id: 'echo', text: 'До 3 жетонов', tokens: { value: 2, max: 6 } })],
    usageTrackers: [
      { id: 'one', targetId: 'echo', targetKind: 'feature', label: 'Отдых', current: 1, max: 2, reset: 'short' }
    ]
  });
  const deck = abilityHand(buildCharacterSummary(hero));
  assert.deepEqual(deck.features.map(({ source }) => source.name), ['Свет', 'Эхо']);
  assert.equal(deck.features[1].image, 'elf.webp');
  assert.equal(deck.features[1].layout, 'ancestry');
  assert.equal(deck.features[1].ornament, undefined);
  assert.notEqual(deck.hand[0].key, deck.features[1].key);
  assert.equal(deck.hand[0].ornament, undefined);
  assert.deepEqual(deck.gear.map((entry) => entry.special).filter(Boolean), ['wealth', 'armor']);
  assert.equal(deck.gear[0].visibilityKey, undefined);
  const hidden = abilityHand(buildCharacterSummary(hero), false, {
    'feature/echo': false, 'domain/echo': false
  });
  assert.equal(hidden.features[1].hiddenFromTray, true);
  assert.equal(hidden.features[0].hiddenFromTray, false);
  assert.deepEqual(hidden.hand, deck.hand);
  assert.deepEqual(hidden.vault, deck.vault);
});

test('the tray shrinks independently of its cards and clamps locally on narrow screens', () => {
  for (const count of [13, 19]) {
    const auto = cardTraySize(count, 1100);
    assert.equal(auto.width, 780);
    assert.equal(auto.cardWidth, 62);
    assert.ok(auto.gap > 0);
    assert.equal(cardTraySize(count, 320).cardWidth, auto.cardWidth);
    const narrow = cardTraySize(count, 1100, 280);
    assert.equal(narrow.cardWidth, auto.cardWidth);
    assert.ok(narrow.cardWidth * count > narrow.width - 45);
  }
  assert.equal(cardTraySize(19, 320, 850).width, 296);
  assert.equal(cardTraySize(19, 1100, 850).width, 850);
  assert.equal(cardTraySize(19, 1100, 0).width, 225);
  assert.equal(cardTraySize(0, 1100).width, 225);
});

test('legacy shortcut choices survive without changing the sheet or spending a resource', () => {
  const hero = buildCharacterSummary(createCharacter({
    weapons: [createWeapon({ id: 'staff', name: 'Посох' })],
    inventory: [
      createInventoryItem({ id: 'letter', name: 'Письмо', text: 'Печать не вскрыта.' }),
      createInventoryItem({ id: 'torch', name: 'Факел' }),
      createInventoryItem({ id: 'vial', name: 'Зелье', kind: 'consumable' }),
      createInventoryItem({ id: 'charge', name: 'Жезл', uses: { current: 0, max: 3 } }),
      createInventoryItem({ id: 'ring', name: 'Кольцо', kind: 'item', text: 'Получите постоянный бонус +1 к Уклонению.' }),
      createInventoryItem({ id: 'salve', name: 'Мазь', text: 'Восстановите 1d4 Ран.' }),
      createInventoryItem({ id: 'bag', name: 'Сумка' }),
      createInventoryItem({ id: 'blade', name: 'Меч', weapon: createWeapon({ id: 'sword' }) })
    ],
    usageTrackers: [{ id: 'pockets', targetId: 'bag', targetKind: 'inventory', label: 'Карманы', current: 2, max: 3, reset: 'short' }]
  }));
  const original = structuredClone(hero);
  const deck = abilityHand(hero);
  const shortcuts = (model: typeof deck) => model.gear.filter((item) => item.visibilityKey && !item.hiddenFromTray).map((item) => item.key);
  assert.deepEqual(shortcuts(deck), [
    'weapon/staff', 'armor', 'item/vial', 'item/charge', 'item/ring', 'item/salve', 'item/bag', 'item/blade'
  ]);
  const moved = abilityHand(hero, false, {
    'item/letter': true, 'item/vial': false, 'weapon/staff': false, 'weapon/sword': false, armor: false
  });
  assert.deepEqual(shortcuts(moved), ['item/letter', 'item/charge', 'item/ring', 'item/salve', 'item/bag']);
  assert.deepEqual(moved.gear.map((item) => item.key), deck.gear.map((item) => item.key));
  assert.equal(moved.gear.filter((item) => item.inventory).length, hero.inventory.length);
  assert.deepEqual(hero, original);
});

test('card covers use the source catalog, keep overrides and never borrow a hero portrait', () => {
  const catalog = {
    classes: [
      mapRawClassItem({ slug: 'guardian', image_url: '/image/subclass/stalwart.webp' }),
      mapRawClassItem({ slug: 'wizard', image_url: '/image/subclass/school-of-knowledge.webp' }),
      mapRawClassItem({ slug: 'witch', image_url: '' })
    ],
    equipment: [
      mapRawEquipmentItem({ id: 7242, slug: 'rapier', image_url: '/image/equipment/rapier.webp' }),
      mapRawEquipmentItem({ id: 7084, slug: 'whip', image_url: '/image/equipment/whip.webp' })
    ]
  };
  const hero = buildCharacterSummary(createCharacter({
    className: 'Guardian', portraitUrl: 'hero.webp',
    sheetCards: [
      createSheetCard({ id: 'sheet-class-guardian-127', kind: 'classFeature' }),
      createSheetCard({ id: 'sheet-class-wizard-142', kind: 'classFeature' }),
      createSheetCard({ id: 'sheet-class-witch-1', kind: 'classFeature' }),
      createSheetCard({ id: 'sheet-class-guardian-128', kind: 'classFeature', imageUrl: 'mine.webp' }),
      createSheetCard({ id: 'sheet-communityFeature-duneborne-2101', kind: 'communityFeature' })
    ],
    weapons: [createWeapon({ id: 'a', sourceId: 7242 }), createWeapon({ id: 'b', sourceSlug: 'whip' }),
      createWeapon({ id: 'c', name: 'Рапира' })],
    inventory: [createInventoryItem({ id: 'stored', weapon: createWeapon({ id: 'd', sourceId: 7242 }) })],
    domainCards: [createDomainCard({ id: 'blank', imageUrl: null })]
  }));
  const before = structuredClone(hero);
  const deck = abilityHand(hero, false, {}, catalog);
  assert.deepEqual(deck.features.map(({ image }) => image), [
    './image/subclass/stalwart.webp', './image/subclass/school-of-knowledge.webp', undefined, 'mine.webp', undefined
  ]);
  assert.deepEqual(deck.gear.filter((item) => item.weapon || item.inventory).map(({ image }) => image), [
    './image/equipment/rapier.webp', './image/equipment/whip.webp', undefined, './image/equipment/rapier.webp'
  ]);
  assert.equal(deck.hand[0].image, undefined);
  assert.equal(abilityHand(hero).features[0].image, undefined);
  assert.deepEqual(hero, before);
});
