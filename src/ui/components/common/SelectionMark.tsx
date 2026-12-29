import { Check } from 'lucide-react';
import styles from './EntitySelection.module.css';

export interface SelectionMarkProps {
  position: 'art' | 'end' | 'corner';
}

export function SelectionMark({ position }: SelectionMarkProps) {
  return <span className={styles[position]} data-selection-mark={position} aria-hidden="true">
    <Check size={15} strokeWidth={3} />
  </span>;
}
