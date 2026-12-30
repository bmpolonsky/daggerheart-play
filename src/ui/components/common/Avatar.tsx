import { ImagePreview } from './ImagePreview';
import { useDisplayAssetUrl } from './useAssetUrl';
import styles from './Avatar.module.css';

export type AvatarSize = 'sm' | 'md' | 'lg';

export interface AvatarProps {
  alt?: string;
  fallback: string;
  src?: string;
  size?: AvatarSize;
  className?: string;
  previewTitle?: string;
}

const sizeClass: Record<AvatarSize, string> = {
  sm: styles.sm,
  md: styles.md,
  lg: styles.lg
};

export function Avatar({ alt = '', fallback, src, size = 'md', className = '', previewTitle }: AvatarProps) {
  const { url, onError } = useDisplayAssetUrl(src);
  if (url) {
    if (previewTitle) return <ImagePreview src={url} title={previewTitle} className={`dh-avatar ${styles.root} ${sizeClass[size]} ${className}`.trim()} imageClassName={styles.previewImage} imageProps={{onError}} />;
    return (
      <img
        className={`dh-avatar ${styles.root} ${styles.image} ${sizeClass[size]} ${className}`.trim()}
        src={url}
        alt={alt}
        onError={onError}
        draggable={false}
        onDragStart={(event) => event.preventDefault()}
      />
    );
  }

  return (
    <span className={`dh-avatar ${styles.root} ${sizeClass[size]} ${className}`.trim()} aria-hidden={alt ? undefined : 'true'}>
      {fallback}
    </span>
  );
}
