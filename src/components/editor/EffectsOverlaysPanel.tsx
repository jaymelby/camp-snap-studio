import { useEffect, useRef, useState } from 'react';
import {
  FolderOpen,
  Image as ImageIcon,
  MessageSquare,
  Smile,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Wand2,
  Zap,
} from 'lucide-react';
import {
  createOverlayItem,
  type ClipOverlay,
  type LibraryPhotoAsset,
  type OverlayKind,
  type OverlayPosition,
  type VideoFilterId,
} from '../../types/editor';
import {
  COMIC_CALLOUT_PRESETS,
  STICKER_EMOJIS,
  VIDEO_FILTERS,
} from '../../lib/editor/effectsRenderer';

interface EffectsOverlaysPanelProps {
  filter: VideoFilterId;
  overlays: ClipOverlay[];
  clipDurationSec: number;
  currentTimeSec: number;
  libraryPhotos: LibraryPhotoAsset[];
  onSeekRelative: (relSec: number) => void;
  onChangeFilter: (next: VideoFilterId) => void;
  onChangeOverlays: (next: ClipOverlay[]) => void;
  onUploadPhotoAsset: (file: File) => Promise<LibraryPhotoAsset>;
  onOpenPhotoCatalog?: () => void;
}

const FILTER_LIST = Object.values(VIDEO_FILTERS);

const OVERLAY_COLORS = [
  '#f59e0b',
  '#ef4444',
  '#0ea5e9',
  '#10b981',
  '#a855f7',
  '#ec4899',
];

const POSITION_OPTIONS: { id: OverlayPosition; label: string }[] = [
  { id: 'top-left', label: 'Top Left' },
  { id: 'top', label: 'Top' },
  { id: 'top-right', label: 'Top Right' },
  { id: 'center', label: 'Center' },
  { id: 'bottom-left', label: 'Bottom Left' },
  { id: 'bottom', label: 'Bottom' },
  { id: 'bottom-right', label: 'Bottom Right' },
];

const OVERLAY_KIND_LABELS: Record<OverlayKind, string> = {
  banner: 'Banner',
  burst: 'Burst',
  caption: 'Caption',
  sticker: 'Sticker',
  image: 'Photo PiP',
};

type DragMode = 'move' | 'left' | 'right';

interface ActiveDrag {
  overlayId: string;
  mode: DragMode;
  startClientX: number;
  origStart: number;
  origEnd: number;
  trackWidth: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  return Number(v.toFixed(1));
}

export function EffectsOverlaysPanel({
  filter,
  overlays,
  clipDurationSec,
  currentTimeSec,
  libraryPhotos,
  onSeekRelative,
  onChangeFilter,
  onChangeOverlays,
  onUploadPhotoAsset,
  onOpenPhotoCatalog,
}: EffectsOverlaysPanelProps) {
  const pipFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingOverlayIdRef = useRef<string | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<ActiveDrag | null>(null);
  const overlaysRef = useRef(overlays);
  overlaysRef.current = overlays;

  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(
    () => overlays[0]?.id ?? null
  );

  const safeDuration = Math.max(0.5, Number(clipDurationSec.toFixed(2)));
  const clampedPlayhead = clamp(currentTimeSec, 0, safeDuration);

  // Keep selectedOverlayId valid when switching clips or deleting overlays
  useEffect(() => {
    if (overlays.length === 0) {
      setSelectedOverlayId(null);
    } else if (!selectedOverlayId || !overlays.some((o) => o.id === selectedOverlayId)) {
      setSelectedOverlayId(overlays[overlays.length - 1].id);
    }
  }, [overlays, selectedOverlayId]);

  // Global pointer drag listeners for silky-smooth bar dragging & edge trimming
  useEffect(() => {
    function handlePointerMove(e: PointerEvent) {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startClientX;
      const deltaSec = (dx / Math.max(40, drag.trackWidth)) * safeDuration;
      const minLen = Math.min(0.3, safeDuration);

      let nextStart = drag.origStart;
      let nextEnd = drag.origEnd;
      let seekTarget = clampedPlayhead;

      if (drag.mode === 'move') {
        const span = drag.origEnd - drag.origStart;
        nextStart = clamp(drag.origStart + deltaSec, 0, Math.max(0, safeDuration - span));
        nextEnd = nextStart + span;
        seekTarget = nextStart + Math.min(0.35, span / 2);
      } else if (drag.mode === 'left') {
        nextStart = clamp(drag.origStart + deltaSec, 0, Math.max(0, drag.origEnd - minLen));
        seekTarget = nextStart + 0.05;
      } else if (drag.mode === 'right') {
        nextEnd = clamp(drag.origEnd + deltaSec, Math.min(safeDuration, drag.origStart + minLen), safeDuration);
        seekTarget = Math.max(nextStart, nextEnd - 0.05);
      }

      nextStart = round1(nextStart);
      nextEnd = round1(nextEnd);

      onChangeOverlays(
        overlaysRef.current.map((ov) =>
          ov.id === drag.overlayId ? { ...ov, startSec: nextStart, endSec: nextEnd } : ov
        )
      );
      onSeekRelative(clamp(seekTarget, 0, safeDuration));
    }

    function handlePointerUp() {
      dragRef.current = null;
    }

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [safeDuration, clampedPlayhead, onChangeOverlays, onSeekRelative]);

  function handleAddOverlay(kind: OverlayKind) {
    // Drop right at the current playhead!
    const defaultLen = Math.min(2.2, Math.max(0.6, safeDuration * 0.4));
    const startSec = round1(clamp(clampedPlayhead, 0, Math.max(0, safeDuration - 0.4)));
    const endSec = round1(clamp(startSec + defaultLen, Math.min(safeDuration, startSec + 0.3), safeDuration));

    const initialImage =
      kind === 'image' && libraryPhotos.length > 0 ? libraryPhotos[0].fileName : null;
    const item = createOverlayItem(kind, safeDuration, {
      startSec,
      endSec,
      imageFileName: initialImage,
    });
    onChangeOverlays([...overlays, item]);
    setSelectedOverlayId(item.id);
    onSeekRelative(clamp(startSec + 0.15, 0, safeDuration));

    if (kind === 'image' && !initialImage) {
      pendingOverlayIdRef.current = item.id;
      pipFileInputRef.current?.click();
    }
  }

  function handleUpdateOverlay(id: string, patch: Partial<ClipOverlay>) {
    onChangeOverlays(overlays.map((ov) => (ov.id === id ? { ...ov, ...patch } : ov)));
  }

  function handleRemoveOverlay(id: string) {
    onChangeOverlays(overlays.filter((ov) => ov.id !== id));
  }

  function startBarDrag(e: React.PointerEvent, ov: ClipOverlay, mode: DragMode) {
    e.stopPropagation();
    setSelectedOverlayId(ov.id);
    const rect = timelineRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;

    dragRef.current = {
      overlayId: ov.id,
      mode,
      startClientX: e.clientX,
      origStart: ov.startSec,
      origEnd: ov.endSec,
      trackWidth: rect.width,
    };

    // Jump playhead inside the overlay if not currently visible so user immediately sees it
    if (clampedPlayhead < ov.startSec || clampedPlayhead > ov.endSec) {
      onSeekRelative(clamp(ov.startSec + Math.min(0.3, (ov.endSec - ov.startSec) / 2), 0, safeDuration));
    }
  }

  function handleRulerClick(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    onSeekRelative(round1(ratio * safeDuration));
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const asset = await onUploadPhotoAsset(file);
      const targetId = pendingOverlayIdRef.current;
      pendingOverlayIdRef.current = null;
      if (targetId) {
        onChangeOverlays(
          overlays.map((ov) =>
            ov.id === targetId
              ? { ...ov, imageFileName: asset.fileName, text: asset.displayName }
              : ov
          )
        );
      } else {
        const startSec = round1(clamp(clampedPlayhead, 0, Math.max(0, safeDuration - 0.4)));
        const endSec = round1(clamp(startSec + 2.2, startSec + 0.3, safeDuration));
        const item = createOverlayItem('image', safeDuration, {
          startSec,
          endSec,
          imageFileName: asset.fileName,
          text: asset.displayName,
        });
        onChangeOverlays([...overlays, item]);
        setSelectedOverlayId(item.id);
      }
    } catch {
      pendingOverlayIdRef.current = null;
    }
  }

  const selectedOverlay = overlays.find((o) => o.id === selectedOverlayId) ?? null;

  return (
    <div className="space-y-2.5">
      <input
        ref={pipFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={handleFileSelected}
      />

      {/* Offline Retro Filter Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-bold text-stone-400">
          <Wand2 className="h-3.5 w-3.5 text-amber-400" /> Video Look:
        </span>
        {FILTER_LIST.map((spec) => {
          const active = (filter ?? 'none') === spec.id;
          return (
            <button
              key={spec.id}
              type="button"
              onClick={() => onChangeFilter(spec.id)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                active
                  ? 'bg-amber-500 text-stone-950'
                  : 'bg-stone-800 text-stone-300 hover:bg-stone-700 hover:text-white'
              }`}
            >
              {spec.label}
            </button>
          );
        })}
      </div>

      {/* Add Timed Overlay Toolbar (drops at playhead) */}
      <div className="border-t border-stone-800 pt-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-stone-400">
            <Sparkles className="h-3.5 w-3.5 text-fuchsia-400" />
            Drop Overlay at{' '}
            <span className="font-mono text-amber-300">{clampedPlayhead.toFixed(1)}s</span>:
          </span>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleAddOverlay('banner')}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2 py-1 text-[11px] font-bold text-amber-300 hover:border-amber-500/60 hover:bg-stone-700"
            >
              <MessageSquare className="h-3 w-3" />+ Banner
            </button>
            <button
              type="button"
              onClick={() => handleAddOverlay('burst')}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2 py-1 text-[11px] font-bold text-rose-300 hover:border-rose-400/60 hover:bg-stone-700"
            >
              <Zap className="h-3 w-3" />+ Burst
            </button>
            <button
              type="button"
              onClick={() => handleAddOverlay('caption')}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2 py-1 text-[11px] font-bold text-sky-300 hover:border-sky-400/60 hover:bg-stone-700"
            >
              <Type className="h-3 w-3" />+ Caption
            </button>
            <button
              type="button"
              onClick={() => handleAddOverlay('sticker')}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2 py-1 text-[11px] font-bold text-emerald-300 hover:border-emerald-400/60 hover:bg-stone-700"
            >
              <Smile className="h-3 w-3" />+ Sticker
            </button>
            <button
              type="button"
              onClick={() => handleAddOverlay('image')}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2 py-1 text-[11px] font-bold text-fuchsia-300 hover:border-fuchsia-400/60 hover:bg-stone-700"
            >
              <ImageIcon className="h-3 w-3" />+ Photo PiP
            </button>
          </div>
        </div>

        {/* Visual Drag-and-Scrub Overlay Timeline */}
        <div className="mt-2.5 rounded-xl border border-stone-800 bg-stone-950 p-2.5 select-none">
          {/* Interactive Time Ruler */}
          <div
            onPointerDown={handleRulerClick}
            title="Click anywhere on the ruler to scrub playhead"
            className="relative mb-2 flex h-5 cursor-pointer items-center justify-between rounded-md bg-stone-900 px-2 font-mono text-[10px] text-stone-400 hover:bg-stone-800/80"
          >
            <span>0.0s</span>
            <span>{(safeDuration * 0.25).toFixed(1)}s</span>
            <span>{(safeDuration * 0.5).toFixed(1)}s</span>
            <span>{(safeDuration * 0.75).toFixed(1)}s</span>
            <span>{safeDuration.toFixed(1)}s</span>
          </div>

          {/* Tracks Area with Live Playhead Needle */}
          <div ref={timelineRef} className="relative space-y-1.5 py-0.5">
            {/* Live vertical playhead */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)]"
              style={{ left: `${(clampedPlayhead / safeDuration) * 100}%` }}
            />

            {overlays.length === 0 ? (
              <div
                onPointerDown={handleRulerClick}
                className="flex h-10 cursor-pointer items-center justify-center rounded-lg border border-dashed border-stone-800 text-[11px] text-stone-500"
              >
                Click a button above to drop a call-out, sticker, or photo right onto the playhead — then drag its edges to time it visually!
              </div>
            ) : (
              overlays.map((ov) => {
                const leftPct = (clamp(ov.startSec, 0, safeDuration) / safeDuration) * 100;
                const widthPct = Math.max(
                  5,
                  ((clamp(ov.endSec, ov.startSec, safeDuration) - clamp(ov.startSec, 0, safeDuration)) /
                    safeDuration) *
                    100
                );
                const isSelected = ov.id === selectedOverlayId;
                const labelText =
                  ov.kind === 'sticker'
                    ? `${ov.text} Sticker`
                    : ov.kind === 'image'
                      ? `📷 ${ov.text || 'Photo PiP'}`
                      : ov.text || OVERLAY_KIND_LABELS[ov.kind];

                return (
                  <div
                    key={ov.id}
                    onPointerDown={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
                      onSeekRelative(round1(ratio * safeDuration));
                    }}
                    className="relative h-7 w-full rounded-lg bg-stone-900/90"
                  >
                    <div
                      onPointerDown={(e) => startBarDrag(e, ov, 'move')}
                      style={{
                        left: `${leftPct}%`,
                        width: `${Math.min(100 - leftPct, widthPct)}%`,
                        backgroundColor: `${ov.color || '#f59e0b'}33`,
                        borderColor: isSelected ? '#ffffff' : ov.color || '#f59e0b',
                      }}
                      className={`group absolute top-0 bottom-0 z-10 flex cursor-grab items-center overflow-hidden rounded-lg border-2 active:cursor-grabbing ${
                        isSelected ? 'shadow-md shadow-amber-500/20' : 'opacity-85 hover:opacity-100'
                      }`}
                    >
                      {/* Left Trim Handle */}
                      <div
                        onPointerDown={(e) => startBarDrag(e, ov, 'left')}
                        title="Drag to change start time"
                        className="flex h-full w-2.5 shrink-0 cursor-ew-resize items-center justify-center bg-white/25 hover:bg-white/60"
                      >
                        <span className="h-3 w-0.5 rounded-full bg-white" />
                      </div>

                      <span className="truncate px-1.5 text-[10px] font-extrabold text-white">
                        {labelText}
                      </span>
                      <span className="ml-auto hidden pr-1 font-mono text-[9px] text-stone-200/90 sm:inline">
                        {ov.startSec.toFixed(1)}–{ov.endSec.toFixed(1)}s
                      </span>

                      {/* Right Trim Handle */}
                      <div
                        onPointerDown={(e) => startBarDrag(e, ov, 'right')}
                        title="Drag to change end time"
                        className="flex h-full w-2.5 shrink-0 cursor-ew-resize items-center justify-center bg-white/25 hover:bg-white/60"
                      >
                        <span className="h-3 w-0.5 rounded-full bg-white" />
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Selected Overlay Property Editor */}
        {selectedOverlay && (
          <div className="mt-2 rounded-xl border border-stone-700/80 bg-stone-950/90 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-md bg-stone-800 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-amber-300">
                  {OVERLAY_KIND_LABELS[selectedOverlay.kind]}
                </span>
                <span className="font-mono text-[10px] text-stone-400">
                  {selectedOverlay.startSec.toFixed(1)}s → {selectedOverlay.endSec.toFixed(1)}s
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const nextStart = round1(
                      clamp(clampedPlayhead, 0, Math.max(0, selectedOverlay.endSec - 0.3))
                    );
                    handleUpdateOverlay(selectedOverlay.id, { startSec: nextStart });
                  }}
                  title="Snap start to current playhead"
                  className="rounded-md border border-stone-700 bg-stone-900 px-1.5 py-0.5 text-[10px] font-bold text-stone-300 hover:border-amber-500 hover:text-amber-300"
                >
                  Start Here
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextEnd = round1(
                      clamp(
                        clampedPlayhead,
                        Math.min(safeDuration, selectedOverlay.startSec + 0.3),
                        safeDuration
                      )
                    );
                    handleUpdateOverlay(selectedOverlay.id, { endSec: nextEnd });
                  }}
                  title="Snap end to current playhead"
                  className="rounded-md border border-stone-700 bg-stone-900 px-1.5 py-0.5 text-[10px] font-bold text-stone-300 hover:border-amber-500 hover:text-amber-300"
                >
                  End Here
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  value={selectedOverlay.position}
                  onChange={(e) =>
                    handleUpdateOverlay(selectedOverlay.id, {
                      position: e.target.value as OverlayPosition,
                    })
                  }
                  aria-label="Overlay position"
                  className="rounded-lg border border-stone-700 bg-stone-900 px-2 py-0.5 text-[11px] font-semibold text-stone-200"
                >
                  {POSITION_OPTIONS.map((pos) => (
                    <option key={pos.id} value={pos.id}>
                      {pos.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => handleRemoveOverlay(selectedOverlay.id)}
                  title="Delete selected overlay"
                  className="rounded-lg p-1 text-stone-400 hover:bg-red-500/20 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Kind-specific content editor */}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {selectedOverlay.kind === 'banner' && (
                <>
                  <input
                    type="text"
                    value={selectedOverlay.text}
                    onChange={(e) =>
                      handleUpdateOverlay(selectedOverlay.id, { text: e.target.value })
                    }
                    placeholder="MEANWHILE..."
                    className="min-w-[130px] flex-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-bold text-white focus:border-amber-400 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={selectedOverlay.subtext ?? ''}
                    onChange={(e) =>
                      handleUpdateOverlay(selectedOverlay.id, { subtext: e.target.value })
                    }
                    placeholder="Subtitle (optional)"
                    className="min-w-[130px] flex-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-200 focus:border-amber-400 focus:outline-none"
                  />
                </>
              )}

              {selectedOverlay.kind === 'burst' && (
                <div className="flex w-full flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-1">
                    {COMIC_CALLOUT_PRESETS.map((preset) => (
                      <button
                        key={preset.text}
                        type="button"
                        onClick={() =>
                          handleUpdateOverlay(selectedOverlay.id, {
                            text: preset.text,
                            color: preset.color,
                          })
                        }
                        className="rounded-md bg-stone-800 px-2 py-0.5 text-[10px] font-extrabold text-stone-200 hover:bg-stone-700"
                      >
                        {preset.text}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={selectedOverlay.text}
                    onChange={(e) =>
                      handleUpdateOverlay(selectedOverlay.id, { text: e.target.value })
                    }
                    placeholder="EPIC!"
                    className="w-full rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-bold text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
              )}

              {selectedOverlay.kind === 'caption' && (
                <input
                  type="text"
                  value={selectedOverlay.text}
                  onChange={(e) =>
                    handleUpdateOverlay(selectedOverlay.id, { text: e.target.value })
                  }
                  placeholder="Write a fun caption..."
                  className="min-w-[180px] flex-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-semibold text-white focus:border-amber-400 focus:outline-none"
                />
              )}

              {selectedOverlay.kind === 'sticker' && (
                <div className="flex flex-wrap items-center gap-1">
                  {STICKER_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => handleUpdateOverlay(selectedOverlay.id, { text: em })}
                      className={`rounded-lg px-1.5 py-0.5 text-base transition ${
                        selectedOverlay.text === em
                          ? 'bg-amber-500/30 ring-1 ring-amber-400'
                          : 'bg-stone-900 hover:bg-stone-800'
                      }`}
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}

              {selectedOverlay.kind === 'image' && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedOverlay.imageFileName ?? ''}
                    onChange={(e) =>
                      handleUpdateOverlay(selectedOverlay.id, {
                        imageFileName: e.target.value || null,
                      })
                    }
                    aria-label="Overlay photo"
                    className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-200"
                  >
                    <option value="">Choose a saved photo...</option>
                    {libraryPhotos.map((p) => (
                      <option key={p.fileName} value={p.fileName}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      pendingOverlayIdRef.current = selectedOverlay.id;
                      pipFileInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-1 text-[11px] font-bold text-fuchsia-200 hover:bg-stone-700"
                  >
                    <Upload className="h-3 w-3" />
                    Upload New
                  </button>
                  {onOpenPhotoCatalog && (
                    <button
                      type="button"
                      onClick={onOpenPhotoCatalog}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-1 text-[11px] font-bold text-emerald-300 hover:bg-stone-700"
                    >
                      <FolderOpen className="h-3 w-3" />
                      Browse Photos
                    </button>
                  )}
                </div>
              )}

              {(selectedOverlay.kind === 'banner' ||
                selectedOverlay.kind === 'burst' ||
                selectedOverlay.kind === 'caption') && (
                <div className="ml-auto flex items-center gap-1">
                  {OVERLAY_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => handleUpdateOverlay(selectedOverlay.id, { color: hex })}
                      aria-label={`Color ${hex}`}
                      className={`h-4 w-4 rounded-full border transition ${
                        selectedOverlay.color === hex
                          ? 'scale-110 border-white ring-1 ring-white'
                          : 'border-stone-700 opacity-80 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
