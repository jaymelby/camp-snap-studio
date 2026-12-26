import { Check, Film, Play, Star } from 'lucide-react';
import type { CreatorProfile, MediaItem } from '../types/library';
import { formatBytes, formatDuration, formatShortDate } from '../lib/format';
import { useThumbnailUrl } from '../hooks/useThumbnailUrl';

interface VideoCardProps {
  item: MediaItem;
  creator: CreatorProfile | undefined;
  libraryRoot: FileSystemDirectoryHandle;
  selectionMode: boolean;
  isSelected: boolean;
  onToggleSelect: (itemId: string) => void;
  onOpen: (item: MediaItem) => void;
  onToggleFavorite: (itemId: string) => void;
}

export function VideoCard({
  item,
  creator,
  libraryRoot,
  selectionMode,
  isSelected,
  onToggleSelect,
  onOpen,
  onToggleFavorite,
}: VideoCardProps) {
  const thumbUrl = useThumbnailUrl(libraryRoot, item.thumbFileName);

  function handleCardClick() {
    if (selectionMode) {
      onToggleSelect(item.id);
    } else {
      onOpen(item);
    }
  }

  return (
    <article
      onClick={handleCardClick}
      className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border-2 bg-white shadow-xs transition duration-200 hover:-translate-y-0.5 hover:shadow-md ${
        isSelected
          ? 'border-amber-500 ring-2 ring-amber-400/30'
          : 'border-stone-200/90 hover:border-amber-300'
      }`}
    >
      {/* Thumbnail Viewport */}
      <div className="relative aspect-video w-full overflow-hidden bg-stone-900">
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={item.title}
            loading="lazy"
            className="h-full w-full object-contain transition duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-stone-500">
            <Film className="h-8 w-8 opacity-60" />
            <span className="font-mono text-[10px] uppercase tracking-wider">MP4 Clip</span>
          </div>
        )}

        {/* Play overlay on hover (hidden when selecting) */}
        {!selectionMode && (
          <div className="absolute inset-0 flex items-center justify-center bg-stone-950/0 transition group-hover:bg-stone-950/25">
            <div className="flex h-12 w-12 scale-90 items-center justify-center rounded-full bg-amber-500/95 text-stone-950 opacity-0 shadow-lg transition group-hover:scale-100 group-hover:opacity-100">
              <Play className="ml-0.5 h-5 w-5 fill-current" />
            </div>
          </div>
        )}

        {/* Top-left: Multi-Select Checkbox + Aspect Ratio Chip */}
        <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(item.id);
            }}
            aria-label={isSelected ? 'Deselect video' : 'Select video'}
            className={`flex h-6 w-6 items-center justify-center rounded-full border-2 transition ${
              isSelected
                ? 'border-amber-400 bg-amber-500 text-stone-950 shadow-sm'
                : selectionMode
                  ? 'border-white/80 bg-stone-950/60 text-transparent hover:border-amber-300'
                  : 'border-white/75 bg-stone-950/55 text-transparent opacity-0 hover:border-amber-300 group-hover:opacity-100'
            }`}
          >
            <Check className="h-3.5 w-3.5 stroke-[3]" />
          </button>

          {item.aspectRatio !== 'Other' && (
            <span className="rounded-md bg-stone-950/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-stone-200 backdrop-blur-xs">
              {item.aspectRatio}
            </span>
          )}
        </div>

        {/* Favorite Star Button */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(item.id);
          }}
          aria-label={item.favorite ? 'Remove from favorites' : 'Add to favorites'}
          className={`absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-xs transition ${
            item.favorite
              ? 'bg-amber-400/95 text-stone-950 shadow-sm'
              : 'bg-stone-950/55 text-white/80 opacity-0 hover:bg-stone-950/80 hover:text-amber-300 group-hover:opacity-100'
          }`}
        >
          <Star className={`h-4 w-4 ${item.favorite ? 'fill-current' : ''}`} />
        </button>

        {/* Duration Badge */}
        {item.durationSec > 0 && (
          <span className="absolute bottom-2.5 right-2.5 rounded-md bg-stone-950/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-white backdrop-blur-xs">
            {formatDuration(item.durationSec)}
          </span>
        )}
      </div>

      {/* Metadata Body */}
      <div className="flex flex-1 flex-col justify-between p-3.5">
        <div>
          <h3 className="line-clamp-1 text-sm font-bold text-stone-900 group-hover:text-amber-700">
            {item.title}
          </h3>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-stone-500">
            <span>{formatShortDate(item.capturedAt)}</span>
            <span className="font-mono text-[11px] text-stone-400">{formatBytes(item.fileSize)}</span>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {creator && (
            <span
              style={{
                backgroundColor: `${creator.color}18`,
                color: creator.color,
              }}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold"
            >
              <span>{creator.emoji}</span>
              <span>{creator.name}</span>
            </span>
          )}
          {item.tags.slice(0, 2).map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600"
            >
              #{tag}
            </span>
          ))}
          {item.tags.length > 2 && (
            <span className="text-[11px] font-medium text-stone-400">
              +{item.tags.length - 2}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
