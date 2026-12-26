import { Camera, Clapperboard, Film } from 'lucide-react';
import type { CreatorProfile, MediaItem } from '../types/library';
import type { SortMode, ViewTab } from './TopBar';
import { formatMonthHeading } from '../lib/format';
import { VideoCard } from './VideoCard';

interface VideoGridProps {
  items: MediaItem[];
  totalActiveCount: number;
  creators: CreatorProfile[];
  libraryRoot: FileSystemDirectoryHandle;
  activeTab: ViewTab;
  sortMode: SortMode;
  selectionMode: boolean;
  selectedIds: Set<string>;
  onToggleSelect: (itemId: string) => void;
  onOpenVideo: (item: MediaItem) => void;
  onToggleFavorite: (itemId: string) => void;
  onOpenImport: () => void;
  onOpenMovieMaker: () => void;
  onResetFilters: () => void;
}

export function VideoGrid({
  items,
  totalActiveCount,
  creators,
  libraryRoot,
  activeTab,
  sortMode,
  selectionMode,
  selectedIds,
  onToggleSelect,
  onOpenVideo,
  onToggleFavorite,
  onOpenImport,
  onOpenMovieMaker,
  onResetFilters,
}: VideoGridProps) {
  const creatorMap = new Map(creators.map((c) => [c.id, c]));

  // Movies tab empty state
  if (activeTab === 'reels' && items.length === 0) {
    return (
      <div className="mx-auto mt-10 max-w-lg rounded-3xl border border-dashed border-stone-300 bg-white/90 p-10 text-center shadow-xs">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-stone-900 text-amber-400 shadow-md">
          <Clapperboard className="h-7 w-7" />
        </div>
        <h2 className="mt-4 text-lg font-extrabold text-stone-900">
          Make Your First Camp Snap Movie!
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-stone-600">
          Trim your best moments, stitch clips together into a movie reel, and add background music.
          Exported MP4 movies save straight to your{' '}
          <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs text-stone-800">reels/</code>{' '}
          folder and appear right here.
        </p>
        <button
          type="button"
          onClick={onOpenMovieMaker}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-extrabold text-stone-950 shadow-xs transition hover:bg-amber-400"
        >
          <Clapperboard className="h-4 w-4" />
          Open Movie Maker
        </button>
      </div>
    );
  }

  // Brand-new empty library
  if (totalActiveCount === 0) {
    return (
      <div className="mx-auto mt-10 max-w-xl rounded-3xl border border-stone-200 bg-white p-10 text-center shadow-sm">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-stone-900 text-amber-400 shadow-md">
          <Camera className="h-8 w-8" />
        </div>
        <h2 className="mt-5 text-2xl font-extrabold tracking-tight text-stone-900">
          Ready for your first Camp Snap 8 reel!
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-stone-600">
          Plug your Camp Snap 8 into the mini PC with a USB-C cable, then click below to copy your
          videos safely onto the computer and clear the camera for next time.
        </p>
        <button
          type="button"
          onClick={onOpenImport}
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-6 py-3 text-sm font-bold text-stone-950 shadow-sm transition hover:bg-amber-400 active:scale-[0.98]"
        >
          <Camera className="h-4 w-4 stroke-[2.5]" />
          Import Videos from Camera
        </button>
      </div>
    );
  }

  // Filtered empty state
  if (items.length === 0) {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-3xl border border-stone-200 bg-white p-8 text-center">
        <Film className="mx-auto h-10 w-10 text-stone-300" />
        <h3 className="mt-3 text-base font-bold text-stone-900">No matching videos</h3>
        <p className="mt-1 text-sm text-stone-500">
          Try clearing your search or switching creator filters.
        </p>
        <button
          type="button"
          onClick={onResetFilters}
          className="mt-4 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
        >
          Show All Videos
        </button>
      </div>
    );
  }

  // Group by month when sorted chronologically
  const groupByMonth = sortMode === 'newest' || sortMode === 'oldest';
  if (!groupByMonth) {
    return (
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {items.map((item) => (
          <VideoCard
            key={item.id}
            item={item}
            creator={creatorMap.get(item.creator)}
            libraryRoot={libraryRoot}
            selectionMode={selectionMode}
            isSelected={selectedIds.has(item.id)}
            onToggleSelect={onToggleSelect}
            onOpen={onOpenVideo}
            onToggleFavorite={onToggleFavorite}
          />
        ))}
      </div>
    );
  }

  const groups = new Map<string, MediaItem[]>();
  for (const item of items) {
    const heading = formatMonthHeading(item.capturedAt);
    const list = groups.get(heading);
    if (list) list.push(item);
    else groups.set(heading, [item]);
  }

  return (
    <div className="space-y-8">
      {Array.from(groups.entries()).map(([monthHeading, monthItems]) => (
        <section key={monthHeading}>
          <div className="mb-3.5 flex items-baseline justify-between border-b border-stone-200/80 pb-2">
            <h2 className="text-base font-extrabold tracking-tight text-stone-900">
              {monthHeading}
            </h2>
            <span className="font-mono text-xs text-stone-500">
              {monthItems.length} {monthItems.length === 1 ? 'video' : 'videos'}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {monthItems.map((item) => (
              <VideoCard
                key={item.id}
                item={item}
                creator={creatorMap.get(item.creator)}
                libraryRoot={libraryRoot}
                selectionMode={selectionMode}
                isSelected={selectedIds.has(item.id)}
                onToggleSelect={onToggleSelect}
                onOpen={onOpenVideo}
                onToggleFavorite={onToggleFavorite}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
