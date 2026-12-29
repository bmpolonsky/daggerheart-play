import { useState } from 'preact/hooks';
import { BookOpen, CircleAlert, ClipboardCheck, Dices, FolderHeart, GitBranch, IdCard, Layers, ListChecks, Package, ScrollText, Shield, SlidersHorizontal, Users, X, RotateCcw } from 'lucide-react';
import { Button, ConfirmDialog, IconButton, WorkspaceNav } from '../../components/common';
import styles from './HeroWorkspace.module.css';

const icons = {
  class: Shield, ancestry: GitBranch, community: Users, subclass: BookOpen, traits: Dices, identity: IdCard,
  background: ScrollText, connections: FolderHeart, equipment: Package, cards: Layers, loadout: ClipboardCheck,
  choices: ListChecks, details: SlidersHorizontal, review: ClipboardCheck
};

export function HeroClose({ onClose, level = false }: { onClose: () => void; level?: boolean }) {
  return <IconButton size="action" variant="ghost" aria-label="Закрыть" title={level ? 'Закрыть повышение уровня' : 'Закрыть создание героя'} onClick={onClose}><X size={19} /></IconButton>;
}

export function HeroSteps<T extends keyof typeof icons>({ steps, current, onStep, onClose, onReset, status, error, issues = [], level = false }: {
  steps: readonly { id: T; label: string }[];
  current: T;
  onStep: (step: T) => void;
  onClose?: () => void;
  onReset: () => void;
  status: string;
  error: boolean;
  level?: boolean;
  issues?: T[];
}) {
  const [reset, setReset] = useState(false);
  const index = steps.findIndex(item => item.id === current);
  const label = level ? 'Шаги повышения уровня' : 'Шаги создания';
  const title = level ? 'Повышение уровня' : 'Новый герой';
  return <nav className={styles.nav} aria-label={label}>
    <header>
      <h2>{title}</h2>
      {onClose && <HeroClose onClose={onClose} level={level} />}
    </header>
    <div className={styles.progress}>Шаг {index + 1} из {steps.length}</div>
    <WorkspaceNav className={styles.rail} label={label} active={current} variant="rail" items={steps.map(({id, label}, i) => {
      const Icon: typeof Shield = icons[id];
      const attention = issues.includes(id) && i < index;
      return { id, label, icon: <><Icon aria-hidden="true" size={18} />
        {attention && <CircleAlert aria-hidden="true" className={styles.pending} size={15} />}</>,
        disabled: level && i > index + 1, onSelect: () => onStep(id) };
    })} />
    <footer>
      <span role="status" className={error ? styles.warning : ''}>{status || 'Изменения сохраняются на устройстве'}</span>
      {status && <Button variant="ghost" size="sm" onClick={() => setReset(true)} iconBefore={<RotateCcw size={14} />}>Начать заново</Button>}
    </footer>
    {reset && <ConfirmDialog className={styles.prompt} title="Начать заново?" body={level ? 'Выбранные улучшения будут удалены. Уровень героя останется прежним.' : 'Введённые данные этого черновика будут удалены. Готовые герои сохранятся.'} confirmLabel="Начать заново" onCancel={() => setReset(false)} onConfirm={() => {setReset(false);onReset();}} />}
  </nav>;
}
