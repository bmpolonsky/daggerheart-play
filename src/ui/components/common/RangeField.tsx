import type { InputHTMLAttributes, CSSProperties } from 'react';
import styles from './RangeField.module.css';

export interface RangeFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  label: string;
  valueLabel?: string;
  size?: 'default' | 'compact' | 'inline';
}

export function RangeField({ label, valueLabel, size = 'default', className = '', ...props }: RangeFieldProps) {
  if (size === 'inline') {
    const min = Number(props.min ?? 0);
    const span = Number(props.max ?? 100) - min;
    const fill = span > 0 ? Math.min(100, Math.max(0, (Number(props.value ?? min) - min) * 100 / span)) : 0;
    return (
      <label className={`dh-range-field ${styles.inline} ${className}`.trim()}>
        <input className={styles.input} type="range" aria-label={label} {...props}
          style={{ ...props.style, '--range-fill': `${fill}%` } as CSSProperties} />
        {valueLabel && <output>{valueLabel}</output>}
      </label>
    );
  }
  return (
    <label className={`dh-range-field ${styles.root} ${size === 'compact' ? styles.compact : ''} ${className}`.trim()}>
      <span className={styles.header}>
        <span>{label}</span>
        {valueLabel && <output>{valueLabel}</output>}
      </span>
      <input className={styles.input} type="range" {...props} />
    </label>
  );
}
