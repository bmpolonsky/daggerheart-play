import type { ButtonHTMLAttributes } from 'react';
import { SelectionMark, type SelectionMarkProps } from './SelectionMark';
import selection from './EntitySelection.module.css';
import styles from './ChoiceCard.module.css';

type UiNode = any;

export type ChoiceCardLayout = 'default' | 'class' | 'media' | 'domain';

export interface ChoiceCardProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  selected?: boolean;
  selectionMark?: SelectionMarkProps['position'];
  layout?: ChoiceCardLayout;
  mediaFallback?: UiNode;
  children: UiNode;
}

const layoutClass: Record<NonNullable<ChoiceCardProps['layout']>, string> = {
  default: '',
  class: styles.classChoice,
  media: styles.media,
  domain: styles.domain
};

export function ChoiceCard({
  selected = false,
  selectionMark,
  layout = 'default',
  mediaFallback,
  children,
  className = '',
  ...props
}: ChoiceCardProps) {
  const entity = selectionMark ? [selection.entity, selected && selection.marked,
    selectionMark === 'end' && selection.reserve].filter(Boolean).join(' ') : '';
  return (
    <button aria-pressed={selectionMark ? selected : undefined} className={`dh-choice-card ${entity} ${styles.root} ${layoutClass[layout]} ${selected ? `${styles.selected} dh-is-selected` : ''} ${className}`.trim()} type="button" {...props}>
      {mediaFallback ? <span className={styles.mediaFallback} aria-hidden="true">{mediaFallback}</span> : null}
      {children}
      {selected && selectionMark && <SelectionMark position={selectionMark} />}
    </button>
  );
}
