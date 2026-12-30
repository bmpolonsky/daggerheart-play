import { equipmentPickerImageBackdrop } from '../../../domain/content/equipmentPresentation';
import styles from './StartingGear.module.css';
import { cleanLibraryHtmlText } from '../../../domain/content/libraryPresentation';
import { X } from 'lucide-react';
import type { CharacterBuilderChoicePreview } from "../../../domain/characterBuilder";
import { AssetImage } from '../../components/common/AssetImage';
import { IconButton } from '../../components/common/IconButton';
import { RichText } from '../../components/common/RichText';
import readerStyles from './BuilderChoiceDetail.module.css';

export function BuilderChoiceDetail({ preview, onClose, equipment, className = '', onRegionRef }: {
  equipment?: boolean; preview: CharacterBuilderChoicePreview; onClose?: () => void; className?: string;
  onRegionRef?: (element: HTMLDivElement | null) => void;
}) {
  return (
    <aside
      className={`cinematic-builder-choice-detail${preview.imageUrl ? '' : ' dh-no-choice-image'} ${className}`}
      aria-label="Описание выбора"
    >
      {onClose && (
        <IconButton
          className="cinematic-builder-choice-detail-close"
          type="button"
          variant="ghost"
          size="sm"
          title="Закрыть описание"
          aria-label="Закрыть описание"
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </IconButton>
      )}
      {preview.imageUrl && <AssetImage className={equipment && equipmentPickerImageBackdrop(preview.imageUrl) ? styles.ink : undefined} src={preview.imageUrl} alt="" />}
      <div className="cinematic-builder-choice-detail-copy dh-scroll" ref={onRegionRef} tabIndex={0} role="region" aria-label={preview.title}>
        <span className="cinematic-card-meta">{preview.kicker}</span>
        <strong>{preview.title}</strong>
        {preview.subtitle && <em>{preview.subtitle}</em>}
        {preview.facts?.length ? (
          <div className="cinematic-builder-choice-detail-facts">
            {preview.facts.map((fact) => <span key={fact}>{fact}</span>)}
          </div>
        ) : null}
        {preview.kicker === "Класс" ? <div className={readerStyles.rich}><RichText text={preview.body} /></div> : <p>{cleanLibraryHtmlText(preview.body)}</p>}
      </div>
    </aside>
  );
}
