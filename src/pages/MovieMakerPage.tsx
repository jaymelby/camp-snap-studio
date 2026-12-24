import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clapperboard,
  Download,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Save,
  Scissors,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LibraryManifest, MediaItem } from '../types/library';
import {
  createDefaultProject,
  EXPORT_PRESETS,
  getClipTrimmedDuration,
  getProjectTotalDuration,
  type ExportAspectPreset,
  type FrameFitMode,
  type LibraryMusicTrack,
  type MovieProject,
  type TimelineClip,
} from '../types/editor';
import { formatDuration } from '../lib/format';
import { getMediaFile } from '../lib/fs/libraryRepository';
import {
  deleteLibraryMusicFile,
  getLibraryMusicFile,
  importMusicFileToLibrary,
  listLibraryMusic,
  loadProjects,
  upsertProject,
} from '../lib/editor/projectRepository';
import { getStarterTrackPreviewUrl } from '../lib/editor/starterTracks';
import {
  exportMovieProject,
  type MovieExportProgress,
} from '../lib/editor/movieExporter';
import { ClipPickerPanel } from '../components/editor/ClipPickerPanel';
import { MusicPanel } from '../components/editor/MusicPanel';
import { TimelineStrip } from '../components/editor/TimelineStrip';

interface MovieMakerPageProps {
  libraryRoot: FileSystemDirectoryHandle;
  manifest: LibraryManifest;
  initialClip?: MediaItem | null;
  onManifestUpdated: (next: LibraryManifest) => void;
  onOpenExportedReel: (reelItem: MediaItem) => void;
  onBack: () => void;
}

export function MovieMakerPage({
  libraryRoot,
  manifest,
  initialClip,
  onManifestUpdated,
  onOpenExportedReel,
  onBack,
}: MovieMakerPageProps) {
  const [project, setProject] = useState<MovieProject>(() => {
    const base = createDefaultProject(initialClip?.creator ?? 'both');
    if (initialClip) {
      const dur = Math.max(0.5, initialClip.durationSec || 5);
      base.title = `${initialClip.title} Edit`;
      if (
        initialClip.aspectRatio === '16:9' ||
        initialClip.aspectRatio === '4:3' ||
        initialClip.aspectRatio === '1:1' ||
        initialClip.aspectRatio === '9:16'
      ) {
        base.aspectPreset = initialClip.aspectRatio;
      }
      base.clips = [
        {
          instanceId: crypto.randomUUID(),
          mediaItemId: initialClip.id,
          trimStart: 0,
          trimEnd: dur,
          volume: 1,
        },
      ];
    }
    return base;
  });

  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(
    () => project.clips[0]?.instanceId ?? null
  );
  const [savedDrafts, setSavedDrafts] = useState<MovieProject[]>([]);
  const [draftSavedFlash, setDraftSavedFlash] = useState(false);
  const [showDraftMenu, setShowDraftMenu] = useState(false);
  const [libraryTracks, setLibraryTracks] = useState<LibraryMusicTrack[]>([]);

  // Preview state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const bgAudioRef = useRef<HTMLAudioElement | null>(null);
  const clipUrlCacheRef = useRef<Map<string, string>>(new Map());
  const musicObjectUrlRef = useRef<string | null>(null);

  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'trim' | 'movie'>('trim');
  const [isPlaying, setIsPlaying] = useState(false);
  const [moviePlayIndex, setMoviePlayIndex] = useState<number>(0);
  const [currentClipTime, setCurrentClipTime] = useState<number>(0);

  // Export state
  const exportAbortRef = useRef<AbortController | null>(null);
  const [exportProgress, setExportProgress] = useState<MovieExportProgress | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportedReel, setExportedReel] = useState<MediaItem | null>(null);

  const mediaMap = useMemo(
    () => new Map(manifest.items.map((item) => [item.id, item])),
    [manifest.items]
  );

  const timelineUsageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of project.clips) {
      counts.set(c.mediaItemId, (counts.get(c.mediaItemId) ?? 0) + 1);
    }
    return counts;
  }, [project.clips]);

  const totalDurationSec = useMemo(
    () => getProjectTotalDuration(project.clips),
    [project.clips]
  );

  const selectedClipIndex = useMemo(
    () => project.clips.findIndex((c) => c.instanceId === selectedInstanceId),
    [project.clips, selectedInstanceId]
  );

  const selectedClip = selectedClipIndex >= 0 ? project.clips[selectedClipIndex] : null;
  const activeClipForPreview =
    previewMode === 'movie'
      ? (project.clips[moviePlayIndex] ?? null)
      : selectedClip;
  const activeMediaItem = activeClipForPreview
    ? mediaMap.get(activeClipForPreview.mediaItemId) ?? null
    : null;

  // Load saved drafts & local music tracks on mount
  useEffect(() => {
    let cancelled = false;
    Promise.all([loadProjects(libraryRoot), listLibraryMusic(libraryRoot)]).then(
      ([drafts, tracks]) => {
        if (cancelled) return;
        setSavedDrafts(drafts);
        setLibraryTracks(tracks);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [libraryRoot]);

  // Cleanup cached ObjectURLs on unmount
  useEffect(() => {
    const cache = clipUrlCacheRef.current;
    return () => {
      for (const url of cache.values()) {
        URL.revokeObjectURL(url);
      }
      cache.clear();
      if (musicObjectUrlRef.current) {
        URL.revokeObjectURL(musicObjectUrlRef.current);
      }
      if (bgAudioRef.current) {
        bgAudioRef.current.pause();
      }
    };
  }, []);

  const getClipObjectUrl = useCallback(
    async (item: MediaItem): Promise<string | null> => {
      const cached = clipUrlCacheRef.current.get(item.id);
      if (cached) return cached;
      const file = await getMediaFile(libraryRoot, item);
      if (!file) return null;
      const url = URL.createObjectURL(file);
      clipUrlCacheRef.current.set(item.id, url);
      return url;
    },
    [libraryRoot]
  );

  // Sync preview video URL whenever activeClipForPreview changes
  useEffect(() => {
    let cancelled = false;
    if (!activeMediaItem) {
      setPreviewVideoUrl(null);
      return;
    }
    getClipObjectUrl(activeMediaItem).then((url) => {
      if (!cancelled) setPreviewVideoUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [activeMediaItem?.id, getClipObjectUrl]);

  // Sync background music audio element
  const stopBgMusic = useCallback(() => {
    if (bgAudioRef.current) {
      bgAudioRef.current.pause();
    }
  }, []);

  const startBgMusicAtMovieTime = useCallback(
    async (movieTimeSec: number) => {
      if (project.music.kind === 'none' || !project.music.trackId) {
        stopBgMusic();
        return;
      }

      let srcUrl: string | null = null;
      if (project.music.kind === 'starter') {
        srcUrl = getStarterTrackPreviewUrl(project.music.trackId);
      } else {
        const file = await getLibraryMusicFile(libraryRoot, project.music.trackId);
        if (!file) return;
        if (musicObjectUrlRef.current) URL.revokeObjectURL(musicObjectUrlRef.current);
        srcUrl = URL.createObjectURL(file);
        musicObjectUrlRef.current = srcUrl;
      }

      if (!bgAudioRef.current) {
        bgAudioRef.current = new Audio();
      }
      const audio = bgAudioRef.current;
      if (audio.src !== srcUrl) {
        audio.src = srcUrl;
      }
      audio.loop = project.music.loop;
      audio.volume = Math.max(0, Math.min(1, project.music.volume));

      const seekPos = project.music.startOffsetSec + movieTimeSec;
      const tryPlay = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          audio.currentTime = project.music.loop
            ? seekPos % audio.duration
            : Math.min(audio.duration - 0.05, seekPos);
        } else {
          audio.currentTime = seekPos;
        }
        audio.play().catch(() => {});
      };

      if (audio.readyState >= 1) {
        tryPlay();
      } else {
        audio.onloadedmetadata = tryPlay;
      }
    },
    [libraryRoot, project.music, stopBgMusic]
  );

  // When video loads metadata in preview, jump to trimStart & auto-play if playing movie
  function handleVideoLoadedMetadata() {
    const video = videoRef.current;
    if (!video || !activeClipForPreview) return;

    // If clip duration was previously 0/unknown, backfill trimEnd accurately
    if (
      activeMediaItem &&
      Number.isFinite(video.duration) &&
      video.duration > 0 &&
      activeClipForPreview.trimEnd > video.duration + 0.1
    ) {
      updateTimelineClip(activeClipForPreview.instanceId, {
        trimEnd: Number(video.duration.toFixed(1)),
      });
    }

    video.volume = Math.max(0, Math.min(1, activeClipForPreview.volume));
    video.currentTime = activeClipForPreview.trimStart;
    setCurrentClipTime(activeClipForPreview.trimStart);

    if (isPlaying) {
      video.play().catch(() => setIsPlaying(false));
    }
  }

  function handleVideoTimeUpdate() {
    const video = videoRef.current;
    if (!video || !activeClipForPreview) return;
    setCurrentClipTime(video.currentTime);

    if (video.currentTime >= activeClipForPreview.trimEnd - 0.04) {
      if (previewMode === 'movie') {
        const nextIdx = moviePlayIndex + 1;
        if (nextIdx < project.clips.length) {
          setMoviePlayIndex(nextIdx);
        } else {
          video.pause();
          stopBgMusic();
          setIsPlaying(false);
          setMoviePlayIndex(0);
          setPreviewMode('trim');
        }
      } else if (isPlaying) {
        video.pause();
        setIsPlaying(false);
        video.currentTime = activeClipForPreview.trimStart;
      }
    }
  }

  function stopPlayback() {
    if (videoRef.current) videoRef.current.pause();
    stopBgMusic();
    setIsPlaying(false);
    setPreviewMode('trim');
  }

  async function handlePlayFullMovie() {
    if (project.clips.length === 0) return;
    if (isPlaying && previewMode === 'movie') {
      stopPlayback();
      return;
    }

    setPreviewMode('movie');
    setMoviePlayIndex(0);
    setSelectedInstanceId(project.clips[0].instanceId);
    setIsPlaying(true);

    const video = videoRef.current;
    const firstClip = project.clips[0];
    if (video && activeClipForPreview?.instanceId === firstClip.instanceId) {
      video.volume = firstClip.volume;
      video.currentTime = firstClip.trimStart;
      video.play().catch(() => setIsPlaying(false));
    }
    await startBgMusicAtMovieTime(0);
  }

  function handlePlaySelectedClip() {
    if (!selectedClip || !videoRef.current) return;
    stopBgMusic();
    setPreviewMode('trim');
    if (isPlaying && previewMode === 'trim') {
      videoRef.current.pause();
      setIsPlaying(false);
      return;
    }
    videoRef.current.volume = selectedClip.volume;
    if (
      videoRef.current.currentTime < selectedClip.trimStart ||
      videoRef.current.currentTime >= selectedClip.trimEnd - 0.05
    ) {
      videoRef.current.currentTime = selectedClip.trimStart;
    }
    setIsPlaying(true);
    videoRef.current.play().catch(() => setIsPlaying(false));
  }

  // Timeline Mutations
  function handleAddClip(item: MediaItem) {
    stopPlayback();
    const duration = Math.max(0.5, Number((item.durationSec || 5).toFixed(1)));
    const newClip: TimelineClip = {
      instanceId: crypto.randomUUID(),
      mediaItemId: item.id,
      trimStart: 0,
      trimEnd: duration,
      volume: 1,
    };
    setProject((prev) => ({
      ...prev,
      clips: [...prev.clips, newClip],
    }));
    setSelectedInstanceId(newClip.instanceId);
  }

  function updateTimelineClip(instanceId: string, patch: Partial<TimelineClip>) {
    setProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.instanceId === instanceId ? { ...c, ...patch } : c)),
    }));
  }

  function handleMoveClip(index: number, direction: -1 | 1) {
    stopPlayback();
    const target = index + direction;
    setProject((prev) => {
      if (target < 0 || target >= prev.clips.length) return prev;
      const next = [...prev.clips];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return { ...prev, clips: next };
    });
  }

  function handleDuplicateClip(index: number) {
    stopPlayback();
    setProject((prev) => {
      const orig = prev.clips[index];
      if (!orig) return prev;
      const copy: TimelineClip = { ...orig, instanceId: crypto.randomUUID() };
      const next = [...prev.clips];
      next.splice(index + 1, 0, copy);
      return { ...prev, clips: next };
    });
  }

  function handleRemoveClip(instanceId: string) {
    stopPlayback();
    setProject((prev) => {
      const nextClips = prev.clips.filter((c) => c.instanceId !== instanceId);
      if (selectedInstanceId === instanceId) {
        setSelectedInstanceId(nextClips[0]?.instanceId ?? null);
      }
      return { ...prev, clips: nextClips };
    });
  }

  async function handleSaveDraft() {
    const nextDrafts = await upsertProject(libraryRoot, project);
    setSavedDrafts(nextDrafts);
    setDraftSavedFlash(true);
    window.setTimeout(() => setDraftSavedFlash(false), 1400);
  }

  function handleLoadDraft(draft: MovieProject) {
    stopPlayback();
    // Filter out any clips whose source video was permanently deleted
    const validClips = draft.clips.filter((c) => mediaMap.has(c.mediaItemId));
    setProject({ ...draft, clips: validClips });
    setSelectedInstanceId(validClips[0]?.instanceId ?? null);
    setShowDraftMenu(false);
  }

  async function handleImportMusicFile(file: File) {
    const added = await importMusicFileToLibrary(libraryRoot, file);
    const updatedList = await listLibraryMusic(libraryRoot);
    setLibraryTracks(updatedList);
    setProject((prev) => ({
      ...prev,
      music: {
        ...prev.music,
        kind: 'library',
        trackId: added.fileName,
        trackName: added.displayName,
        startOffsetSec: 0,
      },
    }));
  }

  async function handleDeleteLibraryTrack(fileName: string) {
    await deleteLibraryMusicFile(libraryRoot, fileName);
    const updatedList = await listLibraryMusic(libraryRoot);
    setLibraryTracks(updatedList);
    if (project.music.kind === 'library' && project.music.trackId === fileName) {
      setProject((prev) => ({
        ...prev,
        music: { ...prev.music, kind: 'none', trackId: null, trackName: 'No Music' },
      }));
    }
  }

  async function handleExportMovie() {
    if (project.clips.length === 0) return;
    stopPlayback();
    setExportError(null);
    setExportedReel(null);

    const abortController = new AbortController();
    exportAbortRef.current = abortController;
    setExportProgress({
      phase: 'preparing',
      percent: 2,
      statusText: 'Starting hardware MP4 export...',
    });

    try {
      // Auto-save draft before exporting
      const drafts = await upsertProject(libraryRoot, project);
      setSavedDrafts(drafts);

      const result = await exportMovieProject({
        libraryRoot,
        manifest,
        project,
        signal: abortController.signal,
        onProgress: (p) => setExportProgress(p),
      });

      onManifestUpdated(result.manifest);
      setExportedReel(result.reelItem);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setExportProgress(null);
        return;
      }
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      exportAbortRef.current = null;
    }
  }

  const selectedSourceDuration = Math.max(
    selectedClip?.trimEnd ?? 1,
    activeMediaItem?.durationSec || 0,
    videoRef.current?.duration && Number.isFinite(videoRef.current.duration)
      ? videoRef.current.duration
      : 0,
    1
  );

  const aspectBoxClass =
    project.aspectPreset === '4:3'
      ? 'aspect-[4/3]'
      : project.aspectPreset === '1:1'
        ? 'aspect-square'
        : project.aspectPreset === '9:16'
          ? 'aspect-[9/16]'
          : 'aspect-video';

  return (
    <div className="flex min-h-screen flex-col bg-stone-950 text-stone-100">
      {/* Top Editor Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800 bg-stone-900/95 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              stopPlayback();
              onBack();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-800 px-3 py-2 text-xs font-bold text-stone-200 hover:bg-stone-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Library
          </button>

          <div className="flex items-center gap-2">
            <Clapperboard className="h-5 w-5 text-amber-400" />
            <input
              type="text"
              value={project.title}
              onChange={(e) => setProject((prev) => ({ ...prev, title: e.target.value }))}
              aria-label="Movie title"
              className="w-44 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm font-extrabold text-white focus:border-amber-400 focus:outline-none sm:w-56"
            />
          </div>

          {/* Creator Selector */}
          <select
            value={project.creator}
            onChange={(e) => setProject((prev) => ({ ...prev, creator: e.target.value }))}
            aria-label="Movie creator"
            className="rounded-xl border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs font-bold text-stone-200 focus:border-amber-400 focus:outline-none"
          >
            {manifest.creators.map((c) => (
              <option key={c.id} value={c.id}>
                {c.emoji} {c.name}
              </option>
            ))}
          </select>

          {/* Aspect Ratio Preset */}
          <select
            value={project.aspectPreset}
            onChange={(e) =>
              setProject((prev) => ({ ...prev, aspectPreset: e.target.value as ExportAspectPreset }))
            }
            aria-label="Export aspect ratio"
            className="rounded-xl border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs font-bold text-stone-200 focus:border-amber-400 focus:outline-none"
          >
            {(Object.keys(EXPORT_PRESETS) as ExportAspectPreset[]).map((preset) => (
              <option key={preset} value={preset}>
                {EXPORT_PRESETS[preset].label}
              </option>
            ))}
          </select>

          {/* Fit Mode Toggle */}
          <div className="flex items-center rounded-xl border border-stone-700 bg-stone-950 p-0.5 text-[11px] font-bold">
            {(['contain', 'cover'] as FrameFitMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setProject((prev) => ({ ...prev, fitMode: mode }))}
                className={`rounded-lg px-2 py-1 transition ${
                  project.fitMode === mode
                    ? 'bg-stone-800 text-amber-300'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {mode === 'contain' ? 'Fit' : 'Fill'}
              </button>
            ))}
          </div>
        </div>

        {/* Right Controls: Drafts + Export */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowDraftMenu((s) => !s)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-800 px-3 py-2 text-xs font-bold text-stone-200 hover:bg-stone-700"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Drafts ({savedDrafts.length})
            </button>

            {showDraftMenu && (
              <div className="absolute right-0 z-30 mt-2 w-64 rounded-2xl border border-stone-700 bg-stone-900 p-2 shadow-2xl">
                <button
                  type="button"
                  onClick={() => {
                    stopPlayback();
                    const fresh = createDefaultProject('both');
                    setProject(fresh);
                    setSelectedInstanceId(null);
                    setShowDraftMenu(false);
                  }}
                  className="mb-1.5 w-full rounded-xl bg-stone-800 px-3 py-2 text-left text-xs font-bold text-amber-300 hover:bg-stone-700"
                >
                  + Start Blank Movie
                </button>
                {savedDrafts.length === 0 ? (
                  <p className="px-2 py-3 text-center text-[11px] text-stone-500">
                    No saved drafts yet.
                  </p>
                ) : (
                  <div className="max-h-48 space-y-1 overflow-y-auto">
                    {savedDrafts.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => handleLoadDraft(d)}
                        className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs hover:bg-stone-800"
                      >
                        <span className="truncate font-semibold text-stone-200">{d.title}</span>
                        <span className="ml-2 shrink-0 font-mono text-[10px] text-stone-400">
                          {d.clips.length} clips
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleSaveDraft}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-800 px-3 py-2 text-xs font-bold text-stone-200 hover:bg-stone-700"
          >
            <Save className="h-3.5 w-3.5" />
            {draftSavedFlash ? 'Saved!' : 'Save Draft'}
          </button>

          <button
            type="button"
            disabled={project.clips.length === 0 || exportProgress !== null}
            onClick={handleExportMovie}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-stone-950 shadow-sm transition hover:bg-amber-400 disabled:opacity-40"
          >
            <Download className="h-4 w-4 stroke-[2.5]" />
            Export MP4 ({formatDuration(totalDurationSec)})
          </button>
        </div>
      </header>

      {/* Main 3-Column Studio Workspace */}
      <div className="flex flex-1 flex-col lg:flex-row lg:overflow-hidden">
        {/* Left: Library Clip Picker */}
        <ClipPickerPanel
          items={manifest.items}
          creators={manifest.creators}
          libraryRoot={libraryRoot}
          timelineUsageCounts={timelineUsageCounts}
          onAddClip={handleAddClip}
        />

        {/* Center: Live Stitched Preview + Precision Trimmer */}
        <main className="flex flex-1 flex-col justify-between overflow-y-auto bg-stone-950 p-4 sm:p-5">
          {/* Preview Stage */}
          <div className="flex flex-1 flex-col items-center justify-center">
            <div
              className={`relative flex max-h-[46vh] w-full max-w-2xl items-center justify-center overflow-hidden rounded-2xl border border-stone-800 bg-black shadow-2xl ${aspectBoxClass}`}
            >
              {previewVideoUrl && activeClipForPreview ? (
                <video
                  ref={videoRef}
                  key={previewVideoUrl}
                  src={previewVideoUrl}
                  playsInline
                  onLoadedMetadata={handleVideoLoadedMetadata}
                  onTimeUpdate={handleVideoTimeUpdate}
                  className={`h-full w-full ${
                    project.fitMode === 'cover' ? 'object-cover' : 'object-contain'
                  }`}
                />
              ) : (
                <div className="flex flex-col items-center justify-center p-6 text-center text-stone-500">
                  <Clapperboard className="h-10 w-10 opacity-40" />
                  <p className="mt-2 text-sm font-bold text-stone-300">Your Movie Stage</p>
                  <p className="mt-1 max-w-xs text-xs text-stone-500">
                    Add clips from the left panel to trim them, stitch them together, and add
                    background music.
                  </p>
                </div>
              )}

              {previewMode === 'movie' && isPlaying && (
                <span className="absolute left-3 top-3 rounded-full bg-emerald-500/90 px-2.5 py-1 font-mono text-[11px] font-bold text-stone-950">
                  Playing Movie · Clip {moviePlayIndex + 1}/{project.clips.length}
                </span>
              )}
            </div>

            {/* Playback Transport Bar */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={project.clips.length === 0}
                onClick={handlePlayFullMovie}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold transition disabled:opacity-40 ${
                  isPlaying && previewMode === 'movie'
                    ? 'bg-emerald-500 text-stone-950 hover:bg-emerald-400'
                    : 'bg-amber-500 text-stone-950 hover:bg-amber-400'
                }`}
              >
                {isPlaying && previewMode === 'movie' ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" /> Stop Movie Preview
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" /> Play Full Movie (
                    {formatDuration(totalDurationSec)})
                  </>
                )}
              </button>

              {selectedClip && (
                <button
                  type="button"
                  onClick={handlePlaySelectedClip}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-bold text-stone-200 hover:bg-stone-800"
                >
                  {isPlaying && previewMode === 'trim' ? (
                    <>
                      <Pause className="h-3.5 w-3.5" /> Pause Clip
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" /> Preview Selected Clip
                    </>
                  )}
                </button>
              )}

              {project.music.kind !== 'none' && (
                <span className="rounded-full border border-stone-800 bg-stone-900 px-3 py-1.5 text-[11px] font-semibold text-amber-300">
                  🎵 {project.music.trackName} ({Math.round(project.music.volume * 100)}%)
                </span>
              )}
            </div>
          </div>

          {/* Selected Clip Trim & Audio Controls */}
          {selectedClip && activeMediaItem && (
            <div className="mt-4 rounded-2xl border border-stone-800 bg-stone-900/90 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Scissors className="h-4 w-4 text-amber-400" />
                  <span className="text-xs font-extrabold text-white">
                    Trim Clip #{selectedClipIndex + 1}: {activeMediaItem.title}
                  </span>
                </div>
                <div className="flex items-center gap-2 font-mono text-xs text-stone-300">
                  <span>
                    Kept:{' '}
                    <strong className="text-amber-300">
                      {getClipTrimmedDuration(selectedClip).toFixed(1)}s
                    </strong>{' '}
                    / {selectedSourceDuration.toFixed(1)}s
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateTimelineClip(selectedClip.instanceId, {
                        trimStart: 0,
                        trimEnd: Number(selectedSourceDuration.toFixed(1)),
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-700 px-2 py-0.5 font-sans text-[11px] font-semibold text-stone-300 hover:bg-stone-800"
                  >
                    <RotateCcw className="h-3 w-3" /> Reset
                  </button>
                </div>
              </div>

              {/* Visual Kept Range Bar */}
              <div className="relative mt-3 h-2.5 w-full overflow-hidden rounded-full bg-stone-800">
                <div
                  className="absolute top-0 bottom-0 rounded-full bg-amber-500"
                  style={{
                    left: `${(selectedClip.trimStart / selectedSourceDuration) * 100}%`,
                    width: `${Math.max(
                      2,
                      ((selectedClip.trimEnd - selectedClip.trimStart) / selectedSourceDuration) * 100
                    )}%`,
                  }}
                />
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white"
                  style={{
                    left: `${Math.min(100, (currentClipTime / selectedSourceDuration) * 100)}%`,
                  }}
                />
              </div>

              {/* Dual Sliders + Clip Volume */}
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <div className="flex items-center justify-between text-[11px] font-bold text-stone-400">
                    <span>Start (In)</span>
                    <span className="font-mono text-stone-200">
                      {selectedClip.trimStart.toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, Number((selectedClip.trimEnd - 0.2).toFixed(1)))}
                    step={0.1}
                    value={selectedClip.trimStart}
                    onChange={(e) => {
                      stopPlayback();
                      const val = Number(e.target.value);
                      updateTimelineClip(selectedClip.instanceId, { trimStart: val });
                      if (videoRef.current) videoRef.current.currentTime = val;
                    }}
                    className="mt-1 w-full accent-amber-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] font-bold text-stone-400">
                    <span>End (Out)</span>
                    <span className="font-mono text-stone-200">
                      {selectedClip.trimEnd.toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={Math.min(
                      selectedSourceDuration,
                      Number((selectedClip.trimStart + 0.2).toFixed(1))
                    )}
                    max={Number(selectedSourceDuration.toFixed(1))}
                    step={0.1}
                    value={selectedClip.trimEnd}
                    onChange={(e) => {
                      stopPlayback();
                      const val = Number(e.target.value);
                      updateTimelineClip(selectedClip.instanceId, { trimEnd: val });
                      if (videoRef.current) videoRef.current.currentTime = val;
                    }}
                    className="mt-1 w-full accent-amber-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] font-bold text-stone-400">
                    <button
                      type="button"
                      onClick={() =>
                        updateTimelineClip(selectedClip.instanceId, {
                          volume: selectedClip.volume > 0 ? 0 : 1,
                        })
                      }
                      className="inline-flex items-center gap-1 hover:text-white"
                    >
                      {selectedClip.volume === 0 ? (
                        <VolumeX className="h-3.5 w-3.5 text-red-400" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5 text-stone-300" />
                      )}
                      <span>Clip Audio</span>
                    </button>
                    <span className="font-mono text-stone-200">
                      {Math.round(selectedClip.volume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(selectedClip.volume * 100)}
                    onChange={(e) => {
                      const vol = Number(e.target.value) / 100;
                      updateTimelineClip(selectedClip.instanceId, { volume: vol });
                      if (videoRef.current) videoRef.current.volume = vol;
                    }}
                    className="mt-1 w-full accent-amber-500"
                  />
                </div>
              </div>
            </div>
          )}
        </main>

        {/* Right: Background Music Panel */}
        <MusicPanel
          libraryRoot={libraryRoot}
          music={project.music}
          libraryTracks={libraryTracks}
          onChangeMusic={(nextMusic) =>
            setProject((prev) => ({ ...prev, music: nextMusic }))
          }
          onImportMusicFile={handleImportMusicFile}
          onDeleteLibraryTrack={handleDeleteLibraryTrack}
        />
      </div>

      {/* Bottom: Storyboard Timeline */}
      <TimelineStrip
        clips={project.clips}
        mediaMap={mediaMap}
        libraryRoot={libraryRoot}
        selectedInstanceId={selectedInstanceId}
        activePlaybackIndex={previewMode === 'movie' && isPlaying ? moviePlayIndex : null}
        onSelectClip={(id) => {
          stopPlayback();
          setSelectedInstanceId(id);
        }}
        onMoveClip={handleMoveClip}
        onDuplicateClip={handleDuplicateClip}
        onRemoveClip={handleRemoveClip}
      />

      {/* Export Progress / Result Modal */}
      {(exportProgress || exportError || exportedReel) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-stone-800 bg-stone-900 p-6 text-center shadow-2xl">
            {exportedReel ? (
              <>
                <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-400" />
                <h3 className="mt-3 text-lg font-extrabold text-white">Movie Saved!</h3>
                <p className="mt-1 text-xs text-stone-300">
                  <strong>{exportedReel.title}</strong> is saved in your mini PC&apos;s{' '}
                  <code className="font-mono text-amber-300">reels/</code> folder and ready to
                  watch.
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      const reel = exportedReel;
                      setExportedReel(null);
                      setExportProgress(null);
                      onOpenExportedReel(reel);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-extrabold text-stone-950 hover:bg-amber-400"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" /> Watch Movie Now
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportedReel(null);
                      setExportProgress(null);
                    }}
                    className="rounded-xl border border-stone-700 bg-stone-800 px-4 py-2.5 text-xs font-bold text-stone-200 hover:bg-stone-700"
                  >
                    Keep Editing
                  </button>
                </div>
              </>
            ) : exportError ? (
              <>
                <h3 className="text-base font-extrabold text-red-400">Export Could Not Finish</h3>
                <p className="mt-2 text-xs text-stone-300">{exportError}</p>
                <button
                  type="button"
                  onClick={() => {
                    setExportError(null);
                    setExportProgress(null);
                  }}
                  className="mt-5 rounded-xl bg-stone-800 px-5 py-2 text-xs font-bold text-white hover:bg-stone-700"
                >
                  Close
                </button>
              </>
            ) : (
              exportProgress && (
                <>
                  <Loader2 className="mx-auto h-10 w-10 animate-spin text-amber-400" />
                  <h3 className="mt-3 text-base font-extrabold text-white">
                    Exporting &ldquo;{project.title}&rdquo;
                  </h3>
                  <p className="mt-1 text-xs text-stone-400">{exportProgress.statusText}</p>
                  <div className="mt-4 h-3 w-full overflow-hidden rounded-full bg-stone-800">
                    <div
                      className="h-full rounded-full bg-amber-500 transition-all duration-200"
                      style={{ width: `${Math.max(4, exportProgress.percent)}%` }}
                    />
                  </div>
                  <p className="mt-1.5 font-mono text-xs font-bold text-amber-300">
                    {exportProgress.percent}%
                  </p>
                  <button
                    type="button"
                    onClick={() => exportAbortRef.current?.abort()}
                    className="mt-4 rounded-xl border border-stone-700 px-4 py-1.5 text-xs font-semibold text-stone-300 hover:bg-stone-800"
                  >
                    Cancel Export
                  </button>
                </>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
