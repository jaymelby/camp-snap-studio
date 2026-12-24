import { describe, expect, it } from 'vitest';
import {
  encodeStereoPcmToWavBlob,
  EXPORT_SAMPLE_RATE,
  mixTimelineAudioSegment,
  resampleToStereo,
} from '../audioMixer';
import { getStarterTrackPcm, STARTER_TRACKS } from '../starterTracks';
import {
  deleteLibraryMusicFile,
  deleteProject,
  importMusicFileToLibrary,
  listLibraryMusic,
  loadProjects,
  upsertProject,
} from '../projectRepository';
import { createDefaultProject, getProjectTotalDuration } from '../../../types/editor';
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
      { instanceId: 'c1', mediaItemId: 'm1', trimStart: 1.0, trimEnd: 5.5, volume: 1 },
      { instanceId: 'c2', mediaItemId: 'm2', trimStart: 0.0, trimEnd: 3.0, volume: 0.5 },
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
