import { useState } from 'react';
import {
  CheckCircle2,
  FolderSync,
  HardDrive,
  RefreshCw,
  Settings,
  ShieldAlert,
  Usb,
  X,
} from 'lucide-react';
import type { LibraryManifest, StorageStats } from '../types/library';
import { formatBytes } from '../lib/format';
import {
  runCameraFolderDiagnostics,
  type CameraDiagnosticResult,
} from '../lib/fs/cameraImporter';

interface SettingsModalProps {
  libraryFolderName: string;
  manifest: LibraryManifest;
  storageStats: StorageStats;
  onUpdateBudget: (budgetGb: number) => Promise<void>;
  onRescanLibrary: () => Promise<{ added: number; removedMissing: number }>;
  onSwitchLibraryFolder: () => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  libraryFolderName,
  manifest,
  storageStats,
  onUpdateBudget,
  onRescanLibrary,
  onSwitchLibraryFolder,
  onClose,
}: SettingsModalProps) {
  const [budgetDraft, setBudgetDraft] = useState(String(manifest.storageBudgetGb));
  const [rescanning, setRescanning] = useState(false);
  const [rescanMessage, setRescanMessage] = useState<string | null>(null);
  const [testingCamera, setTestingCamera] = useState(false);
  const [diagnosticResult, setDiagnosticResult] = useState<CameraDiagnosticResult | null>(null);

  async function handleSaveBudget(e: React.FormEvent) {
    e.preventDefault();
    const num = Number(budgetDraft);
    if (!Number.isFinite(num) || num < 1) return;
    await onUpdateBudget(Math.round(num));
  }

  async function handleRescan() {
    setRescanning(true);
    setRescanMessage(null);
    try {
      const result = await onRescanLibrary();
      if (result.added === 0 && result.removedMissing === 0) {
        setRescanMessage('Library is up to date — no unindexed files found.');
      } else {
        setRescanMessage(
          `Rescan complete: added ${result.added} new video(s), removed ${result.removedMissing} missing entry(s).`
        );
      }
    } finally {
      setRescanning(false);
    }
  }

  async function handleCameraDiagnostic() {
    if (!window.showDirectoryPicker) return;
    setTestingCamera(true);
    setDiagnosticResult(null);
    try {
      const dir = await window.showDirectoryPicker({
        id: 'campsnap-camera-test',
        mode: 'readwrite',
      });
      const res = await runCameraFolderDiagnostics(dir, true);
      setDiagnosticResult(res);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setDiagnosticResult({
        folderName: 'Selected folder',
        readable: false,
        videoCount: 0,
        writeAndDeleteSupported: false,
        message:
          err instanceof Error
            ? `ChromeOS blocked opening that folder (${err.message}). Try selecting DCIM or 100MEDIA inside the camera drive.`
            : 'Could not open folder.',
      });
    } finally {
      setTestingCamera(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/65 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-stone-200 bg-[#faf7f2] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200 bg-white px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-stone-900 text-amber-400">
              <Settings className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-stone-900">Studio Settings</h2>
              <p className="text-xs text-stone-500">Storage, library folder, and ChromeOS camera test</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* Storage Section */}
          <section className="rounded-2xl border border-stone-200 bg-white p-4">
            <div className="flex items-center gap-2 text-sm font-extrabold text-stone-900">
              <HardDrive className="h-4 w-4 text-amber-600" />
              Mini PC Storage
            </div>
            <div className="mt-3">
              <div className="flex items-baseline justify-between text-xs">
                <span className="font-mono font-bold text-stone-800">
                  {formatBytes(storageStats.totalBytes)} used
                </span>
                <span className="text-stone-500">
                  {storageStats.percentUsed.toFixed(1)}% of {manifest.storageBudgetGb} GB budget
                </span>
              </div>
              <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-stone-100">
                <div
                  className={`h-full rounded-full ${
                    storageStats.percentUsed >= 80 ? 'bg-red-500' : 'bg-amber-500'
                  }`}
                  style={{ width: `${Math.max(2, storageStats.percentUsed)}%` }}
                />
              </div>
              <div className="mt-2 flex flex-wrap gap-4 text-xs text-stone-500">
                <span>
                  Active library: <strong>{formatBytes(storageStats.activeBytes)}</strong> (
                  {storageStats.activeCount} videos)
                </span>
                <span>
                  In Trash: <strong>{formatBytes(storageStats.trashBytes)}</strong> (
                  {storageStats.trashCount})
                </span>
              </div>
            </div>

            <form onSubmit={handleSaveBudget} className="mt-4 flex items-center gap-2 border-t border-stone-100 pt-3">
              <label className="text-xs font-semibold text-stone-600" htmlFor="budget-gb">
                Storage budget (GB):
              </label>
              <input
                id="budget-gb"
                type="number"
                min={5}
                max={2000}
                value={budgetDraft}
                onChange={(e) => setBudgetDraft(e.target.value)}
                className="w-20 rounded-lg border border-stone-200 px-2.5 py-1 font-mono text-xs text-stone-900"
              />
              <button
                type="submit"
                className="rounded-lg bg-stone-900 px-3 py-1 text-xs font-bold text-white hover:bg-stone-800"
              >
                Update
              </button>
            </form>
          </section>

          {/* Library Folder Section */}
          <section className="rounded-2xl border border-stone-200 bg-white p-4">
            <div className="flex items-center gap-2 text-sm font-extrabold text-stone-900">
              <FolderSync className="h-4 w-4 text-amber-600" />
              Library Folder
            </div>
            <p className="mt-1 text-xs text-stone-500">
              Currently connected to{' '}
              <code className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-stone-800">
                {libraryFolderName}
              </code>
              . Videos are stored as normal MP4 files in <code className="font-mono">clips/</code>.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={rescanning}
                onClick={handleRescan}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2 text-xs font-bold text-stone-700 hover:bg-stone-100 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${rescanning ? 'animate-spin' : ''}`} />
                {rescanning ? 'Scanning...' : 'Rescan Folder'}
              </button>
              <button
                type="button"
                onClick={onSwitchLibraryFolder}
                className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-bold text-stone-700 hover:bg-stone-50"
              >
                Change Library Folder
              </button>
            </div>
            {rescanMessage && (
              <p className="mt-2.5 text-xs font-medium text-emerald-700">{rescanMessage}</p>
            )}
          </section>

          {/* ChromeOS Flex Camera Diagnostic */}
          <section className="rounded-2xl border border-stone-200 bg-white p-4">
            <div className="flex items-center gap-2 text-sm font-extrabold text-stone-900">
              <Usb className="h-4 w-4 text-amber-600" />
              ChromeOS Flex Camera Folder Test
            </div>
            <p className="mt-1 text-xs text-stone-500">
              Verify which folder on your Camp Snap 8 (<code className="font-mono">DCIM</code> vs{' '}
              <code className="font-mono">DCIM/100MEDIA</code>) allows both reading clips and safe
              deletion on ChromeOS Flex. Creates and immediately deletes a tiny temporary file —
              never touches your videos.
            </p>
            <button
              type="button"
              disabled={testingCamera}
              onClick={handleCameraDiagnostic}
              className="mt-3 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
            >
              <Usb className="h-3.5 w-3.5" />
              {testingCamera ? 'Testing...' : 'Run Camera Folder Test'}
            </button>

            {diagnosticResult && (
              <div
                className={`mt-3 flex items-start gap-2.5 rounded-xl border p-3 text-xs ${
                  diagnosticResult.writeAndDeleteSupported
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}
              >
                {diagnosticResult.writeAndDeleteSupported ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                )}
                <p>{diagnosticResult.message}</p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
