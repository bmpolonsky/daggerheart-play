import type { VNode } from 'preact';
import { useState } from 'preact/hooks';
import type { ImgHTMLAttributes, ReactNode } from 'react';
import { useAssetUrl } from './useAssetUrl';
import styles from './AssetImage.module.css';

export type AssetImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'decoding' | 'loading' | 'src'> & {
  decoding?: 'async' | 'auto' | 'sync';
  loading?: 'eager' | 'lazy';
  src: string;
  fallback?: ReactNode | VNode;
};

export function AssetImage({ className = '', decoding = 'async', loading = 'lazy', src, fallback, onError, ...props }: AssetImageProps) {
  const url = useAssetUrl(src);
  const [failedUrl, setFailedUrl] = useState('');
  if (fallback !== undefined && (!url || url === failedUrl)) return <>{fallback}</>;
  return (
    <img
      {...props}
      className={`dh-asset-image ${styles.root} ${className}`.trim()}
      decoding={decoding}
      loading={loading}
      src={url || undefined}
      onError={fallback === undefined ? onError : event => {
        setFailedUrl(url);
        onError?.(event);
      }}
    />
  );
}
