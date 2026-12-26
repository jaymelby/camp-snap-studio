import type { AspectRatioLabel } from '../../types/library';
import { classifyAspectRatio } from '../format';

export interface ExtractedVideoMetadata {
  durationSec: number;
  width: number;
  height: number;
  aspectRatio: AspectRatioLabel;
  thumbnailBlob: Blob | null;
}

export interface FilmstripFrame {
  timestampSec: number;
  blob: Blob;
}

export interface FilmstripPlan {
  timestamps: number[];
  exhaustedHistory: boolean;
}

export interface ExtractFilmstripOptions {
  /** Override frame count (otherwise scales automatically ~1 frame / 3s, clamped 4..20) */
  frameCount?: number;
  /** Previously captured timestamps to avoid during a re-roll */
  avoidTimestamps?: number[];
  /** Called right after metadata loads and after each captured frame */
  onProgress?: (capturedCount: number, totalCount: number, latestFrame?: FilmstripFrame) => void;
  signal?: AbortSignal;
}

const MAX_THUMB_EDGE = 480;
const FILMSTRIP_EDGE = 384;
const PROBE_TIMEOUT_MS = 10_000;

export const MIN_ADAPTIVE_FRAMES = 4;
export const MAX_ADAPTIVE_FRAMES = 20;

/**
 * Scales filmstrip sample count by clip length (~1 frame every 3 seconds, clamped 4..20).
 */
export function computeAdaptiveFrameCount(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0.25) return 1;
  return Math.max(
    MIN_ADAPTIVE_FRAMES,
    Math.min(MAX_ADAPTIVE_FRAMES, Math.round(durationSec / 3))
  );
}

/**
 * Computes evenly distributed timestamps on Roll 1, or farthest-point non-overlapping
 * timestamps on Re-Rolls so new frames never land substantially close to previously
 * captured timestamps.
 */
export function computeFilmstripTimestamps(
  durationSec: number,
  count?: number,
  avoidTimestamps: number[] = []
): number[] {
  return planFilmstripTimestamps(durationSec, count, avoidTimestamps).timestamps;
}

export function planFilmstripTimestamps(
  durationSec: number,
  count?: number,
  avoidTimestamps: number[] = []
): FilmstripPlan {
  const targetCount = Math.max(
    1,
    Math.min(
      MAX_ADAPTIVE_FRAMES,
      Math.round(count ?? computeAdaptiveFrameCount(durationSec))
    )
  );

  if (!Number.isFinite(durationSec) || durationSec <= 0.25) {
    return { timestamps: [0], exhaustedHistory: false };
  }

  const startSec = Math.max(0, durationSec * 0.06);
  const endSec = Math.max(startSec, durationSec * 0.94);
  const span = Math.max(0.05, endSec - startSec);

  // First roll (no history to avoid): crisp evenly spaced grid
  if (avoidTimestamps.length === 0) {
    if (targetCount === 1) {
      return { timestamps: [Number((durationSec * 0.25).toFixed(2))], exhaustedHistory: false };
    }
    const step = span / (targetCount - 1);
    const out: number[] = [];
    for (let i = 0; i < targetCount; i++) {
      out.push(Number((startSec + i * step).toFixed(2)));
    }
    return { timestamps: out, exhaustedHistory: false };
  }

  // Re-roll: build dense candidate pool and pick farthest-point samples outside minAvoidGap
  const poolSize = Math.max(160, targetCount * 14);
  const minAvoidGap = Math.max(0.25, Math.min(1.1, (span / targetCount) * 0.34));
  const poolStart = Math.max(0.05, durationSec * 0.03);
  const poolEnd = Math.max(poolStart, durationSec * 0.97);
  const poolStep = (poolEnd - poolStart) / Math.max(1, poolSize - 1);

  const validCandidates: number[] = [];
  for (let i = 0; i < poolSize; i++) {
    const t = poolStart + i * poolStep;
    let nearest = Infinity;
    for (const prev of avoidTimestamps) {
      const d = Math.abs(t - prev);
      if (d < nearest) nearest = d;
    }
    if (nearest >= minAvoidGap) {
      validCandidates.push(t);
    }
  }

  if (validCandidates.length < Math.min(targetCount, 2)) {
    // Timeline has been thoroughly covered; reset onto a fresh slightly shifted grid
    const fallbackStep = span / Math.max(1, targetCount);
    const out: number[] = [];
    for (let i = 0; i < targetCount; i++) {
      out.push(Number((startSec + (i + 0.5) * fallbackStep).toFixed(2)));
    }
    return { timestamps: out, exhaustedHistory: true };
  }

  // Greedy farthest-point sampling relative to (avoidTimestamps U picked)
  const chosen: number[] = [];
  const reference = [...avoidTimestamps];
  const pickCount = Math.min(targetCount, validCandidates.length);

  for (let k = 0; k < pickCount; k++) {
    let bestCandidate = validCandidates[0];
    let bestDist = -1;

    for (const cand of validCandidates) {
      let minDist = Infinity;
      for (const ref of reference) {
        const d = Math.abs(cand - ref);
        if (d < minDist) minDist = d;
      }
      if (minDist > bestDist) {
        bestDist = minDist;
        bestCandidate = cand;
      }
    }

    const rounded = Number(bestCandidate.toFixed(2));
    chosen.push(rounded);
    reference.push(rounded);
  }

  chosen.sort((a, b) => a - b);
  return { timestamps: chosen, exhaustedHistory: false };
}

/**
 * Pulls adaptive JPEG frames locally from an MP4 file with live progress reporting
 * and optional avoidance of previously captured timestamps.
 */
export async function extractClipFilmstripFrames(
  file: Blob,
  options: ExtractFilmstripOptions = {}
): Promise<{ frames: FilmstripFrame[]; exhaustedHistory: boolean; durationSec: number }> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return { frames: [], exhaustedHistory: false, durationSec: 0 };
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error('Filmstrip metadata timeout')),
        PROBE_TIMEOUT_MS
      );
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Video could not be decoded for filmstrip'));
      };
      video.src = objectUrl;
    });

    const durationSec = Number.isFinite(video.duration) ? video.duration : 0;
    const width = video.videoWidth || 0;
    const height = video.videoHeight || 0;
    if (!width || !height) {
      return { frames: [], exhaustedHistory: false, durationSec };
    }

    const scale = Math.min(1, FILMSTRIP_EDGE / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return { frames: [], exhaustedHistory: false, durationSec };

    const plan = planFilmstripTimestamps(durationSec, options.frameCount, options.avoidTimestamps);
    const total = plan.timestamps.length;
    options.onProgress?.(0, total);

    const frames: FilmstripFrame[] = [];

    for (let i = 0; i < total; i++) {
      if (options.signal?.aborted) {
        throw new DOMException('Frame extraction canceled', 'AbortError');
      }

      const ts = plan.timestamps[i];
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('Seek timeout')), PROBE_TIMEOUT_MS);
        const onSeeked = () => {
          window.clearTimeout(timer);
          video.onseeked = null;
          resolve();
        };
        video.onseeked = onSeeked;
        video.currentTime = ts;
      });

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.78);
      });
      if (blob) {
        const frame: FilmstripFrame = { timestampSec: ts, blob };
        frames.push(frame);
        options.onProgress?.(i + 1, total, frame);
      } else {
        options.onProgress?.(i + 1, total);
      }
    }

    return { frames, exhaustedHistory: plan.exhaustedHistory, durationSec };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

export async function extractVideoMetadata(file: Blob): Promise<ExtractedVideoMetadata> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return {
      durationSec: 0,
      width: 0,
      height: 0,
      aspectRatio: 'Other',
      thumbnailBlob: null,
    };
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Metadata probe timeout')), PROBE_TIMEOUT_MS);
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Video failed to load metadata'));
      };
      video.src = objectUrl;
    });

    const durationSec = Number.isFinite(video.duration) ? video.duration : 0;
    const width = video.videoWidth || 0;
    const height = video.videoHeight || 0;
    const aspectRatio = classifyAspectRatio(width, height);

    let thumbnailBlob: Blob | null = null;

    if (width > 0 && height > 0) {
      try {
        const seekTarget = durationSec > 0 ? Math.min(1.0, durationSec * 0.25) : 0;
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error('Seek timeout')), PROBE_TIMEOUT_MS);
          const done = () => {
            window.clearTimeout(timer);
            resolve();
          };
          video.onseeked = done;
          video.onloadeddata = () => {
            if (seekTarget === 0) done();
          };
          video.onerror = () => {
            window.clearTimeout(timer);
            reject(new Error('Video seek failed'));
          };
          video.currentTime = seekTarget;
        });

        const scale = Math.min(1, MAX_THUMB_EDGE / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          thumbnailBlob = await new Promise<Blob | null>((resolve) => {
            canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.82);
          });
        }
      } catch {
        // Non-fatal: keep metadata even if thumbnail frame grab fails
        thumbnailBlob = null;
      }
    }

    return {
      durationSec,
      width,
      height,
      aspectRatio,
      thumbnailBlob,
    };
  } catch {
    return {
      durationSec: 0,
      width: 0,
      height: 0,
      aspectRatio: 'Other',
      thumbnailBlob: null,
    };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}
