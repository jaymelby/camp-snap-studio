import {
  Camera,
  CheckSquare,
  Clapperboard,
  Film,
  FolderOpen,
  HardDrive,
  Search,
  Settings,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { CreatorProfile, StorageStats } from '../types/library';
import { formatBytes } from '../lib/format';

export type ViewTab = 'all' | 'clips' | 'favorites' | 'reels';
export type SortMode = 'newest' | 'oldest' | 'longest' | 'largest';

interface TopBarProps {
  creators: CreatorProfile[];
  selectedCreator: string;
  onSelectCreator: (id: string) => void;
  activeTab: ViewTab;
  onSelectTab: (tab: ViewTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  sortMode: SortMode;
  onSortChange: (mode: SortMode) => void;
  storageStats: StorageStats;
  libraryFolderName: string;
  selectionMode: boolean;
  onToggleSelectionMode: () => void;
  onOpenImport: () => void;
  onOpenMovieMaker: () => void;
  onOpenCatalog: () => void;
  onOpenTrash: () => void;
  onOpenSettings: () => void;
}

export function TopBar({
  creators,
  selectedCreator,
  onSelectCreator,
  activeTab,
  onSelectTab,
  searchQuery,
  onSearchChange,
  sortMode,
  onSortChange,
  storageStats,
  libraryFolderName,
  selectionMode,
  onToggleSelectionMode,
  onOpenImport,
  onOpenMovieMaker,
  onOpenCatalog,
  onOpenTrash,
  onOpenSettings,
}: TopBarProps) {
  const isStorageHigh = storageStats.percentUsed >= 80;

  return (
    <header className="sticky top-0 z-30 border-b border-stone-200/90 bg-[#faf7f2]/95 backdrop-blur-md">
      {/* Retro Super-8 film strip accent */}
      <div className="h-2 w-full bg-stone-900">
        <div className="film-strip-bar h-full w-full" />
      </div>

      <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
        {/* Primary Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-stone-900 text-amber-400 shadow-sm ring-1 ring-stone-800">
              <Film className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-extrabold tracking-tight text-stone-900 sm:text-xl">
                  Camp Snap 8
                </h1>
                <span className="rounded-md bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-amber-800">
                  Studio
                </span>
              </div>
              <p className="text-xs text-stone-500">
                Local library · <span className="font-mono text-stone-700">{libraryFolderName}</span>
              </p>
            </div>
          </div>

          {/* Primary Actions */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            {/* Storage Meter */}
            <button
              type="button"
              onClick={onOpenSettings}
              title="Library storage & settings"
              className={`hidden items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition md:flex ${
                isStorageHigh
                  ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                  : 'border-stone-200 bg-white text-stone-700 hover:border-stone-300 hover:bg-stone-50'
              }`}
            >
              <HardDrive className="h-3.5 w-3.5 shrink-0" />
              <div className="flex flex-col items-start leading-tight">
                <span className="font-mono text-[11px] font-semibold">
                  {formatBytes(storageStats.totalBytes)} / {Math.round(storageStats.budgetBytes / (1024 ** 3))} GB
                </span>
                <div className="mt-0.5 h-1 w-20 overflow-hidden rounded-full bg-stone-200">
                  <div
                    className={`h-full rounded-full ${
                      isStorageHigh ? 'bg-red-500' : 'bg-amber-500'
                    }`}
                    style={{ width: `${Math.max(2, storageStats.percentUsed)}%` }}
                  />
                </div>
              </div>
            </button>

            {/* Photos & Audio Catalog Button */}
            <button
              type="button"
              onClick={onOpenCatalog}
              title="Browse saved Photos & Audio catalog"
              className="flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-sm font-medium text-stone-700 transition hover:border-stone-300 hover:bg-stone-50"
            >
              <FolderOpen className="h-4 w-4 text-amber-600" />
              <span className="hidden lg:inline">Photos &amp; Audio</span>
            </button>

            {/* Trash Button */}
            <button
              type="button"
              onClick={onOpenTrash}
              title="Trash"
              className="relative flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-sm font-medium text-stone-700 transition hover:border-stone-300 hover:bg-stone-50"
            >
              <Trash2 className="h-4 w-4" />
              <span className="hidden sm:inline">Trash</span>
              {storageStats.trashCount > 0 && (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-stone-900 px-1.5 font-mono text-[11px] font-bold text-white">
                  {storageStats.trashCount}
                </span>
              )}
            </button>

            {/* Settings Button */}
            <button
              type="button"
              onClick={onOpenSettings}
              title="Settings & Camera Test"
              className="flex items-center justify-center rounded-xl border border-stone-200 bg-white p-2.5 text-stone-700 transition hover:border-stone-300 hover:bg-stone-50"
            >
              <Settings className="h-4 w-4" />
            </button>

            {/* Movie Maker CTA */}
            <button
              type="button"
              onClick={onOpenMovieMaker}
              className="flex items-center gap-2 rounded-xl bg-stone-900 px-3.5 py-2.5 text-sm font-bold text-amber-300 shadow-sm transition hover:bg-stone-800 active:scale-[0.98]"
            >
              <Clapperboard className="h-4 w-4" />
              <span className="hidden sm:inline">Movie Maker</span>
            </button>

            {/* Import from Camera CTA */}
            <button
              type="button"
              onClick={onOpenImport}
              className="flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-stone-950 shadow-sm transition hover:bg-amber-400 active:scale-[0.98]"
            >
              <Camera className="h-4 w-4 stroke-[2.5]" />
              <span>Import from Camera</span>
            </button>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-stone-200/70 pt-3">
          {/* Left: Creator pills + Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* View Tabs */}
            <div className="mr-1.5 flex items-center rounded-xl bg-stone-200/70 p-0.5">
              <button
                type="button"
                onClick={() => onSelectTab('all')}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  activeTab === 'all'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('clips')}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  activeTab === 'clips'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                Clips
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('reels')}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  activeTab === 'reels'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Film className="h-3.5 w-3.5" />
                Movies
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('favorites')}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  activeTab === 'favorites'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                Favorites
              </button>
            </div>

            {/* Creator Filter Pills */}
            <button
              type="button"
              onClick={() => onSelectCreator('all')}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                selectedCreator === 'all'
                  ? 'bg-stone-900 text-white shadow-xs'
                  : 'border border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
              }`}
            >
              Everyone
            </button>
            {creators.map((creator) => {
              const active = selectedCreator === creator.id;
              return (
                <button
                  key={creator.id}
                  type="button"
                  onClick={() => onSelectCreator(creator.id)}
                  style={active ? { backgroundColor: creator.color } : undefined}
                  className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'text-white shadow-xs'
                      : 'border border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                  }`}
                >
                  <span>{creator.emoji}</span>
                  <span>{creator.name}</span>
                </button>
              );
            })}
          </div>

          {/* Right: Select Toggle + Search + Sort */}
          <div className="flex flex-1 items-center justify-end gap-2 sm:flex-initial">
            <button
              type="button"
              onClick={onToggleSelectionMode}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
                selectionMode
                  ? 'border-amber-500 bg-amber-100 text-amber-900'
                  : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              <span>{selectionMode ? 'Done Selecting' : 'Select'}</span>
            </button>

            <div className="relative flex-1 sm:w-52 sm:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search title or #tag..."
                className="w-full rounded-xl border border-stone-200 bg-white py-1.5 pl-8 pr-7 text-xs text-stone-800 placeholder:text-stone-400 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="relative flex items-center">
              <SlidersHorizontal className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-stone-400" />
              <select
                value={sortMode}
                onChange={(e) => onSortChange(e.target.value as SortMode)}
                aria-label="Sort videos"
                className="rounded-xl border border-stone-200 bg-white py-1.5 pl-8 pr-3 text-xs font-medium text-stone-700 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="longest">Longest first</option>
                <option value="largest">Largest file</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
