import type {
  ClipOverlay,
  FrameFitMode,
  OverlayPosition,
  PhotoTimelineItem,
  VideoFilterId,
} from '../../types/editor';
import { easeOutBack, easeOutCubic } from './cardRenderer';

export interface VideoFilterSpec {
  id: VideoFilterId;
  label: string;
  cssFilter: string;
  vignette: boolean;
  warmTint: string | null;
  dateStamp: boolean;
}

export const VIDEO_FILTERS: Record<VideoFilterId, VideoFilterSpec> = {
  none: {
    id: 'none',
    label: 'Original',
    cssFilter: 'none',
    vignette: false,
    warmTint: null,
    dateStamp: false,
  },
  super8: {
    id: 'super8',
    label: 'Super-8 Warm',
    cssFilter: 'contrast(1.12) saturate(1.22) sepia(0.24) brightness(1.03)',
    vignette: true,
    warmTint: 'rgba(245, 158, 11, 0.08)',
    dateStamp: false,
  },
  bw: {
    id: 'bw',
    label: 'Classic B&W',
    cssFilter: 'grayscale(1) contrast(1.25) brightness(1.02)',
    vignette: true,
    warmTint: null,
    dateStamp: false,
  },
  vintage70s: {
    id: 'vintage70s',
    label: '70s Retro',
    cssFilter: 'sepia(0.45) contrast(1.05) saturate(0.9) hue-rotate(-8deg)',
    vignette: true,
    warmTint: 'rgba(217, 119, 6, 0.1)',
    dateStamp: false,
  },
  comic: {
    id: 'comic',
    label: 'Comic Pop',
    cssFilter: 'contrast(1.38) saturate(1.75) brightness(1.04)',
    vignette: false,
    warmTint: null,
    dateStamp: false,
  },
  datestamp: {
    id: 'datestamp',
    label: 'Camcorder Date',
    cssFilter: 'contrast(1.06) saturate(1.08)',
    vignette: false,
    warmTint: null,
    dateStamp: true,
  },
};

export const STICKER_EMOJIS = [
  '🔥',
  '⭐',
  '💥',
  '😂',
  '🎬',
  '🚀',
  '❄️',
  '🏆',
  '⚡',
  '🎉',
  '🐶',
  '👑',
];

export const COMIC_CALLOUT_PRESETS = [
  { text: 'BOOM!', color: '#ef4444' },
  { text: 'EPIC!', color: '#f59e0b' },
  { text: 'MEANWHILE...', color: '#0ea5e9' },
  { text: 'LEVEL UP!', color: '#10b981' },
  { text: 'WHOA!', color: '#a855f7' },
  { text: 'PLOT TWIST!', color: '#ec4899' },
];

export function formatCamcorderDate(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${months[safe.getMonth()]} ${String(safe.getDate()).padStart(2, '0')} ${safe.getFullYear()}`;
}

export function getActiveOverlaysAtTime(overlays: ClipOverlay[] | undefined, relSec: number): ClipOverlay[] {
  if (!overlays || overlays.length === 0) return [];
  return overlays.filter((ov) => relSec >= ov.startSec && relSec <= ov.endSec);
}

/**
 * Draws post-filter visual flourishes (film vignette, warm tint, or classic LCD date stamp).
 */
export function applyVideoFilterPostFx(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  filterId: VideoFilterId | undefined,
  capturedAtIso?: string
): void {
  const spec = VIDEO_FILTERS[filterId ?? 'none'] ?? VIDEO_FILTERS.none;

  if (spec.warmTint) {
    ctx.save();
    ctx.fillStyle = spec.warmTint;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  if (spec.vignette) {
    ctx.save();
    const grad = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.32,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.48)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  if (spec.dateStamp) {
    const label = formatCamcorderDate(capturedAtIso);
    const fontSize = Math.max(16, Math.round(Math.min(width, height) * 0.044));
    const padX = Math.round(width * 0.045);
    const padY = Math.round(height * 0.055);
    ctx.save();
    ctx.font = `800 ${fontSize}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.shadowColor = 'rgba(249, 115, 22, 0.9)';
    ctx.shadowBlur = Math.round(fontSize * 0.45);
    ctx.fillStyle = '#fb923c';
    ctx.fillText(label, width - padX, height - padY);
    ctx.restore();
  }
}

function getAnchorPoint(
  position: OverlayPosition,
  width: number,
  height: number
): { x: number; y: number } {
  switch (position) {
    case 'top':
      return { x: width * 0.5, y: height * 0.14 };
    case 'center':
      return { x: width * 0.5, y: height * 0.5 };
    case 'bottom':
      return { x: width * 0.5, y: height * 0.85 };
    case 'top-left':
      return { x: width * 0.22, y: height * 0.18 };
    case 'top-right':
      return { x: width * 0.78, y: height * 0.18 };
    case 'bottom-left':
      return { x: width * 0.28, y: height * 0.82 };
    case 'bottom-right':
      return { x: width * 0.78, y: height * 0.82 };
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawComicStarburst(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerRx: number,
  outerRy: number,
  points = 14
) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const angle = (i * Math.PI) / points;
    const isOuter = i % 2 === 0;
    const rx = isOuter ? outerRx : outerRx * 0.74;
    const ry = isOuter ? outerRy : outerRy * 0.72;
    const x = cx + Math.cos(angle) * rx;
    const y = cy + Math.sin(angle) * ry;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/**
 * Renders all active call-outs, stickers, captions, and picture-in-picture images at relTimeSec.
 */
export function renderClipOverlays(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  overlays: ClipOverlay[] | undefined,
  relTimeSec: number,
  photoLookup?: (fileName: string) => CanvasImageSource | null
): void {
  const active = getActiveOverlaysAtTime(overlays, relTimeSec);
  if (active.length === 0) return;

  const minDim = Math.min(width, height);

  for (const ov of active) {
    const dur = Math.max(0.2, ov.endSec - ov.startSec);
    const localT = relTimeSec - ov.startSec;
    const fadeInDur = Math.min(0.24, dur * 0.3);
    const fadeOutDur = Math.min(0.2, dur * 0.25);

    const enter01 = Math.min(1, localT / Math.max(0.05, fadeInDur));
    const exit01 = Math.min(1, (ov.endSec - relTimeSec) / Math.max(0.05, fadeOutDur));
    const alpha = Math.min(easeOutCubic(enter01), easeOutCubic(exit01));
    const popScale = enter01 < 1 ? Math.max(0.2, easeOutBack(enter01)) : 1;

    const anchor = getAnchorPoint(ov.position, width, height);

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.translate(anchor.x, anchor.y);
    ctx.scale(popScale, popScale);

    if (ov.kind === 'banner') {
      const titleSize = Math.round(minDim * 0.05);
      const subSize = Math.round(minDim * 0.032);
      ctx.font = `900 ${titleSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const tw = ctx.measureText(ov.text || 'CALLOUT').width;
      ctx.font = `600 ${subSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const sw = ov.subtext ? ctx.measureText(ov.subtext).width : 0;

      const padX = Math.round(minDim * 0.045);
      const padY = Math.round(minDim * 0.025);
      const boxW = Math.min(width * 0.86, Math.max(tw, sw) + padX * 2.4);
      const boxH = ov.subtext ? titleSize + subSize + padY * 2.6 : titleSize + padY * 2;
      const bx = -boxW / 2;
      const by = -boxH / 2;

      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = 18;
      ctx.fillStyle = 'rgba(18, 16, 15, 0.88)';
      drawRoundedRect(ctx, bx, by, boxW, boxH, Math.round(minDim * 0.024));
      ctx.fill();

      // Left accent stripe
      ctx.shadowBlur = 0;
      ctx.fillStyle = ov.color || '#f59e0b';
      drawRoundedRect(ctx, bx, by, Math.max(8, Math.round(minDim * 0.018)), boxH, 8);
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const textX = bx + padX * 1.15;
      ctx.font = `900 ${titleSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ov.text || 'CALLOUT', textX, ov.subtext ? -subSize * 0.65 : 0);

      if (ov.subtext) {
        ctx.font = `600 ${subSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = '#fde68a';
        ctx.fillText(ov.subtext, textX, titleSize * 0.58);
      }
    } else if (ov.kind === 'burst') {
      const fontSize = Math.round(minDim * 0.062);
      ctx.rotate(-0.08);
      ctx.font = `900 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const tw = ctx.measureText(ov.text || 'BOOM!').width;
      const rx = Math.max(minDim * 0.17, tw * 0.72);
      const ry = Math.max(minDim * 0.11, fontSize * 1.35);

      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = 16;
      drawComicStarburst(ctx, 0, 0, rx, ry, 14);
      ctx.fillStyle = ov.color || '#ef4444';
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = Math.max(4, Math.round(minDim * 0.009));
      ctx.strokeStyle = '#1c1917';
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.13));
      ctx.strokeStyle = '#1c1917';
      ctx.strokeText(ov.text || 'BOOM!', 0, 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ov.text || 'BOOM!', 0, 2);
    } else if (ov.kind === 'caption') {
      const fontSize = Math.round(minDim * 0.052);
      ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const tw = ctx.measureText(ov.text || 'Caption').width;
      const padX = Math.round(minDim * 0.045);
      const padY = Math.round(minDim * 0.022);
      const boxW = Math.min(width * 0.9, tw + padX * 2);
      const boxH = fontSize + padY * 2;

      ctx.fillStyle = 'rgba(12, 10, 9, 0.78)';
      drawRoundedRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, boxH / 2);
      ctx.fill();
      ctx.strokeStyle = `${ov.color || '#f59e0b'}aa`;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ov.text || 'Caption', 0, 1);
    } else if (ov.kind === 'sticker') {
      const emojiSize = Math.round(minDim * 0.16);
      ctx.font = `${emojiSize}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 14;
      ctx.fillText(ov.text || '🔥', 0, 0);
    } else if (ov.kind === 'image' && ov.imageFileName && photoLookup) {
      const img = photoLookup(ov.imageFileName);
      if (img) {
        const srcW =
          img instanceof HTMLImageElement
            ? img.naturalWidth || img.width
            : 'width' in img
              ? Number(img.width)
              : 320;
        const srcH =
          img instanceof HTMLImageElement
            ? img.naturalHeight || img.height
            : 'height' in img
              ? Number(img.height)
              : 240;
        const maxBox = minDim * 0.34;
        const scale = Math.min(maxBox / Math.max(1, srcW), maxBox / Math.max(1, srcH));
        const dw = Math.round(srcW * scale);
        const dh = Math.round(srcH * scale);
        const pad = Math.max(5, Math.round(minDim * 0.012));

        ctx.shadowColor = 'rgba(0,0,0,0.6)';
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#ffffff';
        drawRoundedRect(ctx, -dw / 2 - pad, -dh / 2 - pad, dw + pad * 2, dh + pad * 2, 14);
        ctx.fill();
        ctx.shadowBlur = 0;

        ctx.save();
        drawRoundedRect(ctx, -dw / 2, -dh / 2, dw, dh, 10);
        ctx.clip();
        ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();
      }
    }

    ctx.restore();
  }
}

/**
 * Renders a static Photo slide with optional Ken Burns zoom, retro filter, and timed overlays.
 */
export function renderPhotoSlide(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  img: CanvasImageSource | null,
  item: PhotoTimelineItem,
  progress01: number,
  fitMode: FrameFitMode,
  photoLookup?: (fileName: string) => CanvasImageSource | null
): void {
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  if (img) {
    const srcW =
      img instanceof HTMLImageElement
        ? img.naturalWidth || img.width
        : 'width' in img
          ? Number(img.width)
          : width;
    const srcH =
      img instanceof HTMLImageElement
        ? img.naturalHeight || img.height
        : 'height' in img
          ? Number(img.height)
          : height;

    const p = Math.max(0, Math.min(1, progress01));
    const kbZoom =
      item.motion === 'zoom-in'
        ? 1 + p * 0.14
        : item.motion === 'zoom-out'
          ? 1.14 - p * 0.14
          : 1;

    const baseScale =
      fitMode === 'cover'
        ? Math.max(width / Math.max(1, srcW), height / Math.max(1, srcH))
        : Math.min(width / Math.max(1, srcW), height / Math.max(1, srcH));
    const scale = baseScale * kbZoom;
    const dw = srcW * scale;
    const dh = srcH * scale;

    const filterSpec = VIDEO_FILTERS[item.filter ?? 'none'] ?? VIDEO_FILTERS.none;
    ctx.save();
    if (filterSpec.cssFilter !== 'none') {
      ctx.filter = filterSpec.cssFilter;
    }
    ctx.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh);
    ctx.restore();
  }

  applyVideoFilterPostFx(ctx, width, height, item.filter);
  renderClipOverlays(
    ctx,
    width,
    height,
    item.overlays,
    progress01 * Math.max(1, item.durationSec),
    photoLookup
  );
}
