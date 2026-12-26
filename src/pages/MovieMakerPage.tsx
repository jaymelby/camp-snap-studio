import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clapperboard,
  Download,
  FolderOpen,
  Gauge,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  SkipBack,
  Sparkles,
  SplitSquareHorizontal,
  Square,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import type { LibraryManifest, MediaItem } from '../types/library';
import {
  createCreditsCardItem,
  createDefaultProject,
  createOverlayItem,
  createPhotoTimelineItem,
  createTitleCardItem,
  EXPORT_PRESETS,
  getClipTrimmedDuration,
  getProjectTotalDuration,
  normalizeMovieProject,
  SPEED_OPTIONS,
  splitVideoTimelineItem,
  TRANSITION_DURATION_OPTIONS,
  TRANSITION_LABELS,
  type ExportAspectPreset,
  type FrameFitMode,
  type LibraryMusicTrack,
  type LibraryPhotoAsset,
  type MovieProject,
  type PlaybackSpeed,
  type TimelineItem,
  type TransitionDurationSec,
  type TransitionType,
  type VideoTimelineItem,
} from '../types/editor';
import { formatDuration } from '../lib/format';
import { getMediaFile } from '../lib/fs/libraryRepository';
import {
  deleteLibraryMusicFile,
  getLibraryMusicFile,
  getLibraryPhotoFile,
  importMusicFileToLibrary,
  importPhotoFileToLibrary,
  listLibraryMusic,
  listLibraryPhotos,
  loadAiArtFile,
  loadProjects,
  upsertProject,
} from '../lib/editor/projectRepository';
import {
  applyIncomingTransition,
  applyOutgoingFadeToBlack,
  renderCreditsCard,
  renderTitleCard,
} from '../lib/editor/cardRenderer';
import {
  applyVideoFilterPostFx,
  renderClipOverlays,
  renderPhotoSlide,
  VIDEO_FILTERS,
} from '../lib/editor/effectsRenderer';
import { getStarterTrackPreviewUrl } from '../lib/editor/starterTracks';
import {
  exportMovieProject,
  type MovieExportProgress,
} from '../lib/editor/movieExporter';
import { ClipPickerPanel } from '../components/editor/ClipPickerPanel';
import { MusicPanel } from '../components/editor/MusicPanel';
import { TimelineStrip } from '../components/editor/TimelineStrip';
import { CardEditorPanel } from '../components/editor/CardEditorPanel';
import { EffectsOverlaysPanel } from '../components/editor/EffectsOverlaysPanel';
import { PhotoSlideEditorPanel } from '../components/editor/PhotoSlideEditorPanel';
import { AiStudioModal, type AiStudioTab } from '../components/editor/AiStudioModal';
import { MediaCatalogModal, type CatalogTab } from '../components/MediaCatalogModal';

const LEFT_RAIL_COLLAPSED_KEY = 'campsnap_moviemaker_left_collapsed_v1';

function serializeProjectForDirtyCheck(p: MovieProject): string {
  const { updatedAt: _ignore, ...rest } = p;
  return JSON.stringify(rest);
}

function formatPreciseTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

interface MovieMakerPageProps {
  libraryRoot: FileSystemDirectoryHandle;
  manifest: LibraryManifest;
  initialClips?: MediaItem[];
  onManifestUpdated: (next: LibraryManifest) => void;
  onOpenExportedReel: (reelItem: MediaItem) => void;
  onBack: () => void;
}

export function MovieMakerPage({
  libraryRoot,
  manifest,
  initialClips,
  onManifestUpdated,
  onOpenExportedReel,
  onBack,
}: MovieMakerPageProps) {
  const [project, setProject] = useState<MovieProject>(() => {
    const seeded = initialClips && initialClips.length > 0 ? initialClips : [];
    const first = seeded[0];
    const base = createDefaultProject(first?.creator ?? 'both');
    if (seeded.length > 0) {
      base.title =
        seeded.length === 1
          ? `${seeded[0].title} Edit`
          : `Movie Reel (${seeded.length} Clips)`;
      if (
        first &&
        (first.aspectRatio === '16:9' ||
          first.aspectRatio === '4:3' ||
          first.aspectRatio === '1:1' ||
          first.aspectRatio === '9:16')
      ) {
        base.aspectPreset = first.aspectRatio;
      }
      base.clips = seeded.map((clip) => ({
        kind: 'video' as const,
        instanceId: crypto.randomUUID(),
        mediaItemId: clip.id,
        trimStart: 0,
        trimEnd: Math.max(0.5, Number((clip.durationSec || 5).toFixed(1))),
        volume: 1,
        speed: 1,
        transition: 'none',
      }));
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
  const [libraryPhotos, setLibraryPhotos] = useState<LibraryPhotoAsset[]>([]);
  const [videoInspectorTab, setVideoInspectorTab] = useState<'trim' | 'fx'>('trim');
  const [aiModalTab, setAiModalTab] = useState<AiStudioTab | null>(null);
  const [catalogModalTab, setCatalogModalTab] = useState<CatalogTab | null>(null);
  const [showVoPopover, setShowVoPopover] = useState(false);
  const [showUnsavedExitDialog, setShowUnsavedExitDialog] = useState(false);
  const [leftRailCollapsed, setLeftRailCollapsed] = useState<boolean>(() => {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(LEFT_RAIL_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    serializeProjectForDirtyCheck(project)
  );

  // Preview state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoFxOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const videoFxRafRef = useRef<number | null>(null);
  const cardCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const transitionOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const livePrevSnapshotRef = useRef<HTMLCanvasElement | null>(null);
  const transitionRafRef = useRef<number | null>(null);
  const pendingIncomingTransitionRef = useRef<TransitionType>('none');
  const cardRafRef = useRef<number | null>(null);
  const bgAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgMusicTimerRef = useRef<number | null>(null);
  const voAudioRef = useRef<HTMLAudioElement | null>(null);
  const voTimerRef = useRef<number | null>(null);
  const clipUrlCacheRef = useRef<Map<string, string>>(new Map());
  const artImageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const photoImageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const musicObjectUrlRef = useRef<string | null>(null);
  const voObjectUrlRef = useRef<string | null>(null);
  const [artCacheVersion, setArtCacheVersion] = useState(0);
  const [photoCacheVersion, setPhotoCacheVersion] = useState(0);

  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'trim' | 'movie'>('trim');
  const [isPlaying, setIsPlaying] = useState(false);
  const [moviePlayIndex, setMoviePlayIndex] = useState<number>(0);
  const [currentClipTime, setCurrentClipTime] = useState<number>(0);
  const [cardPreviewProgress, setCardPreviewProgress] = useState<number>(1);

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
    for (const item of project.clips) {
      if (item.kind === 'video') {
        counts.set(item.mediaItemId, (counts.get(item.mediaItemId) ?? 0) + 1);
      }
    }
    return counts;
  }, [project.clips]);

  const totalDurationSec = useMemo(
    () => getProjectTotalDuration(project.clips),
    [project.clips]
  );

  const selectedItemIndex = useMemo(
    () => project.clips.findIndex((c) => c.instanceId === selectedInstanceId),
    [project.clips, selectedInstanceId]
  );

  const selectedItem: TimelineItem | null =
    selectedItemIndex >= 0 ? project.clips[selectedItemIndex] : null;

  const selectedSceneStartSec = useMemo(() => {
    if (selectedItemIndex < 0) return null;
    let acc = 0;
    for (let i = 0; i < selectedItemIndex; i++) {
      acc += getClipTrimmedDuration(project.clips[i]);
    }
    return Number(acc.toFixed(1));
  }, [project.clips, selectedItemIndex]);

  const selectedSceneLabel = useMemo(() => {
    if (!selectedItem) return null;
    if (selectedItem.kind === 'title') return selectedItem.headline.trim() || 'Narration Intro';
    if (selectedItem.kind === 'credits') return selectedItem.heading || 'End Credits';
    if (selectedItem.kind === 'photo') return selectedItem.displayName || 'Photo Slide';
    return mediaMap.get(selectedItem.mediaItemId)?.title || `Clip #${selectedItemIndex + 1}`;
  }, [selectedItem, selectedItemIndex, mediaMap]);

  const activeItemForPreview: TimelineItem | null =
    previewMode === 'movie'
      ? (project.clips[moviePlayIndex] ?? null)
      : selectedItem;

  const activeMediaItem: MediaItem | null =
    activeItemForPreview && activeItemForPreview.kind === 'video'
      ? (mediaMap.get(activeItemForPreview.mediaItemId) ?? null)
      : null;

  const previewDims = EXPORT_PRESETS[project.aspectPreset];

  const hasUnsavedChanges = useMemo(
    () => serializeProjectForDirtyCheck(project) !== savedSnapshot,
    [project, savedSnapshot]
  );

  // Warn browser tab close/refresh when draft has unsaved changes
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  function handleToggleLeftRail() {
    setLeftRailCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LEFT_RAIL_COLLAPSED_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

  // Load saved drafts, local music tracks & local photo assets on mount
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadProjects(libraryRoot),
      listLibraryMusic(libraryRoot),
      listLibraryPhotos(libraryRoot),
    ]).then(([drafts, tracks, photos]) => {
      if (cancelled) return;
      setSavedDrafts(drafts);
      setLibraryTracks(tracks);
      setLibraryPhotos(photos);
    });
    return () => {
      cancelled = true;
    };
  }, [libraryRoot]);

  const stopCardAnimation = useCallback(() => {
    if (cardRafRef.current !== null) {
      cancelAnimationFrame(cardRafRef.current);
      cardRafRef.current = null;
    }
  }, []);

  const clearTransitionOverlay = useCallback(() => {
    pendingIncomingTransitionRef.current = 'none';
    if (transitionRafRef.current !== null) {
      cancelAnimationFrame(transitionRafRef.current);
      transitionRafRef.current = null;
    }
    const overlay = transitionOverlayRef.current;
    if (overlay) {
      const ctx = overlay.getContext('2d');
      ctx?.clearRect(0, 0, overlay.width, overlay.height);
    }
  }, []);

  const ensureOverlaySize = useCallback(
    (overlay: HTMLCanvasElement) => {
      if (overlay.width !== previewDims.width) overlay.width = previewDims.width;
      if (overlay.height !== previewDims.height) overlay.height = previewDims.height;
    },
    [previewDims.width, previewDims.height]
  );

  const captureOutgoingPreviewFrame = useCallback(() => {
    const snap = livePrevSnapshotRef.current ?? document.createElement('canvas');
    if (snap.width !== previewDims.width) snap.width = previewDims.width;
    if (snap.height !== previewDims.height) snap.height = previewDims.height;
    const ctx = snap.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, snap.width, snap.height);

    const cardCanvas = cardCanvasRef.current;
    const video = videoRef.current;
    if (cardCanvas && activeItemForPreview && activeItemForPreview.kind !== 'video') {
      ctx.drawImage(cardCanvas, 0, 0, snap.width, snap.height);
    } else if (video && video.videoWidth > 0 && video.videoHeight > 0) {
      const scale =
        project.fitMode === 'cover'
          ? Math.max(snap.width / video.videoWidth, snap.height / video.videoHeight)
          : Math.min(snap.width / video.videoWidth, snap.height / video.videoHeight);
      const dw = video.videoWidth * scale;
      const dh = video.videoHeight * scale;
      const filterSpec =
        activeItemForPreview?.kind === 'video'
          ? VIDEO_FILTERS[activeItemForPreview.filter ?? 'none']
          : VIDEO_FILTERS.none;
      ctx.save();
      if (filterSpec.cssFilter !== 'none') ctx.filter = filterSpec.cssFilter;
      ctx.drawImage(video, (snap.width - dw) / 2, (snap.height - dh) / 2, dw, dh);
      ctx.restore();
      if (videoFxOverlayRef.current) {
        ctx.drawImage(videoFxOverlayRef.current, 0, 0, snap.width, snap.height);
      }
    }
    livePrevSnapshotRef.current = snap;
  }, [previewDims.width, previewDims.height, activeItemForPreview, project.fitMode]);

  const startLiveIncomingTransition = useCallback(
    (transition: TransitionType) => {
      if (transitionRafRef.current !== null) {
        cancelAnimationFrame(transitionRafRef.current);
        transitionRafRef.current = null;
      }
      pendingIncomingTransitionRef.current = 'none';

      const overlay = transitionOverlayRef.current;
      if (!overlay) return;
      ensureOverlaySize(overlay);
      const ctx = overlay.getContext('2d');
      if (!ctx) return;

      if (transition === 'none') {
        ctx.clearRect(0, 0, overlay.width, overlay.height);
        return;
      }

      const durMs = Math.max(250, (project.transitionDurationSec ?? 1) * 1000);
      const startTs = performance.now();

      // Synchronously hold p=0 before the first RAF fires so the old element never flashes
      ctx.clearRect(0, 0, overlay.width, overlay.height);
      applyIncomingTransition(
        ctx,
        overlay.width,
        overlay.height,
        transition,
        livePrevSnapshotRef.current,
        0
      );

      const step = (now: number) => {
        const p = Math.min(1, (now - startTs) / durMs);
        ctx.clearRect(0, 0, overlay.width, overlay.height);
        if (p < 1) {
          applyIncomingTransition(
            ctx,
            overlay.width,
            overlay.height,
            transition,
            livePrevSnapshotRef.current,
            p
          );
          transitionRafRef.current = requestAnimationFrame(step);
        } else {
          transitionRafRef.current = null;
        }
      };

      transitionRafRef.current = requestAnimationFrame(step);
    },
    [ensureOverlaySize, project.transitionDurationSec]
  );

  /**
   * Immediately locks the overlay at p=0 (solid black for fade-black, or frozen previous frame
   * for dissolve/wipe) without ever flashing transparent, then either starts immediately (for
   * Title/Credits cards) or waits for the incoming <video> to paint its first frame.
   */
  const primeIncomingTransition = useCallback(
    (transition: TransitionType, nextIsVideo: boolean) => {
      if (transitionRafRef.current !== null) {
        cancelAnimationFrame(transitionRafRef.current);
        transitionRafRef.current = null;
      }

      const overlay = transitionOverlayRef.current;
      if (overlay) {
        ensureOverlaySize(overlay);
        const ctx = overlay.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, overlay.width, overlay.height);
          if (transition !== 'none') {
            applyIncomingTransition(
              ctx,
              overlay.width,
              overlay.height,
              transition,
              livePrevSnapshotRef.current,
              0
            );
          }
        }
      }

      if (transition === 'none') {
        pendingIncomingTransitionRef.current = 'none';
        return;
      }

      if (nextIsVideo) {
        // Hold p=0 cleanly until the next <video> finishes seeking & painting its first frame
        pendingIncomingTransitionRef.current = transition;
      } else {
        startLiveIncomingTransition(transition);
      }
    },
    [ensureOverlaySize, startLiveIncomingTransition]
  );

  const stopBgMusic = useCallback(() => {
    if (bgMusicTimerRef.current !== null) {
      window.clearTimeout(bgMusicTimerRef.current);
      bgMusicTimerRef.current = null;
    }
    if (bgAudioRef.current) {
      bgAudioRef.current.pause();
    }
    if (voTimerRef.current !== null) {
      window.clearTimeout(voTimerRef.current);
      voTimerRef.current = null;
    }
    if (voAudioRef.current) {
      voAudioRef.current.pause();
    }
  }, []);

  // Cleanup cached ObjectURLs and timers on unmount
  useEffect(() => {
    const cache = clipUrlCacheRef.current;
    const artCache = artImageCacheRef.current;
    const photoCache = photoImageCacheRef.current;
    return () => {
      stopCardAnimation();
      clearTransitionOverlay();
      if (videoFxRafRef.current !== null) {
        cancelAnimationFrame(videoFxRafRef.current);
        videoFxRafRef.current = null;
      }
      for (const url of cache.values()) {
        URL.revokeObjectURL(url);
      }
      cache.clear();
      for (const img of artCache.values()) {
        if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
      }
      artCache.clear();
      for (const img of photoCache.values()) {
        if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
      }
      photoCache.clear();
      if (musicObjectUrlRef.current) {
        URL.revokeObjectURL(musicObjectUrlRef.current);
      }
      if (voObjectUrlRef.current) {
        URL.revokeObjectURL(voObjectUrlRef.current);
      }
      if (bgMusicTimerRef.current !== null) {
        window.clearTimeout(bgMusicTimerRef.current);
      }
      if (voTimerRef.current !== null) {
        window.clearTimeout(voTimerRef.current);
      }
      if (bgAudioRef.current) {
        bgAudioRef.current.pause();
      }
      if (voAudioRef.current) {
        voAudioRef.current.pause();
      }
    };
  }, [stopCardAnimation, clearTransitionOverlay]);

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

  // Sync preview video URL whenever active video item changes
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

  // Load AI backdrop artwork for active Title/Credits card if needed
  const activeCardArtFileName =
    activeItemForPreview &&
    (activeItemForPreview.kind === 'title' || activeItemForPreview.kind === 'credits')
      ? (activeItemForPreview.backgroundArtFileName ?? null)
      : null;

  useEffect(() => {
    if (!activeCardArtFileName) return;
    if (artImageCacheRef.current.has(activeCardArtFileName)) return;

    let cancelled = false;
    loadAiArtFile(libraryRoot, activeCardArtFileName).then((file) => {
      if (cancelled || !file) return;
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        artImageCacheRef.current.set(activeCardArtFileName, img);
        setArtCacheVersion((v) => v + 1);
      };
      img.onerror = () => URL.revokeObjectURL(url);
      img.src = url;
    });
    return () => {
      cancelled = true;
    };
  }, [libraryRoot, activeCardArtFileName]);

  // Preload any static library photos referenced by Photo slides or Picture-in-Picture overlays
  const referencedPhotoNamesKey = useMemo(() => {
    const names = new Set<string>();
    for (const item of project.clips) {
      if (item.kind === 'photo' && item.photoFileName) {
        names.add(item.photoFileName);
      }
      if ((item.kind === 'video' || item.kind === 'photo') && item.overlays) {
        for (const ov of item.overlays) {
          if (ov.kind === 'image' && ov.imageFileName) {
            names.add(ov.imageFileName);
          }
        }
      }
    }
    return Array.from(names).sort().join('|');
  }, [project.clips]);

  useEffect(() => {
    if (!referencedPhotoNamesKey) return;
    const names = referencedPhotoNamesKey.split('|').filter(Boolean);
    let cancelled = false;

    for (const name of names) {
      if (photoImageCacheRef.current.has(name)) continue;
      getLibraryPhotoFile(libraryRoot, name).then((file) => {
        if (cancelled || !file) return;
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          if (cancelled) {
            URL.revokeObjectURL(url);
            return;
          }
          photoImageCacheRef.current.set(name, img);
          setPhotoCacheVersion((v) => v + 1);
        };
        img.onerror = () => URL.revokeObjectURL(url);
        img.src = url;
      });
    }

    return () => {
      cancelled = true;
    };
  }, [libraryRoot, referencedPhotoNamesKey]);

  const lookupCachedPhoto = useCallback(
    (fileName: string): CanvasImageSource | null => photoImageCacheRef.current.get(fileName) ?? null,
    []
  );

  // Render Title / Credits / Photo slide onto the live preview canvas whenever active or edited
  useEffect(() => {
    const canvas = cardCanvasRef.current;
    if (!canvas || !activeItemForPreview || activeItemForPreview.kind === 'video') return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = previewDims.width;
    canvas.height = previewDims.height;

    if (activeItemForPreview.kind === 'photo') {
      const photoImg = photoImageCacheRef.current.get(activeItemForPreview.photoFileName) ?? null;
      renderPhotoSlide(
        ctx,
        canvas.width,
        canvas.height,
        photoImg,
        activeItemForPreview,
        cardPreviewProgress,
        project.fitMode,
        lookupCachedPhoto
      );
      return;
    }

    const bgImg = activeItemForPreview.backgroundArtFileName
      ? (artImageCacheRef.current.get(activeItemForPreview.backgroundArtFileName) ?? null)
      : null;

    if (activeItemForPreview.kind === 'title') {
      renderTitleCard(ctx, canvas.width, canvas.height, activeItemForPreview, cardPreviewProgress, bgImg);
    } else {
      renderCreditsCard(ctx, canvas.width, canvas.height, activeItemForPreview, cardPreviewProgress, bgImg);
    }
  }, [
    activeItemForPreview,
    previewDims.width,
    previewDims.height,
    cardPreviewProgress,
    artCacheVersion,
    photoCacheVersion,
    project.fitMode,
    lookupCachedPhoto,
  ]);

  // Draw live Video Post-FX (vignette, warm tint, Camcorder Date) & timed Overlays over <video>
  const drawVideoFxOverlay = useCallback(
    (sourceTimeSec: number) => {
      const canvas = videoFxOverlayRef.current;
      if (!canvas) return;
      if (canvas.width !== previewDims.width) canvas.width = previewDims.width;
      if (canvas.height !== previewDims.height) canvas.height = previewDims.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!activeItemForPreview || activeItemForPreview.kind !== 'video') return;

      const speed = activeItemForPreview.speed || 1;
      const relTimeSec = Math.max(0, (sourceTimeSec - activeItemForPreview.trimStart) / speed);

      applyVideoFilterPostFx(
        ctx,
        canvas.width,
        canvas.height,
        activeItemForPreview.filter,
        activeMediaItem?.capturedAt
      );
      renderClipOverlays(
        ctx,
        canvas.width,
        canvas.height,
        activeItemForPreview.overlays,
        relTimeSec,
        lookupCachedPhoto
      );
    },
    [
      previewDims.width,
      previewDims.height,
      activeItemForPreview,
      activeMediaItem?.capturedAt,
      lookupCachedPhoto,
    ]
  );

  // Keep paused/scrubbed video FX & overlays live-synced on any edit
  useEffect(() => {
    if (!activeItemForPreview || activeItemForPreview.kind !== 'video') {
      const canvas = videoFxOverlayRef.current;
      if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const t = videoRef.current ? videoRef.current.currentTime : currentClipTime;
    drawVideoFxOverlay(t);
  }, [activeItemForPreview, currentClipTime, photoCacheVersion, drawVideoFxOverlay]);

  // Smooth 60fps overlay animations + 15fps scrubber needle during active video playback
  useEffect(() => {
    if (videoFxRafRef.current !== null) {
      cancelAnimationFrame(videoFxRafRef.current);
      videoFxRafRef.current = null;
    }
    if (!isPlaying || !activeItemForPreview || activeItemForPreview.kind !== 'video') return;

    let lastSyncMs = 0;
    const tick = (now: number) => {
      if (videoRef.current) {
        const t = videoRef.current.currentTime;
        drawVideoFxOverlay(t);
        if (now - lastSyncMs >= 65) {
          lastSyncMs = now;
          setCurrentClipTime(t);
        }
      }
      videoFxRafRef.current = requestAnimationFrame(tick);
    };
    videoFxRafRef.current = requestAnimationFrame(tick);

    return () => {
      if (videoFxRafRef.current !== null) {
        cancelAnimationFrame(videoFxRafRef.current);
        videoFxRafRef.current = null;
      }
    };
  }, [isPlaying, activeItemForPreview, drawVideoFxOverlay]);

  // Animate card playback during Movie Preview or Single Card Preview
  useEffect(() => {
    stopCardAnimation();
    if (!isPlaying || !activeItemForPreview || activeItemForPreview.kind === 'video') {
      return;
    }

    const durMs = Math.max(500, activeItemForPreview.durationSec * 1000);
    const startOffset = previewMode === 'movie' || cardPreviewProgress >= 0.96 ? 0 : cardPreviewProgress;
    const startTs = performance.now() - startOffset * durMs;

    const tick = (now: number) => {
      const elapsed = now - startTs;
      const p = Math.min(1, elapsed / durMs);
      setCardPreviewProgress(p);

      if (p < 1) {
        // Outgoing fade-to-black during tail of card if next item fades from black
        const nextItem = previewMode === 'movie' ? project.clips[moviePlayIndex + 1] : null;
        if (nextItem?.transition === 'fade-black' && transitionOverlayRef.current) {
          const outDurSec = (project.transitionDurationSec ?? 1) * 0.6;
          const remainingSec = ((1 - p) * durMs) / 1000;
          const overlay = transitionOverlayRef.current;
          if (remainingSec < outDurSec && transitionRafRef.current === null) {
            ensureOverlaySize(overlay);
            const oCtx = overlay.getContext('2d');
            if (oCtx) {
              oCtx.clearRect(0, 0, overlay.width, overlay.height);
              applyOutgoingFadeToBlack(
                oCtx,
                overlay.width,
                overlay.height,
                1 - remainingSec / outDurSec
              );
            }
          }
        }
        cardRafRef.current = requestAnimationFrame(tick);
      } else {
        cardRafRef.current = null;
        if (previewMode === 'movie') {
          const nextIdx = moviePlayIndex + 1;
          if (nextIdx < project.clips.length) {
            captureOutgoingPreviewFrame();
            const nextClip = project.clips[nextIdx];
            primeIncomingTransition(nextClip.transition, nextClip.kind === 'video');
            setMoviePlayIndex(nextIdx);
          } else {
            clearTransitionOverlay();
            stopBgMusic();
            setIsPlaying(false);
            setMoviePlayIndex(0);
            setPreviewMode('trim');
            setCardPreviewProgress(activeItemForPreview.kind === 'credits' ? 0.42 : 1);
          }
        } else {
          setIsPlaying(false);
          setCardPreviewProgress(activeItemForPreview.kind === 'credits' ? 0.42 : 1);
        }
      }
    };

    cardRafRef.current = requestAnimationFrame(tick);
    return () => stopCardAnimation();
  }, [
    isPlaying,
    activeItemForPreview?.instanceId,
    activeItemForPreview?.kind,
    previewMode,
    moviePlayIndex,
    project.clips.length,
    stopCardAnimation,
    stopBgMusic,
  ]);

  const startBgMusicAtMovieTime = useCallback(
    async (movieTimeSec: number) => {
      if (bgMusicTimerRef.current !== null) {
        window.clearTimeout(bgMusicTimerRef.current);
        bgMusicTimerRef.current = null;
      }

      if (project.music.kind === 'none' || !project.music.trackId) {
        if (bgAudioRef.current) bgAudioRef.current.pause();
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
      audio.pause();
      const srcChanged = audio.src !== srcUrl;
      if (srcChanged) {
        audio.src = srcUrl;
      }
      audio.loop = project.music.loop;
      audio.volume = Math.max(0, Math.min(1, project.music.volume));

      const movieStartAt = Math.max(0, project.music.movieStartSec ?? 0);
      const delaySec = Math.max(0, movieStartAt - movieTimeSec);
      const elapsedAfterMusicStart = Math.max(0, movieTimeSec - movieStartAt);
      const seekPos = Math.max(0, (project.music.startOffsetSec || 0) + elapsedAfterMusicStart);

      const startPlaybackNow = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          audio.currentTime = project.music.loop
            ? seekPos % audio.duration
            : Math.min(Math.max(0, audio.duration - 0.05), seekPos);
        } else {
          audio.currentTime = seekPos;
        }
        audio.play().catch(() => {});
      };

      const scheduleOrPlay = () => {
        if (delaySec > 0.02) {
          bgMusicTimerRef.current = window.setTimeout(() => {
            bgMusicTimerRef.current = null;
            startPlaybackNow();
          }, Math.round(delaySec * 1000));
        } else {
          startPlaybackNow();
        }
      };

      if (!srcChanged && audio.readyState >= 1) {
        scheduleOrPlay();
      } else {
        audio.addEventListener('loadedmetadata', scheduleOrPlay, { once: true });
        audio.load();
      }
    },
    [libraryRoot, project.music]
  );

  const startVoiceoverPreview = useCallback(async () => {
    const vo = project.voiceover;
    if (!vo?.fileName) return;
    const file = await getLibraryMusicFile(libraryRoot, vo.fileName);
    if (!file) return;

    if (voObjectUrlRef.current) URL.revokeObjectURL(voObjectUrlRef.current);
    const url = URL.createObjectURL(file);
    voObjectUrlRef.current = url;

    if (!voAudioRef.current) {
      voAudioRef.current = new Audio();
    }
    const voAudio = voAudioRef.current;
    voAudio.src = url;
    voAudio.volume = Math.max(0, Math.min(1, vo.volume));
    voAudio.currentTime = 0;

    voAudio.onplay = () => {
      if (bgAudioRef.current) {
        bgAudioRef.current.volume = Math.max(0, Math.min(1, project.music.volume * 0.35));
      }
    };
    voAudio.onended = () => {
      if (bgAudioRef.current) {
        bgAudioRef.current.volume = Math.max(0, Math.min(1, project.music.volume));
      }
    };

    const delayMs = Math.max(0, Math.round((vo.startAtSec ?? 0.3) * 1000));
    voTimerRef.current = window.setTimeout(() => {
      voAudio.play().catch(() => {});
    }, delayMs);
  }, [libraryRoot, project.voiceover, project.music.volume]);

  function updateTimelineItem(instanceId: string, patch: Partial<TimelineItem>) {
    setProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) =>
        c.instanceId === instanceId ? ({ ...c, ...patch } as TimelineItem) : c
      ),
    }));
  }

  function handleVideoLoadedMetadata() {
    const video = videoRef.current;
    if (!video || !activeItemForPreview || activeItemForPreview.kind !== 'video') return;

    if (
      activeMediaItem &&
      Number.isFinite(video.duration) &&
      video.duration > 0 &&
      activeItemForPreview.trimEnd > video.duration + 0.1
    ) {
      updateTimelineItem(activeItemForPreview.instanceId, {
        trimEnd: Number(video.duration.toFixed(1)),
      });
    }

    video.volume = Math.max(0, Math.min(1, activeItemForPreview.volume));
    video.playbackRate = activeItemForPreview.speed || 1;
    video.currentTime = activeItemForPreview.trimStart;
    setCurrentClipTime(activeItemForPreview.trimStart);

    if (isPlaying) {
      video
        .play()
        .then(() => {
          if (pendingIncomingTransitionRef.current !== 'none') {
            startLiveIncomingTransition(pendingIncomingTransitionRef.current);
          }
        })
        .catch(() => {
          setIsPlaying(false);
          clearTransitionOverlay();
        });
    }
  }

  function handleVideoTimeUpdate() {
    const video = videoRef.current;
    if (!video || !activeItemForPreview || activeItemForPreview.kind !== 'video') return;
    setCurrentClipTime(video.currentTime);

    // Outgoing fade-to-black during tail of video clip if next item uses fade-black
    if (previewMode === 'movie' && isPlaying) {
      const nextItem = project.clips[moviePlayIndex + 1];
      if (nextItem?.transition === 'fade-black' && transitionOverlayRef.current) {
        const speed = activeItemForPreview.speed || 1;
        const remainingOutSec = Math.max(0, (activeItemForPreview.trimEnd - video.currentTime) / speed);
        const outDurSec = (project.transitionDurationSec ?? 1) * 0.6;
        if (
          remainingOutSec < outDurSec &&
          transitionRafRef.current === null &&
          pendingIncomingTransitionRef.current === 'none'
        ) {
          const overlay = transitionOverlayRef.current;
          ensureOverlaySize(overlay);
          const oCtx = overlay.getContext('2d');
          if (oCtx) {
            oCtx.clearRect(0, 0, overlay.width, overlay.height);
            applyOutgoingFadeToBlack(
              oCtx,
              overlay.width,
              overlay.height,
              1 - remainingOutSec / outDurSec
            );
          }
        }
      }
    }

    if (video.currentTime >= activeItemForPreview.trimEnd - 0.04) {
      if (previewMode === 'movie') {
        const nextIdx = moviePlayIndex + 1;
        if (nextIdx < project.clips.length) {
          captureOutgoingPreviewFrame();
          const nextClip = project.clips[nextIdx];
          primeIncomingTransition(nextClip.transition, nextClip.kind === 'video');
          setMoviePlayIndex(nextIdx);
        } else {
          video.pause();
          clearTransitionOverlay();
          stopBgMusic();
          setIsPlaying(false);
          setMoviePlayIndex(0);
          setPreviewMode('trim');
        }
      } else if (isPlaying) {
        video.pause();
        setIsPlaying(false);
        video.currentTime = activeItemForPreview.trimStart;
        setCurrentClipTime(activeItemForPreview.trimStart);
      }
    }
  }

  function stopPlayback() {
    stopCardAnimation();
    clearTransitionOverlay();
    if (videoRef.current) videoRef.current.pause();
    stopBgMusic();
    setIsPlaying(false);
    setPreviewMode('trim');
  }

  /**
   * Computes current playhead time (in output seconds, 0..itemDuration) for the selected/active item.
   */
  const selectedItemOutputDuration = useMemo(
    () => (selectedItem ? getClipTrimmedDuration(selectedItem) : 0),
    [selectedItem]
  );

  const selectedItemRelativeTime = useMemo(() => {
    if (!selectedItem) return 0;
    if (selectedItem.kind === 'video') {
      const speed = selectedItem.speed || 1;
      const rel = (currentClipTime - selectedItem.trimStart) / speed;
      return Math.max(0, Math.min(selectedItemOutputDuration, rel));
    }
    return Math.max(0, Math.min(selectedItemOutputDuration, cardPreviewProgress * selectedItemOutputDuration));
  }, [selectedItem, currentClipTime, cardPreviewProgress, selectedItemOutputDuration]);

  const handleSeekSelectedRelative = useCallback(
    (relSec: number) => {
      if (!selectedItem) return;
      const dur = getClipTrimmedDuration(selectedItem);
      const clamped = Math.max(0, Math.min(dur, relSec));

      if (selectedItem.kind === 'video') {
        const speed = selectedItem.speed || 1;
        const targetSrcTime = Math.max(
          selectedItem.trimStart,
          Math.min(selectedItem.trimEnd, selectedItem.trimStart + clamped * speed)
        );
        setCurrentClipTime(targetSrcTime);
        if (videoRef.current) {
          videoRef.current.currentTime = targetSrcTime;
        }
        drawVideoFxOverlay(targetSrcTime);
      } else {
        const p = dur > 0 ? clamped / dur : 0;
        setCardPreviewProgress(p);
      }
    },
    [selectedItem, drawVideoFxOverlay]
  );

  function handleRewindSelectedItem() {
    stopCardAnimation();
    if (videoRef.current) videoRef.current.pause();
    stopBgMusic();
    setIsPlaying(false);
    setPreviewMode('trim');
    handleSeekSelectedRelative(0);
  }

  function handleStepSelectedItem(deltaSec: number) {
    stopCardAnimation();
    if (videoRef.current) videoRef.current.pause();
    stopBgMusic();
    setIsPlaying(false);
    setPreviewMode('trim');
    handleSeekSelectedRelative(selectedItemRelativeTime + deltaSec);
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
    setCardPreviewProgress(0);
    setIsPlaying(true);

    const firstItem = project.clips[0];
    if (firstItem.kind === 'video') {
      const video = videoRef.current;
      if (video && activeItemForPreview?.instanceId === firstItem.instanceId) {
        video.volume = firstItem.volume;
        video.playbackRate = firstItem.speed || 1;
        video.currentTime = firstItem.trimStart;
        video.play().catch(() => setIsPlaying(false));
      }
    }
    await startBgMusicAtMovieTime(0);
    await startVoiceoverPreview();
  }

  function handlePlaySelectedItem() {
    if (!selectedItem) return;
    stopBgMusic();
    setPreviewMode('trim');

    if (isPlaying && previewMode === 'trim') {
      stopPlayback();
      return;
    }

    if (selectedItem.kind !== 'video') {
      if (cardPreviewProgress >= 0.96) setCardPreviewProgress(0);
      setIsPlaying(true);
      return;
    }

    const video = videoRef.current;
    if (!video) return;
    video.volume = selectedItem.volume;
    video.playbackRate = selectedItem.speed || 1;
    if (
      video.currentTime < selectedItem.trimStart ||
      video.currentTime >= selectedItem.trimEnd - 0.05
    ) {
      video.currentTime = selectedItem.trimStart;
    }
    setIsPlaying(true);
    video.play().catch(() => setIsPlaying(false));
  }

  // Timeline Mutations
  function handleAddClip(item: MediaItem) {
    stopPlayback();
    const duration = Math.max(0.5, Number((item.durationSec || 5).toFixed(1)));
    const newClip: VideoTimelineItem = {
      kind: 'video',
      instanceId: crypto.randomUUID(),
      mediaItemId: item.id,
      trimStart: 0,
      trimEnd: duration,
      volume: 1,
      speed: 1,
      transition: 'none',
    };
    setProject((prev) => ({
      ...prev,
      clips: [...prev.clips, newClip],
    }));
    setSelectedInstanceId(newClip.instanceId);
  }

  function handleAddTitleCard() {
    stopPlayback();
    const card = createTitleCardItem({
      headline: project.title.trim() || 'My Camp Snap Movie',
      transition: project.clips.length === 0 ? 'none' : 'fade-black',
    });
    setProject((prev) => {
      // Insert right at start if empty or first item isn't a title card, otherwise after selection
      if (prev.clips.length === 0 || prev.clips[0].kind !== 'title') {
        return { ...prev, clips: [card, ...prev.clips] };
      }
      const insertAt = selectedItemIndex >= 0 ? selectedItemIndex + 1 : prev.clips.length;
      const next = [...prev.clips];
      next.splice(insertAt, 0, card);
      return { ...prev, clips: next };
    });
    setSelectedInstanceId(card.instanceId);
    setCardPreviewProgress(1);
  }

  async function handleInsertStandaloneVoIntro() {
    const vo = project.voiceover;
    if (!vo?.fileName) return;
    stopPlayback();

    let voDurationSec = 4.5;
    try {
      const file = await getLibraryMusicFile(libraryRoot, vo.fileName);
      if (file) {
        const url = URL.createObjectURL(file);
        try {
          voDurationSec = await new Promise<number>((resolve) => {
            const probe = new Audio();
            probe.preload = 'metadata';
            probe.onloadedmetadata = () => {
              const d = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : 4.5;
              resolve(d);
            };
            probe.onerror = () => resolve(4.5);
            probe.src = url;
          });
        } finally {
          URL.revokeObjectURL(url);
        }
      }
    } catch {
      voDurationSec = 4.5;
    }

    const introDur = Math.max(2.5, Math.min(15, Number((voDurationSec + 0.6).toFixed(1))));
    const introCard = createTitleCardItem({
      headline: '',
      subtitle: '',
      style: 'cinema',
      animation: 'fade',
      durationSec: introDur,
      transition: 'none',
    });

    setProject((prev) => {
      const existing = prev.clips.map((item, idx) =>
        idx === 0 && item.transition === 'none'
          ? ({ ...item, transition: 'fade-black' } as TimelineItem)
          : item
      );
      return {
        ...prev,
        clips: [introCard, ...existing],
        voiceover: {
          ...vo,
          startAtSec: 0.2,
        },
      };
    });
    setSelectedInstanceId(introCard.instanceId);
    setCardPreviewProgress(1);
    setShowVoPopover(false);
  }

  function handleAddCreditsCard() {
    stopPlayback();
    const card = createCreditsCardItem({
      transition: 'fade-black',
    });
    setProject((prev) => ({
      ...prev,
      clips: [...prev.clips, card],
    }));
    setSelectedInstanceId(card.instanceId);
    setCardPreviewProgress(0.42);
  }

  async function handleUploadPhotoAsset(file: File): Promise<LibraryPhotoAsset> {
    const saved = await importPhotoFileToLibrary(libraryRoot, file);
    const updated = await listLibraryPhotos(libraryRoot);
    setLibraryPhotos(updated);

    // Pre-cache immediately so live preview renders on the very next paint
    const url = URL.createObjectURL(file);
    await new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => {
        photoImageCacheRef.current.set(saved.fileName, img);
        setPhotoCacheVersion((v) => v + 1);
        resolve();
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve();
      };
      img.src = url;
    });
    return saved;
  }

  function handleAddExistingPhoto(asset: LibraryPhotoAsset) {
    stopPlayback();
    const slide = createPhotoTimelineItem(asset.fileName, asset.displayName, {
      transition: project.clips.length === 0 ? 'none' : 'dissolve',
    });
    setProject((prev) => {
      const insertAt = selectedItemIndex >= 0 ? selectedItemIndex + 1 : prev.clips.length;
      const next = [...prev.clips];
      next.splice(insertAt, 0, slide);
      return { ...prev, clips: next };
    });
    setSelectedInstanceId(slide.instanceId);
    setCardPreviewProgress(0.35);
  }

  async function handleAddPhotoFile(file: File) {
    try {
      const asset = await handleUploadPhotoAsset(file);
      handleAddExistingPhoto(asset);
    } catch {
      // Ignore unsupported file types gracefully
    }
  }

  function handleSplitSelectedClip() {
    if (!selectedItem || selectedItem.kind !== 'video' || selectedItemIndex < 0) return;
    stopPlayback();

    const insidePlayhead =
      currentClipTime > selectedItem.trimStart + 0.3 &&
      currentClipTime < selectedItem.trimEnd - 0.3;
    const splitAt = insidePlayhead
      ? currentClipTime
      : (selectedItem.trimStart + selectedItem.trimEnd) / 2;

    const pieces = splitVideoTimelineItem(selectedItem, splitAt);
    if (!pieces) return;

    const [left, right] = pieces;
    setProject((prev) => {
      const next = [...prev.clips];
      next.splice(selectedItemIndex, 1, left, right);
      return { ...prev, clips: next };
    });
    setSelectedInstanceId(right.instanceId);
  }

  function handleApplyTransitionToAll(transition: TransitionType) {
    setProject((prev) => ({
      ...prev,
      clips: prev.clips.map((item, idx) =>
        idx === 0 ? item : ({ ...item, transition } as TimelineItem)
      ),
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
      const copy: TimelineItem =
        orig.kind === 'video' || orig.kind === 'photo'
          ? {
              ...orig,
              instanceId: crypto.randomUUID(),
              overlays: orig.overlays?.map((ov) => ({ ...ov, id: crypto.randomUUID() })),
            }
          : { ...orig, instanceId: crypto.randomUUID() };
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
    setSavedSnapshot(serializeProjectForDirtyCheck(project));
    setDraftSavedFlash(true);
    window.setTimeout(() => setDraftSavedFlash(false), 1400);
  }

  function handleLoadDraft(draft: MovieProject) {
    stopPlayback();
    const normalized = normalizeMovieProject(draft);
    const validClips = normalized.clips.filter(
      (c) => c.kind !== 'video' || mediaMap.has(c.mediaItemId)
    );
    const loaded = { ...normalized, clips: validClips };
    setProject(loaded);
    setSavedSnapshot(serializeProjectForDirtyCheck(loaded));
    setSelectedInstanceId(validClips[0]?.instanceId ?? null);
    setShowDraftMenu(false);
  }

  function handleRequestLeaveEditor() {
    stopPlayback();
    if (hasUnsavedChanges) {
      setShowUnsavedExitDialog(true);
      return;
    }
    onBack();
  }

  async function handleSaveAndLeave() {
    await handleSaveDraft();
    setShowUnsavedExitDialog(false);
    onBack();
  }

  function handleAddPhotoAsPiPFromCatalog(asset: LibraryPhotoAsset) {
    if (!selectedItem || (selectedItem.kind !== 'video' && selectedItem.kind !== 'photo')) return;
    const dur = getClipTrimmedDuration(selectedItem);
    const startSec = Number(Math.max(0, Math.min(dur - 0.4, selectedItemRelativeTime)).toFixed(1));
    const endSec = Number(Math.min(dur, startSec + 2.2).toFixed(1));
    const ov = createOverlayItem('image', dur, {
      startSec,
      endSec,
      imageFileName: asset.fileName,
      text: asset.displayName,
    });
    updateTimelineItem(selectedItem.instanceId, {
      overlays: [...(selectedItem.overlays ?? []), ov],
    });
    if (selectedItem.kind === 'video') setVideoInspectorTab('fx');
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
      const drafts = await upsertProject(libraryRoot, project);
      setSavedDrafts(drafts);
      setSavedSnapshot(serializeProjectForDirtyCheck(project));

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

  const selectedVideoItem = selectedItem?.kind === 'video' ? selectedItem : null;
  const selectedSourceDuration = Math.max(
    selectedVideoItem?.trimEnd ?? 1,
    activeMediaItem?.durationSec || 0,
    videoRef.current?.duration && Number.isFinite(videoRef.current.duration)
      ? videoRef.current.duration
      : 0,
    1
  );

  const canSplitSelected =
    selectedVideoItem !== null &&
    selectedVideoItem.trimEnd - selectedVideoItem.trimStart >= 0.6;

  const aspectBoxClass =
    project.aspectPreset === '4:3'
      ? 'aspect-[4/3]'
      : project.aspectPreset === '1:1'
        ? 'aspect-square'
        : project.aspectPreset === '9:16'
          ? 'aspect-[9/16]'
          : 'aspect-video';

  return (
    <div className="flex min-h-screen flex-col bg-stone-950 text-stone-100 lg:h-screen lg:overflow-hidden">
      {/* Top Editor Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-stone-800 bg-stone-900/95 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleRequestLeaveEditor}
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
                    setSavedSnapshot(serializeProjectForDirtyCheck(fresh));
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
                          {d.clips.length} items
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
            onClick={() => {
              stopPlayback();
              setCatalogModalTab('photos');
            }}
            title="Browse saved Photos & Audio catalog"
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-800 px-3 py-2 text-xs font-bold text-stone-200 hover:bg-stone-700"
          >
            <FolderOpen className="h-3.5 w-3.5 text-emerald-400" />
            Assets
          </button>

          <button
            type="button"
            onClick={() => {
              stopPlayback();
              setAiModalTab('art');
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-500/50 bg-gradient-to-r from-fuchsia-600/30 to-amber-500/25 px-3 py-2 text-xs font-extrabold text-amber-200 transition hover:border-amber-400 hover:from-fuchsia-600/45 hover:to-amber-500/40"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-300" />
            AI Studio
          </button>

          <button
            type="button"
            onClick={handleSaveDraft}
            className="relative inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-800 px-3 py-2 text-xs font-bold text-stone-200 hover:bg-stone-700"
          >
            <Save className="h-3.5 w-3.5" />
            {draftSavedFlash ? 'Saved!' : 'Save Draft'}
            {hasUnsavedChanges && !draftSavedFlash && (
              <span
                title="Unsaved changes"
                className="h-2 w-2 rounded-full bg-amber-400"
              />
            )}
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
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
        <ClipPickerPanel
          items={manifest.items}
          creators={manifest.creators}
          libraryRoot={libraryRoot}
          timelineUsageCounts={timelineUsageCounts}
          collapsed={leftRailCollapsed}
          onToggleCollapse={handleToggleLeftRail}
          onAddClip={handleAddClip}
        />

        {/* Center Stage */}
        <main className="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto bg-stone-950 p-3 sm:p-4">
          <div className="flex flex-1 flex-col items-center justify-center">
            <div
              className={`relative flex max-h-[34vh] w-full max-w-xl items-center justify-center overflow-hidden rounded-2xl border border-stone-800 bg-black shadow-2xl ${aspectBoxClass}`}
            >
              {activeItemForPreview && activeItemForPreview.kind !== 'video' ? (
                <canvas
                  ref={cardCanvasRef}
                  className="h-full w-full object-contain"
                />
              ) : previewVideoUrl && activeItemForPreview ? (
                <>
                  <video
                    ref={videoRef}
                    key={previewVideoUrl}
                    src={previewVideoUrl}
                    playsInline
                    onLoadedMetadata={handleVideoLoadedMetadata}
                    onTimeUpdate={handleVideoTimeUpdate}
                    style={{
                      filter:
                        VIDEO_FILTERS[activeItemForPreview.filter ?? 'none'].cssFilter,
                    }}
                    className={`h-full w-full ${
                      project.fitMode === 'cover' ? 'object-cover' : 'object-contain'
                    }`}
                  />
                  {/* Live Video Post-FX (vignette, Camcorder Date) + Timed Overlays */}
                  <canvas
                    ref={videoFxOverlayRef}
                    className="pointer-events-none absolute inset-0 z-[5] h-full w-full"
                  />
                </>
              ) : (
                <div className="flex flex-col items-center justify-center p-6 text-center text-stone-500">
                  <Clapperboard className="h-10 w-10 opacity-40" />
                  <p className="mt-2 text-sm font-bold text-stone-300">Your Movie Stage</p>
                  <p className="mt-1 max-w-xs text-xs text-stone-500">
                    Add clips from the left, drop in a Title Card or End Credits, and preview your
                    movie with music.
                  </p>
                </div>
              )}

              {previewMode === 'movie' && isPlaying && (
                <span className="absolute left-3 top-3 z-20 rounded-full bg-emerald-500/90 px-2.5 py-1 font-mono text-[11px] font-bold text-stone-950">
                  Playing Movie · {moviePlayIndex + 1}/{project.clips.length}
                </span>
              )}

              {/* Live transition overlay canvas (Fade Black, Cross-Dissolve, Slide Wipe) */}
              <canvas
                ref={transitionOverlayRef}
                className="pointer-events-none absolute inset-0 z-10 h-full w-full"
              />
            </div>

            {/* Intraclip Scrubber & Rewind Bar */}
            {selectedItem && previewMode !== 'movie' && (
              <div className="mt-2.5 flex w-full max-w-xl items-center gap-2 rounded-xl border border-stone-800 bg-stone-900/90 px-3 py-1.5">
                <button
                  type="button"
                  onClick={handleRewindSelectedItem}
                  title="Rewind to start of clip"
                  className="rounded-lg p-1 text-stone-300 hover:bg-stone-800 hover:text-amber-300"
                >
                  <SkipBack className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleStepSelectedItem(-1)}
                  title="Back 1 second"
                  className="rounded-lg px-1.5 py-0.5 text-[10px] font-bold text-stone-300 hover:bg-stone-800 hover:text-white"
                >
                  <RotateCcw className="inline h-3 w-3" /> 1s
                </button>
                <button
                  type="button"
                  onClick={handlePlaySelectedItem}
                  title={isPlaying ? 'Pause' : 'Play clip'}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-stone-950 hover:bg-amber-400"
                >
                  {isPlaying ? (
                    <Pause className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleStepSelectedItem(1)}
                  title="Forward 1 second"
                  className="rounded-lg px-1.5 py-0.5 text-[10px] font-bold text-stone-300 hover:bg-stone-800 hover:text-white"
                >
                  1s <RotateCw className="inline h-3 w-3" />
                </button>

                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, Number(selectedItemOutputDuration.toFixed(2)))}
                  step={0.05}
                  value={Math.min(selectedItemOutputDuration, selectedItemRelativeTime)}
                  onChange={(e) => {
                    stopCardAnimation();
                    if (videoRef.current) videoRef.current.pause();
                    setIsPlaying(false);
                    setPreviewMode('trim');
                    handleSeekSelectedRelative(Number(e.target.value));
                  }}
                  aria-label="Scrub clip timeline"
                  className="h-1.5 flex-1 cursor-pointer accent-amber-500"
                />

                <span className="shrink-0 font-mono text-[11px] font-bold text-stone-300">
                  {formatPreciseTime(selectedItemRelativeTime)}{' '}
                  <span className="text-stone-500">/</span>{' '}
                  <span className="text-amber-300">
                    {formatPreciseTime(selectedItemOutputDuration)}
                  </span>
                </span>
              </div>
            )}

            {/* Playback Transport Bar */}
            <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2.5">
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

              {selectedItem && (
                <button
                  type="button"
                  onClick={handlePlaySelectedItem}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-bold text-stone-200 hover:bg-stone-800"
                >
                  {isPlaying && previewMode === 'trim' ? (
                    <>
                      <Pause className="h-3.5 w-3.5" /> Pause
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />{' '}
                      {selectedItem.kind === 'video'
                        ? 'Preview Clip'
                        : selectedItem.kind === 'photo'
                          ? 'Preview Photo'
                          : 'Animate Card'}
                    </>
                  )}
                </button>
              )}

              {project.music.kind !== 'none' && (
                <span className="rounded-full border border-stone-800 bg-stone-900 px-3 py-1.5 text-[11px] font-semibold text-amber-300">
                  🎵 {project.music.trackName} ({Math.round(project.music.volume * 100)}%)
                </span>
              )}

              {project.voiceover?.fileName && (
                <div className="relative">
                  <div className="inline-flex items-center gap-1 rounded-full border border-fuchsia-500/40 bg-fuchsia-500/15 px-3 py-1.5 text-[11px] font-semibold text-fuchsia-200">
                    <button
                      type="button"
                      onClick={() => setShowVoPopover((s) => !s)}
                      title="Click to edit voiceover timing, volume, or place before Title Card"
                      className="inline-flex items-center gap-1.5 hover:text-white"
                    >
                      <Mic className="h-3 w-3" />
                      <span>
                        {project.voiceover.displayName} @{' '}
                        {(project.voiceover.startAtSec ?? 0.3).toFixed(1)}s
                      </span>
                    </button>
                    <button
                      type="button"
                      title="Remove voiceover"
                      onClick={() => {
                        setShowVoPopover(false);
                        setProject((prev) => ({
                          ...prev,
                          voiceover: {
                            fileName: null,
                            displayName: 'No Voiceover',
                            volume: 1,
                            startAtSec: 0.3,
                          },
                        }));
                      }}
                      className="ml-1 rounded-full p-0.5 text-fuchsia-300 hover:bg-fuchsia-500/30 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>

                  {showVoPopover && (
                    <div className="absolute bottom-full left-1/2 z-30 mb-2 w-72 -translate-x-1/2 rounded-2xl border border-fuchsia-500/40 bg-stone-900 p-3.5 shadow-2xl">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-fuchsia-200">
                          Edit Voiceover
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowVoPopover(false)}
                          className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="mt-2.5 space-y-2.5">
                        <div>
                          <div className="flex items-center justify-between text-[11px] font-bold text-stone-300">
                            <span>Starts in Movie</span>
                            <span className="font-mono text-fuchsia-300">
                              {(project.voiceover.startAtSec ?? 0.3).toFixed(1)}s
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={Math.max(10, Math.ceil(totalDurationSec))}
                            step={0.1}
                            value={Math.min(
                              Math.max(10, Math.ceil(totalDurationSec)),
                              project.voiceover.startAtSec ?? 0.3
                            )}
                            onChange={(e) =>
                              setProject((prev) => ({
                                ...prev,
                                voiceover: prev.voiceover
                                  ? { ...prev.voiceover, startAtSec: Number(e.target.value) }
                                  : prev.voiceover,
                              }))
                            }
                            className="mt-1 w-full accent-fuchsia-500"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-[11px] font-bold text-stone-300">
                            <span>Voice Volume</span>
                            <span className="font-mono text-fuchsia-300">
                              {Math.round(project.voiceover.volume * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={Math.round(project.voiceover.volume * 100)}
                            onChange={(e) =>
                              setProject((prev) => ({
                                ...prev,
                                voiceover: prev.voiceover
                                  ? { ...prev.voiceover, volume: Number(e.target.value) / 100 }
                                  : prev.voiceover,
                              }))
                            }
                            className="mt-1 w-full accent-fuchsia-500"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={handleInsertStandaloneVoIntro}
                          className="w-full rounded-xl bg-fuchsia-500/25 px-3 py-1.5 text-[11px] font-extrabold text-fuchsia-100 hover:bg-fuchsia-500/35"
                        >
                          Standalone Intro Before Title
                        </button>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setShowVoPopover(false);
                              setAiModalTab('voiceover');
                            }}
                            className="flex-1 rounded-lg bg-stone-800 px-2.5 py-1.5 text-[11px] font-bold text-amber-300 hover:bg-stone-700"
                          >
                            New AI Voice
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setShowVoPopover(false);
                              setCatalogModalTab('audio');
                            }}
                            className="flex-1 rounded-lg bg-stone-800 px-2.5 py-1.5 text-[11px] font-bold text-stone-200 hover:bg-stone-700"
                          >
                            Swap Saved
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Inspector: Photo Editor, Card Editor, OR Video Trim/FX Panel */}
          {selectedItem && selectedItem.kind === 'photo' ? (
            <PhotoSlideEditorPanel
              item={selectedItem}
              index={selectedItemIndex}
              currentTimeSec={selectedItemRelativeTime}
              transitionDurationSec={project.transitionDurationSec ?? 1}
              libraryPhotos={libraryPhotos}
              onSeekRelative={(rel) => {
                stopCardAnimation();
                setIsPlaying(false);
                setPreviewMode('trim');
                handleSeekSelectedRelative(rel);
              }}
              onUpdate={(patch) => updateTimelineItem(selectedItem.instanceId, patch)}
              onChangeTransitionDuration={(sec) =>
                setProject((prev) => ({ ...prev, transitionDurationSec: sec }))
              }
              onApplyTransitionToAll={handleApplyTransitionToAll}
              onUploadPhotoAsset={handleUploadPhotoAsset}
              onOpenPhotoCatalog={() => {
                stopPlayback();
                setCatalogModalTab('photos');
              }}
              onPreviewAnimation={() => {
                stopBgMusic();
                setPreviewMode('trim');
                setCardPreviewProgress(0);
                setIsPlaying(true);
              }}
            />
          ) : selectedItem && (selectedItem.kind === 'title' || selectedItem.kind === 'credits') ? (
            <CardEditorPanel
              item={selectedItem}
              index={selectedItemIndex}
              onUpdate={(patch) => updateTimelineItem(selectedItem.instanceId, patch)}
              onPreviewAnimation={() => {
                stopBgMusic();
                setPreviewMode('trim');
                setCardPreviewProgress(0);
                setIsPlaying(true);
              }}
              onApplyTransitionToAll={handleApplyTransitionToAll}
              onOpenAiArtStudio={() => {
                stopPlayback();
                setAiModalTab('art');
              }}
            />
          ) : (
            selectedVideoItem &&
            activeMediaItem && (
              <div className="mt-4 rounded-2xl border border-stone-800 bg-stone-900/90 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Scissors className="h-4 w-4 text-amber-400" />
                    <span className="text-xs font-extrabold text-white">
                      Clip #{selectedItemIndex + 1}: {activeMediaItem.title}
                    </span>

                    {/* Compact 2-Tab Switch: Trim & Speed vs Effects & Overlays */}
                    <div className="ml-1 flex items-center rounded-xl border border-stone-700 bg-stone-950 p-0.5 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => setVideoInspectorTab('trim')}
                        className={`rounded-lg px-2.5 py-0.5 transition ${
                          videoInspectorTab === 'trim'
                            ? 'bg-stone-800 text-amber-300'
                            : 'text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        Trim &amp; Speed
                      </button>
                      <button
                        type="button"
                        onClick={() => setVideoInspectorTab('fx')}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-0.5 transition ${
                          videoInspectorTab === 'fx'
                            ? 'bg-stone-800 text-fuchsia-300'
                            : 'text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        <Wand2 className="h-3 w-3" />
                        Effects &amp; Overlays
                        {((selectedVideoItem.filter && selectedVideoItem.filter !== 'none' ? 1 : 0) +
                          (selectedVideoItem.overlays?.length ?? 0)) > 0 && (
                          <span className="rounded-full bg-fuchsia-500 px-1.5 text-[10px] font-extrabold text-stone-950">
                            {(selectedVideoItem.filter && selectedVideoItem.filter !== 'none'
                              ? 1
                              : 0) + (selectedVideoItem.overlays?.length ?? 0)}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-stone-300">
                    <span>
                      Output:{' '}
                      <strong className="text-amber-300">
                        {getClipTrimmedDuration(selectedVideoItem).toFixed(1)}s
                      </strong>
                    </span>

                    {videoInspectorTab === 'trim' && (
                      <>
                        <button
                          type="button"
                          disabled={!canSplitSelected}
                          onClick={handleSplitSelectedClip}
                          title="Split clip at current playhead (or in half) so you can cut out the middle"
                          className="inline-flex items-center gap-1 rounded-lg bg-stone-800 px-2.5 py-1 font-sans text-[11px] font-bold text-amber-300 hover:bg-stone-700 disabled:opacity-40"
                        >
                          <SplitSquareHorizontal className="h-3.5 w-3.5" />
                          Split Clip
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            updateTimelineItem(selectedVideoItem.instanceId, {
                              trimStart: 0,
                              trimEnd: Number(selectedSourceDuration.toFixed(1)),
                              speed: 1,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-700 px-2 py-1 font-sans text-[11px] font-semibold text-stone-300 hover:bg-stone-800"
                        >
                          <RotateCcw className="h-3 w-3" /> Reset
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {videoInspectorTab === 'fx' ? (
                  <div className="mt-3">
                    <EffectsOverlaysPanel
                      filter={selectedVideoItem.filter ?? 'none'}
                      overlays={selectedVideoItem.overlays ?? []}
                      clipDurationSec={getClipTrimmedDuration(selectedVideoItem)}
                      currentTimeSec={selectedItemRelativeTime}
                      libraryPhotos={libraryPhotos}
                      onSeekRelative={(rel) => {
                        if (videoRef.current) videoRef.current.pause();
                        setIsPlaying(false);
                        setPreviewMode('trim');
                        handleSeekSelectedRelative(rel);
                      }}
                      onChangeFilter={(nextFilter) =>
                        updateTimelineItem(selectedVideoItem.instanceId, { filter: nextFilter })
                      }
                      onChangeOverlays={(nextOverlays) =>
                        updateTimelineItem(selectedVideoItem.instanceId, { overlays: nextOverlays })
                      }
                      onUploadPhotoAsset={handleUploadPhotoAsset}
                      onOpenPhotoCatalog={() => {
                        stopPlayback();
                        setCatalogModalTab('photos');
                      }}
                    />
                  </div>
                ) : (
                  <>
                    {/* Visual Kept Range Bar */}
                    <div className="relative mt-3 h-2.5 w-full overflow-hidden rounded-full bg-stone-800">
                      <div
                        className="absolute top-0 bottom-0 rounded-full bg-amber-500"
                        style={{
                          left: `${(selectedVideoItem.trimStart / selectedSourceDuration) * 100}%`,
                          width: `${Math.max(
                            2,
                            ((selectedVideoItem.trimEnd - selectedVideoItem.trimStart) /
                              selectedSourceDuration) *
                              100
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

                    {/* Sliders Row */}
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <div className="flex items-center justify-between text-[11px] font-bold text-stone-400">
                          <span>Start (In)</span>
                          <span className="font-mono text-stone-200">
                            {selectedVideoItem.trimStart.toFixed(1)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, Number((selectedVideoItem.trimEnd - 0.2).toFixed(1)))}
                          step={0.1}
                          value={selectedVideoItem.trimStart}
                          onChange={(e) => {
                            stopPlayback();
                            const val = Number(e.target.value);
                            updateTimelineItem(selectedVideoItem.instanceId, { trimStart: val });
                            if (videoRef.current) videoRef.current.currentTime = val;
                          }}
                          className="mt-1 w-full accent-amber-500"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-[11px] font-bold text-stone-400">
                          <span>End (Out)</span>
                          <span className="font-mono text-stone-200">
                            {selectedVideoItem.trimEnd.toFixed(1)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={Math.min(
                            selectedSourceDuration,
                            Number((selectedVideoItem.trimStart + 0.2).toFixed(1))
                          )}
                          max={Number(selectedSourceDuration.toFixed(1))}
                          step={0.1}
                          value={selectedVideoItem.trimEnd}
                          onChange={(e) => {
                            stopPlayback();
                            const val = Number(e.target.value);
                            updateTimelineItem(selectedVideoItem.instanceId, { trimEnd: val });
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
                              updateTimelineItem(selectedVideoItem.instanceId, {
                                volume: selectedVideoItem.volume > 0 ? 0 : 1,
                              })
                            }
                            className="inline-flex items-center gap-1 hover:text-white"
                          >
                            {selectedVideoItem.volume === 0 ? (
                              <VolumeX className="h-3.5 w-3.5 text-red-400" />
                            ) : (
                              <Volume2 className="h-3.5 w-3.5 text-stone-300" />
                            )}
                            <span>Clip Audio</span>
                          </button>
                          <span className="font-mono text-stone-200">
                            {Math.round(selectedVideoItem.volume * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={Math.round(selectedVideoItem.volume * 100)}
                          onChange={(e) => {
                            const vol = Number(e.target.value) / 100;
                            updateTimelineItem(selectedVideoItem.instanceId, { volume: vol });
                            if (videoRef.current) videoRef.current.volume = vol;
                          }}
                          className="mt-1 w-full accent-amber-500"
                        />
                      </div>
                    </div>

                    {/* Speed & Transition Row */}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-stone-800 pt-3">
                      {/* Speed Pills */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="flex items-center gap-1 text-[11px] font-bold text-stone-400">
                          <Gauge className="h-3.5 w-3.5 text-sky-400" /> Speed:
                        </span>
                        {SPEED_OPTIONS.map((spd: PlaybackSpeed) => (
                          <button
                            key={spd}
                            type="button"
                            onClick={() => {
                              updateTimelineItem(selectedVideoItem.instanceId, { speed: spd });
                              if (videoRef.current) videoRef.current.playbackRate = spd;
                            }}
                            className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-bold transition ${
                              selectedVideoItem.speed === spd
                                ? 'bg-sky-500 text-stone-950'
                                : 'bg-stone-800 text-stone-300 hover:bg-stone-700'
                            }`}
                          >
                            {spd === 0.5 ? '0.5× Slow' : spd === 2 ? '2× Fast' : `${spd}×`}
                          </button>
                        ))}
                      </div>

                      {/* Transition Selector (for items after #1) */}
                      {selectedItemIndex > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="flex items-center gap-1 text-[11px] font-bold text-stone-400">
                            <Sparkles className="h-3 w-3 text-amber-400" /> Transition In:
                          </span>
                          {(['none', 'fade-black', 'dissolve', 'wipe-left'] as TransitionType[]).map(
                            (tr) => (
                              <button
                                key={tr}
                                type="button"
                                onClick={() =>
                                  updateTimelineItem(selectedVideoItem.instanceId, {
                                    transition: tr,
                                  })
                                }
                                className={`rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                                  selectedVideoItem.transition === tr
                                    ? 'bg-amber-500 text-stone-950'
                                    : 'bg-stone-800 text-stone-300 hover:bg-stone-700'
                                }`}
                              >
                                {TRANSITION_LABELS[tr]}
                              </button>
                            )
                          )}
                          <select
                            value={project.transitionDurationSec ?? 1}
                            onChange={(e) =>
                              setProject((prev) => ({
                                ...prev,
                                transitionDurationSec: Number(
                                  e.target.value
                                ) as TransitionDurationSec,
                              }))
                            }
                            aria-label="Transition speed"
                            className="rounded-lg border border-stone-700 bg-stone-950 px-1.5 py-1 font-mono text-[10px] font-bold text-stone-300"
                          >
                            {TRANSITION_DURATION_OPTIONS.map((sec) => (
                              <option key={sec} value={sec}>
                                {sec}s
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleApplyTransitionToAll(selectedVideoItem.transition)}
                            className="rounded-lg border border-stone-700 px-2 py-1 text-[10px] font-semibold text-stone-400 hover:bg-stone-800 hover:text-stone-200"
                          >
                            Apply to all
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )
          )}
        </main>

        <MusicPanel
          libraryRoot={libraryRoot}
          music={project.music}
          voiceover={
            project.voiceover ?? {
              fileName: null,
              displayName: 'No Voiceover',
              volume: 1,
              startAtSec: 0.3,
            }
          }
          totalMovieDurationSec={totalDurationSec}
          selectedSceneStartSec={selectedSceneStartSec}
          selectedSceneLabel={selectedSceneLabel}
          libraryTracks={libraryTracks}
          onChangeMusic={(nextMusic) =>
            setProject((prev) => ({ ...prev, music: nextMusic }))
          }
          onChangeVoiceover={(nextVo) =>
            setProject((prev) => ({ ...prev, voiceover: nextVo }))
          }
          onImportMusicFile={handleImportMusicFile}
          onDeleteLibraryTrack={handleDeleteLibraryTrack}
          onOpenAiMusic={() => {
            stopPlayback();
            setAiModalTab('music');
          }}
          onOpenAiVoiceover={() => {
            stopPlayback();
            setAiModalTab('voiceover');
          }}
          onOpenAudioCatalog={() => {
            stopPlayback();
            setCatalogModalTab('audio');
          }}
          onInsertStandaloneVoIntro={handleInsertStandaloneVoIntro}
        />
      </div>

      {/* Bottom Storyboard Timeline */}
      <TimelineStrip
        clips={project.clips}
        mediaMap={mediaMap}
        libraryRoot={libraryRoot}
        libraryPhotos={libraryPhotos}
        selectedInstanceId={selectedInstanceId}
        activePlaybackIndex={previewMode === 'movie' && isPlaying ? moviePlayIndex : null}
        onSelectClip={(id) => {
          stopPlayback();
          setSelectedInstanceId(id);
          const picked = project.clips.find((c) => c.instanceId === id);
          if (picked && picked.kind !== 'video') {
            setCardPreviewProgress(picked.kind === 'credits' ? 0.42 : 1);
          }
        }}
        onMoveClip={handleMoveClip}
        onDuplicateClip={handleDuplicateClip}
        onRemoveClip={handleRemoveClip}
        onCycleTransition={(instanceId, nextTr) =>
          updateTimelineItem(instanceId, { transition: nextTr })
        }
        onAddTitleCard={handleAddTitleCard}
        onAddCreditsCard={handleAddCreditsCard}
        onAddPhotoFile={handleAddPhotoFile}
        onAddExistingPhoto={handleAddExistingPhoto}
      />

      {/* Phase 4: Gemini AI Studio Modal */}
      {aiModalTab && (
        <AiStudioModal
          libraryRoot={libraryRoot}
          aspectPreset={project.aspectPreset}
          movieTitle={project.title}
          clipTitles={project.clips
            .filter((c): c is VideoTimelineItem => c.kind === 'video')
            .map((c) => mediaMap.get(c.mediaItemId)?.title || '')
            .filter(Boolean)}
          hasSelectedCard={Boolean(
            selectedItem && (selectedItem.kind === 'title' || selectedItem.kind === 'credits')
          )}
          initialTab={aiModalTab}
          onApplyCardArt={(artFileName) => {
            if (
              selectedItem &&
              (selectedItem.kind === 'title' || selectedItem.kind === 'credits')
            ) {
              updateTimelineItem(selectedItem.instanceId, { backgroundArtFileName: artFileName });
            } else {
              const card = createTitleCardItem({
                headline: project.title.trim() || 'My Camp Snap Movie',
                backgroundArtFileName: artFileName,
                transition: 'none',
              });
              setProject((prev) => ({ ...prev, clips: [card, ...prev.clips] }));
              setSelectedInstanceId(card.instanceId);
            }
          }}
          onApplyMusicTrack={(fileName, displayName) => {
            setProject((prev) => ({
              ...prev,
              music: {
                ...prev.music,
                kind: 'library',
                trackId: fileName,
                trackName: displayName,
                startOffsetSec: 0,
              },
            }));
          }}
          onApplyVoiceover={(fileName, displayName) => {
            setProject((prev) => ({
              ...prev,
              voiceover: {
                fileName,
                displayName,
                volume: 1,
                startAtSec: 0.3,
              },
            }));
          }}
          onApplyMovieTitle={(newTitle, newSubtitle) => {
            setProject((prev) => ({
              ...prev,
              title: newTitle,
              clips: prev.clips.map((c, idx) =>
                idx === 0 && c.kind === 'title'
                  ? { ...c, headline: newTitle, subtitle: newSubtitle }
                  : c
              ),
            }));
          }}
          onMusicLibraryChanged={async () => {
            const updatedList = await listLibraryMusic(libraryRoot);
            setLibraryTracks(updatedList);
          }}
          onClose={() => setAiModalTab(null)}
        />
      )}

      {/* Photos & Audio Catalog Modal */}
      {catalogModalTab && (
        <MediaCatalogModal
          libraryRoot={libraryRoot}
          initialTab={catalogModalTab}
          onAddPhotoAsSlide={(photo) => handleAddExistingPhoto(photo)}
          onAddPhotoAsPiP={
            selectedItem && (selectedItem.kind === 'video' || selectedItem.kind === 'photo')
              ? (photo) => handleAddPhotoAsPiPFromCatalog(photo)
              : undefined
          }
          onSelectMusicTrack={(track) =>
            setProject((prev) => ({
              ...prev,
              music: {
                ...prev.music,
                kind: 'library',
                trackId: track.fileName,
                trackName: track.displayName,
                startOffsetSec: 0,
              },
            }))
          }
          onSelectVoiceoverTrack={(track) =>
            setProject((prev) => ({
              ...prev,
              voiceover: {
                fileName: track.fileName,
                displayName: track.displayName,
                volume: prev.voiceover?.volume ?? 1,
                startAtSec: prev.voiceover?.startAtSec ?? 0.3,
              },
            }))
          }
          onCatalogChanged={async () => {
            const [nextPhotos, nextTracks] = await Promise.all([
              listLibraryPhotos(libraryRoot),
              listLibraryMusic(libraryRoot),
            ]);
            setLibraryPhotos(nextPhotos);
            setLibraryTracks(nextTracks);
          }}
          onClose={() => setCatalogModalTab(null)}
        />
      )}

      {/* Unsaved Draft Exit Guard Modal */}
      {showUnsavedExitDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-stone-800 bg-stone-900 p-6 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-white">Save your movie draft?</h3>
                <p className="text-xs text-stone-400">
                  You have unsaved changes in &ldquo;{project.title}&rdquo;.
                </p>
              </div>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-stone-300">
              If you leave without saving, your recent edits to this draft will be lost. Saving a
              draft keeps all your clips, filters, overlays, and music ready under{' '}
              <strong className="text-amber-300">Drafts</strong> for next time.
            </p>

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowUnsavedExitDialog(false)}
                className="rounded-xl border border-stone-700 bg-stone-800 px-3.5 py-2 text-xs font-bold text-stone-200 hover:bg-stone-700"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowUnsavedExitDialog(false);
                  onBack();
                }}
                className="rounded-xl border border-red-500/40 bg-red-950/70 px-3.5 py-2 text-xs font-bold text-red-200 hover:bg-red-900/70"
              >
                Leave Without Saving
              </button>
              <button
                type="button"
                onClick={handleSaveAndLeave}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-stone-950 hover:bg-amber-400"
              >
                <Save className="h-3.5 w-3.5" />
                Save Draft &amp; Leave
              </button>
            </div>
          </div>
        </div>
      )}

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
