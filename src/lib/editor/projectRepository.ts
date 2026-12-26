import {
  normalizeMovieProject,
  type LibraryMusicTrack,
  type LibraryPhotoAsset,
  type MovieProject,
} from '../../types/editor';
import { sanitizeFileName, stripExtension } from '../format';
import {
  getDirIfExists,
  getOrCreateDir,
  META_DIR,
  MUSIC_DIR,
  writeStreamToFile,
} from '../fs/libraryRepository';

const PROJECTS_FILE = 'projects.json';
export const AI_ART_DIR = 'ai-art';
export const PHOTOS_DIR = 'photos';
const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.webm']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

export function isSupportedImageFileName(name: string): boolean {
  if (name.startsWith('.') || name.startsWith('._')) return false;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return IMAGE_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

export function isSupportedAudioFileName(name: string): boolean {
  if (name.startsWith('.') || name.startsWith('._')) return false;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return AUDIO_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

export async function loadProjects(root: FileSystemDirectoryHandle): Promise<MovieProject[]> {
  try {
    const metaDir = await getDirIfExists(root, [META_DIR]);
    if (!metaDir) return [];
    const fh = await metaDir.getFileHandle(PROJECTS_FILE, { create: false });
    const file = await fh.getFile();
    const parsed = JSON.parse(await file.text()) as { projects?: MovieProject[] };
    return Array.isArray(parsed.projects) ? parsed.projects.map(normalizeMovieProject) : [];
  } catch {
    return [];
  }
}

export async function saveProjectsList(
  root: FileSystemDirectoryHandle,
  projects: MovieProject[]
): Promise<MovieProject[]> {
  const metaDir = await getOrCreateDir(root, [META_DIR]);
  const fh = await metaDir.getFileHandle(PROJECTS_FILE, { create: true });
  const writable = await fh.createWritable();
  await writable.write(JSON.stringify({ version: 1, projects }, null, 2));
  await writable.close();
  return projects;
}

export async function upsertProject(
  root: FileSystemDirectoryHandle,
  project: MovieProject
): Promise<MovieProject[]> {
  const existing = await loadProjects(root);
  const stamped: MovieProject = { ...project, updatedAt: new Date().toISOString() };
  const idx = existing.findIndex((p) => p.id === project.id);
  const next =
    idx >= 0
      ? existing.map((p, i) => (i === idx ? stamped : p))
      : [stamped, ...existing];
  return saveProjectsList(root, next);
}

export async function deleteProject(
  root: FileSystemDirectoryHandle,
  projectId: string
): Promise<MovieProject[]> {
  const existing = await loadProjects(root);
  const next = existing.filter((p) => p.id !== projectId);
  return saveProjectsList(root, next);
}

export async function listLibraryMusic(
  root: FileSystemDirectoryHandle
): Promise<LibraryMusicTrack[]> {
  const musicDir = await getOrCreateDir(root, [MUSIC_DIR]);
  const tracks: LibraryMusicTrack[] = [];
  for await (const [name, handle] of musicDir.entries()) {
    if (handle.kind === 'file' && isSupportedAudioFileName(name)) {
      const file = await handle.getFile();
      tracks.push({
        fileName: name,
        displayName: stripExtension(name).replace(/[_-]+/g, ' ').trim() || name,
        fileSize: file.size,
        lastModified: file.lastModified,
      });
    }
  }
  tracks.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return tracks;
}

export async function importMusicFileToLibrary(
  root: FileSystemDirectoryHandle,
  file: File
): Promise<LibraryMusicTrack> {
  const musicDir = await getOrCreateDir(root, [MUSIC_DIR]);
  const cleanName = sanitizeFileName(file.name) || `track_${Date.now()}.mp3`;
  const dot = cleanName.lastIndexOf('.');
  const base = dot > 0 ? cleanName.slice(0, dot) : cleanName;
  const ext = dot > 0 ? cleanName.slice(dot) : '.mp3';

  let finalName = cleanName;
  let counter = 1;
  while (true) {
    try {
      await musicDir.getFileHandle(finalName, { create: false });
      finalName = `${base}_${counter}${ext}`;
      counter += 1;
    } catch {
      break;
    }
  }

  const fh = await musicDir.getFileHandle(finalName, { create: true });
  await writeStreamToFile(fh, file);
  const saved = await fh.getFile();

  return {
    fileName: finalName,
    displayName: stripExtension(finalName).replace(/[_-]+/g, ' ').trim() || finalName,
    fileSize: saved.size,
    lastModified: saved.lastModified,
  };
}

export async function getLibraryMusicFile(
  root: FileSystemDirectoryHandle,
  fileName: string
): Promise<File | null> {
  try {
    const musicDir = await getDirIfExists(root, [MUSIC_DIR]);
    if (!musicDir) return null;
    const fh = await musicDir.getFileHandle(fileName, { create: false });
    return await fh.getFile();
  } catch {
    return null;
  }
}

export async function deleteLibraryMusicFile(
  root: FileSystemDirectoryHandle,
  fileName: string
): Promise<void> {
  const musicDir = await getDirIfExists(root, [MUSIC_DIR]);
  if (!musicDir) return;
  try {
    await musicDir.removeEntry(fileName);
  } catch {
    // Already removed
  }
}

export async function saveAiArtBlob(
  root: FileSystemDirectoryHandle,
  blob: Blob,
  mimeType: string
): Promise<string> {
  const ext = mimeType.includes('png') ? '.png' : mimeType.includes('webp') ? '.webp' : '.jpg';
  const fileName = `art_${Date.now()}_${crypto.randomUUID().slice(0, 6)}${ext}`;
  const artDir = await getOrCreateDir(root, [META_DIR, AI_ART_DIR]);
  const fh = await artDir.getFileHandle(fileName, { create: true });
  await writeStreamToFile(fh, blob);
  return fileName;
}

export async function loadAiArtFile(
  root: FileSystemDirectoryHandle,
  fileName: string
): Promise<File | null> {
  try {
    const artDir = await getDirIfExists(root, [META_DIR, AI_ART_DIR]);
    if (!artDir) return null;
    const fh = await artDir.getFileHandle(fileName, { create: false });
    return await fh.getFile();
  } catch {
    return null;
  }
}

export async function listLibraryPhotos(
  root: FileSystemDirectoryHandle
): Promise<LibraryPhotoAsset[]> {
  const photosDir = await getOrCreateDir(root, [PHOTOS_DIR]);
  const photos: LibraryPhotoAsset[] = [];
  for await (const [name, handle] of photosDir.entries()) {
    if (handle.kind === 'file' && isSupportedImageFileName(name)) {
      const file = await handle.getFile();
      photos.push({
        fileName: name,
        displayName: stripExtension(name).replace(/[_-]+/g, ' ').trim() || name,
        fileSize: file.size,
        lastModified: file.lastModified,
      });
    }
  }
  photos.sort((a, b) => b.lastModified - a.lastModified || a.displayName.localeCompare(b.displayName));
  return photos;
}

export async function importPhotoFileToLibrary(
  root: FileSystemDirectoryHandle,
  file: File
): Promise<LibraryPhotoAsset> {
  const photosDir = await getOrCreateDir(root, [PHOTOS_DIR]);
  const cleanName = sanitizeFileName(file.name) || `photo_${Date.now()}.jpg`;
  const dot = cleanName.lastIndexOf('.');
  const base = dot > 0 ? cleanName.slice(0, dot) : cleanName;
  const ext = dot > 0 ? cleanName.slice(dot) : '.jpg';

  let finalName = cleanName;
  let counter = 1;
  while (true) {
    try {
      await photosDir.getFileHandle(finalName, { create: false });
      finalName = `${base}_${counter}${ext}`;
      counter += 1;
    } catch {
      break;
    }
  }

  const fh = await photosDir.getFileHandle(finalName, { create: true });
  await writeStreamToFile(fh, file);
  const saved = await fh.getFile();

  return {
    fileName: finalName,
    displayName: stripExtension(finalName).replace(/[_-]+/g, ' ').trim() || finalName,
    fileSize: saved.size,
    lastModified: saved.lastModified,
  };
}

export async function getLibraryPhotoFile(
  root: FileSystemDirectoryHandle,
  fileName: string
): Promise<File | null> {
  try {
    const photosDir = await getDirIfExists(root, [PHOTOS_DIR]);
    if (!photosDir) return null;
    const fh = await photosDir.getFileHandle(fileName, { create: false });
    return await fh.getFile();
  } catch {
    return null;
  }
}

export async function deleteLibraryPhotoFile(
  root: FileSystemDirectoryHandle,
  fileName: string
): Promise<void> {
  const photosDir = await getDirIfExists(root, [PHOTOS_DIR]);
  if (!photosDir) return;
  try {
    await photosDir.removeEntry(fileName);
  } catch {
    // Already removed
  }
}
