import {
  createEmptyManifest,
  DEFAULT_CREATORS,
  DEFAULT_STORAGE_BUDGET_GB,
  type LibraryManifest,
  type MediaItem,
  type StorageStats,
} from '../../types/library';
import { defaultClipTitle } from '../format';
import { computeFileFingerprint } from './fingerprint';
import { extractVideoMetadata, type ExtractedVideoMetadata } from './videoMetadata';

export const META_DIR = '.campsnap';
export const THUMBS_DIR = 'thumbs';
export const TRASH_DIR = 'trash';
export const CLIPS_DIR = 'clips';
export const REELS_DIR = 'reels';
export const MUSIC_DIR = 'music';
export const MANIFEST_FILE = 'library.json';

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.webm']);

export function isSupportedVideoFileName(name: string): boolean {
  if (name.startsWith('.') || name.startsWith('._')) return false;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return VIDEO_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

export async function getOrCreateDir(
  parent: FileSystemDirectoryHandle,
  segments: string[]
): Promise<FileSystemDirectoryHandle> {
  let current = parent;
  for (const seg of segments) {
    if (!seg) continue;
    current = await current.getDirectoryHandle(seg, { create: true });
  }
  return current;
}

export async function getDirIfExists(
  parent: FileSystemDirectoryHandle,
  segments: string[]
): Promise<FileSystemDirectoryHandle | null> {
  let current = parent;
  for (const seg of segments) {
    if (!seg) continue;
    try {
      current = await current.getDirectoryHandle(seg, { create: false });
    } catch {
      return null;
    }
  }
  return current;
}

export async function ensureLibraryStructure(root: FileSystemDirectoryHandle): Promise<void> {
  await getOrCreateDir(root, [CLIPS_DIR]);
  await getOrCreateDir(root, [REELS_DIR]);
  await getOrCreateDir(root, [MUSIC_DIR]);
  const metaDir = await getOrCreateDir(root, [META_DIR]);
  await getOrCreateDir(metaDir, [THUMBS_DIR]);
  await getOrCreateDir(metaDir, [TRASH_DIR]);
}

export async function loadManifest(root: FileSystemDirectoryHandle): Promise<LibraryManifest> {
  await ensureLibraryStructure(root);
  try {
    const metaDir = await root.getDirectoryHandle(META_DIR, { create: false });
    const fileHandle = await metaDir.getFileHandle(MANIFEST_FILE, { create: false });
    const file = await fileHandle.getFile();
    const raw = JSON.parse(await file.text()) as Partial<LibraryManifest>;
    return {
      version: 1,
      storageBudgetGb:
        typeof raw.storageBudgetGb === 'number' && raw.storageBudgetGb > 0
          ? raw.storageBudgetGb
          : DEFAULT_STORAGE_BUDGET_GB,
      creators:
        Array.isArray(raw.creators) && raw.creators.length > 0
          ? raw.creators
          : DEFAULT_CREATORS.map((c) => ({ ...c })),
      items: Array.isArray(raw.items) ? raw.items : [],
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    };
  } catch {
    const fresh = createEmptyManifest();
    await saveManifest(root, fresh);
    return fresh;
  }
}

export async function saveManifest(
  root: FileSystemDirectoryHandle,
  manifest: LibraryManifest
): Promise<LibraryManifest> {
  const next: LibraryManifest = {
    ...manifest,
    updatedAt: new Date().toISOString(),
  };
  const metaDir = await getOrCreateDir(root, [META_DIR]);
  const fileHandle = await metaDir.getFileHandle(MANIFEST_FILE, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(JSON.stringify(next, null, 2));
  await writable.close();
  return next;
}

export async function getFileHandleByRelativePath(
  root: FileSystemDirectoryHandle,
  relativePath: string
): Promise<FileSystemFileHandle | null> {
  const parts = relativePath.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  const fileName = parts.pop()!;
  const dir = await getDirIfExists(root, parts);
  if (!dir) return null;
  try {
    return await dir.getFileHandle(fileName, { create: false });
  } catch {
    return null;
  }
}

export async function writeStreamToFile(
  destHandle: FileSystemFileHandle,
  sourceFile: Blob
): Promise<void> {
  const writable = await destHandle.createWritable();
  try {
    if (typeof sourceFile.stream === 'function' && typeof writable.getWriter === 'function') {
      await sourceFile.stream().pipeTo(writable);
    } else {
      await writable.write(sourceFile);
      await writable.close();
    }
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // Ignore abort errors
    }
    throw err;
  }
}

export async function saveThumbnailBlob(
  root: FileSystemDirectoryHandle,
  thumbFileName: string,
  blob: Blob
): Promise<void> {
  const thumbsDir = await getOrCreateDir(root, [META_DIR, THUMBS_DIR]);
  const fileHandle = await thumbsDir.getFileHandle(thumbFileName, { create: true });
  await writeStreamToFile(fileHandle, blob);
}

export async function loadThumbnailFile(
  root: FileSystemDirectoryHandle,
  thumbFileName: string
): Promise<File | null> {
  try {
    const thumbsDir = await getDirIfExists(root, [META_DIR, THUMBS_DIR]);
    if (!thumbsDir) return null;
    const fh = await thumbsDir.getFileHandle(thumbFileName, { create: false });
    return await fh.getFile();
  } catch {
    return null;
  }
}

export async function getMediaFile(
  root: FileSystemDirectoryHandle,
  item: MediaItem
): Promise<File | null> {
  if (item.trashedAt && item.trashedFileName) {
    const trashDir = await getDirIfExists(root, [META_DIR, TRASH_DIR]);
    if (!trashDir) return null;
    try {
      const fh = await trashDir.getFileHandle(item.trashedFileName, { create: false });
      return await fh.getFile();
    } catch {
      return null;
    }
  }
  const fh = await getFileHandleByRelativePath(root, item.relativePath);
  if (!fh) return null;
  return fh.getFile();
}

export async function trashMediaItem(
  root: FileSystemDirectoryHandle,
  manifest: LibraryManifest,
  itemId: string
): Promise<LibraryManifest> {
  const item = manifest.items.find((i) => i.id === itemId);
  if (!item || item.trashedAt) return manifest;

  const parts = item.relativePath.split('/').filter(Boolean);
  const fileName = parts.pop()!;
  const sourceDir = await getDirIfExists(root, parts);
  const trashedFileName = `${item.id}__${fileName}`;

  if (sourceDir) {
    try {
      const sourceFh = await sourceDir.getFileHandle(fileName, { create: false });
      const sourceFile = await sourceFh.getFile();
      const trashDir = await getOrCreateDir(root, [META_DIR, TRASH_DIR]);
      const destFh = await trashDir.getFileHandle(trashedFileName, { create: true });
      await writeStreamToFile(destFh, sourceFile);

      const verified = await destFh.getFile();
      if (verified.size !== sourceFile.size) {
        throw new Error('Failed to verify file copy into Trash.');
      }
      await sourceDir.removeEntry(fileName);
    } catch (err) {
      // If the original file was already deleted outside the app, still allow trashing the record
      const exists = await getFileHandleByRelativePath(root, item.relativePath);
      if (exists) throw err;
    }
  }

  const nextManifest: LibraryManifest = {
    ...manifest,
    items: manifest.items.map((entry) =>
      entry.id === itemId
        ? {
            ...entry,
            trashedAt: new Date().toISOString(),
            trashedFileName,
          }
        : entry
    ),
  };
  return saveManifest(root, nextManifest);
}

export async function restoreMediaItem(
  root: FileSystemDirectoryHandle,
  manifest: LibraryManifest,
  itemId: string
): Promise<LibraryManifest> {
  const item = manifest.items.find((i) => i.id === itemId);
  if (!item || !item.trashedAt || !item.trashedFileName) return manifest;

  const trashDir = await getOrCreateDir(root, [META_DIR, TRASH_DIR]);
  const trashedFh = await trashDir.getFileHandle(item.trashedFileName, { create: false });
  const trashedFile = await trashedFh.getFile();

  const parts = item.relativePath.split('/').filter(Boolean);
  const fileName = parts.pop()!;
  const destDir = await getOrCreateDir(root, parts);
  const destFh = await destDir.getFileHandle(fileName, { create: true });
  await writeStreamToFile(destFh, trashedFile);

  const verified = await destFh.getFile();
  if (verified.size !== trashedFile.size) {
    throw new Error('Failed to verify restored video file.');
  }

  await trashDir.removeEntry(item.trashedFileName);

  const nextManifest: LibraryManifest = {
    ...manifest,
    items: manifest.items.map((entry) =>
      entry.id === itemId
        ? {
            ...entry,
            trashedAt: null,
            trashedFileName: null,
          }
        : entry
    ),
  };
  return saveManifest(root, nextManifest);
}

export async function permanentlyDeleteItem(
  root: FileSystemDirectoryHandle,
  manifest: LibraryManifest,
  itemId: string
): Promise<LibraryManifest> {
  const item = manifest.items.find((i) => i.id === itemId);
  if (!item) return manifest;

  if (item.trashedAt && item.trashedFileName) {
    const trashDir = await getDirIfExists(root, [META_DIR, TRASH_DIR]);
    if (trashDir) {
      try {
        await trashDir.removeEntry(item.trashedFileName);
      } catch {
        // Already removed
      }
    }
  } else {
    const parts = item.relativePath.split('/').filter(Boolean);
    const fileName = parts.pop();
    const dir = await getDirIfExists(root, parts);
    if (dir && fileName) {
      try {
        await dir.removeEntry(fileName);
      } catch {
        // Already removed
      }
    }
  }

  if (item.thumbFileName) {
    const thumbsDir = await getDirIfExists(root, [META_DIR, THUMBS_DIR]);
    if (thumbsDir) {
      try {
        await thumbsDir.removeEntry(item.thumbFileName);
      } catch {
        // Already removed
      }
    }
  }

  const nextManifest: LibraryManifest = {
    ...manifest,
    items: manifest.items.filter((entry) => entry.id !== itemId),
  };
  return saveManifest(root, nextManifest);
}

export async function emptyTrash(
  root: FileSystemDirectoryHandle,
  manifest: LibraryManifest
): Promise<LibraryManifest> {
  const trashedIds = manifest.items.filter((i) => i.trashedAt !== null).map((i) => i.id);
  let current = manifest;
  for (const id of trashedIds) {
    current = await permanentlyDeleteItem(root, current, id);
  }
  return current;
}

export function calculateStorageStats(manifest: LibraryManifest): StorageStats {
  let activeBytes = 0;
  let trashBytes = 0;
  let activeCount = 0;
  let trashCount = 0;

  for (const item of manifest.items) {
    if (item.trashedAt) {
      trashBytes += item.fileSize;
      trashCount += 1;
    } else {
      activeBytes += item.fileSize;
      activeCount += 1;
    }
  }

  const totalBytes = activeBytes + trashBytes;
  const budgetBytes = Math.max(1, manifest.storageBudgetGb) * 1024 * 1024 * 1024;
  const percentUsed = Math.min(100, (totalBytes / budgetBytes) * 100);

  return {
    activeBytes,
    trashBytes,
    totalBytes,
    activeCount,
    trashCount,
    budgetBytes,
    percentUsed,
  };
}

/**
 * Reconciles library.json with actual video files in clips/ and reels/.
 * Adds any externally dropped MP4 files and prunes stale entries whose files no longer exist on disk.
 */
export async function rescanLibraryFolder(
  root: FileSystemDirectoryHandle,
  manifest: LibraryManifest,
  metadataExtractor: (file: Blob) => Promise<ExtractedVideoMetadata> = extractVideoMetadata
): Promise<{ manifest: LibraryManifest; added: number; removedMissing: number }> {
  await ensureLibraryStructure(root);

  const knownPaths = new Set(manifest.items.filter((i) => !i.trashedAt).map((i) => i.relativePath));
  const diskPaths = new Set<string>();
  const addedItems: MediaItem[] = [];

  async function walk(
    dir: FileSystemDirectoryHandle,
    prefix: string,
    kind: 'clip' | 'reel'
  ): Promise<void> {
    for await (const [name, handle] of dir.entries()) {
      if (name.startsWith('.')) continue;
      const rel = `${prefix}/${name}`;
      if (handle.kind === 'directory') {
        await walk(handle, rel, kind);
      } else if (handle.kind === 'file' && isSupportedVideoFileName(name)) {
        diskPaths.add(rel);
        if (!knownPaths.has(rel)) {
          const file = await handle.getFile();
          const fingerprint = await computeFileFingerprint(file);
          const meta = await metadataExtractor(file);
          const id = crypto.randomUUID();
          let thumbFileName: string | null = null;
          if (meta.thumbnailBlob) {
            thumbFileName = `${id}.jpg`;
            await saveThumbnailBlob(root, thumbFileName, meta.thumbnailBlob);
          }
          const capturedAt = new Date(file.lastModified || Date.now()).toISOString();
          addedItems.push({
            id,
            kind,
            relativePath: rel,
            originalFileName: name,
            title: defaultClipTitle(name, capturedAt),
            fileSize: file.size,
            lastModified: file.lastModified,
            fingerprint,
            capturedAt,
            importedAt: new Date().toISOString(),
            durationSec: meta.durationSec,
            width: meta.width,
            height: meta.height,
            aspectRatio: meta.aspectRatio,
            creator: 'both',
            favorite: false,
            tags: [],
            thumbFileName,
            trashedAt: null,
            trashedFileName: null,
          });
        }
      }
    }
  }

  const clipsDir = await getOrCreateDir(root, [CLIPS_DIR]);
  await walk(clipsDir, CLIPS_DIR, 'clip');

  const reelsDir = await getOrCreateDir(root, [REELS_DIR]);
  await walk(reelsDir, REELS_DIR, 'reel');

  let removedMissing = 0;
  const keptItems = manifest.items.filter((item) => {
    if (item.trashedAt) return true;
    if (diskPaths.has(item.relativePath)) return true;
    removedMissing += 1;
    return false;
  });

  if (addedItems.length === 0 && removedMissing === 0) {
    return { manifest, added: 0, removedMissing: 0 };
  }

  const next = await saveManifest(root, {
    ...manifest,
    items: [...addedItems, ...keptItems],
  });

  return {
    manifest: next,
    added: addedItems.length,
    removedMissing,
  };
}
