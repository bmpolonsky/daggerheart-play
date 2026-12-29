import { BookOpen, Dices, Footprints, GitBranch, Heart, Layers, Minus, Plus, Swords, Zap } from 'lucide-react';
import type { CharacterAdvancementChoiceId } from '../../../domain/rules/levelUp';
import { Button, ListItem, Toolbar } from '../../components/common';
import type { advancementOptions } from './advancementOptions';
import styles from './AdvancementGrid.module.css';

const plural = new Intl.PluralRules('ru');
function marksLeft(remaining: number) {
  if (!remaining) return 'отметки закончились';
  const form = plural.select(remaining);
  return 'Ещё ' + remaining + (form === 'one' ? ' отметка' : form === 'few' ? ' отметки' : ' отметок');
}

const icons = {
  traits: Dices, hp: Heart, stress: Zap, experience: BookOpen, domainCard: Layers,
  evasion: Footprints, subclass: BookOpen, proficiency: Swords, multiclass: GitBranch
};

export function AdvancementGrid({ options, add, remove }: {
  options: ReturnType<typeof advancementOptions>;
  add: (choice: CharacterAdvancementChoiceId) => void;
  remove: (choice: CharacterAdvancementChoiceId) => void;
}) {
  return <div className={styles.grid}>
    {options.map(({ id, label, cost, remaining, count, repeatable, canAdd }) => {
      const Icon = icons[id];
      const selected = count > 0;
      const price = cost === 1 ? '1 очко' : cost + ' очка';
      const available = marksLeft(remaining);
      const action = selected ? 'Убрать' : 'Добавить';
      return <div className={styles.item} key={id} data-repeat={repeatable}>
        <ListItem
          className={styles.choice}
          selectionMark="corner"
          aria-pressed={selected}
          aria-label={repeatable ? (selected ? 'Снять одну отметку — ' : 'Выбрать — ') + label : action + ': ' + label}
          aria-description={[price, available, selected && 'Выбрано ' + count].filter(Boolean).join('. ')}
          disabled={!selected && !canAdd}
          onClick={() => selected ? remove(id) : add(id)}
          leftAccessory={<Icon aria-hidden="true" size={23} />}
          title={label}
          lines={2}
          subtitle={<span className={styles.caption}>
            <span>{price}</span>
            {(repeatable || (!remaining && !selected)) && <span>{available}</span>}
          </span>}
        />
        {repeatable && <Toolbar className={styles.counter} aria-label={'Количество: ' + label}>
          <Button size="action" type="button" disabled={!selected} onClick={() => remove(id)} aria-label={'Убрать: ' + label}>
            <Minus size={17} aria-hidden="true" />
          </Button>
          <strong aria-live="polite">{count}</strong>
          <Button size="action" type="button" disabled={!canAdd} onClick={() => add(id)} aria-label={'Добавить: ' + label}>
            <Plus size={17} aria-hidden="true" />
          </Button>
        </Toolbar>}
      </div>;
    })}
  </div>;
}
