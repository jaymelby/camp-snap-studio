import type { LibraryManifest, MediaItem } from '../../types/library';
import {
  defaultClipTitle,
  formatFileTimestamp,
  getMonthFolder,
  sanitizeFileName,
  stripExtension,
} from '../format';
import { computeFileFingerprint } from './fingerprint';
import {
  CLIPS_DIR,
  getOrCreateDir,
  isSupportedVideoFileName,
  saveManifest,
  saveThumbnailBlob,
  writeStreamToFile,
} from './libraryRepository';
import { extractVideoMetadata, type ExtractedVideoMetadata } from './videoMetadata';

export interface CameraClipCandidate {
  id: string;
  fileName: string;
  relativeCameraPath: string;
  parentDirHandle: FileSystemDirectoryHandle;
  fileHandle: FileSystemFileHandle;
  fileSize: number;
  lastModified: number;
  fingerprint: string;
  alreadyImported: boolean;
}

export interface VerifiedCameraFileRef {
  candidateId: string;
  fileName: string;
  relativeCameraPath: string;
  parentDirHandle: FileSystemDirectoryHandle;
}

export interface ImportProgress {
  currentIndex: number;
  totalCount: number;
  currentFileName: string;
  phase: 'copying' | 'verifying' | 'thumbnailing' | 'done';
}

export interface ImportBatchResult {
  manifest: LibraryManifest;
  importedItems: MediaItem[];
  verifiedCameraRefs: VerifiedCameraFileRef[];
  failedClips: Array<{ fileName: string; error: string }>;
}

export interface ClearCameraResult {
  deletedCount: number;
  failed: Array<{ fileName: string; error: string }>;
}

export interface CameraDiagnosticResult {
  folderName: string;
  readable: boolean;
  videoCount: number;
  writeAndDeleteSupported: boolean;
  message: string;
}

export async function scanCameraDirectory(
  cameraRoot: FileSystemDirectoryHandle,
  existingFingerprints: Set<string>
): Promise<CameraClipCandidate[]> {
  const found: CameraClipCandidate[] = [];

  async function walk(dir: FileSystemDirectoryHandle, prefix: string): Promise<void> {
    for await (const [name, handle] of dir.entries()) {
      if (name.startsWith('.') || name.startsWith('._')) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === 'directory') {
        await walk(handle, rel);
      } else if (handle.kind === 'file' && isSupportedVideoFileName(name)) {
        const file = await handle.getFile();
        const fingerprint = await computeFileFingerprint(file);
        found.push({
          id: `${rel}::${file.size}::${file.lastModified}`,
          fileName: name,
          relativeCameraPath: rel,
          parentDirHandle: dir,
          fileHandle: handle,
          fileSize: file.size,
          lastModified: file.lastModified,
          fingerprint,
          alreadyImported: existingFingerprints.has(fingerprint),
        });
      }
    }
  }

  await walk(cameraRoot, '');
  found.sort((a, b) => b.lastModified - a.lastModified || a.fileName.localeCompare(b.fileName));
  return found;
}

async function resolveUniqueFileName(
  dir: FileSystemDirectoryHandle,
  desiredName: string
): Promise<string> {
  const dot = desiredName.lastIndexOf('.');
  const base = dot > 0 ? desiredName.slice(0, dot) : desiredName;
  const ext = dot > 0 ? desiredName.slice(dot) : '';

  let candidate = desiredName;
  let counter = 1;
  while (true) {
    try {
      await dir.getFileHandle(candidate, { create: false });
      candidate = `${base}_${counter}${ext}`;
      counter += 1;
    } catch {
      return candidate;
    }
  }
}

export async function importCameraClips(options: {
  libraryRoot: FileSystemDirectoryHandle;
  manifest: LibraryManifest;
  clips: CameraClipCandidate[];
  creatorId: string;
  onProgress?: (progress: ImportProgress) => void;
  metadataExtractor?: (file: Blob) => Promise<ExtractedVideoMetadata>;
}): Promise<ImportBatchResult> {
  const {
    libraryRoot,
    clips,
    creatorId,
    onProgress,
    metadataExtractor = extractVideoMetadata,
  } = options;

  let currentManifest = options.manifest;
  const importedItems: MediaItem[] = [];
  const verifiedCameraRefs: VerifiedCameraFileRef[] = [];
  const failedClips: Array<{ fileName: string; error: string }> = [];

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    try {
      onProgress?.({
        currentIndex: i + 1,
        totalCount: clips.length,
        currentFileName: clip.fileName,
        phase: 'copying',
      });

      const sourceFile = await clip.fileHandle.getFile();
      const capturedDate = new Date(sourceFile.lastModified || Date.now());
      const monthFolder = getMonthFolder(capturedDate);
      const timestampPrefix = formatFileTimestamp(capturedDate);

      const dot = clip.fileName.lastIndexOf('.');
      const ext = dot > 0 ? clip.fileName.slice(dot).toLowerCase() : '.mp4';
      const cleanBase = sanitizeFileName(stripExtension(clip.fileName)) || 'clip';
      const desiredName = `${timestampPrefix}_${cleanBase}${ext}`;

      const monthDir = await getOrCreateDir(libraryRoot, [CLIPS_DIR, monthFolder]);
      const finalFileName = await resolveUniqueFileName(monthDir, desiredName);
      const destHandle = await monthDir.getFileHandle(finalFileName, { create: true });

      await writeStreamToFile(destHandle, sourceFile);

      // Strict verification before allowing deletion from the camera
      onProgress?.({
        currentIndex: i + 1,
        totalCount: clips.length,
        currentFileName: clip.fileName,
        phase: 'verifying',
      });

      const destFile = await destHandle.getFile();
      if (destFile.size !== sourceFile.size) {
        try {
          await monthDir.removeEntry(finalFileName);
        } catch {
          // Best-effort cleanup of incomplete file
        }
        throw new Error(
          `Size mismatch after copy (expected ${sourceFile.size} B, got ${destFile.size} B).`
        );
      }

      const destFingerprint = await computeFileFingerprint(destFile);
      if (destFingerprint !== clip.fingerprint) {
        try {
          await monthDir.removeEntry(finalFileName);
        } catch {
          // Best-effort cleanup of corrupted file
        }
        throw new Error('Content verification failed after copy. Original kept safely on camera.');
      }

      // Extract thumbnail & dimensions from the verified local copy
      onProgress?.({
        currentIndex: i + 1,
        totalCount: clips.length,
        currentFileName: clip.fileName,
        phase: 'thumbnailing',
      });

      const meta = await metadataExtractor(destFile);
      const itemId = crypto.randomUUID();
      let thumbFileName: string | null = null;
      if (meta.thumbnailBlob) {
        thumbFileName = `${itemId}.jpg`;
        await saveThumbnailBlob(libraryRoot, thumbFileName, meta.thumbnailBlob);
      }

      const capturedAt = capturedDate.toISOString();
      const newItem: MediaItem = {
        id: itemId,
        kind: 'clip',
        relativePath: `${CLIPS_DIR}/${monthFolder}/${finalFileName}`,
        originalFileName: clip.fileName,
        title: defaultClipTitle(clip.fileName, capturedAt),
        fileSize: destFile.size,
        lastModified: sourceFile.lastModified,
        fingerprint: destFingerprint,
        capturedAt,
        importedAt: new Date().toISOString(),
        durationSec: meta.durationSec,
        width: meta.width,
        height: meta.height,
        aspectRatio: meta.aspectRatio,
        creator: creatorId,
        favorite: false,
        tags: [],
        thumbFileName,
        trashedAt: null,
        trashedFileName: null,
      };

      // Save manifest immediately after each clip so progress is durable
      currentManifest = await saveManifest(libraryRoot, {
        ...currentManifest,
        items: [newItem, ...currentManifest.items],
      });

      importedItems.push(newItem);
      verifiedCameraRefs.push({
        candidateId: clip.id,
        fileName: clip.fileName,
        relativeCameraPath: clip.relativeCameraPath,
        parentDirHandle: clip.parentDirHandle,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error during copy';
      failedClips.push({ fileName: clip.fileName, error: message });
    }
  }

  onProgress?.({
    currentIndex: clips.length,
    totalCount: clips.length,
    currentFileName: '',
    phase: 'done',
  });

  return {
    manifest: currentManifest,
    importedItems,
    verifiedCameraRefs,
    failedClips,
  };
}

/**
 * Deletes ONLY verified camera files via removeEntry().
 */
export async function clearVerifiedCameraClips(
  refs: VerifiedCameraFileRef[],
  onProgress?: (deletedSoFar: number, total: number, currentFileName: string) => void
): Promise<ClearCameraResult> {
  let deletedCount = 0;
  const failed: Array<{ fileName: string; error: string }> = [];

  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i];
    try {
      await ref.parentDirHandle.removeEntry(ref.fileName);
      deletedCount += 1;
    } catch (err) {
      failed.push({
        fileName: ref.fileName,
        error: err instanceof Error ? err.message : 'Could not delete file',
      });
    }
    onProgress?.(i + 1, refs.length, ref.fileName);
  }

  return { deletedCount, failed };
}

/**
 * Non-destructive ChromeOS Flex hardware smoke test: verifies reading video files and
 * optionally creating + deleting a tiny temporary file inside the selected camera folder.
 */
export async function runCameraFolderDiagnostics(
  cameraRoot: FileSystemDirectoryHandle,
  testWriteDelete = true
): Promise<CameraDiagnosticResult> {
  let videoCount = 0;
  try {
    const clips = await scanCameraDirectory(cameraRoot, new Set());
    videoCount = clips.length;
  } catch (err) {
    return {
      folderName: cameraRoot.name,
      readable: false,
      videoCount: 0,
      writeAndDeleteSupported: false,
      message: `Could not read folder "${cameraRoot.name}": ${
        err instanceof Error ? err.message : 'Permission denied'
      }`,
    };
  }

  if (!testWriteDelete) {
    return {
      folderName: cameraRoot.name,
      readable: true,
      videoCount,
      writeAndDeleteSupported: false,
      message: `Read check passed (${videoCount} video${videoCount === 1 ? '' : 's'} found).`,
    };
  }

  const probeName = `.campsnap_probe_${Date.now()}.tmp`;
  try {
    const probeHandle = await cameraRoot.getFileHandle(probeName, { create: true });
    const writable = await probeHandle.createWritable();
    await writable.write('ok');
    await writable.close();
    await cameraRoot.removeEntry(probeName);

    return {
      folderName: cameraRoot.name,
      readable: true,
      videoCount,
      writeAndDeleteSupported: true,
      message: `Everything works! Folder "${cameraRoot.name}" supports reading (${videoCount} video${
        videoCount === 1 ? '' : 's'
      } found) AND safe deletion after import.`,
    };
  } catch (err) {
    return {
      folderName: cameraRoot.name,
      readable: true,
      videoCount,
      writeAndDeleteSupported: false,
      message: `Reading works (${videoCount} videos found), but ChromeOS blocked delete/write in "${
        cameraRoot.name
      }": ${err instanceof Error ? err.message : 'Permission error'}. Try picking a subfolder like DCIM/100MEDIA instead.`,
    };
  }
}
