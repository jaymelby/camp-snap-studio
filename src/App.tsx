import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { LibraryManifest, MediaItem } from './types/library';
import {
  checkDirectoryPermission,
  loadLibraryHandle,
  saveLibraryHandle,
} from './lib/fs/handleStore';
import {
  calculateStorageStats,
  emptyTrash,
  loadManifest,
  permanentlyDeleteItem,
  rescanLibraryFolder,
  restoreMediaItem,
  saveManifest,
  trashMediaItem,
} from './lib/fs/libraryRepository';
import { clearThumbnailCache } from './hooks/useThumbnailUrl';
import { SetupScreen } from './pages/SetupScreen';
import { TopBar, type SortMode, type ViewTab } from './components/TopBar';
import { VideoGrid } from './components/VideoGrid';
import { ImportModal } from './components/ImportModal';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { TrashModal } from './components/TrashModal';
import { SettingsModal } from './components/SettingsModal';
import { BatchActionBar } from './components/BatchActionBar';
import { FrameReviewModal } from './components/FrameReviewModal';
import { MediaCatalogModal } from './components/MediaCatalogModal';

const MovieMakerPage = lazy(() =>
  import('./pages/MovieMakerPage').then((m) => ({ default: m.MovieMakerPage }))
);

export default function App() {
  const [initializing, setInitializing] = useState(true);
  const [savedHandle, setSavedHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [libraryRoot, setLibraryRoot] = useState<FileSystemDirectoryHandle | null>(null);
  const [manifest, setManifest] = useState<LibraryManifest | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);

  // Filters & navigation
  const [selectedCreator, setSelectedCreator] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<ViewTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('newest');

  // Modals, Multi-Select & Editor mode
  const [showImport, setShowImport] = useState(false);
  const [showCatalog, setShowCatalog] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showMovieMaker, setShowMovieMaker] = useState(false);
  const [movieMakerSeedClips, setMovieMakerSeedClips] = useState<MediaItem[]>([]);
  const [playingItemId, setPlayingItemId] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedLibraryIds, setSelectedLibraryIds] = useState<Set<string>>(new Set());
  const [frameReviewIds, setFrameReviewIds] = useState<string[]>([]);

  // Startup: check if we have a remembered library folder with persistent permission
  useEffect(() => {
    let cancelled = false;

    async function boot() {
      try {
        const handle = await loadLibraryHandle();
        if (cancelled) return;
        if (handle) {
          setSavedHandle(handle);
          const perm = await checkDirectoryPermission(handle, 'readwrite', false);
          if (perm === 'granted' && !cancelled) {
            const loaded = await loadManifest(handle);
            if (!cancelled) {
              setLibraryRoot(handle);
              setManifest(loaded);
            }
          }
        }
      } catch {
        // Ignore IndexedDB errors and fall through to setup screen
      } finally {
        if (!cancelled) setInitializing(false);
      }
    }

    boot();
    return () => {
      cancelled = true;
    };
  }, []);

  async function connectToHandle(handle: FileSystemDirectoryHandle, requestPerm: boolean) {
    setSetupError(null);
    try {
      const perm = await checkDirectoryPermission(handle, 'readwrite', requestPerm);
      if (perm !== 'granted') {
        setSetupError('Please allow folder edit permission so videos can be saved to your mini PC.');
        return;
      }
      clearThumbnailCache();
      await saveLibraryHandle(handle);
      const loaded = await loadManifest(handle);
      setSavedHandle(handle);
      setLibraryRoot(handle);
      setManifest(loaded);
    } catch (err) {
      setSetupError(
        err instanceof Error ? err.message : 'Could not open the selected library folder.'
      );
    }
  }

  async function handleChooseNewLibraryFolder() {
    setSetupError(null);
    if (!window.showDirectoryPicker) {
      setSetupError('Please open Camp Snap 8 Studio in Google Chrome on ChromeOS.');
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({
        id: 'campsnap-library',
        mode: 'readwrite',
      });
      await connectToHandle(handle, true);
      setShowSettings(false);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setSetupError(
        err instanceof Error
          ? `${err.message} — Try creating a subfolder like "CampSnapLibrary" inside My Files.`
          : 'Could not select folder.'
      );
    }
  }

  async function handleReconnectSaved() {
    if (!savedHandle) return;
    await connectToHandle(savedHandle, true);
  }

  const activeItems = useMemo(
    () => (manifest ? manifest.items.filter((i) => !i.trashedAt) : []),
    [manifest]
  );

  const trashedItems = useMemo(
    () => (manifest ? manifest.items.filter((i) => i.trashedAt !== null) : []),
    [manifest]
  );

  const storageStats = useMemo(
    () =>
      manifest
        ? calculateStorageStats(manifest)
        : {
            activeBytes: 0,
            trashBytes: 0,
            totalBytes: 0,
            activeCount: 0,
            trashCount: 0,
            budgetBytes: 90 * 1024 ** 3,
            percentUsed: 0,
          },
    [manifest]
  );

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase().replace(/^#+/, '');

    const list = activeItems.filter((item) => {
      if (activeTab === 'clips' && item.kind === 'reel') return false;
      if (activeTab === 'favorites' && !item.favorite) return false;
      if (activeTab === 'reels' && item.kind !== 'reel') return false;
      if (selectedCreator !== 'all' && item.creator !== selectedCreator) return false;
      if (query) {
        const titleMatch = item.title.toLowerCase().includes(query);
        const fileMatch = item.originalFileName.toLowerCase().includes(query);
        const tagMatch = item.tags.some((t) => t.toLowerCase().includes(query));
        if (!titleMatch && !fileMatch && !tagMatch) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (sortMode) {
        case 'oldest':
          return new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime();
        case 'longest':
          return b.durationSec - a.durationSec;
        case 'largest':
          return b.fileSize - a.fileSize;
        case 'newest':
        default:
          return new Date(b.capturedAt).getTime() - new Date(a.capturedAt).getTime();
      }
    });

    return list;
  }, [activeItems, activeTab, selectedCreator, searchQuery, sortMode]);

  const playingIndex = useMemo(
    () => (playingItemId ? filteredItems.findIndex((i) => i.id === playingItemId) : -1),
    [filteredItems, playingItemId]
  );

  const playingItem = playingIndex >= 0 ? filteredItems[playingIndex] : null;

  async function handleUpdateItem(itemId: string, patch: Partial<MediaItem>) {
    if (!libraryRoot || !manifest) return;
    const next = await saveManifest(libraryRoot, {
      ...manifest,
      items: manifest.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)),
    });
    setManifest(next);
  }

  async function handleToggleFavorite(itemId: string) {
    if (!manifest) return;
    const target = manifest.items.find((i) => i.id === itemId);
    if (!target) return;
    await handleUpdateItem(itemId, { favorite: !target.favorite });
  }

  async function handleTrashItem(itemId: string) {
    if (!libraryRoot || !manifest) return;
    const next = await trashMediaItem(libraryRoot, manifest, itemId);
    setManifest(next);
  }

  async function handleRestoreItem(itemId: string) {
    if (!libraryRoot || !manifest) return;
    const next = await restoreMediaItem(libraryRoot, manifest, itemId);
    setManifest(next);
  }

  async function handlePermanentDelete(itemId: string) {
    if (!libraryRoot || !manifest) return;
    const next = await permanentlyDeleteItem(libraryRoot, manifest, itemId);
    setManifest(next);
  }

  async function handleEmptyTrash() {
    if (!libraryRoot || !manifest) return;
    const next = await emptyTrash(libraryRoot, manifest);
    setManifest(next);
  }

  async function handleUpdateBudget(budgetGb: number) {
    if (!libraryRoot || !manifest) return;
    const next = await saveManifest(libraryRoot, { ...manifest, storageBudgetGb: budgetGb });
    setManifest(next);
  }

  async function handleRescanLibrary() {
    if (!libraryRoot || !manifest) return { added: 0, removedMissing: 0 };
    const result = await rescanLibraryFolder(libraryRoot, manifest);
    setManifest(result.manifest);
    return { added: result.added, removedMissing: result.removedMissing };
  }

  function handleToggleSelectLibraryItem(itemId: string) {
    setSelectedLibraryIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
        setSelectionMode(true);
      }
      return next;
    });
  }

  function handleClearSelection() {
    setSelectedLibraryIds(new Set());
    setSelectionMode(false);
  }

  function handleMakeMovieFromSelected() {
    if (!manifest || selectedLibraryIds.size === 0) return;
    // Order selected clips chronologically (oldest first) so a movie tells the story in order
    const chosen = manifest.items
      .filter((item) => !item.trashedAt && selectedLibraryIds.has(item.id))
      .sort((a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime());
    setMovieMakerSeedClips(chosen);
    handleClearSelection();
    setShowMovieMaker(true);
  }

  function handleOpenBatchFrameReview() {
    if (!manifest || selectedLibraryIds.size === 0) return;
    const ids = filteredItems
      .filter((i) => selectedLibraryIds.has(i.id))
      .map((i) => i.id);
    if (ids.length > 0) {
      setFrameReviewIds(ids);
      handleClearSelection();
    }
  }

  async function handleBatchAssignCreator(creatorId: string) {
    if (!libraryRoot || !manifest || selectedLibraryIds.size === 0) return;
    const next = await saveManifest(libraryRoot, {
      ...manifest,
      items: manifest.items.map((item) =>
        selectedLibraryIds.has(item.id) ? { ...item, creator: creatorId } : item
      ),
    });
    setManifest(next);
  }

  async function handleBatchAddTag(tag: string) {
    if (!libraryRoot || !manifest || selectedLibraryIds.size === 0) return;
    const next = await saveManifest(libraryRoot, {
      ...manifest,
      items: manifest.items.map((item) => {
        if (!selectedLibraryIds.has(item.id)) return item;
        if (item.tags.includes(tag)) return item;
        return { ...item, tags: [...item.tags, tag] };
      }),
    });
    setManifest(next);
  }

  async function handleBatchTrash() {
    if (!libraryRoot || !manifest || selectedLibraryIds.size === 0) return;
    let current = manifest;
    for (const id of selectedLibraryIds) {
      current = await trashMediaItem(libraryRoot, current, id);
    }
    setManifest(current);
    handleClearSelection();
  }

  if (initializing) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#faf7f2] text-stone-600">
        <Loader2 className="h-8 w-8 animate-spin text-amber-500" />
        <p className="mt-3 text-sm font-semibold">Opening Camp Snap 8 Studio...</p>
      </div>
    );
  }

  if (!libraryRoot || !manifest) {
    return (
      <SetupScreen
        savedFolderName={savedHandle?.name ?? null}
        errorMessage={setupError}
        onReconnectSaved={handleReconnectSaved}
        onChooseNewFolder={handleChooseNewLibraryFolder}
      />
    );
  }

  if (showMovieMaker) {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-screen flex-col items-center justify-center bg-stone-950 text-stone-300">
            <Loader2 className="h-8 w-8 animate-spin text-amber-400" />
            <p className="mt-3 text-sm font-semibold">Opening Movie Maker...</p>
          </div>
        }
      >
        <MovieMakerPage
          libraryRoot={libraryRoot}
          manifest={manifest}
          initialClips={movieMakerSeedClips}
          onManifestUpdated={setManifest}
          onOpenExportedReel={(reelItem) => {
            setShowMovieMaker(false);
            setMovieMakerSeedClips([]);
            setActiveTab('reels');
            setSelectedCreator('all');
            setSearchQuery('');
            setPlayingItemId(reelItem.id);
          }}
          onBack={() => {
            setShowMovieMaker(false);
            setMovieMakerSeedClips([]);
          }}
        />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-[#faf7f2] pb-16">
      <TopBar
        creators={manifest.creators}
        selectedCreator={selectedCreator}
        onSelectCreator={setSelectedCreator}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        sortMode={sortMode}
        onSortChange={setSortMode}
        storageStats={storageStats}
        libraryFolderName={libraryRoot.name}
        selectionMode={selectionMode}
        onToggleSelectionMode={() => {
          if (selectionMode) {
            handleClearSelection();
          } else {
            setSelectionMode(true);
          }
        }}
        onOpenImport={() => setShowImport(true)}
        onOpenMovieMaker={() => {
          setMovieMakerSeedClips([]);
          setShowMovieMaker(true);
        }}
        onOpenCatalog={() => setShowCatalog(true)}
        onOpenTrash={() => setShowTrash(true)}
        onOpenSettings={() => setShowSettings(true)}
      />

      <main className="mx-auto max-w-7xl px-4 pt-6 sm:px-6">
        <VideoGrid
          items={filteredItems}
          totalActiveCount={activeItems.length}
          creators={manifest.creators}
          libraryRoot={libraryRoot}
          activeTab={activeTab}
          sortMode={sortMode}
          selectionMode={selectionMode}
          selectedIds={selectedLibraryIds}
          onToggleSelect={handleToggleSelectLibraryItem}
          onOpenVideo={(item) => setPlayingItemId(item.id)}
          onToggleFavorite={handleToggleFavorite}
          onOpenImport={() => setShowImport(true)}
          onOpenMovieMaker={() => {
            setMovieMakerSeedClips([]);
            setShowMovieMaker(true);
          }}
          onResetFilters={() => {
            setSelectedCreator('all');
            setActiveTab('all');
            setSearchQuery('');
          }}
        />
      </main>

      <BatchActionBar
        selectedCount={selectedLibraryIds.size}
        totalVisibleCount={filteredItems.length}
        creators={manifest.creators}
        onSelectAllVisible={() =>
          setSelectedLibraryIds(new Set(filteredItems.map((i) => i.id)))
        }
        onClearSelection={handleClearSelection}
        onMakeMovie={handleMakeMovieFromSelected}
        onOpenFrameReview={handleOpenBatchFrameReview}
        onBatchAssignCreator={handleBatchAssignCreator}
        onBatchAddTag={handleBatchAddTag}
        onBatchTrash={handleBatchTrash}
      />

      {showImport && (
        <ImportModal
          libraryRoot={libraryRoot}
          manifest={manifest}
          creators={manifest.creators}
          onManifestUpdated={setManifest}
          onClose={() => setShowImport(false)}
        />
      )}

      {showCatalog && (
        <MediaCatalogModal
          libraryRoot={libraryRoot}
          onClose={() => setShowCatalog(false)}
        />
      )}

      {playingItem && (
        <VideoPlayerModal
          item={playingItem}
          creators={manifest.creators}
          libraryRoot={libraryRoot}
          hasPrev={playingIndex > 0}
          hasNext={playingIndex >= 0 && playingIndex < filteredItems.length - 1}
          onPrev={() => {
            if (playingIndex > 0) setPlayingItemId(filteredItems[playingIndex - 1].id);
          }}
          onNext={() => {
            if (playingIndex < filteredItems.length - 1) {
              setPlayingItemId(filteredItems[playingIndex + 1].id);
            }
          }}
          onUpdateItem={handleUpdateItem}
          onOpenFrameReview={(clip) => {
            setPlayingItemId(null);
            setFrameReviewIds([clip.id]);
          }}
          onEditInMovieMaker={(clipToEdit) => {
            setPlayingItemId(null);
            setMovieMakerSeedClips([clipToEdit]);
            setShowMovieMaker(true);
          }}
          onTrashItem={handleTrashItem}
          onClose={() => setPlayingItemId(null)}
        />
      )}

      {showTrash && (
        <TrashModal
          trashedItems={trashedItems}
          onRestore={handleRestoreItem}
          onPermanentDelete={handlePermanentDelete}
          onEmptyTrash={handleEmptyTrash}
          onClose={() => setShowTrash(false)}
        />
      )}

      {showSettings && (
        <SettingsModal
          libraryRoot={libraryRoot}
          libraryFolderName={libraryRoot.name}
          manifest={manifest}
          storageStats={storageStats}
          onUpdateBudget={handleUpdateBudget}
          onRescanLibrary={handleRescanLibrary}
          onSwitchLibraryFolder={handleChooseNewLibraryFolder}
          onClose={() => setShowSettings(false)}
        />
      )}

      {frameReviewIds.length > 0 && (
        <FrameReviewModal
          items={frameReviewIds
            .map((id) => manifest.items.find((i) => i.id === id))
            .filter((i): i is MediaItem => Boolean(i))}
          libraryRoot={libraryRoot}
          onUpdateItem={handleUpdateItem}
          onClose={() => setFrameReviewIds([])}
        />
      )}
    </div>
  );
}
