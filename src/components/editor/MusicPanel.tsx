import { useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, Music, Play, Search, Sparkles, Square, Trash2, Upload, Volume2 } from 'lucide-react';
import type { LibraryMusicTrack, MusicSettings } from '../../types/editor';
import { formatBytes } from '../../lib/format';
import { getStarterTrackPreviewUrl, STARTER_TRACKS } from '../../lib/editor/starterTracks';
import { getLibraryMusicFile } from '../../lib/editor/projectRepository';

interface MusicPanelProps {
  libraryRoot: FileSystemDirectoryHandle;
  music: MusicSettings;
  libraryTracks: LibraryMusicTrack[];
  onChangeMusic: (next: MusicSettings) => void;
  onImportMusicFile: (file: File) => Promise<void>;
  onDeleteLibraryTrack: (fileName: string) => Promise<void>;
  onOpenAiMusic: () => void;
  onOpenAudioCatalog: () => void;
}

export function MusicPanel({
  libraryRoot,
  music,
  libraryTracks,
  onChangeMusic,
  onImportMusicFile,
  onDeleteLibraryTrack,
  onOpenAiMusic,
  onOpenAudioCatalog,
}: MusicPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const [previewingKey, setPreviewingKey] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [trackSearch, setTrackSearch] = useState('');

  const visibleLibraryTracks = useMemo(() => {
    const q = trackSearch.trim().toLowerCase();
    return [...libraryTracks]
      .filter((t) => !q || t.displayName.toLowerCase().includes(q) || t.fileName.toLowerCase().includes(q))
      .sort((a, b) => b.lastModified - a.lastModified || a.displayName.localeCompare(b.displayName));
  }, [libraryTracks, trackSearch]);

  function stopPreview() {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.src = '';
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewingKey(null);
  }

  useEffect(() => {
    return () => stopPreview();
  }, []);

  async function togglePreview(kind: 'starter' | 'library', trackId: string) {
    const key = `${kind}:${trackId}`;
    if (previewingKey === key) {
      stopPreview();
      return;
    }
    stopPreview();

    let url: string | null = null;
    if (kind === 'starter') {
      url = getStarterTrackPreviewUrl(trackId);
    } else {
      const file = await getLibraryMusicFile(libraryRoot, trackId);
      if (!file) return;
      url = URL.createObjectURL(file);
      previewUrlRef.current = url;
    }

    if (!previewAudioRef.current) {
      previewAudioRef.current = new Audio();
      previewAudioRef.current.onended = () => setPreviewingKey(null);
    }
    previewAudioRef.current.src = url;
    previewAudioRef.current.volume = Math.max(0.2, music.volume);
    await previewAudioRef.current.play();
    setPreviewingKey(key);
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      await onImportMusicFile(file);
    } finally {
      setUploading(false);
    }
  }

  return (
    <aside className="flex min-h-0 flex-col border-t border-stone-800 bg-stone-950 lg:h-full lg:w-76 lg:shrink-0 lg:overflow-hidden lg:border-l lg:border-t-0">
      <div className="flex items-center justify-between border-b border-stone-800 p-3">
        <div className="flex items-center gap-2">
          <Music className="h-4 w-4 text-amber-400" />
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-stone-200">
            Background Music
          </h2>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenAiMusic}
            title="Create custom AI soundtrack with Lyria"
            className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/15 px-2 py-1 text-[11px] font-bold text-fuchsia-200 hover:bg-fuchsia-500/25"
          >
            <Sparkles className="h-3 w-3" />
            AI Music
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg"
            onChange={handleFileSelected}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded-lg bg-stone-800 px-2 py-1 text-[11px] font-bold text-stone-100 hover:bg-stone-700 disabled:opacity-50"
          >
            <Upload className="h-3 w-3" />
            {uploading ? '...' : 'MP3/WAV'}
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-3">
        {/* Track Selector */}
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => {
              stopPreview();
              onChangeMusic({
                ...music,
                kind: 'none',
                trackId: null,
                trackName: 'No Music',
              });
            }}
            className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs font-bold transition ${
              music.kind === 'none'
                ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700'
            }`}
          >
            <span>No Background Music</span>
            {music.kind === 'none' && <span className="text-[10px] uppercase">Active</span>}
          </button>

          {/* Starter Built-in Tracks */}
          <p className="pt-2 text-[10px] font-bold uppercase tracking-wider text-stone-500">
            Built-In Starter Tracks
          </p>
          {STARTER_TRACKS.map((track) => {
            const active = music.kind === 'starter' && music.trackId === track.id;
            const isPlaying = previewingKey === `starter:${track.id}`;
            return (
              <div
                key={track.id}
                className={`flex items-center justify-between gap-2 rounded-xl border p-2 transition ${
                  active
                    ? 'border-amber-500 bg-amber-500/15'
                    : 'border-stone-800 bg-stone-900 hover:border-stone-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onChangeMusic({
                      ...music,
                      kind: 'starter',
                      trackId: track.id,
                      trackName: track.name,
                      startOffsetSec: 0,
                    })
                  }
                  className="min-w-0 flex-1 text-left"
                >
                  <p className={`truncate text-xs font-bold ${active ? 'text-amber-300' : 'text-stone-100'}`}>
                    {track.name}
                  </p>
                  <p className="truncate text-[10px] text-stone-400">{track.vibe}</p>
                </button>
                <button
                  type="button"
                  onClick={() => togglePreview('starter', track.id)}
                  title={isPlaying ? 'Stop preview' : 'Preview track'}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-800 text-stone-200 hover:bg-stone-700"
                >
                  {isPlaying ? <Square className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3 fill-current" />}
                </button>
              </div>
            );
          })}

          {/* User's Saved Music Library */}
          <div className="flex items-center justify-between pt-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
              My Audio Folder ({libraryTracks.length})
            </p>
            {libraryTracks.length > 0 && (
              <button
                type="button"
                onClick={onOpenAudioCatalog}
                className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-400 hover:text-amber-300"
              >
                <FolderOpen className="h-3 w-3" /> Catalog
              </button>
            )}
          </div>
          {libraryTracks.length >= 4 && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-stone-500" />
              <input
                type="text"
                value={trackSearch}
                onChange={(e) => setTrackSearch(e.target.value)}
                placeholder="Filter saved audio..."
                className="w-full rounded-lg border border-stone-800 bg-stone-900 py-1 pl-7 pr-2 text-[11px] text-stone-100 placeholder:text-stone-500 focus:border-amber-400 focus:outline-none"
              />
            </div>
          )}
          {libraryTracks.length === 0 ? (
            <p className="rounded-xl border border-dashed border-stone-800 p-3 text-center text-[11px] text-stone-500">
              Click <strong>MP3/WAV</strong> or <strong>AI Music</strong> above to save tracks into{' '}
              <code className="font-mono text-stone-400">music/</code>.
            </p>
          ) : visibleLibraryTracks.length === 0 ? (
            <p className="py-3 text-center text-[11px] text-stone-500">No saved tracks match.</p>
          ) : (
            visibleLibraryTracks.map((track) => {
              const active = music.kind === 'library' && music.trackId === track.fileName;
              const isPlaying = previewingKey === `library:${track.fileName}`;
              return (
                <div
                  key={track.fileName}
                  className={`flex items-center justify-between gap-1.5 rounded-xl border p-2 transition ${
                    active
                      ? 'border-amber-500 bg-amber-500/15'
                      : 'border-stone-800 bg-stone-900 hover:border-stone-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onChangeMusic({
                        ...music,
                        kind: 'library',
                        trackId: track.fileName,
                        trackName: track.displayName,
                        startOffsetSec: 0,
                      })
                    }
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className={`truncate text-xs font-bold ${active ? 'text-amber-300' : 'text-stone-100'}`}>
                      {track.displayName}
                    </p>
                    <p className="font-mono text-[10px] text-stone-500">
                      {formatBytes(track.fileSize)}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => togglePreview('library', track.fileName)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-800 text-stone-200 hover:bg-stone-700"
                    title="Preview song"
                  >
                    {isPlaying ? (
                      <Square className="h-3 w-3 fill-current" />
                    ) : (
                      <Play className="h-3 w-3 fill-current" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopPreview();
                      onDeleteLibraryTrack(track.fileName);
                    }}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-stone-500 hover:bg-red-950 hover:text-red-300"
                    title="Delete music file"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Mix Settings (when music selected) */}
        {music.kind !== 'none' && (
          <div className="space-y-3 rounded-2xl border border-stone-800 bg-stone-900/90 p-3">
            <div>
              <div className="flex items-center justify-between text-[11px] font-bold text-stone-300">
                <span className="flex items-center gap-1">
                  <Volume2 className="h-3.5 w-3.5 text-amber-400" /> Music Volume
                </span>
                <span className="font-mono text-amber-300">{Math.round(music.volume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(music.volume * 100)}
                onChange={(e) =>
                  onChangeMusic({ ...music, volume: Number(e.target.value) / 100 })
                }
                className="mt-1.5 w-full accent-amber-500"
              />
            </div>

            {music.kind === 'library' && (
              <div>
                <div className="flex items-center justify-between text-[11px] font-bold text-stone-300">
                  <span>Start Song At</span>
                  <span className="font-mono text-stone-400">{music.startOffsetSec}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={180}
                  step={1}
                  value={music.startOffsetSec}
                  onChange={(e) =>
                    onChangeMusic({ ...music, startOffsetSec: Number(e.target.value) })
                  }
                  className="mt-1.5 w-full accent-amber-500"
                />
              </div>
            )}

            <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-300">
              <input
                type="checkbox"
                checked={music.loop}
                onChange={(e) => onChangeMusic({ ...music, loop: e.target.checked })}
                className="h-3.5 w-3.5 rounded accent-amber-500"
              />
              <span>Loop music if movie is longer</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-300">
              <input
                type="checkbox"
                checked={music.fadeOut}
                onChange={(e) => onChangeMusic({ ...music, fadeOut: e.target.checked })}
                className="h-3.5 w-3.5 rounded accent-amber-500"
              />
              <span>Fade music out smoothly at end</span>
            </label>
          </div>
        )}
      </div>
    </aside>
  );
}
