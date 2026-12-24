export type ExportAspectPreset = '16:9' | '4:3' | '1:1' | '9:16';

export type FrameFitMode = 'contain' | 'cover';

export interface TimelineClip {
  /** Unique instance ID in the timeline (allows adding the same source clip multiple times) */
  instanceId: string;
  /** ID of the source MediaItem in library.json */
  mediaItemId: string;
  /** Trim in-point in seconds (>= 0) */
  trimStart: number;
  /** Trim out-point in seconds (<= source duration) */
  trimEnd: number;
  /** Original clip audio gain from 0 to 1 */
  volume: number;
}

export type MusicSourceKind = 'none' | 'starter' | 'library';

export interface MusicSettings {
  kind: MusicSourceKind;
  /** Starter track ID (when kind === 'starter') or filename inside music/ (when kind === 'library') */
  trackId: string | null;
  /** Friendly display name */
  trackName: string;
  /** Music gain from 0 to 1 */
  volume: number;
  /** Start offset inside the music track in seconds */
  startOffsetSec: number;
  /** Loop music if the movie is longer than the song */
  loop: boolean;
  /** Smooth 2-second fade-out at the end of the movie */
  fadeOut: boolean;
}

export interface MovieProject {
  id: string;
  title: string;
  creator: string;
  aspectPreset: ExportAspectPreset;
  fitMode: FrameFitMode;
  clips: TimelineClip[];
  music: MusicSettings;
  updatedAt: string;
}

export interface LibraryMusicTrack {
  fileName: string;
  displayName: string;
  fileSize: number;
  lastModified: number;
}

export interface ExportDimensions {
  width: number;
  height: number;
  label: string;
}

export const EXPORT_PRESETS: Record<ExportAspectPreset, ExportDimensions> = {
  '16:9': { width: 1280, height: 720, label: '16:9 Widescreen (720p HD)' },
  '4:3': { width: 1280, height: 960, label: '4:3 Classic Super-8' },
  '1:1': { width: 1080, height: 1080, label: '1:1 Square' },
  '9:16': { width: 720, height: 1280, label: '9:16 Vertical' },
};

export function createDefaultProject(creator = 'both'): MovieProject {
  return {
    id: crypto.randomUUID(),
    title: 'My Camp Snap Movie',
    creator,
    aspectPreset: '16:9',
    fitMode: 'contain',
    clips: [],
    music: {
      kind: 'none',
      trackId: null,
      trackName: 'No Music',
      volume: 0.45,
      startOffsetSec: 0,
      loop: true,
      fadeOut: true,
    },
    updatedAt: new Date().toISOString(),
  };
}

export function getClipTrimmedDuration(clip: TimelineClip): number {
  return Math.max(0.1, Number((clip.trimEnd - clip.trimStart).toFixed(3)));
}

export function getProjectTotalDuration(clips: TimelineClip[]): number {
  return clips.reduce((sum, clip) => sum + getClipTrimmedDuration(clip), 0);
}
