import { useState } from 'preact/hooks';
import { X } from 'lucide-react';
import type { ImgHTMLAttributes } from 'react';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { IconButton } from './IconButton';
import { Notice } from './Notice';
import { useAssetUrl } from './useAssetUrl';
import styles from './ImagePreview.module.css';

/** A local-only viewer: no publication, upload, or asset changes. */
export interface ImagePreviewDialogProps {
  url: string;
  title: string;
  onClose(): void;
}

export function ImagePreviewDialog({ url, title, onClose }: ImagePreviewDialogProps) {
  const [failedUrl, setFailedUrl] = useState('');
  return (
    <Dialog aria-label={`Изображение: ${title}`} className={styles.dialog} onClose={onClose}
      title={<strong className={styles.title}>{title}</strong>}
      actions={<IconButton variant="ghost" size="sm" type="button" aria-label="Закрыть изображение" title="Закрыть изображение" onClick={onClose} data-dialog-autofocus><X size={20} aria-hidden="true" /></IconButton>}>
      <div className={styles.art}>
        {failedUrl === url
          ? <Notice tone="error">Не удалось загрузить изображение.</Notice>
          : <img src={url} alt={title} draggable={false} onError={() => setFailedUrl(url)} />}
      </div>
    </Dialog>
  );
}

export interface ImagePreviewProps {
  /** Asset reference or a previously resolved image URL. */
  src: string;
  title: string;
  className?: string;
  imageClassName?: string;
  imageProps?: Pick<ImgHTMLAttributes<HTMLImageElement>, 'style' | 'onError' | 'loading'> & { 'data-art-backdrop'?: string; 'data-backdrop'?: string };
}

/** Clickable thumbnail; never use inside a different button or file input label. */
export function ImagePreview({ src, title, className = '', imageClassName = '', imageProps }: ImagePreviewProps) {
  const url = useAssetUrl(src);
  const [failedUrl, setFailedUrl] = useState('');
  const [open, setOpen] = useState(false);
  const available = Boolean(url && failedUrl !== url);
  const label = `Увеличить изображение «${title}»`;
  return (
    <>
      <Button className={`dh-image-preview-trigger ${styles.trigger} ${className}`.trim()} type="button" variant="ghost"
        aria-label={label} title={label} aria-haspopup="dialog" disabled={!available}
        onClick={(event) => {
          event.stopPropagation();
          event.currentTarget.focus();
          setOpen(true);
        }}>
        <img {...imageProps} className={`dh-image-preview-thumb ${styles.thumbnail} ${imageClassName}`.trim()} src={url || undefined}
          alt="" loading={imageProps?.loading ?? 'lazy'} decoding="async" draggable={false}
          onError={event => { setFailedUrl(url); imageProps?.onError?.(event); }} />
      </Button>
      {open && available && <ImagePreviewDialog url={url} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}
