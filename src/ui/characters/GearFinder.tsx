import { Sword, Package, Layers } from 'lucide-react';
import { useState } from 'preact/hooks';
import { DOMAIN_LABELS, TRAIT_LABELS, rangeLabel } from '../../domain/rules/constants';
import type { Character } from '../../domain/rules/types';
import { ListItem, SearchField } from '../components/common';
import styles from './CharacterEditor.module.css';

export type GearSection = 'weapons' | 'cards' | 'inventory';

export function GearFinder({ character, jump }: {
  character: Character;
  jump: (section: GearSection, index: number) => void;
}) {
  const [query, setQuery] = useState('');
  const normalized = query.trim().toLowerCase();
  const matches = [
    ...character.weapons.map((weapon, index) => ({
      group: 'weapons' as const, index, name: weapon.name, Icon: Sword,
      hint: ['Оружие', TRAIT_LABELS[weapon.trait], rangeLabel(weapon.range), weapon.damageFormula].join(' — ')
    })),
    ...character.domainCards.map((card, index) => ({
      group: 'cards' as const, index, name: card.name, Icon: Layers,
      hint: [card.inLoadout ? 'Рука' : 'Хранилище', DOMAIN_LABELS[card.domain] ?? card.domain, 'Уровень ' + card.level].join(' — ')
    })),
    ...character.inventory.map((item, index) => ({
      group: 'inventory' as const, index, name: item.name, Icon: Package,
      hint: [item.weapon ? 'Оружие в инвентаре' : 'Инвентарь', item.quantity + ' шт.'].join(' — ')
    }))
  ].filter(row => (row.name + ' ' + row.hint).toLowerCase().includes(normalized));
  const visit = (row: typeof matches[number]) => {
    setQuery('');
    jump(row.group, row.index);
  };
  return <div className={styles.finder}>
    <SearchField aria-label="Поиск по снаряжению" placeholder="Найти оружие, карту или предмет"
      value={query} onInput={event => setQuery(event.currentTarget.value)}
      onKeyDown={event => {
        if (event.key === 'Escape' && query) {
          event.preventDefault();
          event.stopPropagation();
          setQuery('');
        } else if (event.key === 'Enter' && normalized && matches.length) {
          event.preventDefault();
          visit(matches[0]);
        }
      }} />
    {normalized && <div className={styles.results} role="region" aria-label="Найденное снаряжение">
      <span role="status">{matches.length ? 'Найдено ' + matches.length : 'В снаряжении нет совпадений'}</span>
      {matches.map(row => <ListItem density="compact" key={row.group + row.index}
        leftAccessory={<row.Icon aria-hidden="true" size={18} />}
        title={row.name || 'Без названия'} subtitle={row.hint} lines={2} onClick={() => visit(row)} />)}
    </div>}
  </div>;
}
