import { ChevronRight } from 'lucide-react';
import { Button } from '../../components/common/Button';
import styles from './HeroWorkspace.module.css';

interface ChoiceDetailsProps {
  label: string;
  onOpen: (trigger: HTMLButtonElement) => void;
  toolbar?: boolean;
  viewing?: boolean;
  className?: string;
}

// A sibling of ChoiceCard so the two native buttons have independent activation and focus.
export function ChoiceDetails({ label, onOpen, toolbar, viewing, className = '' }: ChoiceDetailsProps) {
  return (
    <Button type="button" variant="ghost" size="sm" noWrap
      className={`${styles.details} ${toolbar ? '' : styles.inCard} ${className}`}
      aria-label={viewing ? `Закрыть подробности ${label}` : `Подробнее ${label}`}
      iconAfter={!viewing && <ChevronRight size={14} aria-hidden="true" />}
      onClick={event => {
        // Safari does not focus buttons on a pointer click. Remember the actual opener.
        event.currentTarget.focus({ preventScroll: true });
        onOpen(event.currentTarget);
      }}>
      {viewing ? 'Закрыть' : 'Подробнее'}
    </Button>
  );
}
