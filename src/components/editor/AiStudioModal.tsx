import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Image as ImageIcon,
  Lightbulb,
  Loader2,
  Mic,
  Music,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { ExportAspectPreset } from '../../types/editor';
import {
  computeBudgetStatus,
  ESTIMATED_COST_USD,
  loadAiSettings,
  syncUsageLedgerFromDisk,
  type AiBudgetStatus,
} from '../../lib/ai/budgetGuard';
import {
  AI_ART_PROMPTS,
  AI_MUSIC_PRESETS,
  brainstormTrailerScript,
  generateAiMusicTrack,
  generateTitleCardArt,
  generateVoiceoverWav,
  VOICEOVER_VOICES,
  type MusicGenerationMode,
} from '../../lib/ai/geminiClient';
import { importMusicFileToLibrary, saveAiArtBlob } from '../../lib/editor/projectRepository';
import { sanitizeFileName } from '../../lib/format';

export type AiStudioTab = 'art' | 'music' | 'voiceover' | 'brainstorm';

interface AiStudioModalProps {
  libraryRoot: FileSystemDirectoryHandle;
  aspectPreset: ExportAspectPreset;
  movieTitle: string;
  clipTitles: string[];
  hasSelectedCard: boolean;
  initialTab?: AiStudioTab;
  onApplyCardArt: (artFileName: string) => void;
  onApplyMusicTrack: (fileName: string, displayName: string) => void;
  onApplyVoiceover: (fileName: string, displayName: string) => void;
  onApplyMovieTitle: (title: string, subtitle: string) => void;
  onMusicLibraryChanged: () => Promise<void>;
  onClose: () => void;
}

const VOICE_STYLES = [
  'Speak like an epic Hollywood movie trailer narrator with excitement and drama',
  'Speak like an energetic, fun kids adventure show host',
  'Speak like a warm, cozy documentary storyteller',
  'Speak like an excited sports announcer calling a big highlight play',
];

export function AiStudioModal({
  libraryRoot,
  aspectPreset,
  movieTitle,
  clipTitles,
  hasSelectedCard,
  initialTab = 'art',
  onApplyCardArt,
  onApplyMusicTrack,
  onApplyVoiceover,
  onApplyMovieTitle,
  onMusicLibraryChanged,
  onClose,
}: AiStudioModalProps) {
  const [tab, setTab] = useState<AiStudioTab>(initialTab);
  const [budgetStatus, setBudgetStatus] = useState<AiBudgetStatus | null>(null);
  const [hasKey, setHasKey] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Art tab state
  const [artPrompt, setArtPrompt] = useState(
    `Retro cinematic adventure backdrop for a home movie called "${movieTitle}"`
  );
  const [generatingArt, setGeneratingArt] = useState(false);
  const [previewArtUrl, setPreviewArtUrl] = useState<string | null>(null);
  const [savedArtFileName, setSavedArtFileName] = useState<string | null>(null);

  // Music tab state (Lyria)
  const [musicPrompt, setMusicPrompt] = useState(AI_MUSIC_PRESETS[0].prompt);
  const [musicTrackName, setMusicTrackName] = useState(
    movieTitle ? `${movieTitle} Theme` : 'Custom Soundtrack'
  );
  const [musicMode, setMusicMode] = useState<MusicGenerationMode>('clip');
  const [instrumentalOnly, setInstrumentalOnly] = useState(true);
  const [generatingMusic, setGeneratingMusic] = useState(false);
  const [previewMusicUrl, setPreviewMusicUrl] = useState<string | null>(null);
  const [savedMusicFile, setSavedMusicFile] = useState<{
    fileName: string;
    displayName: string;
  } | null>(null);

  // Voiceover tab state
  const [voiceName, setVoiceName] = useState(VOICEOVER_VOICES[0].id);
  const [voiceStyle, setVoiceStyle] = useState(VOICE_STYLES[0]);
  const [script, setScript] = useState(
    `Get ready for ${movieTitle || 'an epic adventure'}... filmed on Camp Snap 8 by Reagan and Luke!`
  );
  const [generatingVo, setGeneratingVo] = useState(false);
  const [previewVoUrl, setPreviewVoUrl] = useState<string | null>(null);
  const [savedVoFile, setSavedVoFile] = useState<{ fileName: string; displayName: string } | null>(
    null
  );

  // Brainstorm tab state
  const [movieIdea, setMovieIdea] = useState(movieTitle || '');
  const [brainstorming, setBrainstorming] = useState(false);
  const [ideas, setIdeas] = useState<{
    movieTitle: string;
    subtitle: string;
    narration: string;
    artPrompt: string;
  } | null>(null);

  async function refreshBudget() {
    const settings = loadAiSettings();
    setHasKey(Boolean(settings.enabled && settings.apiKey.trim()));
    const ledger = await syncUsageLedgerFromDisk(libraryRoot);
    setBudgetStatus(computeBudgetStatus(settings, ledger));
  }

  useEffect(() => {
    refreshBudget();
  }, [libraryRoot]);

  useEffect(() => {
    return () => {
      if (previewArtUrl) URL.revokeObjectURL(previewArtUrl);
      if (previewMusicUrl) URL.revokeObjectURL(previewMusicUrl);
      if (previewVoUrl) URL.revokeObjectURL(previewVoUrl);
    };
  }, [previewArtUrl, previewMusicUrl, previewVoUrl]);

  async function handleGenerateMusic() {
    if (!musicPrompt.trim()) return;
    setError(null);
    setGeneratingMusic(true);
    try {
      const result = await generateAiMusicTrack({
        libraryRoot,
        prompt: musicPrompt,
        mode: musicMode,
        instrumentalOnly,
      });

      const slug =
        sanitizeFileName(musicTrackName.trim().replace(/\s+/g, '_')).slice(0, 32) ||
        'AI_Soundtrack';
      const musicFile = new File([result.audioBlob], `${slug}${result.fileExtension}`, {
        type: result.mimeType,
      });
      const savedTrack = await importMusicFileToLibrary(libraryRoot, musicFile);
      await onMusicLibraryChanged();

      if (previewMusicUrl) URL.revokeObjectURL(previewMusicUrl);
      setPreviewMusicUrl(URL.createObjectURL(result.audioBlob));
      setSavedMusicFile({ fileName: savedTrack.fileName, displayName: savedTrack.displayName });
      await refreshBudget();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate AI music.');
    } finally {
      setGeneratingMusic(false);
    }
  }

  async function handleGenerateArt() {
    if (!artPrompt.trim()) return;
    setError(null);
    setGeneratingArt(true);
    try {
      const result = await generateTitleCardArt({
        libraryRoot,
        prompt: artPrompt,
        aspectRatio: aspectPreset,
      });
      const fileName = await saveAiArtBlob(libraryRoot, result.blob, result.mimeType);
      if (previewArtUrl) URL.revokeObjectURL(previewArtUrl);
      setPreviewArtUrl(URL.createObjectURL(result.blob));
      setSavedArtFileName(fileName);
      await refreshBudget();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate artwork.');
    } finally {
      setGeneratingArt(false);
    }
  }

  async function handleGenerateVoiceover() {
    if (!script.trim()) return;
    setError(null);
    setGeneratingVo(true);
    try {
      const result = await generateVoiceoverWav({
        libraryRoot,
        script,
        voiceName,
        styleDirection: voiceStyle,
      });

      const slug = sanitizeFileName(movieTitle.trim().replace(/\s+/g, '_')).slice(0, 24) || 'clip';
      const wavFile = new File([result.wavBlob], `VO_${voiceName}_${slug}.wav`, {
        type: 'audio/wav',
      });
      const savedTrack = await importMusicFileToLibrary(libraryRoot, wavFile);
      await onMusicLibraryChanged();

      if (previewVoUrl) URL.revokeObjectURL(previewVoUrl);
      setPreviewVoUrl(URL.createObjectURL(result.wavBlob));
      setSavedVoFile({ fileName: savedTrack.fileName, displayName: savedTrack.displayName });
      await refreshBudget();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate voiceover.');
    } finally {
      setGeneratingVo(false);
    }
  }

  async function handleBrainstorm() {
    setError(null);
    setBrainstorming(true);
    try {
      const result = await brainstormTrailerScript({
        libraryRoot,
        movieIdea,
        clipTitles,
      });
      setIdeas(result);
      await refreshBudget();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not brainstorm ideas.');
    } finally {
      setBrainstorming(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-stone-800 bg-stone-900 text-stone-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-800 bg-stone-950 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-fuchsia-500 text-stone-950">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-white">Gemini AI Studio</h2>
              <p className="text-xs text-stone-400">
                Create custom title art, movie-trailer voiceovers &amp; story ideas (zero videos
                uploaded)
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

        {/* Live Spend Limiter Strip */}
        {budgetStatus && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800 bg-stone-950/60 px-6 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-stone-300">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>
                Spend Limiter:{' '}
                <strong className="font-mono text-amber-300">
                  ${budgetStatus.monthSpentUsd.toFixed(2)} / ${budgetStatus.monthlyBudgetUsd.toFixed(2)}
                </strong>{' '}
                this month
              </span>
            </div>
            <span className="font-mono text-[11px] text-stone-400">
              {budgetStatus.todayCount}/{budgetStatus.dailyRequestLimit} used today
            </span>
          </div>
        )}

        {/* Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-stone-800 bg-stone-950/40 px-6 pt-3">
          <button
            type="button"
            onClick={() => {
              setTab('art');
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-t-xl px-3.5 py-2 text-xs font-bold transition ${
              tab === 'art'
                ? 'border border-b-0 border-stone-800 bg-stone-900 text-amber-300'
                : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            Title Art (~${ESTIMATED_COST_USD.image.toFixed(2)})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('music');
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-t-xl px-3.5 py-2 text-xs font-bold transition ${
              tab === 'music'
                ? 'border border-b-0 border-stone-800 bg-stone-900 text-amber-300'
                : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            <Music className="h-3.5 w-3.5" />
            AI Music (~${ESTIMATED_COST_USD['music-clip'].toFixed(2)})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('voiceover');
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-t-xl px-3.5 py-2 text-xs font-bold transition ${
              tab === 'voiceover'
                ? 'border border-b-0 border-stone-800 bg-stone-900 text-amber-300'
                : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            <Mic className="h-3.5 w-3.5" />
            Voiceover (~${ESTIMATED_COST_USD.voiceover.toFixed(2)})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('brainstorm');
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-t-xl px-3.5 py-2 text-xs font-bold transition ${
              tab === 'brainstorm'
                ? 'border border-b-0 border-stone-800 bg-stone-900 text-amber-300'
                : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            <Lightbulb className="h-3.5 w-3.5" />
            Ideas (~${ESTIMATED_COST_USD.script.toFixed(3)})
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {!hasKey && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <p>
                <strong>Gemini API key not set yet.</strong> Head back to the Library and open{' '}
                <strong>Settings → Gemini AI Studio</strong> to paste your key and set your monthly
                spend cap.
              </p>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-red-800 bg-red-950/70 p-3.5 text-xs text-red-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <p>{error}</p>
            </div>
          )}

          {/* TAB 1: TITLE CARD ART */}
          {tab === 'art' && (
            <div className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-stone-300">
                  Describe your Title Card / Credits backdrop ({aspectPreset}):
                </label>
                <textarea
                  rows={3}
                  value={artPrompt}
                  onChange={(e) => setArtPrompt(e.target.value)}
                  placeholder="Example: Retro comic book treehouse adventure at sunset..."
                  className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {AI_ART_PROMPTS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setArtPrompt(preset.prompt)}
                      className="rounded-full border border-stone-700 bg-stone-800 px-2.5 py-1 text-[11px] font-semibold text-stone-300 hover:border-amber-400 hover:text-amber-200"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={!hasKey || generatingArt || !artPrompt.trim()}
                onClick={handleGenerateArt}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-extrabold text-stone-950 hover:bg-amber-400 disabled:opacity-40"
              >
                {generatingArt ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Painting artwork...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" /> Generate Backdrop Art
                  </>
                )}
              </button>

              {previewArtUrl && savedArtFileName && (
                <div className="space-y-3 rounded-2xl border border-stone-800 bg-stone-950 p-4">
                  <img
                    src={previewArtUrl}
                    alt="Generated title card backdrop"
                    className="mx-auto max-h-56 rounded-xl object-contain"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-emerald-400">
                      Saved locally to .campsnap/ai-art/
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyCardArt(savedArtFileName);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-extrabold text-stone-950 hover:bg-emerald-400"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {hasSelectedCard
                        ? 'Apply to Selected Card'
                        : 'Create Title Card with This Art'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: AI CUSTOM MUSIC (LYRIA) */}
          {tab === 'music' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-stone-300">
                    Track Name (saved to music/)
                  </label>
                  <input
                    type="text"
                    value={musicTrackName}
                    onChange={(e) => setMusicTrackName(e.target.value)}
                    placeholder="Skatepark Theme"
                    className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs font-semibold text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-stone-300">
                    Length &amp; Model
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMusicMode('clip')}
                      className={`rounded-xl border px-2.5 py-2 text-left text-[11px] font-bold transition ${
                        musicMode === 'clip'
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : 'border-stone-700 bg-stone-950 text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      30s Loop (~${ESTIMATED_COST_USD['music-clip'].toFixed(2)})
                    </button>
                    <button
                      type="button"
                      onClick={() => setMusicMode('song')}
                      className={`rounded-xl border px-2.5 py-2 text-left text-[11px] font-bold transition ${
                        musicMode === 'song'
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : 'border-stone-700 bg-stone-950 text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Full Song (~${ESTIMATED_COST_USD['music-song'].toFixed(2)})
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-stone-300">
                  Describe the music style, instruments, or mood:
                </label>
                <textarea
                  rows={3}
                  value={musicPrompt}
                  onChange={(e) => setMusicPrompt(e.target.value)}
                  placeholder="Example: Upbeat retro 80s synthwave driving beat with electric guitar..."
                  className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {AI_MUSIC_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setMusicPrompt(preset.prompt);
                        setMusicTrackName(preset.label);
                      }}
                      className="rounded-full border border-stone-700 bg-stone-800 px-2.5 py-1 text-[11px] font-semibold text-stone-300 hover:border-amber-400 hover:text-amber-200"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-300">
                <input
                  type="checkbox"
                  checked={instrumentalOnly}
                  onChange={(e) => setInstrumentalOnly(e.target.checked)}
                  className="h-4 w-4 rounded accent-amber-500"
                />
                <span>
                  Instrumental only (no vocals/lyrics — best for background music under video)
                </span>
              </label>

              <button
                type="button"
                disabled={!hasKey || generatingMusic || !musicPrompt.trim()}
                onClick={handleGenerateMusic}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-extrabold text-stone-950 hover:bg-amber-400 disabled:opacity-40"
              >
                {generatingMusic ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Composing with Lyria (~12–20s)...
                  </>
                ) : (
                  <>
                    <Music className="h-4 w-4" /> Generate{' '}
                    {musicMode === 'song' ? 'Full Song' : '30s Soundtrack'}
                  </>
                )}
              </button>

              {previewMusicUrl && savedMusicFile && (
                <div className="space-y-3 rounded-2xl border border-stone-800 bg-stone-950 p-4">
                  <audio controls src={previewMusicUrl} className="w-full" />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-emerald-400">
                      Saved locally to music/{savedMusicFile.fileName}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyMusicTrack(savedMusicFile.fileName, savedMusicFile.displayName);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-extrabold text-stone-950 hover:bg-emerald-400"
                    >
                      <Check className="h-3.5 w-3.5" /> Use as Movie Soundtrack
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: TRAILER VOICEOVER */}
          {tab === 'voiceover' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-stone-300">
                    Narrator Voice
                  </label>
                  <select
                    value={voiceName}
                    onChange={(e) => setVoiceName(e.target.value)}
                    className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs font-semibold text-white"
                  >
                    {VOICEOVER_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} — {v.vibe}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold text-stone-300">
                    Delivery Style
                  </label>
                  <select
                    value={voiceStyle}
                    onChange={(e) => setVoiceStyle(e.target.value)}
                    className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-white"
                  >
                    {VOICE_STYLES.map((s, idx) => (
                      <option key={idx} value={s}>
                        {idx === 0
                          ? 'Epic Movie Trailer'
                          : idx === 1
                            ? 'Kids Adventure Host'
                            : idx === 2
                              ? 'Warm Documentary'
                              : 'Sports Announcer'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-stone-300">
                  What should the narrator say? (1–3 sentences)
                </label>
                <textarea
                  rows={3}
                  maxLength={320}
                  value={script}
                  onChange={(e) => setScript(e.target.value)}
                  placeholder="In a world where two siblings built the ultimate snow fort..."
                  className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-stone-400">
                  Background music automatically ducks quieter while the narrator speaks!
                </p>
              </div>

              <button
                type="button"
                disabled={!hasKey || generatingVo || !script.trim()}
                onClick={handleGenerateVoiceover}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-extrabold text-stone-950 hover:bg-amber-400 disabled:opacity-40"
              >
                {generatingVo ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Recording narrator...
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4" /> Generate Voiceover WAV
                  </>
                )}
              </button>

              {previewVoUrl && savedVoFile && (
                <div className="space-y-3 rounded-2xl border border-stone-800 bg-stone-950 p-4">
                  <audio controls src={previewVoUrl} className="w-full" />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-emerald-400">
                      Saved locally to music/{savedVoFile.fileName}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyVoiceover(savedVoFile.fileName, savedVoFile.displayName);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-extrabold text-stone-950 hover:bg-emerald-400"
                    >
                      <Check className="h-3.5 w-3.5" /> Add Voiceover to Movie
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: IDEA & SCRIPT HELPER */}
          {tab === 'brainstorm' && (
            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-bold text-stone-300">
                  What is your movie about?
                </label>
                <input
                  type="text"
                  value={movieIdea}
                  onChange={(e) => setMovieIdea(e.target.value)}
                  placeholder="Example: Sledding down the big hill and hot cocoa"
                  className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-stone-400">
                  Uses only text (your idea + clip titles) — costs less than a penny!
                </p>
              </div>

              <button
                type="button"
                disabled={!hasKey || brainstorming}
                onClick={handleBrainstorm}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-extrabold text-stone-950 hover:bg-amber-400 disabled:opacity-40"
              >
                {brainstorming ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Brainstorming...
                  </>
                ) : (
                  <>
                    <Lightbulb className="h-4 w-4" /> Brainstorm Title &amp; Trailer Script
                  </>
                )}
              </button>

              {ideas && (
                <div className="space-y-3 rounded-2xl border border-stone-800 bg-stone-950 p-4 text-xs">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-stone-500">
                      Movie Title &amp; Tagline
                    </span>
                    <p className="mt-0.5 text-sm font-extrabold text-amber-300">
                      {ideas.movieTitle}
                    </p>
                    <p className="text-stone-300">{ideas.subtitle}</p>
                    <button
                      type="button"
                      onClick={() => onApplyMovieTitle(ideas.movieTitle, ideas.subtitle)}
                      className="mt-1.5 rounded-lg bg-stone-800 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-stone-700"
                    >
                      Use This Movie Title
                    </button>
                  </div>

                  <div className="border-t border-stone-800 pt-2.5">
                    <span className="text-[10px] font-bold uppercase text-stone-500">
                      Trailer Voiceover Script
                    </span>
                    <p className="mt-0.5 italic text-stone-200">&ldquo;{ideas.narration}&rdquo;</p>
                    <button
                      type="button"
                      onClick={() => {
                        setScript(ideas.narration);
                        setTab('voiceover');
                      }}
                      className="mt-1.5 rounded-lg bg-stone-800 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-stone-700"
                    >
                      Send to Voiceover Tab →
                    </button>
                  </div>

                  <div className="border-t border-stone-800 pt-2.5">
                    <span className="text-[10px] font-bold uppercase text-stone-500">
                      Title Card Art Prompt
                    </span>
                    <p className="mt-0.5 text-stone-300">{ideas.artPrompt}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setArtPrompt(ideas.artPrompt);
                        setTab('art');
                      }}
                      className="mt-1.5 rounded-lg bg-stone-800 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-stone-700"
                    >
                      Send to Art Tab →
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
