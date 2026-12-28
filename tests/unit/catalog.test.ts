import { test, expect } from 'vitest';
import { catalogSections, type Comparison } from '../../src/ui/vtt/playerView/library/catalog';
import type { LibraryEntry } from '../../src/ui/vtt/playerView/library/libraryDetailTypes';

function entry(id: string, comparison: Comparison): LibraryEntry {
  return { id, title: id, kicker: '', preview: '', stats: [], sections: [], actions: [], comparison };
}

test('comparison columns keep zero values and skip fields absent throughout the filtered group', () => {
  const rows = [
    entry('A', { values: { level: 1, type: '', recall: null } }),
    entry('B', { values: { level: 2, type: '  ', recall: 0 } })
  ];
  expect(catalogSections(rows)[0].columns).toEqual(['level', 'recall']);
  expect(catalogSections(rows.slice(0, 1))[0].columns).toEqual(['level']);
});

test('equipment categories have separate columns, but a mixed search preserves the exact result order', () => {
  const armor = entry('A', { category: 'armor', values: { tier: 1, armor: 3 } });
  const potion = entry('B', { category: 'consumable', values: { tier: null, uses: 1 } });
  const cloak = entry('C', { category: 'armor', values: { tier: 2, armor: 4 } });
  expect(catalogSections([armor, cloak, potion]).map(group => group.columns)).toEqual([['tier', 'armor'], ['uses']]);
  const search = [armor, potion, cloak];
  expect(catalogSections(search)).toEqual([{ rows: search, columns: [], mixed: true }]);
});
