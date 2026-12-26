import { useMemo, useState } from 'react';
import { Film, Plus, Search, Star } from 'lucide-react';
import type { CreatorProfile, MediaItem } from '../../types/library';
import { formatDuration } from '../../lib/format';
import { useThumbnailUrl } from '../../hooks/useThumbnailUrl';

interface ClipPickerPanelProps {
  items: MediaItem[];
  creators: CreatorProfile[];
  libraryRoot: FileSystemDirectoryHandle;
  timelineUsageCounts: Map<string, number>;
  onAddClip: (item: MediaItem) => void;
}

function ClipPickerRow({
  item,
  libraryRoot,
  usedCount,
  onAdd,
}: {
  item: MediaItem;
  libraryRoot: FileSystemDirectoryHandle;
  usedCount: number;
  onAdd: () => void;
}) {
  const thumbUrl = useThumbnailUrl(libraryRoot, item.thumbFileName);

  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-stone-800 bg-stone-900/90 p-2 transition hover:border-stone-700">
      <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-black">
        {thumbUrl ? (
          <img src={thumbUrl} alt={item.title} className="h-full w-full object-contain" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-stone-600">
            <Film className="h-4 w-4" />
          </div>
        )}
        {item.durationSec > 0 && (
          <span className="absolute bottom-0.5 right-0.5 rounded bg-black/80 px-1 font-mono text-[9px] text-white">
            {formatDuration(item.durationSec)}
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-bold text-stone-100">{item.title}</p>
        <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-stone-400">
          {item.kind === 'reel' && (
            <span className="rounded bg-fuchsia-500/20 px-1 font-mono text-[9px] font-bold uppercase text-fuchsia-300">
              Movie
            </span>
          )}
          <span className="font-mono">{item.aspectRatio}</span>
          {item.favorite && <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />}
          {usedCount > 0 && (
            <span className="rounded bg-amber-500/20 px-1 font-mono font-bold text-amber-300">
              ×{usedCount}
            </span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onAdd}
        title="Add clip to movie timeline"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-stone-950 transition hover:bg-amber-400 active:scale-95"
      >
        <Plus className="h-4 w-4 stroke-[2.5]" />
      </button>
    </div>
  );
}

const INCLUDE_REELS_STORAGE_KEY = 'campsnap_moviemaker_include_reels_v1';

function readIncludeReelsPref(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(INCLUDE_REELS_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function ClipPickerPanel({
  items,
  creators,
  libraryRoot,
  timelineUsageCounts,
  onAddClip,
}: ClipPickerPanelProps) {
  const [creatorFilter, setCreatorFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [includeExportedMovies, setIncludeExportedMovies] = useState<boolean>(readIncludeReelsPref);

  const exportedMovieCount = useMemo(
    () => items.filter((item) => !item.trashedAt && item.kind === 'reel').length,
    [items]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (item.trashedAt) return false;
      if (!includeExportedMovies && item.kind === 'reel') return false;
      if (creatorFilter !== 'all' && item.creator !== creatorFilter) return false;
      if (q) {
        const hit =
          item.title.toLowerCase().includes(q) ||
          item.tags.some((t) => t.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [items, creatorFilter, query, includeExportedMovies]);

  function handleToggleIncludeMovies(checked: boolean) {
    setIncludeExportedMovies(checked);
    try {
      localStorage.setItem(INCLUDE_REELS_STORAGE_KEY, String(checked));
    } catch {
      // Ignore storage errors
    }
  }

  return (
    <aside className="flex min-h-0 flex-col border-b border-stone-800 bg-stone-950 lg:h-full lg:w-72 lg:shrink-0 lg:overflow-hidden lg:border-b-0 lg:border-r">
      <div className="border-b border-stone-800 p-3">
        <h2 className="text-xs font-extrabold uppercase tracking-wider text-stone-300">
          Library Clips ({filtered.length})
        </h2>

        <div className="relative mt-2">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search clips..."
            className="w-full rounded-lg border border-stone-800 bg-stone-900 py-1.5 pl-8 pr-2.5 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-400 focus:outline-none"
          />
        </div>

        <div className="mt-2 flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => setCreatorFilter('all')}
            className={`rounded-full px-2 py-0.5 text-[11px] font-bold transition ${
              creatorFilter === 'all'
                ? 'bg-amber-500 text-stone-950'
                : 'bg-stone-900 text-stone-400 hover:text-stone-200'
            }`}
          >
            All
          </button>
          {creators.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCreatorFilter(c.id)}
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold transition ${
                creatorFilter === c.id
                  ? 'bg-amber-500 text-stone-950'
                  : 'bg-stone-900 text-stone-400 hover:text-stone-200'
              }`}
            >
              {c.emoji} {c.name}
            </button>
          ))}
        </div>

        {/* Include / exclude previously exported movies */}
        <label className="mt-2.5 flex cursor-pointer items-center justify-between rounded-lg border border-stone-800/80 bg-stone-900/70 px-2.5 py-1.5 text-[11px] text-stone-300">
          <span>Include exported movies ({exportedMovieCount})</span>
          <input
            type="checkbox"
            checked={includeExportedMovies}
            onChange={(e) => handleToggleIncludeMovies(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-amber-500"
          />
        </label>
      </div>

      <div className="max-h-56 flex-1 space-y-2 overflow-y-auto p-3 lg:max-h-none">
        {filtered.length === 0 ? (
          <p className="py-6 text-center text-xs text-stone-500">No clips match your filter.</p>
        ) : (
          filtered.map((item) => (
            <ClipPickerRow
              key={item.id}
              item={item}
              libraryRoot={libraryRoot}
              usedCount={timelineUsageCounts.get(item.id) ?? 0}
              onAdd={() => onAddClip(item)}
            />
          ))
        )}
      </div>
    </aside>
  );
}
