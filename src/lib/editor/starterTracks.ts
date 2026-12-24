import {
  encodeStereoPcmToWavBlob,
  EXPORT_SAMPLE_RATE,
  type StereoPcmBuffer,
} from './audioMixer';

export interface StarterTrackMeta {
  id: string;
  name: string;
  vibe: string;
  durationSec: number;
  bpm: number;
}

export const STARTER_TRACKS: StarterTrackMeta[] = [
  {
    id: 'sunny-reel',
    name: 'Sunny Roadtrip',
    vibe: 'Warm acoustic pluck & soft beat',
    durationSec: 16,
    bpm: 112,
  },
  {
    id: 'super8-nostalgia',
    name: 'Super-8 Sunset',
    vibe: 'Dreamy retro Rhodes chords',
    durationSec: 16,
    bpm: 92,
  },
  {
    id: 'adventure-arcade',
    name: 'Backyard Adventure',
    vibe: 'Upbeat playful synth bounce',
    durationSec: 16,
    bpm: 124,
  },
];

const pcmCache = new Map<string, StereoPcmBuffer>();
const wavUrlCache = new Map<string, string>();

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Generates clean, warm, seamlessly looping stereo PCM backing tracks offline
 * so Reagan & Luke can immediately test background music even before adding MP3s.
 */
export function getStarterTrackPcm(trackId: string): StereoPcmBuffer {
  const cached = pcmCache.get(trackId);
  if (cached) return cached;

  const sampleRate = EXPORT_SAMPLE_RATE;
  const durationSec = 16;
  const totalSamples = durationSec * sampleRate;
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  if (trackId === 'super8-nostalgia') {
    // Warm Fmaj7 - Em7 - Dm7 - Cmaj7 progression (4 bars x 4s)
    const chords = [
      [53, 57, 60, 64],
      [52, 55, 59, 62],
      [50, 53, 57, 60],
      [48, 52, 55, 59],
    ];
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const bar = Math.floor(t / 4) % chords.length;
      const localT = t % 4;
      const env = Math.min(1, localT / 0.12) * Math.exp(-localT * 0.45);
      const chord = chords[bar];
      let l = 0;
      let r = 0;
      for (let n = 0; n < chord.length; n++) {
        const freq = midiToFreq(chord[n]);
        const detune = 1 + (n - 1.5) * 0.0018;
        const tone =
          Math.sin(2 * Math.PI * freq * t) * 0.65 +
          Math.sin(2 * Math.PI * freq * 2 * t) * 0.18 * Math.exp(-localT * 1.4);
        const stereoTone = Math.sin(2 * Math.PI * freq * detune * t) * 0.65;
        l += tone * env * 0.16;
        r += stereoTone * env * 0.16;
      }
      // Subtle gentle pulse on beats
      const beatT = t % 0.652;
      const kick = Math.sin(2 * Math.PI * (55 + 60 * Math.exp(-beatT * 28)) * beatT) * Math.exp(-beatT * 14) * 0.12;
      left[i] = l + kick;
      right[i] = r + kick;
    }
  } else if (trackId === 'adventure-arcade') {
    // Upbeat C - G - Am - F arpeggio + soft kick/hat
    const arps = [
      [60, 64, 67, 72, 67, 64, 67, 72],
      [55, 59, 62, 67, 62, 59, 62, 67],
      [57, 60, 64, 69, 64, 60, 64, 69],
      [53, 57, 60, 65, 60, 57, 60, 65],
    ];
    const bassNotes = [48, 43, 45, 41];
    const stepDur = 0.25; // 120-ish BPM eighth notes (16s / 64 steps)
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const bar = Math.floor(t / 4) % 4;
      const stepIdx = Math.floor((t % 4) / stepDur) % 8;
      const stepT = t % stepDur;
      const noteFreq = midiToFreq(arps[bar][stepIdx]);
      const bassFreq = midiToFreq(bassNotes[bar]);

      const pluckEnv = Math.min(1, stepT / 0.008) * Math.exp(-stepT * 10);
      const lead =
        (Math.sin(2 * Math.PI * noteFreq * t) * 0.7 +
          Math.sin(2 * Math.PI * noteFreq * 2 * t) * 0.25) *
        pluckEnv *
        0.22;
      const bassEnv = Math.exp(-(t % 0.5) * 6);
      const bass = Math.sin(2 * Math.PI * bassFreq * t) * bassEnv * 0.22;

      const beatT = t % 0.5;
      const kick =
        Math.sin(2 * Math.PI * (48 + 80 * Math.exp(-beatT * 30)) * beatT) *
        Math.exp(-beatT * 15) *
        0.2;

      const pan = stepIdx % 2 === 0 ? 0.6 : 0.4;
      left[i] = lead * pan + bass + kick;
      right[i] = lead * (1 - pan) + bass + kick;
    }
  } else {
    // Default: "sunny-reel" — bright acoustic-style plucked chord pattern (G - D - Em - C)
    const chords = [
      [55, 59, 62, 67],
      [50, 57, 62, 66],
      [52, 55, 59, 64],
      [48, 55, 60, 64],
    ];
    const pattern = [0, 2, 1, 3, 2, 3, 1, 2];
    const stepDur = 0.25;
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const bar = Math.floor(t / 4) % chords.length;
      const stepIdx = Math.floor((t % 4) / stepDur) % pattern.length;
      const stepT = t % stepDur;
      const chord = chords[bar];
      const freq = midiToFreq(chord[pattern[stepIdx]]);
      const rootFreq = midiToFreq(chord[0] - 12);

      const pluck =
        (Math.sin(2 * Math.PI * freq * t) +
          0.35 * Math.sin(2 * Math.PI * freq * 2 * t) * Math.exp(-stepT * 14) +
          0.12 * Math.sin(2 * Math.PI * freq * 3 * t) * Math.exp(-stepT * 22)) *
        Math.min(1, stepT / 0.006) *
        Math.exp(-stepT * 7.5) *
        0.22;

      const bassT = t % 1.0;
      const bass =
        Math.sin(2 * Math.PI * rootFreq * t) *
        Math.min(1, bassT / 0.015) *
        Math.exp(-bassT * 3.2) *
        0.22;

      const beatT = t % 0.5;
      const softKick =
        Math.sin(2 * Math.PI * (50 + 65 * Math.exp(-beatT * 28)) * beatT) *
        Math.exp(-beatT * 16) *
        0.16;

      left[i] = pluck * 0.56 + bass + softKick;
      right[i] = pluck * 0.44 + bass + softKick;
    }
  }

  const pcm: StereoPcmBuffer = { sampleRate, left, right };
  pcmCache.set(trackId, pcm);
  return pcm;
}

export function getStarterTrackPreviewUrl(trackId: string): string {
  const existing = wavUrlCache.get(trackId);
  if (existing) return existing;
  const pcm = getStarterTrackPcm(trackId);
  const blob = encodeStereoPcmToWavBlob(pcm);
  const url = URL.createObjectURL(blob);
  wavUrlCache.set(trackId, url);
  return url;
}
