import type {
  CardStyleId,
  CreditsCardItem,
  TitleCardItem,
  TransitionType,
} from '../../types/editor';

export interface CardStyleTheme {
  id: CardStyleId;
  name: string;
  bgTop: string;
  bgBottom: string;
  accent: string;
  headlineColor: string;
  subtitleColor: string;
  filmSprockets: boolean;
}

export const CARD_THEMES: Record<CardStyleId, CardStyleTheme> = {
  super8: {
    id: 'super8',
    name: 'Super-8 Film',
    bgTop: '#1c1917',
    bgBottom: '#0c0a09',
    accent: '#f59e0b',
    headlineColor: '#faf7f2',
    subtitleColor: '#fcd34d',
    filmSprockets: true,
  },
  cinema: {
    id: 'cinema',
    name: 'Classic Cinema',
    bgTop: '#09090b',
    bgBottom: '#18181b',
    accent: '#e4e4e7',
    headlineColor: '#ffffff',
    subtitleColor: '#a1a1aa',
    filmSprockets: false,
  },
  sunset: {
    id: 'sunset',
    name: 'Golden Hour',
    bgTop: '#b45309',
    bgBottom: '#7c2d12',
    accent: '#fef3c7',
    headlineColor: '#ffffff',
    subtitleColor: '#fde68a',
    filmSprockets: false,
  },
  neon: {
    id: 'neon',
    name: 'Arcade Neon',
    bgTop: '#1e1b4b',
    bgBottom: '#4c1d95',
    accent: '#38bdf8',
    headlineColor: '#f8fafc',
    subtitleColor: '#67e8f9',
    filmSprockets: false,
  },
  paper: {
    id: 'paper',
    name: 'Scrapbook',
    bgTop: '#faf7f2',
    bgBottom: '#f3ece1',
    accent: '#d97706',
    headlineColor: '#1c1917',
    subtitleColor: '#57534e',
    filmSprockets: false,
  },
};

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  width: number,
  height: number
) {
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
  if (!srcW || !srcH) return;

  const scale = Math.max(width / srcW, height / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = (width - drawW) / 2;
  const dy = (height - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: CardStyleTheme,
  bgImage?: CanvasImageSource | null
) {
  if (bgImage) {
    drawImageCover(ctx, bgImage, width, height);
    // Cinema readability scrim so overlaid title/credits text always pops cleanly
    const scrim = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.1,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72
    );
    scrim.addColorStop(0, 'rgba(12, 10, 9, 0.52)');
    scrim.addColorStop(1, 'rgba(12, 10, 9, 0.74)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, theme.bgTop);
    grad.addColorStop(1, theme.bgBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  if (theme.filmSprockets) {
    const barH = Math.round(height * 0.065);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(0, 0, width, barH);
    ctx.fillRect(0, height - barH, width, barH);

    const holeW = Math.round(barH * 0.65);
    const holeH = Math.round(barH * 0.45);
    const step = Math.round(holeW * 2.1);
    const holeYTop = Math.round((barH - holeH) / 2);
    const holeYBot = height - barH + holeYTop;

    ctx.fillStyle = 'rgba(245, 158, 11, 0.45)';
    for (let x = Math.round(step * 0.4); x < width - holeW; x += step) {
      ctx.fillRect(x, holeYTop, holeW, holeH);
      ctx.fillRect(x, holeYBot, holeW, holeH);
    }
  }

  // Subtle decorative inner border
  const inset = Math.round(Math.min(width, height) * (theme.filmSprockets ? 0.095 : 0.06));
  ctx.strokeStyle = `${theme.accent}44`;
  ctx.lineWidth = Math.max(2, Math.round(Math.min(width, height) * 0.004));
  ctx.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

/**
 * Renders a retro Title Card onto any Canvas 2D context (used for both live preview & MP4 export).
 */
export function renderTitleCard(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  item: TitleCardItem,
  progress01: number,
  bgImage?: CanvasImageSource | null
): void {
  const theme = CARD_THEMES[item.style] ?? CARD_THEMES.super8;
  drawBackground(ctx, width, height, theme, bgImage);

  const clamped = Math.max(0, Math.min(1, progress01));
  const textAlpha = Math.min(1, clamped / 0.18);
  const minDim = Math.min(width, height);
  const headlineSize = Math.round(minDim * 0.095);
  const subtitleSize = Math.round(minDim * 0.045);
  const maxTextW = width * 0.78;
  const headlineColor = bgImage ? '#ffffff' : theme.headlineColor;
  const subtitleColor = bgImage ? '#fde68a' : theme.subtitleColor;

  ctx.save();
  ctx.globalAlpha = textAlpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (bgImage) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
    ctx.shadowBlur = Math.round(minDim * 0.025);
    ctx.shadowOffsetY = Math.round(minDim * 0.006);
  }

  // Headline
  ctx.font = `900 ${headlineSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = headlineColor;
  const headlineLines = wrapText(ctx, item.headline || 'Untitled', maxTextW);
  const headlineLineH = headlineSize * 1.15;

  // Subtitle
  ctx.font = `600 ${subtitleSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  const subtitleLines = item.subtitle.trim() ? wrapText(ctx, item.subtitle, maxTextW) : [];
  const subtitleLineH = subtitleSize * 1.3;

  const dividerGap = subtitleLines.length > 0 ? Math.round(minDim * 0.05) : 0;
  const totalBlockH =
    headlineLines.length * headlineLineH +
    dividerGap +
    subtitleLines.length * subtitleLineH;

  let y = (height - totalBlockH) / 2 + headlineLineH / 2;

  ctx.font = `900 ${headlineSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = headlineColor;
  for (const line of headlineLines) {
    ctx.fillText(line, width / 2, y);
    y += headlineLineH;
  }

  if (subtitleLines.length > 0) {
    const barW = Math.round(minDim * 0.16);
    const barH = Math.max(3, Math.round(minDim * 0.007));
    const barY = y - headlineLineH / 2 + dividerGap * 0.38;
    ctx.fillStyle = theme.accent;
    ctx.fillRect((width - barW) / 2, barY, barW, barH);

    y += dividerGap - headlineLineH / 2 + subtitleLineH / 2;
    ctx.font = `600 ${subtitleSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = subtitleColor;
    for (const line of subtitleLines) {
      ctx.fillText(line, width / 2, y);
      y += subtitleLineH;
    }
  }

  ctx.restore();
}

/**
 * Renders scrolling movie End Credits onto any Canvas 2D context.
 */
export function renderCreditsCard(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  item: CreditsCardItem,
  progress01: number,
  bgImage?: CanvasImageSource | null
): void {
  const theme = CARD_THEMES[item.style] ?? CARD_THEMES.cinema;
  drawBackground(ctx, width, height, theme, bgImage);

  const clamped = Math.max(0, Math.min(1, progress01));
  const minDim = Math.min(width, height);
  const headingSize = Math.round(minDim * 0.085);
  const lineSize = Math.round(minDim * 0.044);
  const maxTextW = width * 0.78;
  const lineColor = bgImage ? '#ffffff' : theme.headlineColor;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (bgImage) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = Math.round(minDim * 0.02);
  }

  const clipPadY = Math.round(height * (theme.filmSprockets ? 0.1 : 0.07));
  ctx.beginPath();
  ctx.rect(0, clipPadY, width, height - clipPadY * 2);
  ctx.clip();

  ctx.font = `600 ${lineSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  const wrappedLines: string[] = [];
  for (const rawLine of item.lines) {
    if (!rawLine.trim()) {
      wrappedLines.push('');
    } else {
      wrappedLines.push(...wrapText(ctx, rawLine, maxTextW));
    }
  }

  const lineH = lineSize * 1.55;
  const headingGap = headingSize * 1.3;
  const blockHeight = headingSize + headingGap + wrappedLines.length * lineH;

  const startY = height - clipPadY + headingSize * 0.6;
  const endY = clipPadY - blockHeight + headingSize * 0.6;
  let y = startY + (endY - startY) * clamped;

  ctx.font = `900 ${headingSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = bgImage ? '#fcd34d' : theme.accent;
  ctx.fillText(item.heading || 'THE END', width / 2, y);
  y += headingGap;

  ctx.font = `600 ${lineSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = lineColor;
  for (const line of wrappedLines) {
    if (line) {
      ctx.fillText(line, width / 2, y);
    }
    y += lineH;
  }

  ctx.restore();
}

/**
 * Applies a fade-to-black or cross-dissolve overlay onto the active master canvas.
 */
export function applyIncomingTransition(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  transition: TransitionType,
  prevFrameCanvas: HTMLCanvasElement | null,
  alpha01: number
): void {
  const a = Math.max(0, Math.min(1, alpha01));
  if (transition === 'none' || a >= 1) return;

  if (transition === 'fade-black') {
    ctx.save();
    ctx.fillStyle = `rgba(0, 0, 0, ${1 - a})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  } else if (transition === 'dissolve' && prevFrameCanvas) {
    ctx.save();
    ctx.globalAlpha = 1 - a;
    ctx.drawImage(prevFrameCanvas, 0, 0, width, height);
    ctx.restore();
  }
}

export function applyOutgoingFadeToBlack(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fadeOutProgress01: number
): void {
  const a = Math.max(0, Math.min(1, fadeOutProgress01));
  if (a <= 0) return;
  ctx.save();
  ctx.fillStyle = `rgba(0, 0, 0, ${a})`;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}
