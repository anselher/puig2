import type { MediaKind } from '../types/playout';

export function formatDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function mediaKindLabel(kind: MediaKind): string {
  switch (kind) {
    case 'long_vod':
      return 'VOD Largo';
    case 'program':
      return 'Programa';
    case 'ad':
      return 'Comercial';
    case 'promo':
      return 'Promo';
    case 'bumper':
      return 'Bumper / ID';
    case 'slate':
      return 'Slate';
  }
}
