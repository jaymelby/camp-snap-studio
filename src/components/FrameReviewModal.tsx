import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  Image as ImageIcon,
  Loader2,
  ShieldCheck,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import type { MediaItem } from '../types/library';
import { formatDuration } from '../lib/format';
import { getMediaFile, saveThumbnailBlob } from '../lib/fs/libraryRepository';
import { extractClipFilmstripFrames, type FilmstripFrame } from '../lib/fs/videoMetadata';
import {
  computeBudgetStatus,
  ESTIMATED_COST_USD,
  loadAiSettings,
  syncUsageLedgerFromDisk,
  type AiBudgetStatus,
} from '../lib/ai/budgetGuard';
import { analyzeClipFramesWithGemini } from '../lib/ai/geminiClient';
import { invalidateThumbnailCache } from '../hooks/useThumbnailUrl';

interface FrameReviewModalProps {
  items: MediaItem[];
  libraryRoot: FileSystemDirectoryHandle;
  onUpdateItem: (itemId: string, patch: Partial<MediaItem>) => Promise<void>;
  onClose: () => void;
}

interface PreviewFrame extends FilmstripFrame {
  url: string;
}

export function FrameReviewModal({
  items,
  libraryRoot,
  onUpdateItem,
  onClose,
}: FrameReviewModalProps) {
  const [currentIdx, setCurrentIdx] = useState(0);
  const currentItem = items[currentIdx];

  const [frames, setFrames] = useState<PreviewFrame[]>([]);
  const [loadingFrames, setLoadingFrames] = useState(true);
  const [selectedCoverIdx, setSelectedCoverIdx] = useState<number | null>(null);
  const [aiRecommendedIdx, setAiRecommendedIdx] = useState<number | null>(null);

  const [titleDraft, setTitleDraft] = useState(currentItem?.title ?? '');
  const [suggestedTags, setSuggestedTags] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<Set<string>>(
    () => new Set(currentItem?.tags ?? [])
  );
  const [sceneSummary, setSceneSummary] = useState<string>('');

  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const [budgetStatus, setBudgetStatus] = useState<AiBudgetStatus | null>(null);
  const [hasKey, setHasKey] = useState(false);

  async function refreshBudget() {
    const settings = loadAiSettings();
    setHasKey(Boolean(settings.enabled && settings.apiKey.trim()));
    const ledger = await syncUsageLedgerFromDisk(libraryRoot);
    setBudgetStatus(computeBudgetStatus(settings, ledger));
  }

  useEffect(() => {
    refreshBudget();
  }, [libraryRoot]);

  // Pull 4 frames whenever current clip changes
  useEffect(() => {
    if (!currentItem) return;
    let cancelled = false;
    const createdUrls: string[] = [];

    setLoadingFrames(true);
    setError(null);
    setSelectedCoverIdx(null);
    setAiRecommendedIdx(null);
    setSceneSummary('');
    setTitleDraft(currentItem.title);
    setSuggestedTags([]);
    setSelectedTags(new Set(currentItem.tags));

    getMediaFile(libraryRoot, currentItem)
      .then((file) => {
        if (!file) throw new Error('Video file could not be read from disk.');
        return extractClipFilmstripFrames(file, 4);
      })
      .then((extracted) => {
        if (cancelled) return;
        const wrapped = extracted.map((f) => {
          const url = URL.createObjectURL(f.blob);
          createdUrls.push(url);
          return { ...f, url };
        });
        setFrames(wrapped);
      })
      .catch((err) => {
        if (!cancelled) {
          setFrames([]);
          setError(err instanceof Error ? err.message : 'Failed to extract video frames.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingFrames(false);
      });

    return () => {
      cancelled = true;
      for (const u of createdUrls) URL.revokeObjectURL(u);
    };
  }, [libraryRoot, currentItem?.id]);

  if (!currentItem) return null;

  async function handleAnalyzeFrames() {
    if (frames.length === 0) return;
    setError(null);
    setAnalyzing(true);
    try {
      const result = await analyzeClipFramesWithGemini({
        libraryRoot,
        frames: frames.map((f) => f.blob),
        currentTitle: titleDraft,
      });
      setTitleDraft(result.title);
      setSceneSummary(result.summary);
      setSuggestedTags(result.tags);
      setSelectedTags((prev) => new Set([...prev, ...result.tags]));
      setAiRecommendedIdx(result.bestFrameIndex);
      setSelectedCoverIdx(result.bestFrameIndex);
      await refreshBudget();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gemini frame analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  }

  function toggleTag(tag: string) {
    setSelectedTags((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  }

  async function handleSaveCurrent(advanceToNext: boolean) {
    setSaving(true);
    setError(null);
    try {
      let thumbFileName = currentItem.thumbFileName;
      if (selectedCoverIdx !== null && frames[selectedCoverIdx]) {
        thumbFileName = thumbFileName || `${currentItem.id}.jpg`;
        await saveThumbnailBlob(libraryRoot, thumbFileName, frames[selectedCoverIdx].blob);
        invalidateThumbnailCache(thumbFileName);
      }

      await onUpdateItem(currentItem.id, {
        title: titleDraft.trim() || currentItem.title,
        tags: Array.from(selectedTags),
        thumbFileName,
      });

      setSavedIds((prev) => new Set(prev).add(currentItem.id));

      if (advanceToNext && currentIdx < items.length - 1) {
        setCurrentIdx((i) => i + 1);
      } else if (advanceToNext && items.length === 1) {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save changes.');
    } finally {
      setSaving(false);
    }
  }

  const allTagChips = Array.from(new Set([...currentItem.tags, ...suggestedTags]));
  const isBatch = items.length > 1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-stone-800 bg-stone-900 text-stone-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-800 bg-stone-950 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-fuchsia-500 text-stone-950">
              <Film className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-white">
                Frame Review &amp; AI Auto-Tag
                {isBatch && (
                  <span className="ml-2 rounded-full bg-stone-800 px-2.5 py-0.5 font-mono text-xs text-amber-300">
                    Clip {currentIdx + 1} of {items.length}
                  </span>
                )}
              </h2>
              <p className="text-xs text-stone-400">
                Pick the sharpest cover thumbnail and let Gemini analyze all 4 frames for a title &amp;
                #tags
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-stone-400 hover:bg-stone-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Budget Strip */}
        {budgetStatus && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800 bg-stone-950/60 px-6 py-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-stone-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Spend Limiter:{' '}
              <strong className="font-mono text-amber-300">
                ${budgetStatus.monthSpentUsd.toFixed(2)} / ${budgetStatus.monthlyBudgetUsd.toFixed(2)}
              </strong>{' '}
              this month
            </span>
            <span className="font-mono text-[11px] text-stone-400">
              {budgetStatus.todayCount}/{budgetStatus.dailyRequestLimit} used today · Sends only 4
              small JPEGs (never raw MP4)
            </span>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {error && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-red-800 bg-red-950/70 p-3.5 text-xs text-red-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <p>{error}</p>
            </div>
          )}

          {/* 4-Frame Filmstrip */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-stone-200">
                <ImageIcon className="h-4 w-4 text-amber-400" />
                Sampled Video Frames — Click any frame to set as Cover Thumbnail
              </span>
              {savedIds.has(currentItem.id) && (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400">
                  <Check className="h-3.5 w-3.5" /> Saved
                </span>
              )}
            </div>

            {loadingFrames ? (
              <div className="flex h-36 items-center justify-center rounded-2xl border border-stone-800 bg-stone-950 text-xs text-stone-400">
                <Loader2 className="mr-2 h-5 w-5 animate-spin text-amber-400" />
                Pulling 4 frames from {currentItem.originalFileName}...
              </div>
            ) : frames.length === 0 ? (
              <div className="rounded-2xl border border-stone-800 bg-stone-950 p-6 text-center text-xs text-stone-400">
                Could not pull frames from this video file.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {frames.map((frame, idx) => {
                  const isPicked = selectedCoverIdx === idx;
                  const isAiPick = aiRecommendedIdx === idx;
                  return (
                    <button
                      key={frame.timestampSec}
                      type="button"
                      onClick={() => setSelectedCoverIdx(idx)}
                      className={`group relative overflow-hidden rounded-2xl border-2 bg-black text-left transition ${
                        isPicked
                          ? 'border-amber-400 ring-2 ring-amber-400/30'
                          : 'border-stone-800 hover:border-stone-600'
                      }`}
                    >
                      <div className="aspect-video w-full bg-black">
                        <img
                          src={frame.url}
                          alt={`Frame ${idx + 1} at ${formatDuration(frame.timestampSec)}`}
                          className="h-full w-full object-contain"
                        />
                      </div>
                      <span className="absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                        {formatDuration(frame.timestampSec)}
                      </span>
                      {isPicked && (
                        <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-extrabold text-stone-950">
                          <Check className="h-3 w-3 stroke-[3]" /> Cover
                        </span>
                      )}
                      {isAiPick && !isPicked && (
                        <span className="absolute left-1.5 top-1.5 rounded-full bg-fuchsia-500/90 px-2 py-0.5 text-[10px] font-bold text-white">
                          ✨ AI Pick
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* AI Analyze Action */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-800 bg-stone-950/80 p-4">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-extrabold text-white">
                Auto-Generate Title, #Tags &amp; Best Cover Frame
              </p>
              <p className="mt-0.5 text-[11px] text-stone-400">
                {hasKey
                  ? 'Gemini reviews all 4 frames together to understand the action in your clip.'
                  : 'Add your Gemini API key in Settings to unlock AI suggestions (you can still pick a cover frame above offline!).'}
              </p>
            </div>
            <button
              type="button"
              disabled={!hasKey || analyzing || loadingFrames || frames.length === 0}
              onClick={handleAnalyzeFrames}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-fuchsia-500 px-4 py-2.5 text-xs font-extrabold text-stone-950 shadow-sm transition hover:brightness-110 disabled:opacity-40"
            >
              {analyzing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Reviewing 4 frames...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" /> Analyze with Gemini (~$
                  {ESTIMATED_COST_USD['smart-title'].toFixed(3)})
                </>
              )}
            </button>
          </div>

          {/* Editable Title + Summary + Toggleable Tag Chips */}
          <div className="space-y-3 rounded-2xl border border-stone-800 bg-stone-950/60 p-4">
            {sceneSummary && (
              <p className="rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/10 px-3 py-2 text-xs text-fuchsia-200">
                <strong>AI Scene Note:</strong> {sceneSummary}
              </p>
            )}

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-stone-400">
                Clip Title
              </label>
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                className="w-full rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-sm font-bold text-white focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div>
              <span className="mb-1.5 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-stone-400">
                <Tag className="h-3 w-3" /> Tags (click to toggle on/off)
              </span>
              {allTagChips.length === 0 ? (
                <p className="text-xs text-stone-500">
                  Click <strong>Analyze with Gemini</strong> above to generate tag suggestions.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {allTagChips.map((tag) => {
                    const active = selectedTags.has(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => toggleTag(tag)}
                        className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold transition ${
                          active
                            ? 'bg-amber-500 text-stone-950'
                            : 'border border-stone-700 bg-stone-900 text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        {active && <Check className="h-3 w-3 stroke-[3]" />}#{tag}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-800 bg-stone-950 px-6 py-4">
          <div className="flex items-center gap-2">
            {isBatch && (
              <>
                <button
                  type="button"
                  disabled={currentIdx === 0 || saving}
                  onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-bold text-stone-200 hover:bg-stone-800 disabled:opacity-35"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={currentIdx >= items.length - 1 || saving}
                  onClick={() => setCurrentIdx((i) => Math.min(items.length - 1, i + 1))}
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-bold text-stone-200 hover:bg-stone-800 disabled:opacity-35"
                >
                  Skip <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-stone-700 px-4 py-2 text-xs font-semibold text-stone-300 hover:bg-stone-800"
            >
              Done
            </button>
            <button
              type="button"
              disabled={saving || loadingFrames}
              onClick={() => handleSaveCurrent(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-5 py-2 text-xs font-extrabold text-stone-950 hover:bg-emerald-400 disabled:opacity-40"
            >
              <Check className="h-4 w-4 stroke-[2.5]" />
              {saving
                ? 'Saving...'
                : isBatch && currentIdx < items.length - 1
                  ? 'Save & Next Clip →'
                  : 'Save Changes'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
