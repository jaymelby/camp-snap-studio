import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Film,
  Gauge,
  Image as ImageIcon,
  Scissors,
  ScrollText,
  Sparkles,
  Type,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import type { MediaItem } from '../../types/library';
import {
  getClipTrimmedDuration,
  TRANSITION_LABELS,
  type LibraryPhotoAsset,
  type TimelineItem,
  type TransitionType,
} from '../../types/editor';
import { formatDuration } from '../../lib/format';
import { CARD_THEMES } from '../../lib/editor/cardRenderer';
import { VIDEO_FILTERS } from '../../lib/editor/effectsRenderer';
import { getLibraryPhotoFile } from '../../lib/editor/projectRepository';
import { useThumbnailUrl } from '../../hooks/useThumbnailUrl';

interface TimelineStripProps {
  clips: TimelineItem[];
  mediaMap: Map<string, MediaItem>;
  libraryRoot: FileSystemDirectoryHandle;
  libraryPhotos: LibraryPhotoAsset[];
  selectedInstanceId: string | null;
  activePlaybackIndex: number | null;
  onSelectClip: (instanceId: string) => void;
  onMoveClip: (index: number, direction: -1 | 1) => void;
  onDuplicateClip: (index: number) => void;
  onRemoveClip: (instanceId: string) => void;
  onCycleTransition: (instanceId: string, next: TransitionType) => void;
  onAddTitleCard: () => void;
  onAddCreditsCard: () => void;
  onAddPhotoFile: (file: File) => void;
  onAddExistingPhoto: (photo: LibraryPhotoAsset) => void;
}

const TRANSITION_ORDER: TransitionType[] = ['none', 'fade-black', 'dissolve', 'wipe-left'];

function shortTransitionLabel(tr: TransitionType): string {
  switch (tr) {
    case 'fade-black':
      return 'Fade';
    case 'dissolve':
      return 'Mix';
    case 'wipe-left':
      return 'Wipe';
    default:
      return 'Cut';
  }
}

function usePhotoThumbUrl(libraryRoot: FileSystemDirectoryHandle, photoFileName: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!photoFileName) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    getLibraryPhotoFile(libraryRoot, photoFileName).then((file) => {
      if (cancelled || !file) return;
      objectUrl = URL.createObjectURL(file);
      setUrl(objectUrl);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [libraryRoot, photoFileName]);
  return url;
}

function TimelineCard({
  item,
  index,
  total,
  mediaItem,
  libraryRoot,
  selected,
  isCurrentlyPlaying,
  onSelect,
  onMoveLeft,
  onMoveRight,
  onDuplicate,
  onRemove,
  onCycleTransition,
}: {
  item: TimelineItem;
  index: number;
  total: number;
  mediaItem: MediaItem | undefined;
  libraryRoot: FileSystemDirectoryHandle;
  selected: boolean;
  isCurrentlyPlaying: boolean;
  onSelect: () => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onCycleTransition: () => void;
}) {
  const thumbUrl = useThumbnailUrl(
    libraryRoot,
    item.kind === 'video' ? (mediaItem?.thumbFileName ?? null) : null
  );
  const photoThumbUrl = usePhotoThumbUrl(
    libraryRoot,
    item.kind === 'photo' ? item.photoFileName : null
  );
  const trimmedDur = getClipTrimmedDuration(item);
  const isTrimmed =
    item.kind === 'video' &&
    mediaItem &&
    (item.trimStart > 0.05 ||
      (mediaItem.durationSec > 0 && item.trimEnd < mediaItem.durationSec - 0.05));

  const cardTheme =
    item.kind === 'title' || item.kind === 'credits'
      ? (CARD_THEMES[item.style] ?? CARD_THEMES.super8)
      : null;

  const fxCount =
    item.kind === 'video' || item.kind === 'photo'
      ? (item.filter && item.filter !== 'none' ? 1 : 0) + (item.overlays?.length ?? 0)
      : 0;

  const cssFilter =
    item.kind === 'video' || item.kind === 'photo'
      ? VIDEO_FILTERS[item.filter ?? 'none'].cssFilter
      : 'none';

  const displayTitle =
    item.kind === 'title'
      ? item.headline.trim() || 'Narration Intro'
      : item.kind === 'credits'
        ? item.heading || 'End Credits'
        : item.kind === 'photo'
          ? item.displayName || 'Photo Slide'
          : mediaItem?.title ?? 'Missing Clip';

  return (
    <div className="flex shrink-0 items-center gap-2">
      {/* Clickable transition pill between previous item and this item */}
      {index > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onCycleTransition();
          }}
          title={`Transition: ${TRANSITION_LABELS[item.transition]} (click to change)`}
          className={`flex flex-col items-center justify-center rounded-lg border px-1.5 py-1.5 text-[9px] font-bold uppercase tracking-wide transition ${
            item.transition === 'none'
              ? 'border-stone-800 bg-stone-900/70 text-stone-500 hover:border-stone-600 hover:text-stone-300'
              : 'border-amber-500/50 bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
          }`}
        >
          <Sparkles className="h-3 w-3" />
          <span className="mt-0.5">{shortTransitionLabel(item.transition)}</span>
        </button>
      )}

      <div
        onClick={onSelect}
        className={`group relative flex w-44 shrink-0 cursor-pointer flex-col overflow-hidden rounded-2xl border-2 transition ${
          isCurrentlyPlaying
            ? 'border-emerald-400 bg-stone-900 shadow-lg shadow-emerald-500/15'
            : selected
              ? 'border-amber-400 bg-stone-900 shadow-md shadow-amber-500/10'
              : 'border-stone-800 bg-stone-900/80 hover:border-stone-600'
        }`}
      >
        {/* Visual Preview Area */}
        {item.kind === 'video' ? (
          <div className="relative h-18 w-full bg-black">
            {thumbUrl ? (
              <img
                src={thumbUrl}
                alt={displayTitle}
                style={{ filter: cssFilter }}
                className="h-full w-full object-contain"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-stone-600">
                <Film className="h-6 w-6" />
              </div>
            )}

            <span className="absolute left-1.5 top-1.5 rounded-md bg-stone-950/85 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
              #{index + 1}
            </span>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
              title="Remove from movie"
              className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-stone-950/80 text-stone-300 hover:bg-red-600 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>

            <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1 rounded bg-stone-950/80 px-1 py-0.5 text-[10px] text-stone-300">
                {item.volume === 0 ? (
                  <VolumeX className="h-3 w-3 text-red-400" />
                ) : (
                  <Volume2 className="h-3 w-3 text-stone-300" />
                )}
                {isTrimmed && <Scissors className="h-2.5 w-2.5 text-amber-400" />}
                {item.speed !== 1 && (
                  <span className="inline-flex items-center gap-0.5 font-mono text-[9px] font-bold text-sky-300">
                    <Gauge className="h-2.5 w-2.5" />
                    {item.speed}×
                  </span>
                )}
                {fxCount > 0 && (
                  <span className="inline-flex items-center gap-0.5 font-mono text-[9px] font-bold text-fuchsia-300">
                    <Wand2 className="h-2.5 w-2.5" />
                    {fxCount}
                  </span>
                )}
              </span>
              <span className="rounded bg-stone-950/85 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                {formatDuration(trimmedDur)}
              </span>
            </div>
          </div>
        ) : item.kind === 'photo' ? (
          <div className="relative h-18 w-full bg-stone-950">
            {photoThumbUrl ? (
              <img
                src={photoThumbUrl}
                alt={displayTitle}
                style={{ filter: cssFilter }}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-emerald-500/60">
                <ImageIcon className="h-6 w-6" />
              </div>
            )}

            <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-md bg-stone-950/85 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-emerald-300">
              <ImageIcon className="h-2.5 w-2.5" /> Photo
            </span>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
              title="Remove photo slide"
              className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-stone-950/80 text-stone-300 hover:bg-red-600 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>

            <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between">
              {fxCount > 0 ? (
                <span className="inline-flex items-center gap-0.5 rounded bg-stone-950/80 px-1 py-0.5 font-mono text-[9px] font-bold text-fuchsia-300">
                  <Wand2 className="h-2.5 w-2.5" />
                  {fxCount}
                </span>
              ) : (
                <span />
              )}
              <span className="rounded bg-stone-950/85 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                {formatDuration(trimmedDur)}
              </span>
            </div>
          </div>
        ) : (
          <div
            className="relative flex h-18 w-full flex-col items-center justify-center px-3 text-center"
            style={{
              background: cardTheme
                ? `linear-gradient(180deg, ${cardTheme.bgTop}, ${cardTheme.bgBottom})`
                : '#1c1917',
            }}
          >
            <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-md bg-stone-950/80 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-amber-300">
              {item.kind === 'title' ? (
                <>
                  <Type className="h-2.5 w-2.5" /> Title
                </>
              ) : (
                <>
                  <ScrollText className="h-2.5 w-2.5" /> Credits
                </>
              )}
            </span>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
              title="Remove card"
              className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-stone-950/80 text-stone-300 hover:bg-red-600 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>

            <p
              className="line-clamp-2 text-xs font-extrabold leading-tight"
              style={{ color: cardTheme?.headlineColor ?? '#fff' }}
            >
              {displayTitle}
            </p>
            <span className="absolute bottom-1.5 right-1.5 rounded bg-stone-950/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
              {formatDuration(trimmedDur)}
            </span>
          </div>
        )}

        {/* Title */}
        <div className="flex items-center justify-between gap-1 px-2 py-1.5">
          <p className="truncate text-[11px] font-bold text-stone-200">{displayTitle}</p>
        </div>

        {/* Reorder controls */}
        <div className="flex items-center justify-between border-t border-stone-800 px-1.5 py-1">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              disabled={index === 0}
              onClick={(e) => {
                e.stopPropagation();
                onMoveLeft();
              }}
              title="Move left"
              className="rounded p-1 text-stone-400 hover:bg-stone-800 hover:text-white disabled:opacity-25"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={index === total - 1}
              onClick={(e) => {
                e.stopPropagation();
                onMoveRight();
              }}
              title="Move right"
              className="rounded p-1 text-stone-400 hover:bg-stone-800 hover:text-white disabled:opacity-25"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDuplicate();
            }}
            title="Duplicate item"
            className="rounded p-1 text-stone-400 hover:bg-stone-800 hover:text-white"
          >
            <Copy className="h-3 w-3" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function TimelineStrip({
  clips,
  mediaMap,
  libraryRoot,
  libraryPhotos,
  selectedInstanceId,
  activePlaybackIndex,
  onSelectClip,
  onMoveClip,
  onDuplicateClip,
  onRemoveClip,
  onCycleTransition,
  onAddTitleCard,
  onAddCreditsCard,
  onAddPhotoFile,
  onAddExistingPhoto,
}: TimelineStripProps) {
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [showPhotoMenu, setShowPhotoMenu] = useState(false);

  return (
    <div className="sticky bottom-0 z-20 shrink-0 border-t border-stone-800 bg-stone-950/98 shadow-[0_-8px_24px_rgba(0,0,0,0.45)] backdrop-blur-md">
      <input
        ref={photoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) {
            setShowPhotoMenu(false);
            onAddPhotoFile(file);
          }
        }}
      />
      <div className="h-1.5 w-full bg-stone-900">
        <div className="film-strip-bar h-full w-full" />
      </div>
      <div className="px-4 py-2.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-stone-400">
              Storyboard ({clips.length} {clips.length === 1 ? 'item' : 'items'})
            </span>
            <span className="hidden text-[11px] text-stone-500 sm:inline">
              · Click any item to trim, add filters, call-outs, stickers, or photo slides
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  if (libraryPhotos.length === 0) {
                    photoInputRef.current?.click();
                  } else {
                    setShowPhotoMenu((s) => !s);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-[11px] font-bold text-emerald-300 transition hover:border-emerald-500/60 hover:bg-stone-800"
              >
                <ImageIcon className="h-3.5 w-3.5" />+ Photo
              </button>

              {showPhotoMenu && libraryPhotos.length > 0 && (
                <div className="absolute bottom-full right-0 z-30 mb-2 w-56 rounded-2xl border border-stone-700 bg-stone-900 p-2 shadow-2xl">
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="mb-1.5 flex w-full items-center gap-1.5 rounded-xl bg-stone-800 px-3 py-2 text-left text-xs font-bold text-emerald-300 hover:bg-stone-700"
                  >
                    <Upload className="h-3.5 w-3.5" /> Upload New Photo...
                  </button>
                  <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-stone-500">
                    Saved Photos ({libraryPhotos.length})
                  </p>
                  <div className="max-h-40 space-y-1 overflow-y-auto">
                    {libraryPhotos.map((p) => (
                      <button
                        key={p.fileName}
                        type="button"
                        onClick={() => {
                          setShowPhotoMenu(false);
                          onAddExistingPhoto(p);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-stone-200 hover:bg-stone-800"
                      >
                        <span className="truncate font-semibold">{p.displayName}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onAddTitleCard}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-[11px] font-bold text-amber-300 transition hover:border-amber-500/60 hover:bg-stone-800"
            >
              <Type className="h-3.5 w-3.5" />+ Title Card
            </button>
            <button
              type="button"
              onClick={onAddCreditsCard}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-[11px] font-bold text-amber-300 transition hover:border-amber-500/60 hover:bg-stone-800"
            >
              <ScrollText className="h-3.5 w-3.5" />+ End Credits
            </button>
          </div>
        </div>

        {clips.length === 0 ? (
          <div className="flex h-22 items-center justify-center rounded-2xl border border-dashed border-stone-800 text-xs text-stone-500">
            Click <strong className="mx-1 text-amber-400">+</strong> on clips on the left, or add a{' '}
            <strong className="mx-1 text-emerald-400">+ Photo</strong> or{' '}
            <strong className="mx-1 text-amber-400">+ Title Card</strong> above to start your movie!
          </div>
        ) : (
          <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
            {clips.map((item, idx) => (
              <TimelineCard
                key={item.instanceId}
                item={item}
                index={idx}
                total={clips.length}
                mediaItem={item.kind === 'video' ? mediaMap.get(item.mediaItemId) : undefined}
                libraryRoot={libraryRoot}
                selected={selectedInstanceId === item.instanceId}
                isCurrentlyPlaying={activePlaybackIndex === idx}
                onSelect={() => onSelectClip(item.instanceId)}
                onMoveLeft={() => onMoveClip(idx, -1)}
                onMoveRight={() => onMoveClip(idx, 1)}
                onDuplicate={() => onDuplicateClip(idx)}
                onRemove={() => onRemoveClip(item.instanceId)}
                onCycleTransition={() => {
                  const nextIdx =
                    (TRANSITION_ORDER.indexOf(item.transition) + 1) % TRANSITION_ORDER.length;
                  onCycleTransition(item.instanceId, TRANSITION_ORDER[nextIdx]);
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
