import { useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileVideo,
  HardDrive,
  Loader2,
  Plus,
  Scissors,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { CreatorProfile, MediaItem } from '../types/library';
import { formatBytes, formatDateTime, formatDuration } from '../lib/format';
import { getMediaFile, loadThumbnailFile } from '../lib/fs/libraryRepository';
import { loadAiSettings } from '../lib/ai/budgetGuard';
import { suggestClipTitleAndTags } from '../lib/ai/geminiClient';

interface VideoPlayerModalProps {
  item: MediaItem;
  creators: CreatorProfile[];
  libraryRoot: FileSystemDirectoryHandle;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onUpdateItem: (itemId: string, patch: Partial<MediaItem>) => Promise<void>;
  onOpenFrameReview: (item: MediaItem) => void;
  onEditInMovieMaker: (item: MediaItem) => void;
  onTrashItem: (itemId: string) => Promise<void>;
  onClose: () => void;
}

export function VideoPlayerModal({
  item,
  creators,
  libraryRoot,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onUpdateItem,
  onOpenFrameReview,
  onEditInMovieMaker,
  onTrashItem,
  onClose,
}: VideoPlayerModalProps) {
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState(item.title);
  const [titleSavedFlash, setTitleSavedFlash] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [isTrashing, setIsTrashing] = useState(false);
  const [aiSuggesting, setAiSuggesting] = useState(false);
  const [aiSuggestError, setAiSuggestError] = useState<string | null>(null);
  const aiSettings = loadAiSettings();
  const aiAvailable = Boolean(aiSettings.enabled && aiSettings.apiKey.trim() && item.thumbFileName);

  async function handleAiSuggestTitle() {
    if (!item.thumbFileName) return;
    setAiSuggestError(null);
    setAiSuggesting(true);
    try {
      const thumbFile = await loadThumbnailFile(libraryRoot, item.thumbFileName);
      if (!thumbFile) {
        setAiSuggestError('No thumbnail found for this clip.');
        return;
      }
      const suggestion = await suggestClipTitleAndTags({
        libraryRoot,
        thumbnailFile: thumbFile,
        currentTitle: item.title,
      });
      const mergedTags = Array.from(new Set([...item.tags, ...suggestion.tags]));
      setTitleDraft(suggestion.title);
      await onUpdateItem(item.id, { title: suggestion.title, tags: mergedTags });
      setTitleSavedFlash(true);
      window.setTimeout(() => setTitleSavedFlash(false), 1400);
    } catch (err) {
      setAiSuggestError(err instanceof Error ? err.message : 'AI suggestion failed.');
    } finally {
      setAiSuggesting(false);
    }
  }

  // Sync draft state when navigating between clips
  useEffect(() => {
    setTitleDraft(item.title);
    setConfirmTrash(false);
    setTagDraft('');
  }, [item.id, item.title]);

  // Load video blob URL cleanly
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setVideoUrl(null);
    setLoadError(null);

    getMediaFile(libraryRoot, item)
      .then((file) => {
        if (cancelled) return;
        if (!file) {
          setLoadError('Video file could not be found on disk.');
          return;
        }
        objectUrl = URL.createObjectURL(file);
        setVideoUrl(objectUrl);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed to read video file.');
        }
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [libraryRoot, item.id, item.relativePath]);

  // Keyboard navigation
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === 'Escape') {
        onClose();
      } else if (!isInput && e.key === 'ArrowLeft' && hasPrev) {
        onPrev();
      } else if (!isInput && e.key === 'ArrowRight' && hasNext) {
        onNext();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hasPrev, hasNext, onPrev, onNext, onClose]);

  async function commitTitle() {
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === item.title) {
      setTitleDraft(item.title);
      return;
    }
    await onUpdateItem(item.id, { title: trimmed });
    setTitleSavedFlash(true);
    window.setTimeout(() => setTitleSavedFlash(false), 1200);
  }

  async function handleAddTag(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = tagDraft.trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, '-');
    if (!cleaned || item.tags.includes(cleaned)) {
      setTagDraft('');
      return;
    }
    await onUpdateItem(item.id, { tags: [...item.tags, cleaned] });
    setTagDraft('');
  }

  async function handleRemoveTag(tagToRemove: string) {
    await onUpdateItem(item.id, { tags: item.tags.filter((t) => t !== tagToRemove) });
  }

  async function handleConfirmTrash() {
    setIsTrashing(true);
    try {
      await onTrashItem(item.id);
      onClose();
    } finally {
      setIsTrashing(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/85 p-3 backdrop-blur-sm sm:p-5">
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-stone-800 bg-stone-950 text-stone-100 shadow-2xl lg:flex-row">
        {/* Left: Video Theater */}
        <div className="relative flex flex-1 flex-col items-center justify-center bg-black p-2 sm:p-4">
          {/* Top bar over video */}
          <div className="absolute left-3 right-3 top-3 z-10 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!hasPrev}
                onClick={onPrev}
                title="Previous clip (Left arrow)"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-stone-900/80 text-white backdrop-blur-xs transition hover:bg-stone-800 disabled:opacity-30"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                disabled={!hasNext}
                onClick={onNext}
                title="Next clip (Right arrow)"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-stone-900/80 text-white backdrop-blur-xs transition hover:bg-stone-800 disabled:opacity-30"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close video player"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-stone-900/80 text-white backdrop-blur-xs transition hover:bg-stone-800 lg:hidden"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Video Viewport */}
          <div className="flex h-[46vh] w-full items-center justify-center lg:h-[78vh]">
            {loadError ? (
              <div className="max-w-sm rounded-2xl border border-red-800/60 bg-red-950/60 p-5 text-center text-sm text-red-200">
                {loadError}
              </div>
            ) : !videoUrl ? (
              <Loader2 className="h-9 w-9 animate-spin text-amber-400" />
            ) : (
              <video
                key={videoUrl}
                src={videoUrl}
                controls
                autoPlay
                playsInline
                className="max-h-full max-w-full rounded-xl bg-black shadow-xl"
              />
            )}
          </div>
        </div>

        {/* Right: Inspector Panel */}
        <aside className="flex w-full flex-col justify-between border-t border-stone-800 bg-stone-900 p-5 lg:w-88 lg:border-l lg:border-t-0">
          <div className="space-y-5 overflow-y-auto pr-1">
            {/* Close + Favorite */}
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => onUpdateItem(item.id, { favorite: !item.favorite })}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                  item.favorite
                    ? 'bg-amber-400 text-stone-950'
                    : 'border border-stone-700 bg-stone-800 text-stone-200 hover:bg-stone-700'
                }`}
              >
                <Star className={`h-3.5 w-3.5 ${item.favorite ? 'fill-current' : ''}`} />
                {item.favorite ? 'Favorited' : 'Favorite'}
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="hidden h-9 w-9 items-center justify-center rounded-xl text-stone-400 hover:bg-stone-800 hover:text-white lg:flex"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Editable Title */}
            <div>
              <label className="mb-1.5 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-stone-400">
                <span>Clip Title</span>
                {titleSavedFlash && (
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    <Check className="h-3 w-3" /> Saved
                  </span>
                )}
              </label>
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm font-bold text-white focus:border-amber-400 focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpenFrameReview(item)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/15 px-2.5 py-1 text-[11px] font-bold text-fuchsia-200 hover:bg-fuchsia-500/25"
                >
                  <Sparkles className="h-3 w-3" />
                  Review 4 Frames &amp; Auto-Tag
                </button>
                {aiAvailable && (
                  <button
                    type="button"
                    disabled={aiSuggesting}
                    onClick={handleAiSuggestTitle}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2 py-1 text-[11px] font-semibold text-stone-300 hover:bg-stone-700 disabled:opacity-50"
                  >
                    {aiSuggesting ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                    {aiSuggesting ? 'Thinking...' : 'Quick Tag'}
                  </button>
                )}
              </div>
              {aiSuggestError && (
                <p className="mt-1 text-[11px] text-red-400">{aiSuggestError}</p>
              )}
            </div>

            {/* Creator Switcher */}
            <div>
              <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-stone-400">
                Filmed By
              </span>
              <div className="flex flex-wrap gap-1.5">
                {creators.map((creator) => {
                  const active = item.creator === creator.id;
                  return (
                    <button
                      key={creator.id}
                      type="button"
                      onClick={() => onUpdateItem(item.id, { creator: creator.id })}
                      style={
                        active
                          ? { backgroundColor: creator.color, borderColor: creator.color }
                          : undefined
                      }
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                        active
                          ? 'text-white'
                          : 'border-stone-700 bg-stone-800/80 text-stone-300 hover:bg-stone-700'
                      }`}
                    >
                      <span>{creator.emoji}</span>
                      <span>{creator.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tags */}
            <div>
              <span className="mb-1.5 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-stone-400">
                <Tag className="h-3 w-3" /> Tags
              </span>
              <div className="flex flex-wrap gap-1.5">
                {item.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2.5 py-1 text-xs font-medium text-stone-200"
                  >
                    #{tag}
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      className="text-stone-400 hover:text-white"
                      aria-label={`Remove tag ${tag}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
              <form onSubmit={handleAddTag} className="mt-2 flex gap-1.5">
                <input
                  type="text"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  placeholder="Add tag (e.g. vacation)..."
                  className="flex-1 rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs text-white placeholder:text-stone-500 focus:border-amber-400 focus:outline-none"
                />
                <button
                  type="submit"
                  className="flex items-center justify-center rounded-xl bg-stone-800 px-3 py-1.5 text-xs font-bold text-stone-200 hover:bg-stone-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>

            {/* File Details */}
            <div className="space-y-2 rounded-2xl border border-stone-800 bg-stone-950/70 p-3.5 text-xs text-stone-400">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5" /> Captured
                </span>
                <span className="font-medium text-stone-200">{formatDateTime(item.capturedAt)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5" /> Duration
                </span>
                <span className="font-mono text-stone-200">{formatDuration(item.durationSec)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <FileVideo className="h-3.5 w-3.5" /> Frame
                </span>
                <span className="font-mono text-stone-200">
                  {item.width && item.height
                    ? `${item.width}×${item.height} (${item.aspectRatio})`
                    : item.aspectRatio}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <HardDrive className="h-3.5 w-3.5" /> Size
                </span>
                <span className="font-mono text-stone-200">{formatBytes(item.fileSize)}</span>
              </div>
              <div className="truncate border-t border-stone-800 pt-2 font-mono text-[10px] text-stone-500">
                {item.relativePath}
              </div>
            </div>
          </div>

          {/* Edit & Trash Footer */}
          <div className="mt-4 space-y-2 border-t border-stone-800 pt-4">
            <button
              type="button"
              onClick={() => onEditInMovieMaker(item)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-extrabold text-stone-950 transition hover:bg-amber-400"
            >
              <Scissors className="h-3.5 w-3.5" />
              Trim / Edit in Movie Maker
            </button>

            {!confirmTrash ? (
              <button
                type="button"
                onClick={() => setConfirmTrash(true)}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-stone-700 bg-stone-800/70 px-4 py-2.5 text-xs font-bold text-stone-300 transition hover:border-red-800 hover:bg-red-950/60 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Move to Trash
              </button>
            ) : (
              <div className="rounded-xl border border-red-800/70 bg-red-950/60 p-3">
                <p className="text-xs font-medium text-red-200">
                  Move this clip to Trash? You can restore it anytime from Trash.
                </p>
                <div className="mt-2.5 flex gap-2">
                  <button
                    type="button"
                    disabled={isTrashing}
                    onClick={handleConfirmTrash}
                    className="flex-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-500 disabled:opacity-50"
                  >
                    {isTrashing ? 'Moving...' : 'Yes, Move to Trash'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmTrash(false)}
                    className="rounded-lg bg-stone-800 px-3 py-1.5 text-xs font-semibold text-stone-300 hover:bg-stone-700"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
