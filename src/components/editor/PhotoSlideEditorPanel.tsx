import { useState } from 'react';
import { Image as ImageIcon, Move, Sparkles, Wand2 } from 'lucide-react';
import {
  TRANSITION_DURATION_OPTIONS,
  TRANSITION_LABELS,
  type LibraryPhotoAsset,
  type PhotoMotionId,
  type PhotoTimelineItem,
  type TransitionDurationSec,
  type TransitionType,
} from '../../types/editor';
import { EffectsOverlaysPanel } from './EffectsOverlaysPanel';

interface PhotoSlideEditorPanelProps {
  item: PhotoTimelineItem;
  index: number;
  currentTimeSec: number;
  transitionDurationSec: TransitionDurationSec;
  libraryPhotos: LibraryPhotoAsset[];
  onSeekRelative: (relSec: number) => void;
  onUpdate: (patch: Partial<PhotoTimelineItem>) => void;
  onChangeTransitionDuration: (sec: TransitionDurationSec) => void;
  onApplyTransitionToAll: (transition: TransitionType) => void;
  onUploadPhotoAsset: (file: File) => Promise<LibraryPhotoAsset>;
  onOpenPhotoCatalog?: () => void;
  onPreviewAnimation: () => void;
}

const MOTION_OPTIONS: { id: PhotoMotionId; label: string }[] = [
  { id: 'none', label: 'Still' },
  { id: 'zoom-in', label: 'Slow Zoom In' },
  { id: 'zoom-out', label: 'Slow Zoom Out' },
];

export function PhotoSlideEditorPanel({
  item,
  index,
  currentTimeSec,
  transitionDurationSec,
  libraryPhotos,
  onSeekRelative,
  onUpdate,
  onChangeTransitionDuration,
  onApplyTransitionToAll,
  onUploadPhotoAsset,
  onOpenPhotoCatalog,
  onPreviewAnimation,
}: PhotoSlideEditorPanelProps) {
  const [tab, setTab] = useState<'slide' | 'fx'>('slide');
  const activeFxCount = (item.filter && item.filter !== 'none' ? 1 : 0) + (item.overlays?.length ?? 0);

  return (
    <div className="mt-4 rounded-2xl border border-stone-800 bg-stone-900/90 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ImageIcon className="h-4 w-4 text-emerald-400" />
          <span className="text-xs font-extrabold text-white">
            Photo Slide #{index + 1}: {item.displayName}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-xl border border-stone-700 bg-stone-950 p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setTab('slide')}
              className={`rounded-lg px-2.5 py-1 transition ${
                tab === 'slide'
                  ? 'bg-stone-800 text-emerald-300'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Motion &amp; Timing
            </button>
            <button
              type="button"
              onClick={() => setTab('fx')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${
                tab === 'fx'
                  ? 'bg-stone-800 text-amber-300'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <Wand2 className="h-3 w-3" />
              Effects &amp; Overlays
              {activeFxCount > 0 && (
                <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-extrabold text-stone-950">
                  {activeFxCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {tab === 'slide' ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Duration Slider */}
            <div className="flex items-center gap-2 text-xs text-stone-300">
              <span className="text-[11px] font-bold text-stone-400">Duration:</span>
              <input
                type="range"
                min={1.5}
                max={15}
                step={0.5}
                value={item.durationSec}
                onChange={(e) => onUpdate({ durationSec: Number(e.target.value) })}
                className="w-28 accent-emerald-400"
              />
              <span className="w-10 font-mono text-xs font-bold text-emerald-300">
                {item.durationSec.toFixed(1)}s
              </span>
            </div>

            {/* Ken Burns Motion */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-stone-400">
                <Move className="h-3.5 w-3.5 text-emerald-400" /> Camera Motion:
              </span>
              {MOTION_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onUpdate({ motion: opt.id });
                    onPreviewAnimation();
                  }}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                    item.motion === opt.id
                      ? 'bg-emerald-500 text-stone-950'
                      : 'bg-stone-800 text-stone-300 hover:bg-stone-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {index > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-stone-800 pt-3">
              <span className="flex items-center gap-1 text-[11px] font-bold text-stone-400">
                <Sparkles className="h-3 w-3 text-amber-400" /> Transition In:
              </span>
              {(['none', 'fade-black', 'dissolve', 'wipe-left'] as TransitionType[]).map((tr) => (
                <button
                  key={tr}
                  type="button"
                  onClick={() => onUpdate({ transition: tr })}
                  className={`rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                    item.transition === tr
                      ? 'bg-amber-500 text-stone-950'
                      : 'bg-stone-800 text-stone-300 hover:bg-stone-700'
                  }`}
                >
                  {TRANSITION_LABELS[tr]}
                </button>
              ))}
              <select
                value={transitionDurationSec}
                onChange={(e) =>
                  onChangeTransitionDuration(Number(e.target.value) as TransitionDurationSec)
                }
                aria-label="Transition speed"
                className="rounded-lg border border-stone-700 bg-stone-950 px-1.5 py-1 font-mono text-[10px] font-bold text-stone-300"
              >
                {TRANSITION_DURATION_OPTIONS.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}s
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onApplyTransitionToAll(item.transition)}
                className="rounded-lg border border-stone-700 px-2 py-1 text-[10px] font-semibold text-stone-400 hover:bg-stone-800 hover:text-stone-200"
              >
                Apply to all
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-3">
          <EffectsOverlaysPanel
            filter={item.filter ?? 'none'}
            overlays={item.overlays ?? []}
            clipDurationSec={item.durationSec}
            currentTimeSec={currentTimeSec}
            libraryPhotos={libraryPhotos}
            onSeekRelative={onSeekRelative}
            onChangeFilter={(nextFilter) => onUpdate({ filter: nextFilter })}
            onChangeOverlays={(nextOverlays) => onUpdate({ overlays: nextOverlays })}
            onUploadPhotoAsset={onUploadPhotoAsset}
            onOpenPhotoCatalog={onOpenPhotoCatalog}
          />
        </div>
      )}
    </div>
  );
}
