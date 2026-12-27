export const audioAccept = 'audio/*,.webm';

// macOS often reports audio-only WebM files as video/webm. Check for an
// actual video stream before accepting one back into the audio library.
export async function normalizeLocalAudio(file: File) {
  if (!/\.webm$/i.test(file.name) || !['', 'video/webm', 'application/octet-stream'].includes(file.type)) return file;
  const duration = await mediaDuration(file).catch(() => NaN);
  if (!Number.isFinite(duration) || duration <= 0) return file;
  return new File([file], file.name, { type: 'audio/webm', lastModified: file.lastModified });
}

export async function mediaDuration(blob: Blob) {
  const media = document.createElement('video');
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<number>(resolve => {
      const timer = setTimeout(() => resolve(NaN), 3000);
      media.onloadedmetadata = media.onerror = () => {
        clearTimeout(timer);
        resolve(media.error || media.videoWidth || media.videoHeight ? NaN : media.duration);
      };
      media.preload = 'metadata';
      media.src = url;
    });
  } finally {
    media.onloadedmetadata = media.onerror = null;
    media.removeAttribute('src');
    media.load();
    URL.revokeObjectURL(url);
  }
}
