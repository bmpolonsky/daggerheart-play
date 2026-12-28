import { useState } from 'preact/hooks';
import { Check, Shield, Sword, ShieldHalf } from 'lucide-react';
import type { ReactNode } from 'react';
import { cleanRulesText } from '../../../domain/characterBuilder';
import { TRAIT_LABELS } from '../../../domain/rules/constants';
import { Button, ChoiceCard, SearchField } from '../../components/common';
import type { useCharacterBuilder } from '../useCharacterBuilder';
import styles from './StartingGear.module.css';

type Gear = Pick<ReturnType<typeof useCharacterBuilder>, 'fields' | 'options' | 'handlers'> & {
  armor?: string; primary?: string; secondary?: string; children: ReactNode;
};
type Slot = 'armor' | 'primary' | 'secondary';

export function StartingGear({ options, fields, handlers, armor, primary, secondary, children }: Gear) {
  const [slot, setSlot] = useState<Slot>('armor');
  const [query, setQuery] = useState('');
  const active = slot === 'secondary' && !options.showSecondaryWeapon ? 'primary' : slot;
  const slots = [
    { id: 'armor', label: 'Броня', icon: Shield, value: armor },
    { id: 'primary', label: 'Оружие', icon: Sword, value: primary },
    { id: 'secondary', label: 'Вторая рука', icon: ShieldHalf, value: options.showSecondaryWeapon ? secondary || 'Свободна' : 'Занята' }
  ] as const;
  const choices = active === 'armor' ? options.armor.map(item => ({
    id: item.id, name: item.name, description: cleanRulesText(item.feature || ''),
    stats: `Пороги ${item.baseMajor}/${item.baseSevere} — Броня ${item.score}`,
    selected: fields.armorId === item.id || fields.armorId === item.slug, apply: () => handlers.selectArmor(item.id)
  })) : (active === 'primary' ? options.primaryWeapons : options.secondaryWeapons).map(item => {
    const id = active === 'primary' ? fields.primaryWeaponId : fields.secondaryWeaponId;
    return {
      id: item.id, name: item.name,
      stats: [TRAIT_LABELS[item.trait], item.range, item.damageFormula].join(' — '),
      description: [active === 'primary' && (item.burden === 'two-handed' ? 'Двуручное' : 'Одноручное'), cleanRulesText(item.feature || '')].filter(Boolean).join(' — '),
      selected: id === item.id || id === item.slug,
      apply: () => active === 'primary' ? handlers.selectPrimaryWeapon(item.id) : handlers.selectSecondaryWeapon(item.id)
    };
  });
  if (active === 'secondary') choices.unshift({
    id: 'empty', name: 'Без второго оружия', stats: '', description: '',
    selected: fields.secondaryWeaponId === null, apply: () => handlers.selectSecondaryWeapon(null)
  });
  const matches = choices.filter(item => [item.name, item.stats, item.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()));

  return <section className={`cinematic-builder-step ${styles.gear}`} role="group" aria-label="Шаг: Стартовая экипировка">
    <header className="cinematic-builder-step-head">
      <h3 className="cinematic-builder-title">Стартовая экипировка</h3>
      {children}
      <div className={styles.slots} role="group" aria-label="Комплект">
        {slots.map(({ id, icon: Icon, label, value }) =>
          <Button key={id} aria-pressed={active === id} disabled={id === 'secondary' && !options.showSecondaryWeapon}
            aria-label={label + ' — ' + (value || 'Выбрать')} title={value}
            onClick={() => { setSlot(id); setQuery(''); }}>
            <span><Icon size={15} aria-hidden="true" />{label}</span>
            <strong>{value || 'Выбрать'}</strong>
          </Button>)}
      </div>
      {active !== 'armor' && <SearchField aria-label="Поиск оружия" placeholder="Название, характеристика или свойство" value={query}
        onInput={e => setQuery(e.currentTarget.value)} />}
    </header>
    <div key={active + query} className={`${styles.catalog} cinematic-builder-choice-area dh-scroll`}>
      {!matches.length && <p className="cinematic-builder-copy">Оружие не найдено. Попробуйте другой запрос.</p>}
      {matches.map(item => <ChoiceCard key={item.id} selected={item.selected} aria-pressed={item.selected} onClick={item.apply}>
        <strong>{item.name}{item.selected && <Check size={17} aria-hidden="true" />}</strong>
        {item.stats && <span>{item.stats}</span>}
        {item.description && <p>{item.description}</p>}
      </ChoiceCard>)}
    </div>
  </section>;
}
