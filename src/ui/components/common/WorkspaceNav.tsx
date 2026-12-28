import type { ComponentChildren } from 'preact';
import { Menu } from 'lucide-react';
import { SelectControl } from './Field';
import { Tabs, TabButton } from './Tabs';
import styles from './WorkspaceNav.module.css';

export interface WorkspaceNavProps {
  label: string;
  items: readonly { id: string; label: string; icon?: ComponentChildren; disabled?: boolean; onSelect: () => void }[];
  active: string;
  variant?: 'primary' | 'rail' | 'inline';
  heading?: string;
  className?: string;
  action?: ComponentChildren;
}

/** Both presentations derive from the same role-filtered options. */
export function WorkspaceNav({ label, items, active, className = '', variant = 'inline', heading, action }: WorkspaceNavProps) {
  return (
    <div className={`${styles.root} ${styles[variant]} ${className}`}>
      {heading && <h2 className={styles.heading}>{heading}</h2>}
      <Tabs label={label} align="start" className={styles.wide} variant={variant === 'primary' ? 'underline' : 'default'}>
        {items.map(item => (
          <TabButton key={item.id} active={active === item.id} disabled={item.disabled} onClick={item.onSelect}>
            {item.icon as any}{item.label}
          </TabButton>
        ))}
      </Tabs>
      <div className={styles.narrow}>
      {variant === 'primary' && <Menu size={19} aria-hidden="true" />}
      <SelectControl aria-label={label} value={active} onChange={event => {
        const choice = items.find(item => item.id === event.currentTarget.value);
        // A dirty editor can veto navigation. Leave the route in charge.
        event.currentTarget.value = active;
        if (choice && !choice.disabled) choice.onSelect();
      }}>
        {items.map(item => <option disabled={item.disabled} key={item.id} value={item.id}>{item.label}</option>)}
      </SelectControl>
      </div>
      {action as any}
    </div>
  );
}
