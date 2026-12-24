import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Film,
  Scissors,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { MediaItem } from '../../types/library';
import { getClipTrimmedDuration, type TimelineClip } from '../../types/editor';
import { formatDuration } from '../../lib/format';
import { useThumbnailUrl } from '../../hooks/useThumbnailUrl';

interface TimelineStripProps {
  clips: TimelineClip[];
  mediaMap: Map<string, MediaItem>;
  libraryRoot: FileSystemDirectoryHandle;
  selectedInstanceId: string | null;
  activePlaybackIndex: number | null;
  onSelectClip: (instanceId: string) => void;
  onMoveClip: (index: number, direction: -1 | 1) => void;
  onDuplicateClip: (index: number) => void;
  onRemoveClip: (instanceId: string) => void;
}

function TimelineCard({
  clip,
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
}: {
  clip: TimelineClip;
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
}) {
  const thumbUrl = useThumbnailUrl(libraryRoot, mediaItem?.thumbFileName ?? null);
  const trimmedDur = getClipTrimmedDuration(clip);
  const isTrimmed =
    mediaItem &&
    (clip.trimStart > 0.05 || (mediaItem.durationSec > 0 && clip.trimEnd < mediaItem.durationSec - 0.05));

  return (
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
      {/* Thumbnail */}
      <div className="relative h-22 w-full bg-black">
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={mediaItem?.title ?? 'Clip'}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-stone-600">
            <Film className="h-6 w-6" />
          </div>
        )}

        {/* Order badge */}
        <span className="absolute left-1.5 top-1.5 rounded-md bg-stone-950/85 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
          #{index + 1}
        </span>

        {/* Remove button */}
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

        {/* Trimmed indicator + Duration */}
        <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between">
          <span className="flex items-center gap-1 rounded bg-stone-950/80 px-1 py-0.5 text-[10px] text-stone-300">
            {clip.volume === 0 ? (
              <VolumeX className="h-3 w-3 text-red-400" />
            ) : (
              <Volume2 className="h-3 w-3 text-stone-300" />
            )}
            {isTrimmed && <Scissors className="h-2.5 w-2.5 text-amber-400" />}
          </span>
          <span className="rounded bg-stone-950/85 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
            {formatDuration(trimmedDur)}
          </span>
        </div>
      </div>

      {/* Title & Reorder controls */}
      <div className="flex items-center justify-between gap-1 px-2 py-1.5">
        <p className="truncate text-[11px] font-bold text-stone-200">
          {mediaItem?.title ?? 'Missing Clip'}
        </p>
      </div>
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
          title="Duplicate clip"
          className="rounded p-1 text-stone-400 hover:bg-stone-800 hover:text-white"
        >
          <Copy className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

export function TimelineStrip({
  clips,
  mediaMap,
  libraryRoot,
  selectedInstanceId,
  activePlaybackIndex,
  onSelectClip,
  onMoveClip,
  onDuplicateClip,
  onRemoveClip,
}: TimelineStripProps) {
  return (
    <div className="border-t border-stone-800 bg-stone-950">
      <div className="h-1.5 w-full bg-stone-900">
        <div className="film-strip-bar h-full w-full" />
      </div>
      <div className="px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-stone-400">
            Storyboard Timeline ({clips.length} {clips.length === 1 ? 'clip' : 'clips'})
          </span>
          <span className="text-[11px] text-stone-500">
            Click any clip to trim it · Use arrows to reorder
          </span>
        </div>

        {clips.length === 0 ? (
          <div className="flex h-28 items-center justify-center rounded-2xl border border-dashed border-stone-800 text-xs text-stone-500">
            Click <strong className="mx-1 text-amber-400">+</strong> on any clip in the left panel
            to start stitching your movie!
          </div>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-1">
            {clips.map((clip, idx) => (
              <TimelineCard
                key={clip.instanceId}
                clip={clip}
                index={idx}
                total={clips.length}
                mediaItem={mediaMap.get(clip.mediaItemId)}
                libraryRoot={libraryRoot}
                selected={selectedInstanceId === clip.instanceId}
                isCurrentlyPlaying={activePlaybackIndex === idx}
                onSelect={() => onSelectClip(clip.instanceId)}
                onMoveLeft={() => onMoveClip(idx, -1)}
                onMoveRight={() => onMoveClip(idx, 1)}
                onDuplicate={() => onDuplicateClip(idx)}
                onRemove={() => onRemoveClip(clip.instanceId)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
