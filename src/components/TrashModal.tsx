import { useState } from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';
import type { MediaItem } from '../types/library';
import { formatBytes, formatShortDate } from '../lib/format';

interface TrashModalProps {
  trashedItems: MediaItem[];
  onRestore: (itemId: string) => Promise<void>;
  onPermanentDelete: (itemId: string) => Promise<void>;
  onEmptyTrash: () => Promise<void>;
  onClose: () => void;
}

export function TrashModal({
  trashedItems,
  onRestore,
  onPermanentDelete,
  onEmptyTrash,
  onClose,
}: TrashModalProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);

  const totalTrashBytes = trashedItems.reduce((sum, i) => sum + i.fileSize, 0);

  async function runAction(id: string, fn: () => Promise<void>) {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/65 p-4 backdrop-blur-xs">
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-stone-200 bg-[#faf7f2] shadow-2xl">
        <div className="flex items-center justify-between border-b border-stone-200 bg-white px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-stone-900 text-white">
              <Trash2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-stone-900">Trash</h2>
              <p className="text-xs text-stone-500">
                {trashedItems.length === 0
                  ? 'Trash is empty'
                  : `${trashedItems.length} ${trashedItems.length === 1 ? 'video' : 'videos'} · ${formatBytes(totalTrashBytes)}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {trashedItems.length === 0 ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center">
              <Trash2 className="mx-auto h-9 w-9 text-stone-300" />
              <p className="mt-2 text-sm font-bold text-stone-700">No videos in Trash</p>
              <p className="mt-1 text-xs text-stone-500">
                Deleted clips land here first so you can restore them if you change your mind.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {trashedItems.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-stone-900">{item.title}</p>
                    <p className="text-xs text-stone-500">
                      Trashed {item.trashedAt ? formatShortDate(item.trashedAt) : ''} ·{' '}
                      <span className="font-mono">{formatBytes(item.fileSize)}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => runAction(item.id, () => onRestore(item.id))}
                      className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-bold text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore
                    </button>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => runAction(item.id, () => onPermanentDelete(item.id))}
                      className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {trashedItems.length > 0 && (
          <div className="border-t border-stone-200 bg-white px-6 py-4">
            {!confirmEmpty ? (
              <div className="flex items-center justify-between">
                <span className="text-xs text-stone-500">
                  Empty Trash to free <strong>{formatBytes(totalTrashBytes)}</strong> on the mini PC
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmEmpty(true)}
                  className="rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-500"
                >
                  Empty Trash
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-bold text-red-700">
                  Permanently delete all {trashedItems.length} videos?
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => runAction('all', async () => {
                      await onEmptyTrash();
                      setConfirmEmpty(false);
                    })}
                    className="rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-500"
                  >
                    Yes, Delete Forever
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmEmpty(false)}
                    className="rounded-xl border border-stone-200 px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
