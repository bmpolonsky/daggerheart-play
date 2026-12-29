import { test } from "vitest";
import assert from "node:assert/strict";
import { customAdversaryToRaw, normalizeRawCustomAdversary } from "../../src/tools/combat-builder/lib/customAdversaries";
import { fetchTemplateCollection } from "../../src/tools/card-creator/lib/api";
import { ContentService } from "../../src/services/ContentService";
import { applyBrowserCustomContent, readBrowserCustomContent, reloadBrowserCustomContent, replaceBrowserCustomContent } from "../../src/core/persistence/browserProjectContent";
import { createContentState } from "../../src/stores/contentStore";
import { snapshotPersistedState } from "../../src/stores/persistedState";
import { cleanRulesText, coerceDomainName, domainCardFromLibrary, isDomainCardForDomains, isSubclassForClass } from "../../src/domain/characterBuilder/index";
import { queryLibraryContent } from "../../src/domain/content/query";
import { createAdversaryFromLibrary, mapGenericItem, printSourceFor, mapRawAdversary, mapRawClassItem, mapRawEquipmentItem, mapRawRuleItem } from "../../src/domain/content/mappers";
import { buildApiCollectionUrl, createContentManifest, summarizeContentSources } from "../../src/domain/content/source";
import { genericItem } from "./helpers";
import { createGameDocument, emptyCustomContent } from "../../src/domain/game/gameDocument";
import { cleanCustomContentDraft, createCustomContentDraft, validateCustomContentDraft } from "../../src/domain/content/customContentDraft";

test('character builder maps and cleans library items without UI state', () => {
  const card = genericItem({
    id: 'card-arcana',
    name: 'Arcane Strike',
    subtitle: 'Arcana 1',
    body: '[Spend 2 Hope](https://example.test) to **strike**.\n\n\n#{Hidden}#',
    raw: { domain_slug: 'arcana', level: '1', stress_cost: 1, card_type: 'Spell' }
  });
  const structuredCostCard = genericItem({
    id: 'card-grace',
    name: 'Structured Cost',
    body: 'Spend 2 Hope in the text should stay textual.',
    raw: { domain_slug: 'grace', level: 1, activation_cost: '1 Hope' }
  });
  const subclass = genericItem({ id: 'sub-bard', raw: { class_name: 'Бард' } });

  assert.equal(coerceDomainName('Аркана'), 'Arcana');
  assert.equal(coerceDomainName('unknown'), null);
  assert.equal(isSubclassForClass(subclass, 'Bard'), true);
  assert.equal(isDomainCardForDomains(card, ['Arcana']), true);
  assert.equal(cleanRulesText(card.body), 'Spend 2 Hope to strike.\n\nHidden');

  const mapped = domainCardFromLibrary(card, true);
  assert.equal(mapped.domain, 'Arcana');
  assert.equal(mapped.level, 1);
  assert.equal(mapped.cost, '');
  assert.equal(mapped.recallCost, 'Стресс 1');
  assert.equal(domainCardFromLibrary(structuredCostCard, true).cost, 'Надежда 1');
});

test('print templates keep the original rule labels outside the serialized library item', () => {
  const source = { slug: 'book-of-ava', name: 'Книга Авы', features: [{ main_body: 'Против [Сложности](/rule/difficulty) цели.' }] };
  const item = mapGenericItem(source, 'domain-card');
  assert.equal(printSourceFor({ ...item }), source);
  assert.equal(item.raw.features?.[0].main_body, 'Против **Сложности** цели.');
  assert.equal(JSON.stringify(item).includes('/rule/difficulty'), false);
  const restored = JSON.parse(JSON.stringify(item));
  assert.equal(printSourceFor(restored), restored.raw);
});

test('content mappers retain both summaries and full rule text', () => {
  const classItem = mapRawClassItem({
    slug: 'bard',
    name: 'Бард',
    short_description: 'Короткое описание.',
    description: 'Полное описание класса.',
    post_description: 'Важное примечание.'
  });
  const subclass = mapGenericItem({
    slug: 'beastbound',
    name: 'Звериные узы',
    description: 'Короткое описание подкласса.',
    main_body: 'Полные правила со [Стрессом](/rule/stress).'
  }, 'subclass');

  assert.equal(classItem.body, 'Короткое описание.\n\nПолное описание класса.\n\nВажное примечание.');
  assert.equal(subclass.body, 'Короткое описание подкласса.\n\nПолные правила со **Стрессом**.');
  assert.equal(subclass.raw.main_body, 'Полные правила со **Стрессом**.');
});

test('content mappers preserve uploaded image data URLs', () => {
  const imageUrl = 'data:image/webp;base64,AQID';

  assert.equal(mapRawAdversary({ name: 'Кастомный противник', image_url: imageUrl }).imageUrl, imageUrl);
});

test('content mappers store bundled images without a deployment base URL', () => {
  assert.equal(
    mapRawAdversary({ name: 'Бандит', image_url: '/image/adversary/jagge-knife-bandit.webp' }).imageUrl,
    './image/adversary/jagge-knife-bandit.webp'
  );
});

test('game documents store custom bundled images without a deployment URL', () => {
  const customContent = emptyCustomContent();
  customContent.adversaries = [{
    name: 'Свой противник',
    image_url: 'https://bmpolonsky.github.io/daggerheart-play/image/adversary/ooze-red.webp'
  }];
  customContent.cardDomains = [{
    id: 'custom-domain',
    icon: 'https://bmpolonsky.github.io/daggerheart-play/image/domain/emblems/arcana.svg'
  }];

  const document = createGameDocument(snapshotPersistedState(), customContent);
  assert.equal(document.files['content/custom-adversaries.json'][0]?.image_url, './image/adversary/ooze-red.webp');
  assert.equal(
    (document.files['content/custom-card-domains.json'][0] as { icon?: string }).icon,
    './image/domain/emblems/arcana.svg'
  );
});

test('custom adversary images survive persistence and reload', () => {
  const imageUrl = 'data:image/webp;base64,AQID';
  const loaded = normalizeRawCustomAdversary({ id: -1, name: 'Кастомный противник', image_url: imageUrl }, new Set(), { keepId: true });

  assert.ok(loaded);
  assert.equal(loaded.image, imageUrl);

  const reloaded = normalizeRawCustomAdversary(customAdversaryToRaw(loaded), new Set(), { keepId: true });
  assert.equal(reloaded?.image, imageUrl);
});

test('combat builder removes source links while preserving rule emphasis', () => {
  const adversary = normalizeRawCustomAdversary({
    id: -1,
    name: 'Ссылочный противник',
    short_description: 'Получает [Страх](/rule/fear).',
    features: [{ id: 1, name: 'Цена', main_body: '**Потратьте [Надежду](/rule/hope)**.' }]
  }, new Set(), { keepId: true });

  assert.equal(adversary?.summary, 'Получает **Страх**.');
  assert.equal(adversary?.features[0]?.text, '**Потратьте Надежду**.');
});

test('card template images preserve uploaded image URLs', async () => {
  const originalFetch = globalThis.fetch;
  const imageUrl = 'data:image/webp;base64,AQID';
  globalThis.fetch = (async () => new Response(JSON.stringify({
    result: 'ok',
    data: [{ id: 1, slug: 'uploaded-card', name: 'Загруженная карта', image_url: imageUrl }]
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;

  try {
    const collection = await fetchTemplateCollection();
    assert.equal(collection.templateGroups.every((group) => group.items[0]?.image === imageUrl), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('content library query searches all compendium sections outside UI', () => {
  const adversary = {
    id: 'adv:1',
    sourceId: 1,
    slug: 'skeleton',
    name: 'Скелет',
    tier: 1,
    type: 'Standard' as const,
    roleName: 'Soldier',
    difficulty: 10,
    attackModifier: 1,
    hp: 3,
    stress: 2,
    thresholds: { major: 6, severe: 12 },
    damageFormula: '1d6',
    damageType: 'physical' as const,
    attackRange: 'Вплотную',
    weaponName: 'Меч',
    hordePerHp: null,
    summary: 'Костяной страж',
    motives: '',
    experiencesText: '',
    mainBody: '',
    imageUrl: null,
    features: [],
    featureCount: 0,
    raw: {}
  };
  const queried = queryLibraryContent({
    query: 'костяной',
    adversaries: [adversary],
    classes: [],
    references: [genericItem({ id: 'ref', name: 'Родословная' })],
    domainCards: [genericItem({ id: 'card', name: 'Костяной зов' })],
    equipment: [],
    rules: [],
    environments: [],
    beastforms: []
  });

  assert.deepEqual(queried.adversaries.map((item) => item.id), ['adv:1']);
  assert.deepEqual(queried.domainCards.map((item) => item.id), ['card']);
  assert.equal(queried.references.length, 0);
});

test('content library search includes a card effect even when its description is empty', () => {
  const card = genericItem({
    id: 'domain-card:chaos',
    name: 'Высвобождение хаоса',
    body: '',
    raw: { features: [{ name: null, main_body: 'Потратьте жетоны, чтобы нанести магический урон.' }] }
  });
  const queried = queryLibraryContent({
    query: 'жетоны',
    adversaries: [],
    classes: [],
    references: [],
    domainCards: [card],
    equipment: [],
    rules: [],
    environments: [],
    beastforms: []
  });

  assert.deepEqual(queried.domainCards.map((item) => item.id), ['domain-card:chaos']);
});

test('content library search ranks a matching title above incidental body matches', () => {
  const incidental = mapRawRuleItem({
    slug: 'reaction-roll',
    name: 'Бросок реакции',
    description: 'Иногда персонаж становится Уязвимым.'
  });
  const exact = mapRawRuleItem({
    slug: 'vulnerable',
    name: 'Уязвимость',
    description: 'Состояние, при котором броски против существа имеют преимущество.'
  });
  const queried = queryLibraryContent({
    query: 'уязвим',
    adversaries: [],
    classes: [],
    references: [],
    domainCards: [],
    equipment: [],
    rules: [incidental, exact],
    environments: [],
    beastforms: []
  });

  assert.deepEqual(queried.rules.map((item) => item.slug), ['vulnerable', 'reaction-roll']);
});

test('content library search finds a title from a short prefix', () => {
  const vulnerable = mapRawRuleItem({
    slug: 'vulnerable',
    name: 'Уязвимость',
    description: 'Состояние персонажа.'
  });
  const queried = queryLibraryContent({
    query: 'Уяз',
    adversaries: [],
    classes: [],
    references: [],
    domainCards: [],
    equipment: [],
    rules: [vulnerable],
    environments: [],
    beastforms: []
  });

  assert.deepEqual(queried.rules.map((item) => item.slug), ['vulnerable']);
});

test('content library search tolerates a light typo in a title', () => {
  const vulnerable = mapRawRuleItem({
    slug: 'vulnerable',
    name: 'Уязвимость',
    description: 'Состояние персонажа.'
  });
  const queried = queryLibraryContent({
    query: 'уязвимсоть',
    adversaries: [],
    classes: [],
    references: [],
    domainCards: [],
    equipment: [],
    rules: [vulnerable],
    environments: [],
    beastforms: []
  });

  assert.deepEqual(queried.rules.map((item) => item.slug), ['vulnerable']);
});

test('content library view exposes a relevant preview for the ranked search result', () => {
  const service = new ContentService();
  const state = createContentState();
  const vulnerable = mapRawRuleItem({
    slug: 'vulnerable',
    name: 'Уязвимость',
    description: 'Коротко о состоянии.',
    main_body: 'Когда существо становится Уязвимым, броски против него получают преимущество.'
  });
  state.selectedCollection = 'rules';
  state.searchTerm = 'преимущество';
  state.rules = [vulnerable];

  const view = service.buildLibraryView(state);

  assert.deepEqual(view.rules.map((item) => item.slug), ['vulnerable']);
  assert.match(view.searchPreviews[vulnerable.id], /преимущество/i);
});

test('content library source filter separates corebook Hope & Fear Void and homebrew', () => {
  const service = new ContentService();
  const state = createContentState();
  state.selectedCollection = 'domainCards';
  state.generic.domainCards = [
    genericItem({ id: 'domain-card:core', name: 'Core Card', raw: { source_slugs: ['core', 'srd'] } }),
    genericItem({ id: 'domain-card:hf', name: 'H&F Card', raw: { source_slugs: ['hope-and-fear'] } }),
    genericItem({ id: 'domain-card:void', name: 'Void Card', raw: { source_slugs: ['playtest-the-void'] } }),
    genericItem({ id: 'domain-card:homebrew', name: 'Homebrew Card', raw: { source_slugs: ['custom'] } })
  ];

  state.sourceFilter = 'core';
  assert.deepEqual(service.buildLibraryView(state).genericItems.map((item) => item.id), ['domain-card:core']);

  state.sourceFilter = 'hope-and-fear';
  assert.deepEqual(service.buildLibraryView(state).genericItems.map((item) => item.id), ['domain-card:hf']);

  state.sourceFilter = 'void';
  assert.deepEqual(service.buildLibraryView(state).genericItems.map((item) => item.id), ['domain-card:void']);

  state.sourceFilter = 'homebrew';
  assert.deepEqual(service.buildLibraryView(state).genericItems.map((item) => item.id), ['domain-card:homebrew']);
});

test('game source defaults follow The Void setting without resetting manual filters on collection changes', () => {
  const service = new ContentService();

  service.applyGameSourceDefaults('game-source-defaults', false);
  assert.equal(service.content$.get().sourceFilter, 'core');

  service.setSourceFilter('void');
  service.setSelectedCollection('rules');
  assert.equal(service.content$.get().sourceFilter, 'void');

  service.applyGameSourceDefaults('game-source-defaults', false);
  assert.equal(service.content$.get().sourceFilter, 'void');

  service.applyGameSourceDefaults('game-source-defaults', true);
  assert.equal(service.content$.get().sourceFilter, 'all');
});

test('equipment mapper preserves consumable uses', () => {
  const item = mapRawEquipmentItem({
    id: 'minor-potion',
    slug: 'minor-potion',
    name: 'Малое зелье',
    type_slug: 'consumable',
    uses: 1
  });

  assert.equal(item.uses, 1);
});

test('adversary mapper retains the Horde figures-per-wound rule', () => {
  const horde = mapRawAdversary({
    id: 'zombie-pack',
    slug: 'zombie-pack',
    name: 'Стая зомби',
    tier: 1,
    type_slug: 'horde',
    type_name: 'Орда',
    horde_per_hp: 2
  });

  assert.equal(horde.hordePerHp, 2);
  assert.equal(createAdversaryFromLibrary(horde).hordePerHp, 2);
});

test('adversary mapper hides malformed imported features from presentation', () => {
  const adversary = mapRawAdversary({ name: 'Старый импорт', features: 'legacy text' as unknown as [] });

  assert.deepEqual(adversary.features, []);
});

test('equipment mapper extracts fallback features without stat block noise', () => {
  const emptyFeatureWeapon = mapRawEquipmentItem({
    slug: 'crossbow',
    name: 'Арбалет',
    type_slug: 'primary-weapon',
    char_trait: 'finesse',
    range: 'far',
    damage_ty: 'physical',
    die_num: 1,
    die_size: 6,
    bonus: 1,
    burden: 1,
    features: [],
    main_body: '**Trait:** Finesse; **Range:** Far; **Damage:** d6+1 phy; **Burden:** One-Handed\n\n**Feature:** —'
  });
  const fallbackFeatureWeapon = mapRawEquipmentItem({
    slug: 'sample',
    name: 'Sample',
    type_slug: 'primary-weapon',
    char_trait: 'agility',
    range: 'melee',
    damage_ty: 'physical',
    die_num: 1,
    die_size: 8,
    burden: 2,
    features: [],
    main_body: '**Trait:** Agility; **Range:** Melee; **Damage:** d8 phy; **Burden:** Two-Handed\n\n**Feature:** ***Heavy:*** −1 к [Уклонению](/rule/evasion)'
  });

  assert.equal(emptyFeatureWeapon.featureText, '');
  assert.equal(fallbackFeatureWeapon.featureText.includes('Trait:'), false);
  assert.equal(fallbackFeatureWeapon.featureText, '***Heavy:*** −1 к **Уклонению**');
});

test('equipment mapper does not turn a technical stat block into item copy', () => {
  const spear = mapRawEquipmentItem({
    slug: 'spear',
    name: 'Копьё',
    type_slug: 'primary-weapon',
    char_trait: 'finesse',
    range: 'very-close',
    damage_ty: 'physical',
    die_num: 1,
    die_size: 8,
    bonus: 3,
    burden: 2,
    features: [],
    main_body: '**Trait:** Finesse; **Range:** Very Close; **Damage:** d8+3 phy; **Burden:** Two-Handed'
  });

  assert.equal(spear.featureText, '');
});

test('equipment mapper keeps a spellcast trait instead of silently dropping it', () => {
  const wheelchair = mapRawEquipmentItem({
    slug: 'arcane-frame',
    name: 'Чародейское кресло',
    type_slug: 'combat-wheelchair',
    char_trait: 'spellcast'
  });

  assert.equal(wheelchair.trait, null);
  assert.equal(wheelchair.usesSpellcastTrait, true);
});

test('content import removes decorative markdown images and normalizes rules terminology', () => {
  const item = mapGenericItem({
    id: 'reference',
    name: 'Справка',
    description: 'Возьмите дополнительную Карту Домена.\n\n![](https://example.test/art.png)'
  }, 'rule');

  assert.equal(item.body, 'Возьмите дополнительную Карту домена.');
});

test('content service normalizes custom tool content into library collections during reload', async () => {
  const service = new ContentService();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ result: 'ok', data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  applyBrowserCustomContent({
    ...emptyCustomContent(),
    domainCards: [{
      id: 'custom-library-card',
      slug: 'custom-library-card',
      name: 'Custom Library Card',
      features: [{ id: 'custom-library-card-feature', name: null, main_body: 'Custom card body.' }],
      level: 2,
      card_type: 'spell',
      domain_slug: 'arcana',
      domain_name: 'Arcana',
      image_url: null,
      source_slugs: ['custom']
    }],
    ancestries: [{
      id: 'custom-library-ancestry',
      slug: 'custom-library-ancestry',
      name: 'Custom Library Ancestry',
      features: [{ id: 'custom-library-ancestry-feature', name: 'Custom Library Ancestry', main_body: 'Custom ancestry body.' }],
      source_slugs: ['custom']
    }],
    communities: [{
      id: 'custom-library-community',
      slug: 'custom-library-community',
      name: 'Custom Library Community',
      features: [{ id: 'custom-library-community-feature', name: 'Custom Library Community', main_body: 'Custom community body.' }],
      source_slugs: ['custom']
    }],
    subclasses: [{
      id: 'custom-library-subclass',
      slug: 'custom-library-subclass',
      name: 'Custom Library Subclass',
      class_slug: 'bard',
      class_name: 'Бард',
      foundation_features: [{ id: 'custom-library-subclass-feature', name: 'Custom Library Subclass', main_body: 'Custom subclass body.' }],
      specialization_features: [],
      mastery_features: [],
      source_slugs: ['custom']
    }],
    cardDomains: [],
    adversaries: [{
      id: -1,
      slug: 'custom-library-adversary',
      name: 'Custom Library Adversary',
      tier: 2,
      type_slug: 'standard',
      type_name: 'Рядовой'
    }],
    environments: [{
      id: 'custom-library-environment',
      slug: 'custom-library-environment',
      name: 'Custom Library Environment',
      tier: 3,
      difficulty: 14,
      type_name: 'Опасность',
      short_description: 'Custom environment summary.'
    }]
  });
  try {
    await service.reload();
    service.setSelectedCollection('domainCards');
    const buildView = () => service.buildLibraryView(service.content$.get());
    const view = buildView();
    assert.equal(view.genericItems.some((item) => item.id === 'domain-card:custom-library-card'), true);
    assert.equal(view.collectionCounts.domainCards >= view.genericItems.length, true);
    service.setSourceFilter('homebrew');
    assert.deepEqual(buildView().levelOptions, [2]);
    service.setLevelFilter(2);
    const homebrewDomainCardsView = buildView();
    assert.deepEqual(homebrewDomainCardsView.genericItems.map((item) => item.id), ['domain-card:custom-library-card']);
    service.setSourceFilter('all');
    service.setLevelFilter('all');
    service.setSelectedCollection('ancestries');
    assert.equal(buildView().genericItems.some((item) => item.id === 'ancestry:custom-library-ancestry'), true);
    service.setSelectedCollection('communities');
    assert.equal(buildView().genericItems.some((item) => item.id === 'community:custom-library-community'), true);
    service.setSelectedCollection('subclasses');
    const subclassView = buildView();
    assert.equal(subclassView.genericItems.some((item) => item.id === 'subclass:custom-library-subclass'), true);
    assert.equal(isSubclassForClass(subclassView.genericItems.find((item) => item.id === 'subclass:custom-library-subclass')!, 'Bard'), true);
    service.setSelectedCollection('adversaries');
    service.setSourceFilter('homebrew');
    assert.deepEqual(buildView().tierOptions, [2]);
    service.setTierFilter(2);
    const adversaryView = buildView();
    assert.equal(adversaryView.adversaries.some((item) => item.name === 'Custom Library Adversary'), true);
    assert.equal(adversaryView.adversaries.every((item) => item.raw.source_slugs?.includes('custom') && item.tier === 2), true);
    service.setSelectedCollection('environments');
    service.setSourceFilter('homebrew');
    assert.deepEqual(buildView().tierOptions, [3]);
    service.setTierFilter(3);
    const environmentView = buildView();
    assert.equal(environmentView.environments.some((item) => item.name === 'Custom Library Environment'), true);
    assert.equal(environmentView.environments.every((item) => item.raw.source_slugs?.includes('custom') && item.tier === 3), true);
  } finally {
    applyBrowserCustomContent(emptyCustomContent());
    globalThis.fetch = originalFetch;
  }
});

test('content source domain prefers live api metadata and reports cache fallback', () => {
  assert.equal(buildApiCollectionUrl('https://daggerheart.su/', 'domain-card', 'ru'), 'https://daggerheart.su/api/domain-card?lang=ru');

  const apiSummary = summarizeContentSources([{ payload: { data: [{}] }, source: 'api', sourceUrl: 'https://daggerheart.su/api/class?lang=ru' }]);
  assert.deepEqual(apiSummary, { mode: 'api', warnings: [] });

  const mixedSummary = summarizeContentSources([
    { payload: { data: [{}] }, source: 'api', sourceUrl: 'https://daggerheart.su/api/class?lang=ru' },
    { payload: { data: [] }, source: 'cache', sourceUrl: './data/rules.json', error: 'rules: live /api недоступен' }
  ]);
  assert.equal(mixedSummary.mode, 'mixed');
  assert.deepEqual(mixedSummary.warnings, ['rules: live /api недоступен']);

  const manifest = createContentManifest('https://daggerheart.su/', 'ru', [
    {
      config: { key: 'domainCards', endpoint: 'domain-card', file: 'domain-cards.json' },
      loaded: { payload: { data: [{ id: 1 }, { id: 2 }] }, source: 'api', sourceUrl: 'https://daggerheart.su/api/domain-card?lang=ru' }
    }
  ]);
  assert.equal(manifest.source, 'https://daggerheart.su');
  assert.equal(manifest.collections[0].count, 2);
  assert.equal(manifest.collections[0].source, 'api');
});

test('custom content CRUD copies all editable collections without losing unknown fields', async () => {
  const service = new ContentService();
  const originalFetch = globalThis.fetch;
  const collections = ['adversaries', 'classes', 'environments', 'beastforms', 'ancestries', 'communities', 'subclasses', 'domainCards', 'equipment'] as const;
  globalThis.fetch = (async () => new Response(JSON.stringify({ result: 'ok', data: [] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  })) as typeof fetch;
  applyBrowserCustomContent(emptyCustomContent());

  try {
    for (const collection of collections) {
      const copy = service.createCustomCopy(collection, {
        id: 'official-id',
        slug: 'official-slug',
        name: 'Официальный материал',
        future_field: { preserved: true }
      });
      assert.notEqual(copy.id, 'official-id');
      assert.notEqual(copy.slug, 'official-slug');
      assert.deepEqual(copy.source_slugs, ['custom']);

      const saved = await service.saveCustomContent(collection, copy);
      const stored = (readBrowserCustomContent()[collection] as Array<Record<string, unknown>>)
        .find((item) => String(item.id) === String(saved.id));
      assert.deepEqual(stored?.future_field, { preserved: true });

      await service.removeCustomContent(collection, saved.id!);
      assert.equal((readBrowserCustomContent()[collection] as Array<Record<string, unknown>>)
        .some((item) => String(item.id) === String(saved.id)), false);
    }

    applyBrowserCustomContent({
      ...emptyCustomContent(),
      ancestries: [{ slug: 'slug-only', name: 'Старое имя', source_slugs: ['custom'] }]
    });
    const updated = await service.saveCustomContent('ancestries', {
      slug: 'slug-only',
      name: 'Новое имя',
      source_slugs: ['custom']
    });
    const slugOnlyEntries = readBrowserCustomContent().ancestries as Array<Record<string, unknown>>;
    assert.equal(slugOnlyEntries.length, 1);
    assert.equal(slugOnlyEntries[0]?.name, 'Новое имя');
    assert.ok(updated.id);
  } finally {
    applyBrowserCustomContent(emptyCustomContent());
    globalThis.fetch = originalFetch;
  }
});

test('awaited custom content persistence reports storage failures and restores the cache', async () => {
  const before = { ...emptyCustomContent(), ancestries: [{ slug: 'kept', name: 'Сохранённое' }] };
  applyBrowserCustomContent(before);

  await assert.rejects(() => replaceBrowserCustomContent({
    ...emptyCustomContent(),
    ancestries: [{ slug: 'lost', name: 'Не сохранено' }]
  }, {
    get: async () => null,
    put: async () => { throw new Error('quota exceeded'); },
    delete: async () => undefined,
    subscribe: () => () => undefined
  }), /quota exceeded/);

  assert.deepEqual(readBrowserCustomContent().ancestries, before.ancestries);
});

test('custom content mutations stop when the latest storage read fails', async () => {
  const before = { ...emptyCustomContent(), ancestries: [{ slug: 'kept', name: 'Сохранённое' }] };
  applyBrowserCustomContent(before);
  let writes = 0;

  await assert.rejects(() => reloadBrowserCustomContent({
    get: async () => { throw new Error('read failed'); },
    put: async () => { writes += 1; },
    delete: async () => { writes += 1; },
    subscribe: () => () => undefined
  }), /read failed/);

  assert.deepEqual(readBrowserCustomContent().ancestries, before.ancestries);
  assert.equal(writes, 0);
});

test('custom content drafts validate numeric limits and preserve imported fields', () => {
  const draft = createCustomContentDraft('adversaries', {
    name: 'Проверочный противник',
    main_body: '**Отметьте [Стресс](/rule/stress)**. ![](/image/ancestry/concept/example.png)',
    tier: 5,
    damage_thresholds: [12, 8],
    features: [
      { id: 'kept', name: 'Действие', main_body: 'Текст' },
      { id: 'empty', name: '', main_body: '' }
    ],
    future_field: { preserved: true }
  });

  assert.equal(draft.main_body, '**Отметьте Стресс**.');

  assert.equal(validateCustomContentDraft('adversaries', draft), 'Ранг: допустимо от 1 до 4.');
  draft.tier = 2;
  assert.equal(validateCustomContentDraft('adversaries', draft), 'Тяжёлый порог должен быть не меньше ощутимого.');
  draft.damage_thresholds = [8, 12];
  assert.equal(validateCustomContentDraft('adversaries', draft), null);
  draft.horde_per_hp = 0;
  assert.equal(validateCustomContentDraft('adversaries', draft), null);
  draft.type_slug = 'horde';
  assert.equal(validateCustomContentDraft('adversaries', draft), 'Противников на Рану: допустимо от 1.');
  draft.horde_per_hp = 5;
  assert.equal(validateCustomContentDraft('adversaries', draft), null);
  draft.main_body = 'Бонус равен [Мастерству](/rule/proficiency).';

  const cleaned = cleanCustomContentDraft(draft);
  assert.equal(cleaned.main_body, 'Бонус равен **Мастерству**.');
  assert.deepEqual(cleaned.future_field, { preserved: true });
  assert.deepEqual(cleaned.features?.map((feature) => feature.id), ['kept']);

  const classDraft = createCustomContentDraft('classes', { name: 'Свой класс', domain_slugs: [] });
  assert.equal(validateCustomContentDraft('classes', classDraft), 'Выберите два разных домена.');
  classDraft.domain_slugs = ['arcana', 'arcana'];
  assert.equal(validateCustomContentDraft('classes', classDraft), 'Выберите два разных домена.');
  classDraft.domain_slugs = ['arcana', 'sage'];
  assert.equal(validateCustomContentDraft('classes', classDraft), null);

  const subclassDraft = createCustomContentDraft('subclasses', { name: 'Свой подкласс' });
  assert.equal(validateCustomContentDraft('subclasses', subclassDraft), 'Выберите класс.');
  subclassDraft.class_slug = 'custom-class';
  assert.equal(validateCustomContentDraft('subclasses', subclassDraft), null);
});

test('content service uses cache-first collection reads unless live refresh is requested', async () => {
  const service = new ContentService();
  const calls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: RequestInfo | URL) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ result: 'ok', data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    await service.reload();
    assert.ok(calls.length > 0);
    assert.equal(calls.some((url) => url.includes('/api/')), false);

    calls.length = 0;
    await service.reload(true);
    assert.equal(calls.some((url) => url.includes('/api/')), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('content service retains hidden rule articles for contextual help without listing them', async () => {
  const service = new ContentService();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: RequestInfo | URL) => {
    const data = String(url).includes('rules.json')
      ? [
        { slug: 'visible-rule', name: 'Обычное правило', description: 'Видно в справочнике.', hidden: false },
        { slug: 'agility', name: 'Проворность', description: 'Подсказка характеристики.', hidden: true }
      ]
      : [];
    return new Response(JSON.stringify({ result: 'ok', data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    await service.reload();
    service.setSelectedCollection('rules');
    service.setSourceFilter('all');
    const state = service.content$.get();
    const view = service.buildLibraryView(state);

    assert.equal(state.rules.some((rule) => rule.slug === 'agility'), true);
    assert.deepEqual(view.rules.map((rule) => rule.slug), ['visible-rule']);
    assert.equal(view.collectionCounts.rules, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
