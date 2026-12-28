/** @jsxImportSource preact */
import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { ChevronLeft, Plus } from 'lucide-react';
import { Button } from './Button';
import { ListDetailLayout } from './ListDetailLayout';
import { SectionHeader } from './SectionHeader';
import styles from './WorkspaceBrowser.module.css';

export interface WorkspaceBrowserProps {
  title: string;
  back: string;
  createLabel?: string;
  onCreate?: () => void;
  selected?: string;
  list: (open: () => void) => ComponentChildren;
  children: ComponentChildren;
}

/** The detail stays mounted when switching to the index on small screens. */
export function WorkspaceBrowser({ title, back, createLabel, onCreate, selected, list, children }: WorkspaceBrowserProps) {
  const [reading, setReading] = useState(true);
  const host = useRef<HTMLDivElement>(null);
  const open = () => {
    setReading(true);
    requestAnimationFrame(() => {
      const content = host.current?.querySelector<HTMLElement>('.' + styles.detail);
      content?.scrollTo(0, 0);
      const button = content?.querySelector<HTMLButtonElement>('.' + styles.back);
      if (button?.offsetHeight) button.focus({ preventScroll: true });
    });
  };
  const close = () => {
    setReading(false);
    requestAnimationFrame(() => host.current?.querySelector<HTMLButtonElement>('button.dh-is-selected, .dh-is-selected button')?.focus());
  };
  return (
    <div ref={host} className={styles.host}>
      <ListDetailLayout className={styles.frame} narrowDetailOpen={reading}
        listClassName={styles.index} detailClassName={styles.detail}
        list={<>
          <SectionHeader title={title} actions={onCreate && (
            <Button size="sm" aria-label={createLabel} title={createLabel} onClick={() => { onCreate(); open(); }}><Plus size={18} /></Button>
          )} />
          {list(open)}
        </>}
        detail={selected && <>
          <Button className={styles.back} variant="ghost" iconBefore={<ChevronLeft size={16} />} onClick={close}>{back}</Button>
          {children}
        </>}
      />
    </div>
  );
}
