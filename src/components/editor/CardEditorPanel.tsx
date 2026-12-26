import { Image as ImageIcon, ScrollText, Sparkles, Type, Wand2, X } from 'lucide-react';
import {
  TITLE_ANIMATION_LABELS,
  TRANSITION_LABELS,
  type CardStyleId,
  type CreditsCardItem,
  type TitleAnimationId,
  type TitleCardItem,
  type TransitionType,
} from '../../types/editor';
import { CARD_THEMES } from '../../lib/editor/cardRenderer';

interface CardEditorPanelProps {
  item: TitleCardItem | CreditsCardItem;
  index: number;
  onUpdate: (patch: Partial<TitleCardItem> | Partial<CreditsCardItem>) => void;
  onPreviewAnimation: () => void;
  onApplyTransitionToAll: (transition: TransitionType) => void;
  onOpenAiArtStudio: () => void;
}

const STYLE_LIST = Object.values(CARD_THEMES);
const ANIMATION_LIST = Object.keys(TITLE_ANIMATION_LABELS) as TitleAnimationId[];

export function CardEditorPanel({
  item,
  index,
  onUpdate,
  onPreviewAnimation,
  onApplyTransitionToAll,
  onOpenAiArtStudio,
}: CardEditorPanelProps) {
  return (
    <div className="mt-4 rounded-2xl border border-stone-800 bg-stone-900/90 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {item.kind === 'title' ? (
            <Type className="h-4 w-4 text-amber-400" />
          ) : (
            <ScrollText className="h-4 w-4 text-amber-400" />
          )}
          <span className="text-xs font-extrabold text-white">
            {item.kind === 'title' ? `Title Card #${index + 1}` : `Scrolling End Credits #${index + 1}`}
          </span>
        </div>

        {/* Duration Slider */}
        <div className="flex items-center gap-2 text-xs text-stone-300">
          <span className="text-[11px] font-bold text-stone-400">Duration:</span>
          <input
            type="range"
            min={item.kind === 'title' ? 2 : 3}
            max={item.kind === 'title' ? 10 : 15}
            step={0.5}
            value={item.durationSec}
            onChange={(e) => onUpdate({ durationSec: Number(e.target.value) })}
            className="w-24 accent-amber-500"
          />
          <span className="w-10 font-mono text-xs font-bold text-amber-300">
            {item.durationSec.toFixed(1)}s
          </span>
        </div>
      </div>

      {/* Text Inputs */}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {item.kind === 'title' ? (
          <>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-stone-400">
                Big Title
              </label>
              <input
                type="text"
                value={item.headline}
                onChange={(e) => onUpdate({ headline: e.target.value })}
                placeholder="Backyard Adventure"
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs font-bold text-white focus:border-amber-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-stone-400">
                Subtitle (optional)
              </label>
              <input
                type="text"
                value={item.subtitle}
                onChange={(e) => onUpdate({ subtitle: e.target.value })}
                placeholder="Directed by Reagan & Luke"
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 focus:border-amber-400 focus:outline-none"
              />
            </div>
          </>
        ) : (
          <>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-stone-400">
                Top Heading
              </label>
              <input
                type="text"
                value={item.heading}
                onChange={(e) => onUpdate({ heading: e.target.value })}
                placeholder="THE END"
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs font-bold text-white focus:border-amber-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-stone-400">
                Credit Lines (one per line)
              </label>
              <textarea
                rows={3}
                value={item.lines.join('\n')}
                onChange={(e) => onUpdate({ lines: e.target.value.split('\n') })}
                placeholder={'Directed by Reagan & Luke\nStarring...\nThanks for watching!'}
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 focus:border-amber-400 focus:outline-none"
              />
            </div>
          </>
        )}
      </div>

      {/* Title Text Animation Picker (for Title Cards) */}
      {item.kind === 'title' && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-stone-800 pt-3">
          <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-bold text-stone-400">
            <Wand2 className="h-3.5 w-3.5 text-amber-400" /> Text Animation:
          </span>
          {ANIMATION_LIST.map((animId) => {
            const active = (item.animation ?? 'fade') === animId;
            return (
              <button
                key={animId}
                type="button"
                onClick={() => {
                  onUpdate({ animation: animId });
                  onPreviewAnimation();
                }}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                  active
                    ? 'bg-amber-500 text-stone-950'
                    : 'bg-stone-800 text-stone-300 hover:bg-stone-700 hover:text-white'
                }`}
              >
                {TITLE_ANIMATION_LABELS[animId]}
              </button>
            );
          })}
        </div>
      )}

      {/* Style Swatches + Transition */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-stone-800 pt-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-bold text-stone-400">Look:</span>
          {STYLE_LIST.map((theme) => {
            const active = !item.backgroundArtFileName && item.style === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => onUpdate({ style: theme.id as CardStyleId, backgroundArtFileName: null })}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                  active
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-stone-700 bg-stone-950 text-stone-300 hover:border-stone-500'
                }`}
              >
                <span
                  className="h-3 w-3 rounded-full border border-white/25"
                  style={{
                    background: `linear-gradient(135deg, ${theme.bgTop}, ${theme.accent})`,
                  }}
                />
                <span>{theme.name}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={onOpenAiArtStudio}
            className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-500/50 bg-fuchsia-500/15 px-2.5 py-1 text-[11px] font-bold text-fuchsia-200 hover:bg-fuchsia-500/25"
          >
            <ImageIcon className="h-3 w-3" />
            {item.backgroundArtFileName ? 'Change AI Art' : 'AI Backdrop Art'}
          </button>

          {item.backgroundArtFileName && (
            <button
              type="button"
              onClick={() => onUpdate({ backgroundArtFileName: null })}
              title="Remove AI backdrop art"
              className="inline-flex items-center gap-0.5 rounded-lg border border-stone-700 px-2 py-1 text-[10px] font-semibold text-stone-400 hover:bg-stone-800 hover:text-white"
            >
              <X className="h-3 w-3" /> Clear Art
            </button>
          )}
        </div>

        {index > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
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
    </div>
  );
}
