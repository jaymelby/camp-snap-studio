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

const MAX_THUMB_EDGE = 480;
const FILMSTRIP_EDGE = 420;
const PROBE_TIMEOUT_MS = 10_000;

/**
 * Computes evenly distributed sample timestamps across a clip (avoiding the very first/last edge frames).
 */
export function computeFilmstripTimestamps(durationSec: number, count = 4): number[] {
  const safeCount = Math.max(1, Math.min(8, Math.round(count)));
  if (!Number.isFinite(durationSec) || durationSec <= 0.2) {
    return [0];
  }
  if (safeCount === 1) {
    return [Number((durationSec * 0.25).toFixed(2))];
  }
  const startFrac = 0.14;
  const endFrac = 0.86;
  const step = (endFrac - startFrac) / (safeCount - 1);
  const out: number[] = [];
  for (let i = 0; i < safeCount; i++) {
    const t = Math.max(0, Math.min(durationSec - 0.05, durationSec * (startFrac + i * step)));
    out.push(Number(t.toFixed(2)));
  }
  return out;
}

/**
 * Pulls multiple evenly spaced JPEG frames locally from an MP4 file for visual review,
 * cover thumbnail picking, and multi-frame Gemini AI title/tag analysis.
 */
export async function extractClipFilmstripFrames(
  file: Blob,
  frameCount = 4
): Promise<FilmstripFrame[]> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return [];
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

    const width = video.videoWidth || 0;
    const height = video.videoHeight || 0;
    if (!width || !height) return [];

    const scale = Math.min(1, FILMSTRIP_EDGE / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    const timestamps = computeFilmstripTimestamps(
      Number.isFinite(video.duration) ? video.duration : 0,
      frameCount
    );
    const frames: FilmstripFrame[] = [];

    for (const ts of timestamps) {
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
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.8);
      });
      if (blob) {
        frames.push({ timestampSec: ts, blob });
      }
    }

    return frames;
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
