export type ExportAspectPreset = '16:9' | '4:3' | '1:1' | '9:16';

export type FrameFitMode = 'contain' | 'cover';

export type TransitionType = 'none' | 'fade-black' | 'dissolve' | 'wipe-left';

export type TransitionDurationSec = 0.6 | 1 | 1.5;

export type PlaybackSpeed = 0.5 | 1 | 1.5 | 2;

export type CardStyleId = 'super8' | 'cinema' | 'sunset' | 'neon' | 'paper';

export type TitleAnimationId = 'fade' | 'typewriter' | 'bounce' | 'slide' | 'zoom' | 'stamp';

export interface VideoTimelineItem {
  kind: 'video';
  /** Unique instance ID in the timeline (allows adding/splitting the same clip multiple times) */
  instanceId: string;
  /** ID of the source MediaItem in library.json */
  mediaItemId: string;
  /** Trim in-point in seconds (>= 0) */
  trimStart: number;
  /** Trim out-point in seconds (<= source duration) */
  trimEnd: number;
  /** Original clip audio gain from 0 to 1 */
  volume: number;
  /** Playback speed multiplier */
  speed: PlaybackSpeed;
  /** Transition leading INTO this item from the previous item */
  transition: TransitionType;
}

export interface TitleCardItem {
  kind: 'title';
  instanceId: string;
  headline: string;
  subtitle: string;
  durationSec: number;
  style: CardStyleId;
  animation?: TitleAnimationId;
  transition: TransitionType;
  backgroundArtFileName?: string | null;
}

export interface CreditsCardItem {
  kind: 'credits';
  instanceId: string;
  heading: string;
  lines: string[];
  durationSec: number;
  style: CardStyleId;
  transition: TransitionType;
  backgroundArtFileName?: string | null;
}

export type TimelineItem = VideoTimelineItem | TitleCardItem | CreditsCardItem;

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

export interface VoiceoverSettings {
  fileName: string | null;
  displayName: string;
  volume: number;
  startAtSec: number;
}

export interface MovieProject {
  id: string;
  title: string;
  creator: string;
  aspectPreset: ExportAspectPreset;
  fitMode: FrameFitMode;
  transitionDurationSec?: TransitionDurationSec;
  clips: TimelineItem[];
  music: MusicSettings;
  voiceover?: VoiceoverSettings;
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

export const SPEED_OPTIONS: PlaybackSpeed[] = [0.5, 1, 1.5, 2];

export const TRANSITION_DURATION_OPTIONS: TransitionDurationSec[] = [0.6, 1, 1.5];

export const TRANSITION_LABELS: Record<TransitionType, string> = {
  none: 'Hard Cut',
  'fade-black': 'Fade Black',
  dissolve: 'Cross-Dissolve',
  'wipe-left': 'Slide Wipe',
};

export const TITLE_ANIMATION_LABELS: Record<TitleAnimationId, string> = {
  fade: 'Fade In',
  typewriter: 'Typewriter',
  bounce: 'Pop & Bounce',
  slide: 'Action Slide',
  zoom: 'Blockbuster Zoom',
  stamp: 'Poster Stamp',
};

export function createDefaultProject(creator = 'both'): MovieProject {
  return {
    id: crypto.randomUUID(),
    title: 'My Camp Snap Movie',
    creator,
    aspectPreset: '16:9',
    fitMode: 'contain',
    transitionDurationSec: 1,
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
    voiceover: {
      fileName: null,
      displayName: 'No Voiceover',
      volume: 1.0,
      startAtSec: 0.3,
    },
    updatedAt: new Date().toISOString(),
  };
}

export function createTitleCardItem(overrides?: Partial<TitleCardItem>): TitleCardItem {
  return {
    kind: 'title',
    instanceId: crypto.randomUUID(),
    headline: 'My Camp Snap Movie',
    subtitle: 'Directed by Reagan & Luke',
    durationSec: 3.5,
    style: 'super8',
    animation: 'typewriter',
    transition: 'fade-black',
    ...overrides,
  };
}

export function createCreditsCardItem(overrides?: Partial<CreditsCardItem>): CreditsCardItem {
  return {
    kind: 'credits',
    instanceId: crypto.randomUUID(),
    heading: 'THE END',
    lines: [
      'Directed by Reagan & Luke',
      'Camera: Camp Snap CS-8',
      'Edited in Camp Snap 8 Studio',
      'Thanks for watching!',
    ],
    durationSec: 6.0,
    style: 'cinema',
    transition: 'fade-black',
    ...overrides,
  };
}

/**
 * Normalizes legacy Phase 2 saved drafts (where clips lacked kind/speed/transition).
 */
export function normalizeTimelineItem(raw: Partial<TimelineItem> & Record<string, unknown>): TimelineItem {
  if (raw.kind === 'title') {
    return {
      kind: 'title',
      instanceId: String(raw.instanceId || crypto.randomUUID()),
      headline: typeof raw.headline === 'string' ? raw.headline : 'Title Card',
      subtitle: typeof raw.subtitle === 'string' ? raw.subtitle : '',
      durationSec: typeof raw.durationSec === 'number' && raw.durationSec >= 1 ? raw.durationSec : 3.5,
      style: (raw.style as CardStyleId) || 'super8',
      animation: (raw.animation as TitleAnimationId) || 'fade',
      transition: (raw.transition as TransitionType) || 'none',
      backgroundArtFileName:
        typeof raw.backgroundArtFileName === 'string' ? raw.backgroundArtFileName : null,
    };
  }
  if (raw.kind === 'credits') {
    return {
      kind: 'credits',
      instanceId: String(raw.instanceId || crypto.randomUUID()),
      heading: typeof raw.heading === 'string' ? raw.heading : 'THE END',
      lines: Array.isArray(raw.lines) ? raw.lines.map(String) : ['Thanks for watching!'],
      durationSec: typeof raw.durationSec === 'number' && raw.durationSec >= 2 ? raw.durationSec : 6,
      style: (raw.style as CardStyleId) || 'cinema',
      transition: (raw.transition as TransitionType) || 'fade-black',
      backgroundArtFileName:
        typeof raw.backgroundArtFileName === 'string' ? raw.backgroundArtFileName : null,
    };
  }
  const speed = SPEED_OPTIONS.includes(raw.speed as PlaybackSpeed)
    ? (raw.speed as PlaybackSpeed)
    : 1;
  return {
    kind: 'video',
    instanceId: String(raw.instanceId || crypto.randomUUID()),
    mediaItemId: String(raw.mediaItemId || ''),
    trimStart: typeof raw.trimStart === 'number' ? Math.max(0, raw.trimStart) : 0,
    trimEnd: typeof raw.trimEnd === 'number' ? Math.max(0.1, raw.trimEnd) : 5,
    volume: typeof raw.volume === 'number' ? Math.max(0, Math.min(1, raw.volume)) : 1,
    speed,
    transition: (raw.transition as TransitionType) || 'none',
  };
}

export function normalizeMovieProject(raw: MovieProject): MovieProject {
  const trDur = TRANSITION_DURATION_OPTIONS.includes(raw.transitionDurationSec as TransitionDurationSec)
    ? (raw.transitionDurationSec as TransitionDurationSec)
    : 1;
  return {
    ...raw,
    transitionDurationSec: trDur,
    voiceover: raw.voiceover ?? {
      fileName: null,
      displayName: 'No Voiceover',
      volume: 1.0,
      startAtSec: 0.3,
    },
    clips: Array.isArray(raw.clips)
      ? raw.clips.map((c) => normalizeTimelineItem(c as unknown as Record<string, unknown>))
      : [],
  };
}

export function getClipTrimmedDuration(item: TimelineItem): number {
  if (item.kind === 'title' || item.kind === 'credits') {
    return Math.max(1, Number(item.durationSec.toFixed(2)));
  }
  const speed = item.speed || 1;
  const rawDur = Math.max(0.1, item.trimEnd - item.trimStart);
  return Math.max(0.1, Number((rawDur / speed).toFixed(3)));
}

export function getProjectTotalDuration(items: TimelineItem[]): number {
  return items.reduce((sum, item) => sum + getClipTrimmedDuration(item), 0);
}

/**
 * Splits a video timeline item into two consecutive items at splitTimeSec (in source-clip seconds).
 */
export function splitVideoTimelineItem(
  item: VideoTimelineItem,
  splitTimeSec: number
): [VideoTimelineItem, VideoTimelineItem] | null {
  const minPiece = 0.25;
  if (splitTimeSec <= item.trimStart + minPiece || splitTimeSec >= item.trimEnd - minPiece) {
    return null;
  }
  const splitPoint = Number(splitTimeSec.toFixed(1));
  const left: VideoTimelineItem = {
    ...item,
    trimEnd: splitPoint,
  };
  const right: VideoTimelineItem = {
    ...item,
    instanceId: crypto.randomUUID(),
    trimStart: splitPoint,
    transition: 'none',
  };
  return [left, right];
}
