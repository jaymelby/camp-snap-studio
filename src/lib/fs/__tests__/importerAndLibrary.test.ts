import { describe, expect, it } from 'vitest';
import { computeFileFingerprint, hasIsoBmffHeader } from '../fingerprint';
import {
  calculateStorageStats,
  emptyTrash,
  loadManifest,
  rescanLibraryFolder,
  restoreMediaItem,
  trashMediaItem,
} from '../libraryRepository';
import {
  clearVerifiedCameraClips,
  importCameraClips,
  runCameraFolderDiagnostics,
  scanCameraDirectory,
} from '../cameraImporter';
import { makeFakeMp4Bytes, MockDirectoryHandle } from './mockFs';

const fakeMetadataExtractor = async () => ({
  durationSec: 18.5,
  width: 2880,
  height: 2144,
  aspectRatio: '4:3' as const,
  thumbnailBlob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }),
});

describe('fingerprint & MP4 header checks', () => {
  it('computes identical fingerprints for identical blobs and detects tail changes in large files', async () => {
    const bytesA = makeFakeMp4Bytes(200_000, 3);
    const bytesB = new Uint8Array(new ArrayBuffer(bytesA.byteLength));
    bytesB.set(bytesA);
    const bytesModifiedTail = new Uint8Array(new ArrayBuffer(bytesA.byteLength));
    bytesModifiedTail.set(bytesA);
    bytesModifiedTail[bytesModifiedTail.length - 10] ^= 0xff;

    const fpA = await computeFileFingerprint(new Blob([bytesA]));
    const fpB = await computeFileFingerprint(new Blob([bytesB]));
    const fpMod = await computeFileFingerprint(new Blob([bytesModifiedTail]));

    expect(fpA).toBe(fpB);
    expect(fpA).not.toBe(fpMod);
    expect(await hasIsoBmffHeader(new Blob([bytesA]))).toBe(true);
  });
});

describe('Camp Snap 8 safe import & verified delete workflow', () => {
  it('scans nested DCIM/100MEDIA clips, skips hidden dotfiles, imports & verifies, detects duplicates, and safely clears camera', async () => {
    const libraryMock = new MockDirectoryHandle('CampSnapLibrary');
    const libraryRoot = libraryMock as unknown as FileSystemDirectoryHandle;

    const cameraMock = new MockDirectoryHandle('DCIM');
    const mediaSub = cameraMock.addDir('100MEDIA');
    mediaSub.addFile('CLIP0001.MP4', makeFakeMp4Bytes(50_000, 1), Date.UTC(2026, 11, 24, 15, 0, 0));
    mediaSub.addFile('CLIP0002.MP4', makeFakeMp4Bytes(75_000, 2), Date.UTC(2026, 11, 24, 15, 5, 0));
    mediaSub.addFile('._CLIP0001.MP4', makeFakeMp4Bytes(1024, 9)); // hidden macOS sidecar
    mediaSub.addFile('README.TXT', 'ignore me');

    const cameraRoot = cameraMock as unknown as FileSystemDirectoryHandle;
    const initialManifest = await loadManifest(libraryRoot);
    expect(initialManifest.creators.map((c) => c.name)).toEqual(['Reagan', 'Luke', 'Together']);
    expect(initialManifest.storageBudgetGb).toBe(90);

    // 1. Scan camera
    const candidates = await scanCameraDirectory(cameraRoot, new Set());
    expect(candidates).toHaveLength(2);
    expect(candidates.every((c) => !c.alreadyImported)).toBe(true);

    // 2. Import both clips tagged for Reagan
    const batch = await importCameraClips({
      libraryRoot,
      manifest: initialManifest,
      clips: candidates,
      creatorId: 'reagan',
      metadataExtractor: fakeMetadataExtractor,
    });

    expect(batch.failedClips).toHaveLength(0);
    expect(batch.importedItems).toHaveLength(2);
    expect(batch.verifiedCameraRefs).toHaveLength(2);
    expect(batch.importedItems[0].creator).toBe('reagan');
    expect(batch.importedItems[0].aspectRatio).toBe('4:3');

    // 3. Re-scanning camera now flags both clips as alreadyImported
    const existingFingerprints = new Set(batch.manifest.items.map((i) => i.fingerprint));
    const secondScan = await scanCameraDirectory(cameraRoot, existingFingerprints);
    expect(secondScan.every((c) => c.alreadyImported)).toBe(true);

    // 4. Verified clear removes clips from camera only AFTER import
    const cleared = await clearVerifiedCameraClips(batch.verifiedCameraRefs);
    expect(cleared.deletedCount).toBe(2);
    expect(cleared.failed).toHaveLength(0);
    expect(mediaSub.has('CLIP0001.MP4')).toBe(false);
    expect(mediaSub.has('CLIP0002.MP4')).toBe(false);
  });

  it('NEVER authorizes camera deletion if local copy fails size/hash verification', async () => {
    // Simulate a faulty disk that truncates writes in the Library
    const faultyLibraryMock = new MockDirectoryHandle('FaultyLibrary', { corruptFileWrites: true });
    const libraryRoot = faultyLibraryMock as unknown as FileSystemDirectoryHandle;

    const cameraMock = new MockDirectoryHandle('100MEDIA');
    cameraMock.addFile('CLIP0099.MP4', makeFakeMp4Bytes(40_000, 7));
    const cameraRoot = cameraMock as unknown as FileSystemDirectoryHandle;

    const manifest = await loadManifest(libraryRoot);
    const candidates = await scanCameraDirectory(cameraRoot, new Set());

    const batch = await importCameraClips({
      libraryRoot,
      manifest,
      clips: candidates,
      creatorId: 'luke',
      metadataExtractor: fakeMetadataExtractor,
    });

    expect(batch.importedItems).toHaveLength(0);
    expect(batch.verifiedCameraRefs).toHaveLength(0);
    expect(batch.failedClips).toHaveLength(1);
    expect(batch.failedClips[0].error).toContain('Size mismatch');

    // Even if clearVerifiedCameraClips is called with the batch output, camera stays untouched
    const cleared = await clearVerifiedCameraClips(batch.verifiedCameraRefs);
    expect(cleared.deletedCount).toBe(0);
    expect(cameraMock.has('CLIP0099.MP4')).toBe(true);
    expect(cameraMock.removedNames).toHaveLength(0);
  });
});

describe('Library soft-trash, restore, storage stats, and rescan', () => {
  it('moves clips to Trash, restores them, and empties Trash to reclaim space', async () => {
    const libraryMock = new MockDirectoryHandle('CampSnapLibrary');
    const libraryRoot = libraryMock as unknown as FileSystemDirectoryHandle;
    const cameraMock = new MockDirectoryHandle('100MEDIA');
    cameraMock.addFile('CLIP0010.MP4', makeFakeMp4Bytes(60_000, 5));

    let manifest = await loadManifest(libraryRoot);
    const candidates = await scanCameraDirectory(cameraMock as unknown as FileSystemDirectoryHandle, new Set());
    const batch = await importCameraClips({
      libraryRoot,
      manifest,
      clips: candidates,
      creatorId: 'luke',
      metadataExtractor: fakeMetadataExtractor,
    });
    manifest = batch.manifest;
    const itemId = batch.importedItems[0].id;

    // Trash item
    manifest = await trashMediaItem(libraryRoot, manifest, itemId);
    let stats = calculateStorageStats(manifest);
    expect(stats.activeCount).toBe(0);
    expect(stats.trashCount).toBe(1);
    expect(stats.trashBytes).toBe(60_000);

    // Restore item
    manifest = await restoreMediaItem(libraryRoot, manifest, itemId);
    stats = calculateStorageStats(manifest);
    expect(stats.activeCount).toBe(1);
    expect(stats.trashCount).toBe(0);

    // Trash again and empty permanently
    manifest = await trashMediaItem(libraryRoot, manifest, itemId);
    manifest = await emptyTrash(libraryRoot, manifest);
    stats = calculateStorageStats(manifest);
    expect(stats.activeCount).toBe(0);
    expect(stats.trashCount).toBe(0);
    expect(stats.totalBytes).toBe(0);
  });

  it('discovers manually added MP4 files during rescanLibraryFolder', async () => {
    const libraryMock = new MockDirectoryHandle('CampSnapLibrary');
    const libraryRoot = libraryMock as unknown as FileSystemDirectoryHandle;
    const manifest = await loadManifest(libraryRoot);

    const clipsDir = await libraryRoot.getDirectoryHandle('clips');
    const mockClips = clipsDir as unknown as MockDirectoryHandle;
    mockClips.addFile('MANUAL_DROP.MP4', makeFakeMp4Bytes(32_000, 4));

    const result = await rescanLibraryFolder(libraryRoot, manifest, fakeMetadataExtractor);
    expect(result.added).toBe(1);
    expect(result.removedMissing).toBe(0);
    expect(result.manifest.items[0].originalFileName).toBe('MANUAL_DROP.MP4');
  });
});

describe('ChromeOS Flex Camera Folder Diagnostics', () => {
  it('passes read+write+delete probe on writable folder and cleans up probe file', async () => {
    const writableDir = new MockDirectoryHandle('100MEDIA');
    writableDir.addFile('CLIP0001.MP4', makeFakeMp4Bytes(10_000, 1));

    const result = await runCameraFolderDiagnostics(writableDir as unknown as FileSystemDirectoryHandle, true);
    expect(result.readable).toBe(true);
    expect(result.videoCount).toBe(1);
    expect(result.writeAndDeleteSupported).toBe(true);
    expect(writableDir.removedNames.some((n) => n.startsWith('.campsnap_probe_'))).toBe(true);
  });

  it('reports read-only restriction cleanly without crashing', async () => {
    const roDir = new MockDirectoryHandle('DCIM', { readOnly: true });
    roDir.addFile('CLIP0001.MP4', makeFakeMp4Bytes(10_000, 1));

    const result = await runCameraFolderDiagnostics(roDir as unknown as FileSystemDirectoryHandle, true);
    expect(result.readable).toBe(true);
    expect(result.videoCount).toBe(1);
    expect(result.writeAndDeleteSupported).toBe(false);
  });
});
