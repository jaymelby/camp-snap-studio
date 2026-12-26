import { describe, expect, it } from 'vitest';
import {
  encodeStereoPcmToWavBlob,
  EXPORT_SAMPLE_RATE,
  mixTimelineAudioSegment,
  resampleToStereo,
  timeScaleStereoPcm,
} from '../audioMixer';
import { getStarterTrackPcm, STARTER_TRACKS } from '../starterTracks';
import {
  deleteLibraryMusicFile,
  deleteLibraryPhotoFile,
  deleteProject,
  importMusicFileToLibrary,
  importPhotoFileToLibrary,
  listLibraryMusic,
  listLibraryPhotos,
  loadProjects,
  upsertProject,
} from '../projectRepository';
import {
  createCreditsCardItem,
  createDefaultProject,
  createOverlayItem,
  createPhotoTimelineItem,
  createTitleCardItem,
  getClipTrimmedDuration,
  getProjectTotalDuration,
  normalizeMovieProject,
  splitVideoTimelineItem,
  type VideoTimelineItem,
} from '../../../types/editor';
import {
  formatCamcorderDate,
  getActiveOverlaysAtTime,
  VIDEO_FILTERS,
} from '../effectsRenderer';
import {
  easeInOutCubic,
  easeOutBack,
  sliceWrappedLinesForTypewriter,
} from '../cardRenderer';
import {
  computeAdaptiveFrameCount,
  computeFilmstripTimestamps,
  planFilmstripTimestamps,
} from '../../fs/videoMetadata';
import {
  appendClipFrameHistory,
  clearClipFrameHistory,
  getClipFrameHistory,
} from '../../fs/frameHistoryStore';
import { classifyAudioTrack } from '../../../components/MediaCatalogModal';
import { MockDirectoryHandle } from '../../fs/__tests__/mockFs';

describe('audioMixer PCM resampling, looping, and fade-out', () => {
  it('resamples mono 24kHz audio to stereo 48kHz cleanly', () => {
    const mono = new Float32Array(24_000).fill(0.5);
    const resampled = resampleToStereo([mono], 24_000, EXPORT_SAMPLE_RATE);

    expect(resampled.sampleRate).toBe(48_000);
    expect(resampled.left.length).toBe(48_000);
    expect(resampled.right.length).toBe(48_000);
    expect(resampled.left[1000]).toBeCloseTo(0.5, 4);
    expect(resampled.right[1000]).toBeCloseTo(0.5, 4);
  });

  it('mixes clip audio + looping background music with soft clipping protection and smooth fade-out', () => {
    const sampleRate = 1000; // small rate for fast deterministic assertions
    const clipPcm = {
      sampleRate,
      left: new Float32Array(4000).fill(0.4),
      right: new Float32Array(4000).fill(0.4),
    };
    const shortMusicPcm = {
      sampleRate,
      left: new Float32Array(1000).fill(0.6),
      right: new Float32Array(1000).fill(0.6),
    };

    const mixed = mixTimelineAudioSegment({
      segmentStartSec: 0,
      segmentDurationSec: 4,
      totalMovieDurationSec: 4,
      clipPcm,
      clipVolume: 1.0,
      musicPcm: shortMusicPcm,
      musicVolume: 0.5,
      musicStartOffsetSec: 0,
      musicLoop: true,
      musicFadeOut: true,
      sampleRate,
    });

    // At t = 0.5s (before fade-out): clip (0.4) + music (0.6 * 0.5 = 0.3) = 0.7
    expect(mixed.left[500]).toBeCloseTo(0.7, 3);
    // At t = 1.5s (music looped past its 1.0s length): still 0.7
    expect(mixed.left[1500]).toBeCloseTo(0.7, 3);
    // At final sample (fade-out completed): music contribution approaches 0, leaving clip (0.4)
    expect(mixed.left[3999]).toBeCloseTo(0.4, 2);
  });

  it('clamps overly loud combined signals to [-0.98, 0.98]', () => {
    const sampleRate = 1000;
    const loud = {
      sampleRate,
      left: new Float32Array(500).fill(0.9),
      right: new Float32Array(500).fill(-0.9),
    };
    const mixed = mixTimelineAudioSegment({
      segmentStartSec: 0,
      segmentDurationSec: 0.5,
      totalMovieDurationSec: 5,
      clipPcm: loud,
      clipVolume: 1.0,
      musicPcm: loud,
      musicVolume: 1.0,
      musicStartOffsetSec: 0,
      musicLoop: false,
      musicFadeOut: false,
      sampleRate,
    });

    expect(mixed.left[100]).toBeCloseTo(0.98, 4);
    expect(mixed.right[100]).toBeCloseTo(-0.98, 4);
  });
});

describe('starterTracks WAV synthesis', () => {
  it('generates valid RIFF WAVE headers and non-silent audio for all built-in starter tracks', async () => {
    for (const meta of STARTER_TRACKS) {
      const pcm = getStarterTrackPcm(meta.id);
      expect(pcm.sampleRate).toBe(EXPORT_SAMPLE_RATE);
      expect(pcm.left.length).toBe(EXPORT_SAMPLE_RATE * meta.durationSec);

      // Verify audio is not silent
      let peak = 0;
      for (let i = 0; i < 48_000; i += 10) {
        peak = Math.max(peak, Math.abs(pcm.left[i]));
      }
      expect(peak).toBeGreaterThan(0.05);

      // Verify WAV header encoding on a 1-second slice
      const wavBlob = encodeStereoPcmToWavBlob({
        sampleRate: EXPORT_SAMPLE_RATE,
        left: pcm.left.subarray(0, 1024),
        right: pcm.right.subarray(0, 1024),
      });
      const header = new TextDecoder().decode(await wavBlob.slice(0, 12).arrayBuffer());
      expect(header.startsWith('RIFF')).toBe(true);
      expect(header.slice(8, 12)).toBe('WAVE');
    }
  });
});

describe('projectRepository drafts & music library storage', () => {
  it('persists, updates, and deletes MovieProject drafts in .campsnap/projects.json', async () => {
    const mockRoot = new MockDirectoryHandle('CampSnapLibrary');
    const root = mockRoot as unknown as FileSystemDirectoryHandle;

    const project = createDefaultProject('reagan');
    project.title = 'Snow Day Movie';
    project.clips = [
      { kind: 'video', instanceId: 'c1', mediaItemId: 'm1', trimStart: 1.0, trimEnd: 5.5, volume: 1, speed: 1, transition: 'none' },
      { kind: 'video', instanceId: 'c2', mediaItemId: 'm2', trimStart: 0.0, trimEnd: 3.0, volume: 0.5, speed: 1, transition: 'fade-black' },
    ];
    expect(getProjectTotalDuration(project.clips)).toBeCloseTo(7.5, 3);

    await upsertProject(root, project);
    let loaded = await loadProjects(root);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].title).toBe('Snow Day Movie');

    // Update existing draft in place
    await upsertProject(root, { ...project, title: 'Snow Day Movie v2' });
    loaded = await loadProjects(root);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].title).toBe('Snow Day Movie v2');

    // Delete draft
    await deleteProject(root, project.id);
    loaded = await loadProjects(root);
    expect(loaded).toHaveLength(0);
  });

  it('imports music files into music/, resolves name collisions, lists, and deletes cleanly', async () => {
    const mockRoot = new MockDirectoryHandle('CampSnapLibrary');
    const root = mockRoot as unknown as FileSystemDirectoryHandle;

    const song1 = new File([new Uint8Array([1, 2, 3, 4])], 'Theme Song.mp3', { type: 'audio/mpeg' });
    const song2 = new File([new Uint8Array([5, 6, 7, 8])], 'Theme Song.mp3', { type: 'audio/mpeg' });

    const saved1 = await importMusicFileToLibrary(root, song1);
    const saved2 = await importMusicFileToLibrary(root, song2);

    expect(saved1.fileName).toBe('Theme_Song.mp3');
    expect(saved2.fileName).toBe('Theme_Song_1.mp3');

    let tracks = await listLibraryMusic(root);
    expect(tracks).toHaveLength(2);

    await deleteLibraryMusicFile(root, saved1.fileName);
    tracks = await listLibraryMusic(root);
    expect(tracks).toHaveLength(1);
    expect(tracks[0].fileName).toBe('Theme_Song_1.mp3');
  });
});

describe('Phase 3: Clip split, speed scaling, title/credits cards, and legacy draft migration', () => {
  it('splits a video clip into two contiguous halves and rejects splits too close to edges', () => {
    const clip: VideoTimelineItem = {
      kind: 'video',
      instanceId: 'orig-1',
      mediaItemId: 'media-1',
      trimStart: 2.0,
      trimEnd: 10.0,
      volume: 0.8,
      speed: 1,
      transition: 'fade-black',
    };

    // Too close to edge -> null
    expect(splitVideoTimelineItem(clip, 2.1)).toBeNull();
    expect(splitVideoTimelineItem(clip, 9.9)).toBeNull();

    // Valid split at 6.0s
    const split = splitVideoTimelineItem(clip, 6.0);
    expect(split).not.toBeNull();
    const [left, right] = split!;
    expect(left.trimStart).toBe(2.0);
    expect(left.trimEnd).toBe(6.0);
    expect(left.transition).toBe('fade-black');
    expect(right.trimStart).toBe(6.0);
    expect(right.trimEnd).toBe(10.0);
    expect(right.transition).toBe('none');
    expect(right.instanceId).not.toBe(left.instanceId);
  });

  it('scales video output duration and stereo PCM length accurately for 0.5x slow-mo and 2x fast-forward', () => {
    const slowClip: VideoTimelineItem = {
      kind: 'video',
      instanceId: 'slow',
      mediaItemId: 'm1',
      trimStart: 0,
      trimEnd: 4,
      volume: 1,
      speed: 0.5,
      transition: 'none',
    };
    const fastClip: VideoTimelineItem = {
      kind: 'video',
      instanceId: 'fast',
      mediaItemId: 'm1',
      trimStart: 0,
      trimEnd: 4,
      volume: 1,
      speed: 2,
      transition: 'none',
    };
    const title = createTitleCardItem({ durationSec: 3.5 });
    const credits = createCreditsCardItem({ durationSec: 6.0 });

    expect(getClipTrimmedDuration(slowClip)).toBe(8);
    expect(getClipTrimmedDuration(fastClip)).toBe(2);
    expect(getProjectTotalDuration([title, slowClip, fastClip, credits])).toBeCloseTo(19.5, 2);

    const pcm = {
      sampleRate: 1000,
      left: new Float32Array(2000).fill(0.25),
      right: new Float32Array(2000).fill(-0.25),
    };
    expect(timeScaleStereoPcm(pcm, 2).left.length).toBe(1000);
    expect(timeScaleStereoPcm(pcm, 0.5).left.length).toBe(4000);
  });

  it('normalizes legacy Phase 2 saved drafts cleanly without losing clip data', () => {
    const legacyDraft = {
      ...createDefaultProject('luke'),
      clips: [
        { instanceId: 'old-1', mediaItemId: 'm1', trimStart: 0.5, trimEnd: 4.5, volume: 0.9 },
      ],
    } as unknown as ReturnType<typeof createDefaultProject>;

    const normalized = normalizeMovieProject(legacyDraft);
    expect(normalized.clips).toHaveLength(1);
    const first = normalized.clips[0];
    expect(first.kind).toBe('video');
    if (first.kind === 'video') {
      expect(first.speed).toBe(1);
      expect(first.transition).toBe('none');
      expect(first.trimStart).toBe(0.5);
      expect(first.trimEnd).toBe(4.5);
    }
  });
});

describe('Phase 5: Adaptive filmstrip sampling (4-20), Re-Roll non-overlap, Typewriter, and easing', () => {
  it('scales frame count by duration (~1 per 3s, floor 4, cap 20)', () => {
    expect(computeAdaptiveFrameCount(0.1)).toBe(1);
    expect(computeAdaptiveFrameCount(6)).toBe(4);
    expect(computeAdaptiveFrameCount(18)).toBe(6);
    expect(computeAdaptiveFrameCount(35)).toBe(12);
    expect(computeAdaptiveFrameCount(90)).toBe(20);
    expect(computeAdaptiveFrameCount(300)).toBe(20);
  });

  it('computes evenly spaced timestamps on Roll 1 and strictly non-overlapping timestamps on Re-Roll', () => {
    const roll1 = planFilmstripTimestamps(36); // 12 frames
    expect(roll1.exhaustedHistory).toBe(false);
    expect(roll1.timestamps).toHaveLength(12);

    // Re-Roll #2 must avoid every timestamp from Roll #1 by a substantial gap
    const roll2 = planFilmstripTimestamps(36, undefined, roll1.timestamps);
    expect(roll2.exhaustedHistory).toBe(false);
    expect(roll2.timestamps).toHaveLength(12);

    for (const t2 of roll2.timestamps) {
      for (const t1 of roll1.timestamps) {
        expect(Math.abs(t2 - t1)).toBeGreaterThanOrEqual(0.8);
      }
    }

    // Very short clip returns single safe frame at 0
    expect(computeFilmstripTimestamps(0.1, 4)).toEqual([0]);
  });

  it('persists and resets per-clip captured-frame history in .campsnap/frame-history.json', async () => {
    const mockRoot = new MockDirectoryHandle('CampSnapLibrary');
    const root = mockRoot as unknown as FileSystemDirectoryHandle;

    const r1 = await appendClipFrameHistory(root, 'clip-42', [2.1, 5.4, 8.7]);
    expect(r1.rolls).toBe(1);
    expect(r1.timestamps).toEqual([2.1, 5.4, 8.7]);

    const r2 = await appendClipFrameHistory(root, 'clip-42', [3.7, 7.0]);
    expect(r2.rolls).toBe(2);
    expect(r2.timestamps).toEqual([2.1, 3.7, 5.4, 7.0, 8.7]);

    await clearClipFrameHistory(root, 'clip-42');
    const cleared = await getClipFrameHistory(root, 'clip-42');
    expect(cleared.rolls).toBe(0);
    expect(cleared.timestamps).toEqual([]);
  });

  it('slices wrapped headline lines accurately for Typewriter title animation', () => {
    const lines = ['SUMMER', 'ADVENTURE'];
    expect(sliceWrappedLinesForTypewriter(lines, 0)).toEqual({
      lines: ['', ''],
      cursorLineIdx: 0,
    });
    expect(sliceWrappedLinesForTypewriter(lines, 4)).toEqual({
      lines: ['SUMM', ''],
      cursorLineIdx: 0,
    });
    expect(sliceWrappedLinesForTypewriter(lines, 9)).toEqual({
      lines: ['SUMMER', 'ADV'],
      cursorLineIdx: 1,
    });
    expect(sliceWrappedLinesForTypewriter(lines, 99)).toEqual({
      lines: ['SUMMER', 'ADVENTURE'],
      cursorLineIdx: 1,
    });
  });

  it('computes smooth easeInOutCubic endpoints and overshoot on easeOutBack', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 4);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeOutBack(0.65)).toBeGreaterThan(1.0); // spring bounce overshoot
    expect(easeOutBack(1)).toBeCloseTo(1.0, 4);
  });
});

describe('Phase 6: Photo slides, offline video filters, timed overlays, and photos/ storage', () => {
  it('imports photos into photos/, handles filename collisions, lists, and deletes cleanly', async () => {
    const mockRoot = new MockDirectoryHandle('CampSnapLibrary');
    const root = mockRoot as unknown as FileSystemDirectoryHandle;

    const pic1 = new File([new Uint8Array([137, 80, 78, 71])], 'Backyard Fort.png', {
      type: 'image/png',
    });
    const pic2 = new File([new Uint8Array([137, 80, 78, 71])], 'Backyard Fort.png', {
      type: 'image/png',
    });

    const saved1 = await importPhotoFileToLibrary(root, pic1);
    const saved2 = await importPhotoFileToLibrary(root, pic2);

    expect(saved1.fileName).toBe('Backyard_Fort.png');
    expect(saved2.fileName).toBe('Backyard_Fort_1.png');

    let photos = await listLibraryPhotos(root);
    expect(photos).toHaveLength(2);

    await deleteLibraryPhotoFile(root, saved1.fileName);
    photos = await listLibraryPhotos(root);
    expect(photos).toHaveLength(1);
    expect(photos[0].fileName).toBe('Backyard_Fort_1.png');
  });

  it('creates PhotoTimelineItems and includes them in project duration & draft normalization', () => {
    const photo = createPhotoTimelineItem('Backyard_Fort.png', 'Backyard Fort', {
      durationSec: 4.5,
      motion: 'zoom-in',
      filter: 'super8',
    });
    const video: VideoTimelineItem = {
      kind: 'video',
      instanceId: 'v1',
      mediaItemId: 'm1',
      trimStart: 0,
      trimEnd: 5,
      volume: 1,
      speed: 1,
      transition: 'none',
    };

    expect(getClipTrimmedDuration(photo)).toBe(4.5);
    expect(getProjectTotalDuration([video, photo])).toBeCloseTo(9.5, 2);

    const draft = {
      ...createDefaultProject('both'),
      clips: [video, photo],
    };
    const normalized = normalizeMovieProject(draft);
    expect(normalized.clips).toHaveLength(2);
    expect(normalized.clips[0].kind).toBe('video');
    if (normalized.clips[0].kind === 'video') {
      expect(normalized.clips[0].filter).toBe('none');
      expect(normalized.clips[0].overlays).toEqual([]);
    }
    expect(normalized.clips[1].kind).toBe('photo');
    if (normalized.clips[1].kind === 'photo') {
      expect(normalized.clips[1].photoFileName).toBe('Backyard_Fort.png');
      expect(normalized.clips[1].motion).toBe('zoom-in');
      expect(normalized.clips[1].filter).toBe('super8');
    }
  });

  it('filters active timed overlays accurately and formats retro camcorder dates', () => {
    const ov1 = createOverlayItem('burst', 6.0, { startSec: 1.0, endSec: 2.5, text: 'BOOM!' });
    const ov2 = createOverlayItem('sticker', 6.0, { startSec: 2.0, endSec: 4.0, text: '🚀' });

    expect(getActiveOverlaysAtTime([ov1, ov2], 0.5)).toHaveLength(0);
    expect(getActiveOverlaysAtTime([ov1, ov2], 1.5).map((o) => o.text)).toEqual(['BOOM!']);
    expect(getActiveOverlaysAtTime([ov1, ov2], 2.2).map((o) => o.text)).toEqual(['BOOM!', '🚀']);
    expect(getActiveOverlaysAtTime([ov1, ov2], 3.5).map((o) => o.text)).toEqual(['🚀']);
    expect(getActiveOverlaysAtTime([ov1, ov2], 5.0)).toHaveLength(0);

    expect(formatCamcorderDate('2026-07-04T15:30:00Z')).toMatch(/^JUL 04 2026$/);
    expect(VIDEO_FILTERS.super8.vignette).toBe(true);
    expect(VIDEO_FILTERS.datestamp.dateStamp).toBe(true);
  });

  it('classifies voiceover vs music files cleanly for the Audio Catalog filter', () => {
    expect(classifyAudioTrack('VO_Orus_Backyard.wav')).toBe('voiceover');
    expect(classifyAudioTrack('vo-intro.wav')).toBe('voiceover');
    expect(classifyAudioTrack('AI_Soundtrack.mp3')).toBe('music');
    expect(classifyAudioTrack('Sunny_Theme.mp3')).toBe('music');
  });

  it('delays background music cleanly until musicMovieStartSec with smooth fade-in', () => {
    const sampleRate = 1000;
    const musicPcm = {
      sampleRate,
      left: new Float32Array(5000).fill(0.8),
      right: new Float32Array(5000).fill(0.8),
    };
    const mixed = mixTimelineAudioSegment({
      segmentStartSec: 0,
      segmentDurationSec: 5,
      totalMovieDurationSec: 5,
      clipPcm: null,
      clipVolume: 0,
      musicPcm,
      musicVolume: 0.5,
      musicMovieStartSec: 2.0,
      musicStartOffsetSec: 0,
      musicLoop: false,
      musicFadeOut: false,
      sampleRate,
    });

    // Completely silent before 2.0s
    expect(mixed.left[500]).toBe(0);
    expect(mixed.left[1999]).toBe(0);
    // Mid-ramp fade-in around 2.15s
    expect(mixed.left[2150]).toBeGreaterThan(0.05);
    expect(mixed.left[2150]).toBeLessThan(0.38);
    // Full volume (0.8 * 0.5 = 0.4) after 0.35s fade-in completes
    expect(mixed.left[2500]).toBeCloseTo(0.4, 3);
  });
});
