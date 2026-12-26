import type {
  CardStyleId,
  CreditsCardItem,
  TitleAnimationId,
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

export function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 3);
}

export function easeOutBack(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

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
    const scrim = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.1,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72
    );
    scrim.addColorStop(0, 'rgba(12, 10, 9, 0.50)');
    scrim.addColorStop(1, 'rgba(12, 10, 9, 0.72)');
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

  const inset = Math.round(Math.min(width, height) * (theme.filmSprockets ? 0.095 : 0.06));
  ctx.strokeStyle = `${theme.accent}44`;
  ctx.lineWidth = Math.max(2, Math.round(Math.min(width, height) * 0.004));
  ctx.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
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
 * Slices an array of wrapped lines down to the first `visibleChars` characters (for Typewriter).
 */
export function sliceWrappedLinesForTypewriter(
  lines: string[],
  visibleChars: number
): { lines: string[]; cursorLineIdx: number } {
  let remaining = Math.max(0, visibleChars);
  const out: string[] = [];
  let cursorLineIdx = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (remaining <= 0) {
      out.push('');
    } else if (remaining >= line.length) {
      out.push(line);
      remaining -= line.length;
      cursorLineIdx = i;
    } else {
      out.push(line.slice(0, remaining));
      remaining = 0;
      cursorLineIdx = i;
    }
  }
  return { lines: out, cursorLineIdx };
}

/**
 * Renders a retro Title Card with selectable text animation (used for both live preview & MP4 export).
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

  const p = Math.max(0, Math.min(1, progress01));
  const animation: TitleAnimationId = item.animation ?? 'fade';
  const minDim = Math.min(width, height);
  const headlineSize = Math.round(minDim * 0.095);
  const subtitleSize = Math.round(minDim * 0.045);
  const maxTextW = width * 0.78;
  const headlineColor = bgImage ? '#ffffff' : theme.headlineColor;
  const subtitleColor = bgImage ? '#fde68a' : theme.subtitleColor;

  ctx.font = `900 ${headlineSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  const fullHeadlineLines = item.headline.trim() ? wrapText(ctx, item.headline, maxTextW) : [];
  const headlineLineH = headlineSize * 1.15;

  ctx.font = `600 ${subtitleSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  const fullSubtitleLines = item.subtitle.trim() ? wrapText(ctx, item.subtitle, maxTextW) : [];
  const subtitleLineH = subtitleSize * 1.3;

  if (fullHeadlineLines.length === 0 && fullSubtitleLines.length === 0) {
    return;
  }

  const dividerGap = fullSubtitleLines.length > 0 ? Math.round(minDim * 0.05) : 0;
  const totalBlockH =
    fullHeadlineLines.length * headlineLineH +
    dividerGap +
    fullSubtitleLines.length * subtitleLineH;
  const baseStartY = (height - totalBlockH) / 2 + headlineLineH / 2;

  // Compute animation transforms for headline, divider bar, and subtitle
  let headAlpha = 1;
  let headScale = 1;
  let headDx = 0;
  let headDy = 0;
  let barScaleX = 1;
  let subAlpha = 1;
  let subScale = 1;
  let subDx = 0;
  let subDy = 0;
  let displayHeadlineLines = fullHeadlineLines;
  let showTypeCursor = false;
  let cursorLineIdx = 0;

  if (animation === 'fade') {
    const tH = easeOutCubic(Math.min(1, p / 0.28));
    const tS = easeOutCubic(Math.max(0, Math.min(1, (p - 0.14) / 0.28)));
    headAlpha = tH;
    headDy = (1 - tH) * minDim * 0.04;
    barScaleX = tS;
    subAlpha = tS;
    subDy = (1 - tS) * minDim * 0.03;
  } else if (animation === 'typewriter') {
    const totalChars = fullHeadlineLines.reduce((sum, l) => sum + l.length, 0);
    const typeProg = Math.max(0, Math.min(1, (p - 0.04) / 0.48));
    const visibleChars = Math.round(totalChars * typeProg);
    const sliced = sliceWrappedLinesForTypewriter(fullHeadlineLines, visibleChars);
    displayHeadlineLines = sliced.lines;
    cursorLineIdx = sliced.cursorLineIdx;
    // Blinking cursor during typing & briefly after
    showTypeCursor = p < 0.78 && Math.floor(p * 14) % 2 === 0;
    const tS = easeOutCubic(Math.max(0, Math.min(1, (p - 0.54) / 0.22)));
    barScaleX = tS;
    subAlpha = tS;
    subDy = (1 - tS) * minDim * 0.02;
  } else if (animation === 'bounce') {
    const tH = Math.min(1, p / 0.3);
    const tS = Math.max(0, Math.min(1, (p - 0.24) / 0.28));
    headScale = Math.max(0.01, easeOutBack(tH));
    headAlpha = Math.min(1, tH * 3);
    barScaleX = easeOutCubic(tS);
    subScale = Math.max(0.01, easeOutBack(tS));
    subAlpha = Math.min(1, tS * 3);
  } else if (animation === 'slide') {
    const tH = easeOutCubic(Math.min(1, p / 0.3));
    const tS = easeOutCubic(Math.max(0, Math.min(1, (p - 0.12) / 0.3)));
    headDx = -(1 - tH) * width * 0.48;
    headAlpha = Math.min(1, tH * 2);
    barScaleX = tS;
    subDx = (1 - tS) * width * 0.48;
    subAlpha = Math.min(1, tS * 2);
  } else if (animation === 'zoom') {
    const fadeIn = easeOutCubic(Math.min(1, p / 0.22));
    headAlpha = fadeIn;
    subAlpha = easeOutCubic(Math.max(0, Math.min(1, (p - 0.12) / 0.25)));
    headScale = 0.86 + p * 0.24;
    subScale = 0.88 + p * 0.18;
    barScaleX = subAlpha;
  } else if (animation === 'stamp') {
    const tH = Math.min(1, p / 0.22);
    const eased = easeOutCubic(tH);
    headScale = 2.15 - eased * 1.15;
    headAlpha = Math.min(1, tH * 3.5);
    // Tiny energetic impact bounce right when it lands
    if (p >= 0.22 && p < 0.34) {
      const impact = Math.sin(((p - 0.22) / 0.12) * Math.PI * 2) * (1 - (p - 0.22) / 0.12);
      headDy = impact * minDim * 0.015;
    }
    const tS = easeOutCubic(Math.max(0, Math.min(1, (p - 0.26) / 0.22)));
    barScaleX = tS;
    subAlpha = tS;
    subDy = (1 - tS) * minDim * 0.025;
  }

  const applyShadow = () => {
    if (bgImage) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
      ctx.shadowBlur = Math.round(minDim * 0.026);
      ctx.shadowOffsetY = Math.round(minDim * 0.006);
    }
  };

  // Draw Headline
  const headlineCenterY =
    baseStartY + ((fullHeadlineLines.length - 1) * headlineLineH) / 2;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, headAlpha));
  ctx.translate(width / 2 + headDx, headlineCenterY + headDy);
  ctx.scale(headScale, headScale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${headlineSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = headlineColor;
  applyShadow();

  for (let i = 0; i < displayHeadlineLines.length; i++) {
    const line = displayHeadlineLines[i];
    const localY = (i - (displayHeadlineLines.length - 1) / 2) * headlineLineH;
    ctx.fillText(line, 0, localY);

    if (showTypeCursor && i === cursorLineIdx) {
      const lineW = ctx.measureText(line).width;
      const cursorW = Math.max(6, Math.round(headlineSize * 0.14));
      const cursorH = Math.round(headlineSize * 0.86);
      ctx.fillStyle = theme.accent;
      ctx.fillRect(lineW / 2 + cursorW * 0.5, localY - cursorH / 2, cursorW, cursorH);
      ctx.fillStyle = headlineColor;
    }
  }
  ctx.restore();

  // Draw Accent Divider + Subtitle
  if (fullSubtitleLines.length > 0) {
    const afterHeadY = baseStartY + fullHeadlineLines.length * headlineLineH;
    const barW = Math.round(minDim * 0.16 * Math.max(0, barScaleX));
    const barH = Math.max(3, Math.round(minDim * 0.007));
    const barY = afterHeadY - headlineLineH / 2 + dividerGap * 0.38;

    if (barW > 0) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, subAlpha));
      ctx.fillStyle = theme.accent;
      ctx.fillRect((width - barW) / 2, barY, barW, barH);
      ctx.restore();
    }

    const subStartY = afterHeadY + dividerGap - headlineLineH / 2 + subtitleLineH / 2;
    const subCenterY = subStartY + ((fullSubtitleLines.length - 1) * subtitleLineH) / 2;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, subAlpha));
    ctx.translate(width / 2 + subDx, subCenterY + subDy);
    ctx.scale(subScale, subScale);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${subtitleSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = subtitleColor;
    applyShadow();

    for (let i = 0; i < fullSubtitleLines.length; i++) {
      const localY = (i - (fullSubtitleLines.length - 1) / 2) * subtitleLineH;
      ctx.fillText(fullSubtitleLines[i], 0, localY);
    }
    ctx.restore();
  }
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
 * Applies an eased fade-to-black, cross-dissolve, or slide wipe onto the active master canvas.
 */
export function applyIncomingTransition(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  transition: TransitionType,
  prevFrameCanvas: HTMLCanvasElement | null,
  alpha01: number
): void {
  const raw = Math.max(0, Math.min(1, alpha01));
  if (transition === 'none' || raw >= 1) return;

  const eased = easeInOutCubic(raw);

  if (transition === 'fade-black') {
    ctx.save();
    ctx.fillStyle = `rgba(0, 0, 0, ${1 - eased})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  } else if (transition === 'dissolve' && prevFrameCanvas) {
    ctx.save();
    ctx.globalAlpha = 1 - eased;
    ctx.drawImage(prevFrameCanvas, 0, 0, width, height);
    ctx.restore();
  } else if (transition === 'wipe-left' && prevFrameCanvas) {
    // Reveal incoming scene from right to left while keeping previous frame on the left
    const splitX = Math.round(width * (1 - eased));
    if (splitX > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, height);
      ctx.clip();
      ctx.drawImage(prevFrameCanvas, 0, 0, width, height);
      ctx.restore();

      // Subtle cinema edge highlight along the wipe seam
      ctx.save();
      ctx.fillStyle = 'rgba(245, 158, 11, 0.75)';
      ctx.fillRect(Math.max(0, splitX - 3), 0, 6, height);
      ctx.restore();
    }
  }
}

export function applyOutgoingFadeToBlack(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fadeOutProgress01: number
): void {
  const eased = easeInOutCubic(Math.max(0, Math.min(1, fadeOutProgress01)));
  if (eased <= 0) return;
  ctx.save();
  ctx.fillStyle = `rgba(0, 0, 0, ${eased})`;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}
