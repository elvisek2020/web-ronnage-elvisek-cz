/**
 * M6.1 (docs/milestones/M6.1.md §9.4): the painted atlas once drawn down to a small picture for the one
 * `<img>` of the window „Úkoly“. A `blob:` URL (allowed by the CSP), revoked on `dispose`.
 */
import type { AtlasThumbnail } from '../../quests/contracts';

/** Longest side of the picture (px). */
export const THUMBNAIL_MAX_PX = 1024;
/** Safari cannot encode WebP; the paper has no transparency. */
const THUMBNAIL_TYPE = 'image/jpeg';
const THUMBNAIL_QUALITY = 0.86;

/** Size of the picture for a painting of `width` × `height` px: never larger than the painting. Pure. */
export function thumbnailSize(
  width: number,
  height: number,
  maxPx = THUMBNAIL_MAX_PX,
): { width: number; height: number } {
  const scale = Math.min(1, maxPx / Math.max(1, width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export interface ThumbnailHandle {
  /** Null until the picture is encoded. */
  current(): AtlasThumbnail | null;
  dispose(): void;
}

export function createAtlasThumbnail(
  painting: HTMLCanvasElement,
  widthM: number,
  depthM: number,
): ThumbnailHandle {
  let thumbnail: AtlasThumbnail | null = null;
  let disposed = false;
  const canvas = document.createElement('canvas');
  Object.assign(canvas, thumbnailSize(painting.width, painting.height));
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(painting, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (blob && !disposed) thumbnail = { url: URL.createObjectURL(blob), widthM, depthM };
        canvas.width = 0;
        canvas.height = 0;
      },
      THUMBNAIL_TYPE,
      THUMBNAIL_QUALITY,
    );
  }
  return {
    current: () => thumbnail,
    dispose() {
      disposed = true;
      if (thumbnail) URL.revokeObjectURL(thumbnail.url);
      thumbnail = null;
    },
  };
}
