import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Image as ImageIcon,
  Mic,
  Music,
  Play,
  Plus,
  Search,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { LibraryMusicTrack, LibraryPhotoAsset } from '../types/editor';
import { formatBytes } from '../lib/format';
import {
  deleteLibraryMusicFile,
  deleteLibraryPhotoFile,
  getLibraryMusicFile,
  getLibraryPhotoFile,
  importMusicFileToLibrary,
  importPhotoFileToLibrary,
  listLibraryMusic,
  listLibraryPhotos,
} from '../lib/editor/projectRepository';

export type CatalogTab = 'photos' | 'audio';
type AudioCategory = 'all' | 'music' | 'voiceover';
type CatalogSort = 'newest' | 'name';

export function classifyAudioTrack(fileName: string): 'voiceover' | 'music' {
  return /^vo[_-\s]/i.test(fileName) ? 'voiceover' : 'music';
}

interface MediaCatalogModalProps {
  libraryRoot: FileSystemDirectoryHandle;
  initialTab?: CatalogTab;
  /** Optional Movie Maker callbacks — when provided, shows 1-click insert buttons */
  onAddPhotoAsSlide?: (photo: LibraryPhotoAsset) => void;
  onAddPhotoAsPiP?: (photo: LibraryPhotoAsset) => void;
  onSelectMusicTrack?: (track: LibraryMusicTrack) => void;
  onSelectVoiceoverTrack?: (track: LibraryMusicTrack) => void;
  onCatalogChanged?: () => void;
  onClose: () => void;
}

function PhotoCatalogCard({
  libraryRoot,
  photo,
  onPreview,
  onDelete,
  onAddAsSlide,
  onAddAsPiP,
}: {
  libraryRoot: FileSystemDirectoryHandle;
  photo: LibraryPhotoAsset;
  onPreview: (url: string) => void;
  onDelete: () => void;
  onAddAsSlide?: () => void;
  onAddAsPiP?: () => void;
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    getLibraryPhotoFile(libraryRoot, photo.fileName).then((file) => {
      if (cancelled || !file) return;
      url = URL.createObjectURL(file);
      setThumbUrl(url);
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [libraryRoot, photo.fileName]);

  return (
    <div className="group flex flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-950/90 transition hover:border-stone-600">
      <button
        type="button"
        onClick={() => thumbUrl && onPreview(thumbUrl)}
        className="relative aspect-[4/3] w-full overflow-hidden bg-black"
        title="Click to view full size"
      >
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={photo.displayName}
            className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-stone-700">
            <ImageIcon className="h-8 w-8" />
          </div>
        )}
      </button>

      <div className="flex flex-1 flex-col justify-between p-2.5">
        <div>
          <p className="truncate text-xs font-bold text-stone-100" title={photo.displayName}>
            {photo.displayName}
          </p>
          <p className="mt-0.5 font-mono text-[10px] text-stone-500">
            {formatBytes(photo.fileSize)}
            {photo.lastModified > 0
              ? ` · ${new Date(photo.lastModified).toLocaleDateString()}`
              : ''}
          </p>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {onAddAsSlide && (
              <button
                type="button"
                onClick={onAddAsSlide}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2 py-1 text-[10px] font-extrabold text-stone-950 hover:bg-emerald-400"
              >
                <Plus className="h-3 w-3 stroke-[2.5]" /> Slide
              </button>
            )}
            {onAddAsPiP && (
              <button
                type="button"
                onClick={onAddAsPiP}
                className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/15 px-2 py-1 text-[10px] font-bold text-fuchsia-200 hover:bg-fuchsia-500/25"
              >
                <Plus className="h-3 w-3" /> PiP
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onDelete}
            title="Delete photo from CampSnapLibrary/photos/"
            className="rounded-lg p-1.5 text-stone-500 hover:bg-red-950 hover:text-red-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function MediaCatalogModal({
  libraryRoot,
  initialTab = 'photos',
  onAddPhotoAsSlide,
  onAddPhotoAsPiP,
  onSelectMusicTrack,
  onSelectVoiceoverTrack,
  onCatalogChanged,
  onClose,
}: MediaCatalogModalProps) {
  const [tab, setTab] = useState<CatalogTab>(initialTab);
  const [photos, setPhotos] = useState<LibraryPhotoAsset[]>([]);
  const [tracks, setTracks] = useState<LibraryMusicTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [query, setQuery] = useState('');
  const [audioCategory, setAudioCategory] = useState<AudioCategory>('all');
  const [sortBy, setSortBy] = useState<CatalogSort>('newest');
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  // Audio preview state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const [playingFileName, setPlayingFileName] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  function stopAudioPreview() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setPlayingFileName(null);
  }

  async function refreshAll() {
    const [pList, mList] = await Promise.all([
      listLibraryPhotos(libraryRoot),
      listLibraryMusic(libraryRoot),
    ]);
    setPhotos(pList);
    setTracks(mList);
    setLoading(false);
  }

  useEffect(() => {
    refreshAll();
    return () => stopAudioPreview();
  }, [libraryRoot]);

  async function handleUploadPhotos(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        await importPhotoFileToLibrary(libraryRoot, file);
      }
      await refreshAll();
      onCatalogChanged?.();
    } finally {
      setUploading(false);
    }
  }

  async function handleUploadAudio(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        await importMusicFileToLibrary(libraryRoot, file);
      }
      await refreshAll();
      onCatalogChanged?.();
    } finally {
      setUploading(false);
    }
  }

  async function handleDeletePhoto(fileName: string) {
    await deleteLibraryPhotoFile(libraryRoot, fileName);
    await refreshAll();
    onCatalogChanged?.();
  }

  async function handleDeleteTrack(fileName: string) {
    if (playingFileName === fileName) stopAudioPreview();
    await deleteLibraryMusicFile(libraryRoot, fileName);
    await refreshAll();
    onCatalogChanged?.();
  }

  async function togglePlayTrack(fileName: string) {
    if (playingFileName === fileName) {
      stopAudioPreview();
      return;
    }
    stopAudioPreview();
    const file = await getLibraryMusicFile(libraryRoot, fileName);
    if (!file) return;
    const url = URL.createObjectURL(file);
    audioUrlRef.current = url;
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.onended = () => setPlayingFileName(null);
    }
    audioRef.current.src = url;
    audioRef.current.volume = 0.85;
    await audioRef.current.play();
    setPlayingFileName(fileName);
  }

  const filteredPhotos = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = photos.filter(
      (p) => !q || p.displayName.toLowerCase().includes(q) || p.fileName.toLowerCase().includes(q)
    );
    return [...list].sort((a, b) =>
      sortBy === 'newest'
        ? b.lastModified - a.lastModified || a.displayName.localeCompare(b.displayName)
        : a.displayName.localeCompare(b.displayName)
    );
  }, [photos, query, sortBy]);

  const filteredTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = tracks.filter((t) => {
      if (audioCategory !== 'all' && classifyAudioTrack(t.fileName) !== audioCategory) {
        return false;
      }
      return (
        !q || t.displayName.toLowerCase().includes(q) || t.fileName.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) =>
      sortBy === 'newest'
        ? b.lastModified - a.lastModified || a.displayName.localeCompare(b.displayName)
        : a.displayName.localeCompare(b.displayName)
    );
  }, [tracks, query, audioCategory, sortBy]);

  const musicCount = useMemo(
    () => tracks.filter((t) => classifyAudioTrack(t.fileName) === 'music').length,
    [tracks]
  );
  const voCount = tracks.length - musicCount;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-stone-800 bg-stone-900 text-stone-100 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800 bg-stone-950 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <FolderOpen className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-white">Photos &amp; Audio Library</h2>
              <p className="text-[11px] text-stone-400">
                Stored locally in{' '}
                <code className="font-mono text-emerald-300">photos/</code> and{' '}
                <code className="font-mono text-amber-300">music/</code> inside your library folder
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopAudioPreview();
              onClose();
            }}
            className="rounded-xl p-2 text-stone-400 hover:bg-stone-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs + Search + Upload Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-stone-800 bg-stone-900/95 px-5 py-3">
          <div className="flex items-center rounded-xl border border-stone-700 bg-stone-950 p-0.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                stopAudioPreview();
                setTab('photos');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                tab === 'photos'
                  ? 'bg-emerald-500 text-stone-950'
                  : 'text-stone-300 hover:text-white'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Photos ({photos.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('audio')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                tab === 'audio'
                  ? 'bg-amber-500 text-stone-950'
                  : 'text-stone-300 hover:text-white'
              }`}
            >
              <Music className="h-3.5 w-3.5" />
              Audio ({tracks.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tab === 'photos' ? 'Search photos...' : 'Search audio...'}
                className="w-44 rounded-xl border border-stone-700 bg-stone-950 py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-stone-500 focus:border-amber-400 focus:outline-none sm:w-52"
              />
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as CatalogSort)}
              aria-label="Sort catalog"
              className="rounded-xl border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs font-semibold text-stone-200"
            >
              <option value="newest">Newest first</option>
              <option value="name">A – Z</option>
            </select>

            <input
              ref={photoInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                handleUploadPhotos(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={audioInputRef}
              type="file"
              multiple
              accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg"
              className="hidden"
              onChange={(e) => {
                handleUploadAudio(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              disabled={uploading}
              onClick={() =>
                tab === 'photos'
                  ? photoInputRef.current?.click()
                  : audioInputRef.current?.click()
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              {uploading
                ? 'Saving...'
                : tab === 'photos'
                  ? 'Upload Photos'
                  : 'Upload Audio'}
            </button>
          </div>
        </div>

        {/* Sub-filter bar for Audio tab */}
        {tab === 'audio' && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-stone-800/80 bg-stone-950/60 px-5 py-2">
            {(
              [
                { id: 'all', label: `All (${tracks.length})` },
                { id: 'music', label: `Music & AI Songs (${musicCount})` },
                { id: 'voiceover', label: `Voiceovers (${voCount})` },
              ] as { id: AudioCategory; label: string }[]
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setAudioCategory(pill.id)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                  audioCategory === pill.id
                    ? 'bg-amber-500 text-stone-950'
                    : 'bg-stone-800 text-stone-300 hover:bg-stone-700'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <p className="py-12 text-center text-xs text-stone-400">Loading library assets...</p>
          ) : tab === 'photos' ? (
            filteredPhotos.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-stone-700 p-10 text-center">
                <ImageIcon className="mx-auto h-10 w-10 text-stone-600" />
                <p className="mt-2 text-sm font-bold text-stone-200">
                  {photos.length === 0 ? 'No photos uploaded yet' : 'No photos match your search'}
                </p>
                <p className="mt-1 text-xs text-stone-400">
                  Uploaded photos are saved in{' '}
                  <code className="font-mono text-emerald-300">CampSnapLibrary/photos/</code> so
                  you can reuse them across any movie as full-screen slides or picture-in-picture
                  overlays.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {filteredPhotos.map((photo) => (
                  <PhotoCatalogCard
                    key={photo.fileName}
                    libraryRoot={libraryRoot}
                    photo={photo}
                    onPreview={setLightboxUrl}
                    onDelete={() => handleDeletePhoto(photo.fileName)}
                    onAddAsSlide={
                      onAddPhotoAsSlide
                        ? () => {
                            onAddPhotoAsSlide(photo);
                            onClose();
                          }
                        : undefined
                    }
                    onAddAsPiP={
                      onAddPhotoAsPiP
                        ? () => {
                            onAddPhotoAsPiP(photo);
                            onClose();
                          }
                        : undefined
                    }
                  />
                ))}
              </div>
            )
          ) : filteredTracks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-700 p-10 text-center">
              <Music className="mx-auto h-10 w-10 text-stone-600" />
              <p className="mt-2 text-sm font-bold text-stone-200">
                {tracks.length === 0 ? 'No saved audio tracks yet' : 'No audio matches your filter'}
              </p>
              <p className="mt-1 text-xs text-stone-400">
                Uploaded MP3/WAV songs, Lyria AI soundtracks, and Gemini voiceovers all live in{' '}
                <code className="font-mono text-amber-300">CampSnapLibrary/music/</code>.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredTracks.map((track) => {
                const isVo = classifyAudioTrack(track.fileName) === 'voiceover';
                const isPlaying = playingFileName === track.fileName;
                return (
                  <div
                    key={track.fileName}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-800 bg-stone-950/90 px-3.5 py-2.5 transition hover:border-stone-700"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <button
                        type="button"
                        onClick={() => togglePlayTrack(track.fileName)}
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition ${
                          isPlaying
                            ? 'bg-emerald-500 text-stone-950'
                            : 'bg-stone-800 text-stone-200 hover:bg-stone-700'
                        }`}
                        title={isPlaying ? 'Stop preview' : 'Play preview'}
                      >
                        {isPlaying ? (
                          <Square className="h-3.5 w-3.5 fill-current" />
                        ) : (
                          <Play className="h-3.5 w-3.5 fill-current" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold uppercase ${
                              isVo
                                ? 'bg-fuchsia-500/20 text-fuchsia-300'
                                : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {isVo ? <Mic className="h-2.5 w-2.5" /> : <Music className="h-2.5 w-2.5" />}
                            {isVo ? 'Voiceover' : 'Music'}
                          </span>
                          <p className="truncate text-xs font-bold text-white">
                            {track.displayName}
                          </p>
                        </div>
                        <p className="mt-0.5 font-mono text-[10px] text-stone-500">
                          {track.fileName} · {formatBytes(track.fileSize)}
                          {track.lastModified > 0
                            ? ` · ${new Date(track.lastModified).toLocaleDateString()}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {onSelectMusicTrack && (
                        <button
                          type="button"
                          onClick={() => {
                            stopAudioPreview();
                            onSelectMusicTrack(track);
                            onClose();
                          }}
                          className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-extrabold text-stone-950 hover:bg-amber-400"
                        >
                          Use as Music
                        </button>
                      )}
                      {onSelectVoiceoverTrack && (
                        <button
                          type="button"
                          onClick={() => {
                            stopAudioPreview();
                            onSelectVoiceoverTrack(track);
                            onClose();
                          }}
                          className="rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/15 px-2.5 py-1 text-[11px] font-bold text-fuchsia-200 hover:bg-fuchsia-500/25"
                        >
                          Use as Voiceover
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteTrack(track.fileName)}
                        title="Delete audio file"
                        className="rounded-lg p-1.5 text-stone-500 hover:bg-red-950 hover:text-red-300"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Photo Lightbox */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-60 flex items-center justify-center bg-black/90 p-6"
        >
          <img
            src={lightboxUrl}
            alt="Full size preview"
            className="max-h-[85vh] max-w-[90vw] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
