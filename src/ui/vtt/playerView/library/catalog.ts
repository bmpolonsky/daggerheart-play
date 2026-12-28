import type { LibraryEquipmentItem, LibraryEquipmentType } from '../../../../domain/content/types';
import type { LibraryEntry } from './libraryDetailTypes';

export const metrics = {
  tier: ['Ранг', 72],
  level: ['Уровень', 92],
  difficulty: ['Сложность', 124],
  evasion: ['Уклонение', 120],
  hp: ['Раны', 84],
  spellcast: ['Характеристика заклинаний', 224],
  type: ['Тип', 138],
  recall: ['Призыв (стресс)', 148],
  armor: ['Показатель', 120],
  thresholds: ['Пороги урона', 144],
  uses: ['Использований', 148],
  trait: ['Характеристика', 150],
  range: ['Дистанция', 130],
  damage: ['Урон', 110],
  attack: ['Атака', 104]
} as const;

export type Metric = keyof typeof metrics;
export type Comparison = {
  category?: LibraryEquipmentType;
  subtitle?: string;
  values: Partial<Record<Metric, string | number | null | undefined>>;
};

export const equipmentLabels: Record<LibraryEquipmentType, string> = {
  armor: 'Броня',
  'primary-weapon': 'Основное оружие',
  'secondary-weapon': 'Вторичное оружие',
  'combat-wheelchair': 'Боевые коляски',
  consumable: 'Расходники',
  item: 'Предметы',
  unknown: 'Прочее снаряжение'
};

export function equipmentComparison(item: LibraryEquipmentItem, trait: string, range: string): Comparison {
  const { type: category, tier, armorScore, baseThresholds, uses } = item;
  if (category === 'armor') return {
    category,
    values: { tier, armor: armorScore, thresholds: baseThresholds ? `${baseThresholds.major} / ${baseThresholds.severe}` : null }
  };
  if (category === 'consumable' || category === 'item' || category === 'unknown') {
    return { category, values: { tier, uses } };
  }
  return {
    category,
    values: { tier, trait: trait || (item.usesSpellcastTrait ? 'Заклинание' : ''), range, damage: item.damageFormula }
  };
}

export function visibleMetrics(row: Comparison): Metric[] {
  return (Object.keys(row.values) as Metric[]).filter(key => {
    const value = row.values[key];
    return value != null && String(value).trim() !== '';
  });
}

export type CatalogSection = {
  category?: LibraryEquipmentType;
  rows: LibraryEntry[];
  columns: Metric[];
  mixed?: boolean;
};

export function catalogSections(entries: LibraryEntry[]): CatalogSection[] {
  const sections: CatalogSection[] = [];
  for (const entry of entries) {
    const category = entry.comparison?.category;
    let section = sections.at(-1);
    if (!section || section.category !== category) {
      // Ranked search can interleave equipment types. Never regroup its results.
      if (sections.some(group => group.category === category)) {
        return [{ rows: entries, columns: [], mixed: true }];
      }
      section = { category, rows: [], columns: [] };
      sections.push(section);
    }
    section.rows.push(entry);
  }
  for (const section of sections) {
    const available = new Set<Metric>();
    const present = new Set<Metric>();
    for (const { comparison } of section.rows) {
      if (!comparison) continue;
      for (const key of Object.keys(comparison.values) as Metric[]) available.add(key);
      for (const key of visibleMetrics(comparison)) present.add(key);
    }
    section.columns = [...available].filter(key => present.has(key));
  }
  return sections;
}
