import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Dices,
  Film,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import type { MediaItem } from '../types/library';
import { formatDuration } from '../lib/format';
import { getMediaFile, saveThumbnailBlob } from '../lib/fs/libraryRepository';
import {
  extractClipFilmstripFrames,
  type FilmstripFrame,
} from '../lib/fs/videoMetadata';
import {
  appendClipFrameHistory,
  clearClipFrameHistory,
  getClipFrameHistory,
  type ClipFrameHistory,
} from '../lib/fs/frameHistoryStore';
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
  const [extractProgress, setExtractProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [frameHistory, setFrameHistory] = useState<ClipFrameHistory | null>(null);
  const [historyResetNotice, setHistoryResetNotice] = useState(false);

  const [selectedCoverIdx, setSelectedCoverIdx] = useState<number | null>(null);
  const [aiRecommendedIdx, setAiRecommendedIdx] = useState<number | null>(null);

  const [titleDraft, setTitleDraft] = useState(currentItem?.title ?? '');
  const [suggestedTags, setSuggestedTags] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<Set<string>>(
    () => new Set(currentItem?.tags ?? [])
  );
  const [sceneSummary, setSceneSummary] = useState<string>('');

  const [analyzingPhase, setAnalyzingPhase] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const [budgetStatus, setBudgetStatus] = useState<AiBudgetStatus | null>(null);
  const [hasKey, setHasKey] = useState(false);

  const activeUrlsRef = useRef<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const revokeActiveUrls = useCallback(() => {
    for (const u of activeUrlsRef.current) URL.revokeObjectURL(u);
    activeUrlsRef.current = [];
  }, []);

  const refreshBudget = useCallback(async () => {
    const settings = loadAiSettings();
    setHasKey(Boolean(settings.enabled && settings.apiKey.trim()));
    const ledger = await syncUsageLedgerFromDisk(libraryRoot);
    setBudgetStatus(computeBudgetStatus(settings, ledger));
  }, [libraryRoot]);

  useEffect(() => {
    refreshBudget();
  }, [refreshBudget]);

  const pullFramesForItem = useCallback(
    async (item: MediaItem, mode: 'initial' | 'reroll' | 'fresh-reset') => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      revokeActiveUrls();
      setFrames([]);
      setSelectedCoverIdx(null);
      setAiRecommendedIdx(null);
      setHistoryResetNotice(false);
      setError(null);
      setExtractProgress({ done: 0, total: 1 });

      try {
        let existingHistory = await getClipFrameHistory(libraryRoot, item.id);
        if (mode === 'fresh-reset') {
          await clearClipFrameHistory(libraryRoot, item.id);
          existingHistory = { timestamps: [], rolls: 0, updatedAt: new Date().toISOString() };
        }

        // On initial open, sample fresh evenly spaced frames if never rolled before;
        // on Re-Roll, explicitly avoid every timestamp logged in frameHistory!
        const avoidTimestamps = mode === 'reroll' ? existingHistory.timestamps : [];

        const file = await getMediaFile(libraryRoot, item);
        if (!file) throw new Error('Video file could not be read from disk.');

        const result = await extractClipFilmstripFrames(file, {
          avoidTimestamps,
          signal: controller.signal,
          onProgress: (done, total, latestFrame) => {
            if (controller.signal.aborted) return;
            setExtractProgress({ done, total });
            if (latestFrame) {
              const url = URL.createObjectURL(latestFrame.blob);
              activeUrlsRef.current.push(url);
              setFrames((prev) => [...prev, { ...latestFrame, url }]);
            }
          },
        });

        if (controller.signal.aborted) return;

        const savedHistory = await appendClipFrameHistory(
          libraryRoot,
          item.id,
          result.frames.map((f) => f.timestampSec),
          result.exhaustedHistory || mode === 'fresh-reset'
        );
        setFrameHistory(savedHistory);
        if (result.exhaustedHistory) {
          setHistoryResetNotice(true);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Failed to pull video frames.');
      } finally {
        if (!controller.signal.aborted) {
          setExtractProgress(null);
        }
      }
    },
    [libraryRoot, revokeActiveUrls]
  );

  // Pull adaptive frames whenever current clip changes
  useEffect(() => {
    if (!currentItem) return;
    setSceneSummary('');
    setTitleDraft(currentItem.title);
    setSuggestedTags([]);
    setSelectedTags(new Set(currentItem.tags));
    pullFramesForItem(currentItem, 'initial');

    return () => {
      abortRef.current?.abort();
      revokeActiveUrls();
    };
  }, [currentItem?.id, pullFramesForItem, revokeActiveUrls]);

  if (!currentItem) return null;

  const isExtracting = extractProgress !== null;
  const isAnalyzing = analyzingPhase !== null;

  async function handleAnalyzeFrames() {
    if (frames.length === 0) return;
    setError(null);
    setAnalyzingPhase(`Preparing ${frames.length} frames...`);
    try {
      const result = await analyzeClipFramesWithGemini({
        libraryRoot,
        frames: frames.map((f) => f.blob),
        currentTitle: titleDraft,
        onPhase: (msg) => setAnalyzingPhase(msg),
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
      setAnalyzingPhase(null);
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
  const extractPercent = extractProgress
    ? Math.round((extractProgress.done / Math.max(1, extractProgress.total)) * 100)
    : 100;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-stone-800 bg-stone-900 text-stone-100 shadow-2xl">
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
                Samples ~1 frame every 3s (4–20 frames) · Re-Roll grabs fresh moments avoiding prior
                captures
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
              {budgetStatus.todayCount}/{budgetStatus.dailyRequestLimit} used today · Sends only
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

          {/* Filmstrip Header + Re-Roll Controls */}
          <div>
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-amber-400" />
                <span className="text-xs font-extrabold text-stone-200">
                  {frames.length > 0
                    ? `${frames.length} Sampled Frames — Click any frame to set Cover Thumbnail`
                    : 'Sampled Video Frames'}
                </span>
                {savedIds.has(currentItem.id) && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400">
                    <Check className="h-3.5 w-3.5" /> Saved
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {frameHistory && frameHistory.rolls > 0 && (
                  <span className="rounded-full bg-stone-800 px-2.5 py-1 font-mono text-[10px] text-stone-300">
                    Roll #{frameHistory.rolls} · {frameHistory.timestamps.length} timestamps logged
                  </span>
                )}
                <button
                  type="button"
                  disabled={isExtracting || isAnalyzing}
                  onClick={() => pullFramesForItem(currentItem, 'reroll')}
                  title="Sample brand-new timestamps avoiding previously captured frames"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
                >
                  <Dices className="h-3.5 w-3.5" />
                  Re-Roll Fresh Frames
                </button>
                {frameHistory && frameHistory.rolls > 1 && (
                  <button
                    type="button"
                    disabled={isExtracting || isAnalyzing}
                    onClick={() => pullFramesForItem(currentItem, 'fresh-reset')}
                    title="Clear captured-frame log for this clip and start fresh"
                    className="inline-flex items-center gap-1 rounded-xl border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-[11px] font-semibold text-stone-400 hover:bg-stone-800 hover:text-white disabled:opacity-40"
                  >
                    <RotateCcw className="h-3 w-3" /> Reset Log
                  </button>
                )}
              </div>
            </div>

            {historyResetNotice && (
              <p className="mb-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                You&apos;ve explored all distinct moments in this clip — frame log reset onto a fresh
                offset grid!
              </p>
            )}

            {/* Live Extraction Progress Bar */}
            {isExtracting && extractProgress && (
              <div className="mb-3 rounded-2xl border border-stone-800 bg-stone-950 p-3.5">
                <div className="flex items-center justify-between text-xs font-bold text-stone-200">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                    Pulling frame {Math.min(extractProgress.done + 1, extractProgress.total)} of{' '}
                    {extractProgress.total} from {currentItem.originalFileName}...
                  </span>
                  <span className="font-mono text-amber-300">{extractPercent}%</span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-stone-800">
                  <div
                    className="h-full rounded-full bg-amber-500 transition-all duration-150"
                    style={{ width: `${Math.max(4, extractPercent)}%` }}
                  />
                </div>
              </div>
            )}

            {/* Filmstrip Grid (updates live as frames arrive!) */}
            {frames.length === 0 && !isExtracting ? (
              <div className="rounded-2xl border border-stone-800 bg-stone-950 p-6 text-center text-xs text-stone-400">
                Could not pull frames from this video file.
              </div>
            ) : (
              frames.length > 0 && (
                <div className="grid max-h-72 grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-4">
                  {frames.map((frame, idx) => {
                    const isPicked = selectedCoverIdx === idx;
                    const isAiPick = aiRecommendedIdx === idx;
                    return (
                      <button
                        key={`${frame.timestampSec}-${idx}`}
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
              )
            )}
          </div>

          {/* AI Analyze Action with Live Upload Phase Progress */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-800 bg-stone-950/80 p-4">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-extrabold text-white">
                Auto-Generate Title, #Tags &amp; Best Cover Frame
              </p>
              <p className="mt-0.5 text-[11px] text-stone-400">
                {analyzingPhase
                  ? analyzingPhase
                  : hasKey
                    ? `Gemini reviews all ${frames.length} sampled frames together to understand the full clip.`
                    : 'Add your Gemini API key in Settings to unlock AI suggestions (you can still pick a cover frame above offline!).'}
              </p>
            </div>
            <button
              type="button"
              disabled={!hasKey || isAnalyzing || isExtracting || frames.length === 0}
              onClick={handleAnalyzeFrames}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-fuchsia-500 px-4 py-2.5 text-xs font-extrabold text-stone-950 shadow-sm transition hover:brightness-110 disabled:opacity-40"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> {analyzingPhase}
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" /> Analyze {frames.length}{' '}
                  {frames.length === 1 ? 'Frame' : 'Frames'} (~$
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
                  Click <strong>Analyze Frames</strong> above to generate tag suggestions.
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
              disabled={saving || isExtracting}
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
