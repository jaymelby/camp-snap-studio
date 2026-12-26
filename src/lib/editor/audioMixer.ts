/**
 * Pure PCM audio resampling and stereo mixing helpers (zero DOM dependencies,
 * fully unit-testable in Node/Vitest and used directly by the WebCodecs exporter).
 */

export const EXPORT_SAMPLE_RATE = 48_000;
export const EXPORT_CHANNELS = 2;

export interface StereoPcmBuffer {
  sampleRate: number;
  left: Float32Array;
  right: Float32Array;
}

/**
 * Resamples an arbitrary-channel audio buffer to 48 kHz stereo using linear interpolation.
 */
export function resampleToStereo(
  channels: Float32Array[],
  srcSampleRate: number,
  targetSampleRate = EXPORT_SAMPLE_RATE
): StereoPcmBuffer {
  const srcLeft = channels[0] ?? new Float32Array(0);
  const srcRight = channels.length > 1 ? channels[1] : srcLeft;

  if (srcLeft.length === 0 || srcSampleRate <= 0) {
    return {
      sampleRate: targetSampleRate,
      left: new Float32Array(0),
      right: new Float32Array(0),
    };
  }

  if (srcSampleRate === targetSampleRate) {
    return {
      sampleRate: targetSampleRate,
      left: new Float32Array(srcLeft),
      right: new Float32Array(srcRight),
    };
  }

  const ratio = srcSampleRate / targetSampleRate;
  const outLength = Math.max(1, Math.round(srcLeft.length / ratio));
  const outLeft = new Float32Array(outLength);
  const outRight = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.min(srcLeft.length - 1, Math.floor(srcPos));
    const idx1 = Math.min(srcLeft.length - 1, idx0 + 1);
    const frac = srcPos - idx0;

    outLeft[i] = srcLeft[idx0] * (1 - frac) + srcLeft[idx1] * frac;
    outRight[i] = srcRight[idx0] * (1 - frac) + srcRight[idx1] * frac;
  }

  return {
    sampleRate: targetSampleRate,
    left: outLeft,
    right: outRight,
  };
}

/**
 * Time-scales a stereo PCM buffer for playback speed changes (e.g. 0.5x slow-mo, 2x fast-forward).
 */
export function timeScaleStereoPcm(pcm: StereoPcmBuffer, speed: number): StereoPcmBuffer {
  if (!Number.isFinite(speed) || speed <= 0 || Math.abs(speed - 1) < 0.001) {
    return pcm;
  }
  const srcLen = pcm.left.length;
  if (srcLen === 0) return pcm;

  const outLen = Math.max(1, Math.round(srcLen / speed));
  const outLeft = new Float32Array(outLen);
  const outRight = new Float32Array(outLen);

  for (let i = 0; i < outLen; i++) {
    const srcPos = i * speed;
    const idx0 = Math.min(srcLen - 1, Math.floor(srcPos));
    const idx1 = Math.min(srcLen - 1, idx0 + 1);
    const frac = srcPos - idx0;
    outLeft[i] = pcm.left[idx0] * (1 - frac) + pcm.left[idx1] * frac;
    outRight[i] = pcm.right[idx0] * (1 - frac) + pcm.right[idx1] * frac;
  }

  return {
    sampleRate: pcm.sampleRate,
    left: outLeft,
    right: outRight,
  };
}

/**
 * Mixes a foreground clip PCM buffer with an optional background music track
 * over a given timeline window [segmentStartSec, segmentStartSec + durationSec],
 * applying independent gains, optional looping, optional music start offset,
 * soft clipping protection, and an optional 2-second fade-out at the end of the movie.
 */
export function mixTimelineAudioSegment(options: {
  segmentStartSec: number;
  segmentDurationSec: number;
  totalMovieDurationSec: number;
  clipPcm: StereoPcmBuffer | null;
  clipVolume: number;
  musicPcm: StereoPcmBuffer | null;
  musicVolume: number;
  musicMovieStartSec?: number;
  musicStartOffsetSec: number;
  musicLoop: boolean;
  musicFadeOut: boolean;
  voiceoverPcm?: StereoPcmBuffer | null;
  voiceoverVolume?: number;
  voiceoverStartSec?: number;
  sampleRate?: number;
}): StereoPcmBuffer {
  const sampleRate = options.sampleRate ?? EXPORT_SAMPLE_RATE;
  const frameCount = Math.max(1, Math.round(options.segmentDurationSec * sampleRate));
  const outLeft = new Float32Array(frameCount);
  const outRight = new Float32Array(frameCount);

  const clipGain = Math.max(0, Math.min(2, options.clipVolume));
  const musicGain = Math.max(0, Math.min(2, options.musicVolume));
  const voGain = Math.max(0, Math.min(2, options.voiceoverVolume ?? 1));
  const fadeOutSec = options.musicFadeOut ? Math.min(2.0, options.totalMovieDurationSec * 0.35) : 0;
  const fadeStartSec = Math.max(0, options.totalMovieDurationSec - fadeOutSec);

  const clipLen = options.clipPcm?.left.length ?? 0;
  const musicLen = options.musicPcm?.left.length ?? 0;
  const voLen = options.voiceoverPcm?.left.length ?? 0;
  const musicMovieStartSample = Math.max(0, Math.round((options.musicMovieStartSec ?? 0) * sampleRate));
  const musicFadeInSamples = musicMovieStartSample > 0 ? Math.max(1, Math.round(0.35 * sampleRate)) : 0;
  const musicOffsetSamples = Math.max(0, Math.round(options.musicStartOffsetSec * sampleRate));
  const voStartSample = Math.max(0, Math.round((options.voiceoverStartSec ?? 0) * sampleRate));
  const voRampSamples = Math.max(1, Math.round(0.25 * sampleRate));
  const segmentStartSample = Math.max(0, Math.round(options.segmentStartSec * sampleRate));

  for (let i = 0; i < frameCount; i++) {
    let l = 0;
    let r = 0;
    const globalSample = segmentStartSample + i;

    // Check whether narrator voiceover is active at this sample (for smooth music ducking)
    let voActiveDuck = 1;
    if (options.voiceoverPcm && voGain > 0 && voLen > 0) {
      const voIdx = globalSample - voStartSample;
      if (voIdx >= 0 && voIdx < voLen) {
        l += options.voiceoverPcm.left[voIdx] * voGain;
        r += options.voiceoverPcm.right[voIdx] * voGain;
        voActiveDuck = 0.35;
      } else if (voIdx >= -voRampSamples && voIdx < 0) {
        // Smooth 0.25s duck-down before narrator begins
        const frac = (voIdx + voRampSamples) / voRampSamples;
        voActiveDuck = 1 - 0.65 * frac;
      } else if (voIdx >= voLen && voIdx < voLen + voRampSamples) {
        // Smooth 0.25s swell-up after narrator finishes
        const frac = (voIdx - voLen) / voRampSamples;
        voActiveDuck = 0.35 + 0.65 * frac;
      }
    }

    if (options.clipPcm && clipGain > 0 && i < clipLen) {
      l += options.clipPcm.left[i] * clipGain;
      r += options.clipPcm.right[i] * clipGain;
    }

    if (options.musicPcm && musicGain > 0 && musicLen > 0 && globalSample >= musicMovieStartSample) {
      const musicElapsedSamples = globalSample - musicMovieStartSample;
      const musicPos = musicOffsetSamples + musicElapsedSamples;
      let musicIdx = -1;
      if (musicPos < musicLen) {
        musicIdx = musicPos;
      } else if (options.musicLoop) {
        musicIdx = musicPos % musicLen;
      }

      if (musicIdx >= 0) {
        let env = 1;
        if (musicFadeInSamples > 0 && musicElapsedSamples < musicFadeInSamples) {
          env *= musicElapsedSamples / musicFadeInSamples;
        }
        if (fadeOutSec > 0) {
          const tSec = globalSample / sampleRate;
          if (tSec >= fadeStartSec) {
            env *= Math.max(0, 1 - (tSec - fadeStartSec) / fadeOutSec);
          }
        }
        const gain = musicGain * env * voActiveDuck;
        l += options.musicPcm.left[musicIdx] * gain;
        r += options.musicPcm.right[musicIdx] * gain;
      }
    }

    // Soft-clamp to [-0.98, 0.98] to avoid harsh digital clipping
    outLeft[i] = Math.max(-0.98, Math.min(0.98, l));
    outRight[i] = Math.max(-0.98, Math.min(0.98, r));
  }

  return {
    sampleRate,
    left: outLeft,
    right: outRight,
  };
}

/**
 * Encodes a StereoPcmBuffer into a standard 16-bit PCM WAV Blob (for starter track previews).
 */
export function encodeStereoPcmToWavBlob(pcm: StereoPcmBuffer): Blob {
  const numFrames = pcm.left.length;
  const dataSize = numFrames * EXPORT_CHANNELS * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  function writeAscii(offset: number, text: string) {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  }

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, EXPORT_CHANNELS, true);
  view.setUint32(24, pcm.sampleRate, true);
  view.setUint32(28, pcm.sampleRate * EXPORT_CHANNELS * 2, true);
  view.setUint16(32, EXPORT_CHANNELS * 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.max(-1, Math.min(1, pcm.left[i]));
    const r = Math.max(-1, Math.min(1, pcm.right[i]));
    view.setInt16(offset, Math.round(l * 32767), true);
    view.setInt16(offset + 2, Math.round(r * 32767), true);
    offset += 4;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}
