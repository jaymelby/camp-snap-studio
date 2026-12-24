import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  Loader2,
  ShieldCheck,
  Trash2,
  Usb,
  X,
} from 'lucide-react';
import type { CreatorProfile, LibraryManifest } from '../types/library';
import { formatBytes, formatShortDate } from '../lib/format';
import {
  clearVerifiedCameraClips,
  importCameraClips,
  scanCameraDirectory,
  type CameraClipCandidate,
  type ClearCameraResult,
  type ImportBatchResult,
  type ImportProgress,
  type VerifiedCameraFileRef,
} from '../lib/fs/cameraImporter';

interface ImportModalProps {
  libraryRoot: FileSystemDirectoryHandle;
  manifest: LibraryManifest;
  creators: CreatorProfile[];
  onManifestUpdated: (next: LibraryManifest) => void;
  onClose: () => void;
}

type ImportStep = 'pick' | 'scanning' | 'review' | 'copying' | 'complete' | 'clearing' | 'cleared';

export function ImportModal({
  libraryRoot,
  manifest,
  creators,
  onManifestUpdated,
  onClose,
}: ImportModalProps) {
  const [step, setStep] = useState<ImportStep>('pick');
  const [selectedCreator, setSelectedCreator] = useState<string>(creators[0]?.id ?? 'both');
  const [cameraFolderName, setCameraFolderName] = useState<string>('');
  const [candidates, setCandidates] = useState<CameraClipCandidate[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [batchResult, setBatchResult] = useState<ImportBatchResult | null>(null);
  const [alsoDeleteDuplicates, setAlsoDeleteDuplicates] = useState<boolean>(false);
  const [clearProgress, setClearProgress] = useState<{ done: number; total: number; fileName: string } | null>(null);
  const [clearResult, setClearResult] = useState<ClearCameraResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const existingFingerprints = useMemo(
    () => new Set(manifest.items.filter((i) => !i.trashedAt).map((i) => i.fingerprint)),
    [manifest.items]
  );

  const newCandidates = useMemo(
    () => candidates.filter((c) => !c.alreadyImported),
    [candidates]
  );

  const duplicateCandidates = useMemo(
    () => candidates.filter((c) => c.alreadyImported),
    [candidates]
  );

  const selectedBytes = useMemo(
    () =>
      candidates
        .filter((c) => selectedIds.has(c.id))
        .reduce((sum, c) => sum + c.fileSize, 0),
    [candidates, selectedIds]
  );

  async function handlePickCameraFolder() {
    setErrorMessage(null);
    if (!window.showDirectoryPicker) {
      setErrorMessage('This browser does not support folder access. Please open in Chrome on ChromeOS.');
      return;
    }

    try {
      const cameraDir = await window.showDirectoryPicker({
        id: 'campsnap-camera',
        mode: 'readwrite',
      });
      setCameraFolderName(cameraDir.name);
      setStep('scanning');

      const scanned = await scanCameraDirectory(cameraDir, existingFingerprints);
      setCandidates(scanned);
      setSelectedIds(new Set(scanned.filter((c) => !c.alreadyImported).map((c) => c.id)));
      setStep('review');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStep('pick');
        return;
      }
      setStep('pick');
      setErrorMessage(
        err instanceof Error
          ? `${err.message} — On ChromeOS, open the camera drive and pick the DCIM or 100MEDIA subfolder instead of the top drive root.`
          : 'Could not open the camera folder.'
      );
    }
  }

  function toggleSelection(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllNew() {
    setSelectedIds(new Set(newCandidates.map((c) => c.id)));
  }

  function deselectAll() {
    setSelectedIds(new Set());
  }

  async function handleStartImport() {
    const toImport = candidates.filter((c) => selectedIds.has(c.id));
    if (toImport.length === 0) return;

    setErrorMessage(null);
    setStep('copying');
    setProgress({
      currentIndex: 1,
      totalCount: toImport.length,
      currentFileName: toImport[0].fileName,
      phase: 'copying',
    });

    const result = await importCameraClips({
      libraryRoot,
      manifest,
      clips: toImport,
      creatorId: selectedCreator,
      onProgress: (p) => setProgress(p),
    });

    onManifestUpdated(result.manifest);
    setBatchResult(result);
    setAlsoDeleteDuplicates(false);
    setStep('complete');
  }

  async function handleClearCamera() {
    const refsToDelete: VerifiedCameraFileRef[] = [
      ...(batchResult?.verifiedCameraRefs ?? []),
    ];

    if (alsoDeleteDuplicates) {
      for (const dup of duplicateCandidates) {
        refsToDelete.push({
          candidateId: dup.id,
          fileName: dup.fileName,
          relativeCameraPath: dup.relativeCameraPath,
          parentDirHandle: dup.parentDirHandle,
        });
      }
    }

    if (refsToDelete.length === 0) return;

    setStep('clearing');
    setClearProgress({ done: 0, total: refsToDelete.length, fileName: refsToDelete[0].fileName });

    const result = await clearVerifiedCameraClips(refsToDelete, (done, total, fileName) => {
      setClearProgress({ done, total, fileName });
    });

    setClearResult(result);
    setStep('cleared');
  }

  const totalToClearCount =
    (batchResult?.verifiedCameraRefs.length ?? 0) +
    (alsoDeleteDuplicates ? duplicateCandidates.length : 0);

  const canClose = step !== 'copying' && step !== 'clearing' && step !== 'scanning';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/65 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-stone-200 bg-[#faf7f2] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200 bg-white px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500 text-stone-950">
              <Camera className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-stone-900">Import from Camp Snap 8</h2>
              <p className="text-xs text-stone-500">
                {cameraFolderName
                  ? `Connected folder: ${cameraFolderName}`
                  : 'Copy videos safely to your mini PC, then clear the camera'}
              </p>
            </div>
          </div>
          {canClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close import modal"
              className="rounded-xl p-2 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {errorMessage && (
            <div className="mb-4 flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
              <p>{errorMessage}</p>
            </div>
          )}

          {/* STEP 1: PICK CAMERA FOLDER */}
          {step === 'pick' && (
            <div className="space-y-6">
              {/* 3-step visual strip */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-stone-200 bg-white p-3.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-700">
                    <Usb className="h-4 w-4" /> Step 1
                  </div>
                  <p className="mt-1 text-xs font-medium text-stone-700">
                    Plug your Camp Snap 8 into the mini PC with USB-C.
                  </p>
                </div>
                <div className="rounded-2xl border border-stone-200 bg-white p-3.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-700">
                    <FolderOpen className="h-4 w-4" /> Step 2
                  </div>
                  <p className="mt-1 text-xs font-medium text-stone-700">
                    Open the camera drive &amp; select{' '}
                    <code className="rounded bg-stone-100 px-1 font-mono text-[11px]">DCIM</code>{' '}
                    or{' '}
                    <code className="rounded bg-stone-100 px-1 font-mono text-[11px]">100MEDIA</code>.
                  </p>
                </div>
                <div className="rounded-2xl border border-stone-200 bg-white p-3.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-700">
                    <ShieldCheck className="h-4 w-4" /> Step 3
                  </div>
                  <p className="mt-1 text-xs font-medium text-stone-700">
                    We verify every copy before letting you clear the camera.
                  </p>
                </div>
              </div>

              {/* Creator Picker */}
              <div className="rounded-2xl border border-stone-200 bg-white p-4">
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-500">
                  Who filmed these clips?
                </label>
                <p className="mt-0.5 text-xs text-stone-500">
                  Tags this batch automatically (you can always change individual clips later).
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {creators.map((creator) => {
                    const active = selectedCreator === creator.id;
                    return (
                      <button
                        key={creator.id}
                        type="button"
                        onClick={() => setSelectedCreator(creator.id)}
                        style={
                          active
                            ? { backgroundColor: creator.color, borderColor: creator.color }
                            : undefined
                        }
                        className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold transition ${
                          active
                            ? 'text-white shadow-sm'
                            : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
                        }`}
                      >
                        <span className="text-base">{creator.emoji}</span>
                        <span>{creator.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Primary Pick Button */}
              <div className="text-center">
                <button
                  type="button"
                  onClick={handlePickCameraFolder}
                  className="inline-flex w-full items-center justify-center gap-2.5 rounded-2xl bg-amber-500 px-6 py-4 text-base font-extrabold text-stone-950 shadow-sm transition hover:bg-amber-400 active:scale-[0.99] sm:w-auto sm:min-w-72"
                >
                  <FolderOpen className="h-5 w-5" />
                  Select Camera Folder
                </button>
                <p className="mt-2.5 text-xs text-stone-500">
                  Tip: ChromeOS blocks picking the top-level USB drive root — click into{' '}
                  <span className="font-mono font-semibold text-stone-700">DCIM</span> or{' '}
                  <span className="font-mono font-semibold text-stone-700">100MEDIA</span>, then
                  click <strong>Open</strong> &amp; <strong>Edit files</strong>.
                </p>
              </div>
            </div>
          )}

          {/* STEP 2: SCANNING */}
          {step === 'scanning' && (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Loader2 className="h-10 w-10 animate-spin text-amber-500" />
              <h3 className="mt-4 text-base font-bold text-stone-900">
                Scanning Camp Snap 8 clips...
              </h3>
              <p className="mt-1 text-xs text-stone-500">
                Checking which videos are new and which are already in your library.
              </p>
            </div>
          )}

          {/* STEP 3: REVIEW FOUND CLIPS */}
          {step === 'review' && (
            <div className="space-y-4">
              {candidates.length === 0 ? (
                <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center">
                  <Camera className="mx-auto h-10 w-10 text-stone-300" />
                  <h3 className="mt-3 text-base font-bold text-stone-900">
                    No videos found in &ldquo;{cameraFolderName}&rdquo;
                  </h3>
                  <p className="mt-1 text-sm text-stone-500">
                    Make sure you picked the <code className="font-mono">DCIM</code> or{' '}
                    <code className="font-mono">100MEDIA</code> folder containing your MP4 clips.
                  </p>
                  <button
                    type="button"
                    onClick={handlePickCameraFolder}
                    className="mt-4 rounded-xl bg-stone-900 px-4 py-2 text-xs font-bold text-white hover:bg-stone-800"
                  >
                    Pick a Different Folder
                  </button>
                </div>
              ) : (
                <>
                  {/* Summary Banner */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-4">
                    <div>
                      <p className="text-sm font-extrabold text-stone-900">
                        {newCandidates.length} new{' '}
                        {newCandidates.length === 1 ? 'video' : 'videos'} found
                        {duplicateCandidates.length > 0 && (
                          <span className="ml-1.5 font-medium text-stone-500">
                            · {duplicateCandidates.length} already saved
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 text-xs text-stone-500">
                        {selectedIds.size} selected ({formatBytes(selectedBytes)})
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {newCandidates.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={selectAllNew}
                            className="rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-50"
                          >
                            Select all new
                          </button>
                          <button
                            type="button"
                            onClick={deselectAll}
                            className="rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-500 hover:bg-stone-50"
                          >
                            Clear
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Clip List */}
                  <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                    {candidates.map((clip) => {
                      const checked = selectedIds.has(clip.id);
                      return (
                        <label
                          key={clip.id}
                          className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 transition ${
                            clip.alreadyImported
                              ? 'border-stone-200/70 bg-stone-100/70 opacity-75'
                              : checked
                                ? 'border-amber-400 bg-amber-50/70'
                                : 'border-stone-200 bg-white hover:bg-stone-50'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={clip.alreadyImported}
                              onChange={() => toggleSelection(clip.id)}
                              className="h-4 w-4 rounded border-stone-300 accent-amber-500"
                            />
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-stone-900">
                                {clip.fileName}
                              </p>
                              <p className="text-xs text-stone-500">
                                {formatShortDate(new Date(clip.lastModified).toISOString())} ·{' '}
                                <span className="font-mono">{formatBytes(clip.fileSize)}</span>
                              </p>
                            </div>
                          </div>
                          {clip.alreadyImported ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                              <Check className="h-3 w-3" /> Already Saved
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800">
                              New
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>

                  {/* Special case: ALL clips on camera are already saved -> allow direct clear! */}
                  {newCandidates.length === 0 && duplicateCandidates.length > 0 && (
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                      <p className="font-bold">
                        All {duplicateCandidates.length} videos on your camera are already safely
                        saved in your library!
                      </p>
                      <p className="mt-1 text-xs text-emerald-800">
                        Want to clear them off the Camp Snap 8 now so you have space to film more?
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setBatchResult({
                            manifest,
                            importedItems: [],
                            verifiedCameraRefs: [],
                            failedClips: [],
                          });
                          setAlsoDeleteDuplicates(true);
                          setStep('complete');
                        }}
                        className="mt-3 inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Go to Empty Camera Step
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* STEP 4: COPYING & VERIFYING */}
          {step === 'copying' && progress && (
            <div className="space-y-5 py-6">
              <div className="flex items-center justify-between text-sm font-bold text-stone-900">
                <span>
                  Importing clip {progress.currentIndex} of {progress.totalCount}
                </span>
                <span className="font-mono text-amber-700">
                  {Math.round((progress.currentIndex / Math.max(1, progress.totalCount)) * 100)}%
                </span>
              </div>

              <div className="h-3.5 w-full overflow-hidden rounded-full bg-stone-200">
                <div
                  className="h-full rounded-full bg-amber-500 transition-all duration-300"
                  style={{
                    width: `${Math.max(
                      6,
                      Math.round((progress.currentIndex / Math.max(1, progress.totalCount)) * 100)
                    )}%`,
                  }}
                />
              </div>

              <div className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white p-4">
                <Loader2 className="h-5 w-5 shrink-0 animate-spin text-amber-500" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-stone-900">
                    {progress.currentFileName}
                  </p>
                  <p className="text-xs text-stone-500">
                    {progress.phase === 'copying' && 'Copying video bytes to mini PC...'}
                    {progress.phase === 'verifying' && 'Verifying saved file matches camera...'}
                    {progress.phase === 'thumbnailing' && 'Generating preview thumbnail...'}
                  </p>
                </div>
              </div>

              <p className="text-center text-xs font-medium text-stone-500">
                Please keep the Camp Snap 8 plugged in until copying finishes.
              </p>
            </div>
          )}

          {/* STEP 5: COPY COMPLETE -> OFFER SAFE CAMERA CLEAR */}
          {step === 'complete' && batchResult && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center">
                <CheckCircle2 className="mx-auto h-11 w-11 text-emerald-600" />
                <h3 className="mt-2.5 text-lg font-extrabold text-emerald-950">
                  {batchResult.importedItems.length > 0
                    ? `All ${batchResult.importedItems.length} new ${
                        batchResult.importedItems.length === 1 ? 'video is' : 'videos are'
                      } safely saved!`
                    : 'Everything on the camera is already backed up!'}
                </h3>
                <p className="mt-1 text-xs text-emerald-800">
                  Every copied file passed exact size and content verification on your mini PC.
                </p>
              </div>

              {batchResult.failedClips.length > 0 && (
                <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
                  <p className="font-bold">
                    {batchResult.failedClips.length} clip(s) could not be copied (kept untouched on
                    camera):
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5">
                    {batchResult.failedClips.map((f) => (
                      <li key={f.fileName}>
                        <span className="font-mono font-semibold">{f.fileName}</span>: {f.error}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Empty Camera Action Box */}
              {(batchResult.verifiedCameraRefs.length > 0 || duplicateCandidates.length > 0) && (
                <div className="rounded-2xl border border-stone-200 bg-white p-5">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-stone-900 text-amber-400">
                      <Trash2 className="h-5 w-5" />
                    </div>
                    <div className="flex-1">
                      <h4 className="text-sm font-extrabold text-stone-900">
                        Ready to empty your Camp Snap 8?
                      </h4>
                      <p className="mt-1 text-xs text-stone-600">
                        This only deletes verified clips from the camera&apos;s SD card — your
                        copies in the mini PC library stay completely safe.
                      </p>

                      {duplicateCandidates.length > 0 && (
                        <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-xl bg-stone-50 p-2.5 text-xs font-medium text-stone-700">
                          <input
                            type="checkbox"
                            checked={alsoDeleteDuplicates}
                            onChange={(e) => setAlsoDeleteDuplicates(e.target.checked)}
                            className="h-4 w-4 rounded accent-amber-500"
                          />
                          <span>
                            Also clear {duplicateCandidates.length} older{' '}
                            {duplicateCandidates.length === 1 ? 'clip' : 'clips'} that were already
                            saved earlier
                          </span>
                        </label>
                      )}

                      <div className="mt-4 flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={totalToClearCount === 0}
                          onClick={handleClearCamera}
                          className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-red-500 disabled:opacity-40"
                        >
                          <Trash2 className="h-4 w-4" />
                          Empty Camera ({totalToClearCount}{' '}
                          {totalToClearCount === 1 ? 'video' : 'videos'})
                        </button>
                        <button
                          type="button"
                          onClick={onClose}
                          className="rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 hover:bg-stone-50"
                        >
                          Keep on Camera &amp; Finish
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 6: CLEARING CAMERA */}
          {step === 'clearing' && clearProgress && (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <Loader2 className="h-10 w-10 animate-spin text-red-500" />
              <h3 className="mt-4 text-base font-bold text-stone-900">
                Clearing camera ({clearProgress.done} of {clearProgress.total})...
              </h3>
              <p className="mt-1 font-mono text-xs text-stone-500">{clearProgress.fileName}</p>
            </div>
          )}

          {/* STEP 7: CLEARED & SAFE TO EJECT */}
          {step === 'cleared' && clearResult && (
            <div className="space-y-4 py-3 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <h3 className="text-xl font-extrabold text-stone-900">
                Camera is empty &amp; ready to film!
              </h3>
              <p className="mx-auto max-w-md text-sm text-stone-600">
                Deleted {clearResult.deletedCount}{' '}
                {clearResult.deletedCount === 1 ? 'video' : 'videos'} from your Camp Snap 8. All
                your copies are ready to watch in your library.
              </p>

              {clearResult.failed.length > 0 && (
                <div className="mx-auto max-w-md rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-left text-xs text-amber-900">
                  <p className="font-bold">
                    {clearResult.failed.length} file(s) could not be deleted from the camera:
                  </p>
                  <ul className="mt-1 list-disc pl-5">
                    {clearResult.failed.map((f) => (
                      <li key={f.fileName}>
                        {f.fileName}: {f.error}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-stone-200 bg-white p-4 text-left text-xs text-stone-700">
                <HardDrive className="h-5 w-5 shrink-0 text-amber-600" />
                <p>
                  <strong>ChromeOS Tip:</strong> Click the <strong>Eject (⏏)</strong> icon next to
                  your camera in the ChromeOS Files app before unplugging the USB-C cable.
                </p>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="mt-2 inline-flex items-center justify-center rounded-xl bg-stone-900 px-6 py-3 text-sm font-bold text-white hover:bg-stone-800"
              >
                Watch Your Videos
              </button>
            </div>
          )}
        </div>

        {/* Footer for Review Step */}
        {step === 'review' && candidates.length > 0 && (
          <div className="flex items-center justify-between border-t border-stone-200 bg-white px-6 py-4">
            <button
              type="button"
              onClick={() => setStep('pick')}
              className="rounded-xl px-4 py-2 text-sm font-semibold text-stone-600 hover:bg-stone-100"
            >
              Back
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={handleStartImport}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-extrabold text-stone-950 shadow-xs transition hover:bg-amber-400 disabled:opacity-40"
            >
              Save {selectedIds.size} {selectedIds.size === 1 ? 'Video' : 'Videos'} to Mini PC
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
