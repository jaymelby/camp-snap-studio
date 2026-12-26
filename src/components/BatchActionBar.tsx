import { useState } from 'react';
import { CheckSquare, Clapperboard, Plus, Sparkles, Tag, Trash2, X } from 'lucide-react';
import type { CreatorProfile } from '../types/library';

interface BatchActionBarProps {
  selectedCount: number;
  totalVisibleCount: number;
  creators: CreatorProfile[];
  onSelectAllVisible: () => void;
  onClearSelection: () => void;
  onMakeMovie: () => void;
  onOpenFrameReview: () => void;
  onBatchAssignCreator: (creatorId: string) => Promise<void>;
  onBatchAddTag: (tag: string) => Promise<void>;
  onBatchTrash: () => Promise<void>;
}

export function BatchActionBar({
  selectedCount,
  totalVisibleCount,
  creators,
  onSelectAllVisible,
  onClearSelection,
  onMakeMovie,
  onOpenFrameReview,
  onBatchAssignCreator,
  onBatchAddTag,
  onBatchTrash,
}: BatchActionBarProps) {
  const [tagDraft, setTagDraft] = useState('');
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [busy, setBusy] = useState(false);

  if (selectedCount === 0) return null;

  async function handleTagSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = tagDraft.trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, '-');
    if (!cleaned) return;
    setBusy(true);
    try {
      await onBatchAddTag(cleaned);
      setTagDraft('');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreatorClick(creatorId: string) {
    setBusy(true);
    try {
      await onBatchAssignCreator(creatorId);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmTrash() {
    setBusy(true);
    try {
      await onBatchTrash();
      setConfirmTrash(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-x-0 bottom-4 z-40 mx-auto max-w-5xl px-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-700 bg-stone-900/95 px-4 py-3 text-stone-100 shadow-2xl backdrop-blur-md">
        {/* Left: Count + Select All / Clear */}
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/20 px-3 py-1.5 font-mono text-xs font-extrabold text-amber-300">
            <CheckSquare className="h-3.5 w-3.5" />
            {selectedCount} selected
          </span>
          {selectedCount < totalVisibleCount && (
            <button
              type="button"
              onClick={onSelectAllVisible}
              className="rounded-lg px-2 py-1 text-xs font-semibold text-stone-300 hover:bg-stone-800 hover:text-white"
            >
              Select all ({totalVisibleCount})
            </button>
          )}
          <button
            type="button"
            onClick={onClearSelection}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-white"
            title="Clear selection"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Middle: Batch Creator + Batch Tag */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-stone-800 bg-stone-950 p-1">
            <span className="px-1.5 text-[10px] font-bold uppercase text-stone-500">Creator:</span>
            {creators.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={busy}
                onClick={() => handleCreatorClick(c.id)}
                title={`Assign all selected to ${c.name}`}
                className="rounded-lg px-2 py-1 text-[11px] font-bold text-stone-200 transition hover:bg-stone-800 disabled:opacity-40"
              >
                {c.emoji} {c.name}
              </button>
            ))}
          </div>

          <form onSubmit={handleTagSubmit} className="flex items-center gap-1">
            <div className="relative">
              <Tag className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-stone-500" />
              <input
                type="text"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                placeholder="Add #tag..."
                className="w-28 rounded-xl border border-stone-700 bg-stone-950 py-1.5 pl-7 pr-2 text-xs text-white placeholder:text-stone-500 focus:border-amber-400 focus:outline-none sm:w-32"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !tagDraft.trim()}
              title="Add tag to selected clips"
              className="flex h-8 w-8 items-center justify-center rounded-xl bg-stone-800 text-stone-200 hover:bg-stone-700 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>

        {/* Right: Make Movie + Trash */}
        <div className="flex items-center gap-2">
          {!confirmTrash ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmTrash(true)}
              title="Move selected clips to Trash"
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-800 px-3 py-2 text-xs font-bold text-stone-300 hover:border-red-800 hover:bg-red-950/60 hover:text-red-300 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Trash
            </button>
          ) : (
            <div className="flex items-center gap-1.5 rounded-xl border border-red-800 bg-red-950/80 px-2.5 py-1">
              <span className="text-[11px] font-bold text-red-200">Trash {selectedCount}?</span>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmTrash}
                className="rounded-lg bg-red-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-red-500"
              >
                Yes
              </button>
              <button
                type="button"
                onClick={() => setConfirmTrash(false)}
                className="rounded-lg bg-stone-800 px-2 py-1 text-[11px] text-stone-300 hover:bg-stone-700"
              >
                No
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={onOpenFrameReview}
            className="inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-500/50 bg-fuchsia-500/20 px-3 py-2 text-xs font-extrabold text-fuchsia-200 transition hover:bg-fuchsia-500/30 disabled:opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Frames &amp; AI Tag
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onMakeMovie}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-stone-950 shadow-sm transition hover:bg-amber-400 active:scale-[0.98]"
          >
            <Clapperboard className="h-4 w-4" />
            Make Movie ({selectedCount})
          </button>
        </div>
      </div>
    </div>
  );
}
