import { LayoutGrid, List } from 'lucide-react';
import { SegmentedControl } from './SegmentedControl';
import styles from './ViewModeSwitch.module.css';

export interface ViewModeSwitchProps {
  label: string;
  compact: boolean;
  onChange: (compact: boolean) => void;
}

export function ViewModeSwitch({ label, compact, onChange }: ViewModeSwitchProps) {
  return (
    <SegmentedControl
      className={styles.switcher}
      tone="gold"
      label={label}
      value={compact ? 'rows' : 'tiles'}
      options={[
        { value: 'rows', iconLabel: 'Список', label: <List size={18} aria-hidden="true" /> },
        { value: 'tiles', iconLabel: 'Плитка', label: <LayoutGrid size={18} aria-hidden="true" /> }
      ]}
      onChange={mode => onChange(mode === 'rows')}
    />
  );
}
