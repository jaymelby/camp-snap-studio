import { useRef } from 'react';
import {
  Image as ImageIcon,
  MessageSquare,
  Plus,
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
  libraryPhotos: LibraryPhotoAsset[];
  onChangeFilter: (next: VideoFilterId) => void;
  onChangeOverlays: (next: ClipOverlay[]) => void;
  onUploadPhotoAsset: (file: File) => Promise<LibraryPhotoAsset>;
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
  { id: 'top', label: 'Top Center' },
  { id: 'top-right', label: 'Top Right' },
  { id: 'center', label: 'Center' },
  { id: 'bottom-left', label: 'Bottom Left' },
  { id: 'bottom', label: 'Bottom Center' },
  { id: 'bottom-right', label: 'Bottom Right' },
];

const OVERLAY_KIND_LABELS: Record<OverlayKind, string> = {
  banner: 'Call-Out Banner',
  burst: 'Comic Burst',
  caption: 'Caption',
  sticker: 'Sticker',
  image: 'Photo PiP',
};

export function EffectsOverlaysPanel({
  filter,
  overlays,
  clipDurationSec,
  libraryPhotos,
  onChangeFilter,
  onChangeOverlays,
  onUploadPhotoAsset,
}: EffectsOverlaysPanelProps) {
  const pipFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingOverlayIdRef = useRef<string | null>(null);
  const safeDuration = Math.max(0.5, Number(clipDurationSec.toFixed(1)));

  function handleAddOverlay(kind: OverlayKind) {
    const initialImage =
      kind === 'image' && libraryPhotos.length > 0 ? libraryPhotos[0].fileName : null;
    const item = createOverlayItem(kind, safeDuration, {
      imageFileName: initialImage,
    });
    onChangeOverlays([...overlays, item]);

    if (kind === 'image' && !initialImage) {
      pendingOverlayIdRef.current = item.id;
      pipFileInputRef.current?.click();
    }
  }

  function handleUpdateOverlay(id: string, patch: Partial<ClipOverlay>) {
    onChangeOverlays(
      overlays.map((ov) => (ov.id === id ? { ...ov, ...patch } : ov))
    );
  }

  function handleRemoveOverlay(id: string) {
    onChangeOverlays(overlays.filter((ov) => ov.id !== id));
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
        const item = createOverlayItem('image', safeDuration, {
          imageFileName: asset.fileName,
          text: asset.displayName,
        });
        onChangeOverlays([...overlays, item]);
      }
    } catch {
      pendingOverlayIdRef.current = null;
    }
  }

  return (
    <div className="space-y-3">
      {/* Hidden input for uploading a static image overlay */}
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

      {/* Add Timed Overlay Toolbar */}
      <div className="border-t border-stone-800 pt-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-stone-400">
            <Sparkles className="h-3.5 w-3.5 text-fuchsia-400" />
            Call-Outs, Stickers &amp; Photo Overlays ({overlays.length})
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

        {/* Active Overlays Editor List */}
        {overlays.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-stone-800 px-3 py-2 text-center text-[11px] text-stone-500">
            No overlays on this clip yet — click a button above to pop in a comic burst, sticker,
            caption, or picture-in-picture photo!
          </p>
        ) : (
          <div className="mt-2 max-h-44 space-y-2 overflow-y-auto pr-1">
            {overlays.map((ov) => (
              <div
                key={ov.id}
                className="rounded-xl border border-stone-800 bg-stone-950/85 p-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-md bg-stone-800 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-amber-300">
                    {OVERLAY_KIND_LABELS[ov.kind]}
                  </span>

                  {/* Position + Timing */}
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <select
                      value={ov.position}
                      onChange={(e) =>
                        handleUpdateOverlay(ov.id, {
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

                    <label className="inline-flex items-center gap-1 text-stone-400">
                      <span>From</span>
                      <input
                        type="number"
                        min={0}
                        max={Math.max(0, Number((ov.endSec - 0.2).toFixed(1)))}
                        step={0.1}
                        value={ov.startSec}
                        onChange={(e) => {
                          const v = Math.max(
                            0,
                            Math.min(ov.endSec - 0.2, Number(e.target.value) || 0)
                          );
                          handleUpdateOverlay(ov.id, { startSec: Number(v.toFixed(1)) });
                        }}
                        className="w-14 rounded-md border border-stone-700 bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] text-white"
                      />
                      <span>s</span>
                    </label>

                    <label className="inline-flex items-center gap-1 text-stone-400">
                      <span>To</span>
                      <input
                        type="number"
                        min={Math.min(safeDuration, Number((ov.startSec + 0.2).toFixed(1)))}
                        max={safeDuration}
                        step={0.1}
                        value={ov.endSec}
                        onChange={(e) => {
                          const v = Math.max(
                            ov.startSec + 0.2,
                            Math.min(safeDuration, Number(e.target.value) || safeDuration)
                          );
                          handleUpdateOverlay(ov.id, { endSec: Number(v.toFixed(1)) });
                        }}
                        className="w-14 rounded-md border border-stone-700 bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] text-white"
                      />
                      <span>s</span>
                    </label>

                    <button
                      type="button"
                      onClick={() => handleRemoveOverlay(ov.id)}
                      title="Delete overlay"
                      className="rounded-lg p-1 text-stone-400 hover:bg-red-500/20 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Kind-specific content controls */}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {ov.kind === 'banner' && (
                    <>
                      <input
                        type="text"
                        value={ov.text}
                        onChange={(e) => handleUpdateOverlay(ov.id, { text: e.target.value })}
                        placeholder="MEANWHILE..."
                        className="min-w-[130px] flex-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-bold text-white focus:border-amber-400 focus:outline-none"
                      />
                      <input
                        type="text"
                        value={ov.subtext ?? ''}
                        onChange={(e) => handleUpdateOverlay(ov.id, { subtext: e.target.value })}
                        placeholder="Subtitle (optional)"
                        className="min-w-[130px] flex-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-200 focus:border-amber-400 focus:outline-none"
                      />
                    </>
                  )}

                  {ov.kind === 'burst' && (
                    <div className="flex w-full flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-1">
                        {COMIC_CALLOUT_PRESETS.map((preset) => (
                          <button
                            key={preset.text}
                            type="button"
                            onClick={() =>
                              handleUpdateOverlay(ov.id, {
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
                        value={ov.text}
                        onChange={(e) => handleUpdateOverlay(ov.id, { text: e.target.value })}
                        placeholder="EPIC!"
                        className="w-full rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-bold text-white focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                  )}

                  {ov.kind === 'caption' && (
                    <input
                      type="text"
                      value={ov.text}
                      onChange={(e) => handleUpdateOverlay(ov.id, { text: e.target.value })}
                      placeholder="Write a fun caption..."
                      className="min-w-[180px] flex-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-semibold text-white focus:border-amber-400 focus:outline-none"
                    />
                  )}

                  {ov.kind === 'sticker' && (
                    <div className="flex flex-wrap items-center gap-1">
                      {STICKER_EMOJIS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => handleUpdateOverlay(ov.id, { text: em })}
                          className={`rounded-lg px-1.5 py-0.5 text-base transition ${
                            ov.text === em
                              ? 'bg-amber-500/30 ring-1 ring-amber-400'
                              : 'bg-stone-900 hover:bg-stone-800'
                          }`}
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  )}

                  {ov.kind === 'image' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={ov.imageFileName ?? ''}
                        onChange={(e) =>
                          handleUpdateOverlay(ov.id, {
                            imageFileName: e.target.value || null,
                          })
                        }
                        aria-label="Overlay photo"
                        className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-200"
                      >
                        <option value="">Choose a photo...</option>
                        {libraryPhotos.map((p) => (
                          <option key={p.fileName} value={p.fileName}>
                            {p.displayName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          pendingOverlayIdRef.current = ov.id;
                          pipFileInputRef.current?.click();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-1 text-[11px] font-bold text-fuchsia-200 hover:bg-stone-700"
                      >
                        <Upload className="h-3 w-3" />
                        Upload New
                      </button>
                    </div>
                  )}

                  {/* Color Swatches (for banner, burst, caption) */}
                  {(ov.kind === 'banner' || ov.kind === 'burst' || ov.kind === 'caption') && (
                    <div className="ml-auto flex items-center gap-1">
                      {OVERLAY_COLORS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => handleUpdateOverlay(ov.id, { color: hex })}
                          aria-label={`Color ${hex}`}
                          className={`h-4 w-4 rounded-full border transition ${
                            ov.color === hex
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
            ))}
          </div>
        )}
      </div>

      {/* Quick tip for zero-cost offline preview */}
      {overlays.length > 0 && (
        <div className="flex items-center justify-between text-[10px] text-stone-500">
          <span>
            <Plus className="mr-0.5 inline h-3 w-3" />
            Overlays pop in smoothly in Live Preview and burn straight into your exported MP4.
          </span>
        </div>
      )}
    </div>
  );
}
