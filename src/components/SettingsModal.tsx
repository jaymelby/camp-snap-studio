import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FolderSync,
  HardDrive,
  KeyRound,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Usb,
  X,
} from 'lucide-react';
import type { LibraryManifest, StorageStats } from '../types/library';
import { formatBytes } from '../lib/format';
import {
  runCameraFolderDiagnostics,
  type CameraDiagnosticResult,
} from '../lib/fs/cameraImporter';
import {
  computeBudgetStatus,
  loadAiSettings,
  saveAiSettings,
  syncUsageLedgerFromDisk,
  type AiBudgetStatus,
  type AiSettings,
  type AiUsageEntry,
} from '../lib/ai/budgetGuard';
import { testGeminiApiKey } from '../lib/ai/geminiClient';

interface SettingsModalProps {
  libraryRoot: FileSystemDirectoryHandle;
  libraryFolderName: string;
  manifest: LibraryManifest;
  storageStats: StorageStats;
  onUpdateBudget: (budgetGb: number) => Promise<void>;
  onRescanLibrary: () => Promise<{ added: number; removedMissing: number }>;
  onSwitchLibraryFolder: () => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  libraryRoot,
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

  // Phase 4: AI Settings & Spend Limiter
  const [aiDraft, setAiDraft] = useState<AiSettings>(() => loadAiSettings());
  const [showKey, setShowKey] = useState(false);
  const [aiSavedFlash, setAiSavedFlash] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [keyTestResult, setKeyTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [aiBudgetStatus, setAiBudgetStatus] = useState<AiBudgetStatus | null>(null);
  const [recentAiUsage, setRecentAiUsage] = useState<AiUsageEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    syncUsageLedgerFromDisk(libraryRoot).then((ledger) => {
      if (cancelled) return;
      setAiBudgetStatus(computeBudgetStatus(aiDraft, ledger));
      setRecentAiUsage(ledger.entries.slice(0, 5));
    });
    return () => {
      cancelled = true;
    };
  }, [libraryRoot, aiDraft.monthlyBudgetUsd, aiDraft.dailyRequestLimit]);

  function handleSaveAiSettings(e: React.FormEvent) {
    e.preventDefault();
    const saved = saveAiSettings(aiDraft);
    setAiDraft(saved);
    setAiSavedFlash(true);
    window.setTimeout(() => setAiSavedFlash(false), 1500);
  }

  async function handleTestApiKey() {
    setTestingKey(true);
    setKeyTestResult(null);
    try {
      const res = await testGeminiApiKey(aiDraft.apiKey);
      setKeyTestResult(res);
    } finally {
      setTestingKey(false);
    }
  }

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

          {/* Phase 4: Gemini AI Studio & Spend Limiter */}
          <section className="rounded-2xl border border-stone-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-extrabold text-stone-900">
                <Sparkles className="h-4 w-4 text-amber-600" />
                Gemini AI Studio &amp; Spend Limiter
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 text-xs font-bold text-stone-700">
                <input
                  type="checkbox"
                  checked={aiDraft.enabled}
                  onChange={(e) => {
                    const next = saveAiSettings({ ...aiDraft, enabled: e.target.checked });
                    setAiDraft(next);
                  }}
                  className="h-4 w-4 rounded accent-amber-500"
                />
                Enabled
              </label>
            </div>
            <p className="mt-1 text-xs text-stone-500">
              Your Gemini API key stays strictly in this mini PC&apos;s browser storage — never sent
              to GitHub. The built-in spend limiter hard-blocks requests before reaching your cap.
            </p>

            {/* Live Spend Meter */}
            {aiBudgetStatus && (
              <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 font-bold text-stone-800">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                    Monthly Spend: ${aiBudgetStatus.monthSpentUsd.toFixed(2)} / $
                    {aiBudgetStatus.monthlyBudgetUsd.toFixed(2)}
                  </span>
                  <span className="font-mono text-[11px] text-stone-500">
                    Today: {aiBudgetStatus.todayCount}/{aiBudgetStatus.dailyRequestLimit}
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-stone-200">
                  <div
                    className={`h-full rounded-full ${
                      aiBudgetStatus.monthPercentUsed >= 85 ? 'bg-red-500' : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.max(2, aiBudgetStatus.monthPercentUsed)}%` }}
                  />
                </div>
              </div>
            )}

            <form onSubmit={handleSaveAiSettings} className="mt-3 space-y-3">
              <div>
                <label className="mb-1 flex items-center gap-1 text-xs font-bold text-stone-700">
                  <KeyRound className="h-3.5 w-3.5 text-stone-500" /> Gemini API Key
                </label>
                <div className="flex gap-1.5">
                  <div className="relative flex-1">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={aiDraft.apiKey}
                      onChange={(e) => setAiDraft({ ...aiDraft, apiKey: e.target.value })}
                      placeholder="AIza..."
                      autoComplete="off"
                      className="w-full rounded-xl border border-stone-200 py-1.5 pl-3 pr-8 font-mono text-xs text-stone-900"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((s) => !s)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                    >
                      {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={testingKey || !aiDraft.apiKey.trim()}
                    onClick={handleTestApiKey}
                    className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-bold text-stone-700 hover:bg-stone-100 disabled:opacity-40"
                  >
                    {testingKey ? 'Testing...' : 'Test Key'}
                  </button>
                </div>
                {keyTestResult && (
                  <p
                    className={`mt-1.5 text-xs font-medium ${
                      keyTestResult.ok ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {keyTestResult.message}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-stone-700">
                    Monthly Spend Cap (USD)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    step={1}
                    value={aiDraft.monthlyBudgetUsd}
                    onChange={(e) =>
                      setAiDraft({ ...aiDraft, monthlyBudgetUsd: Number(e.target.value) })
                    }
                    className="w-full rounded-xl border border-stone-200 px-3 py-1.5 font-mono text-xs text-stone-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-stone-700">
                    Daily Generation Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    step={1}
                    value={aiDraft.dailyRequestLimit}
                    onChange={(e) =>
                      setAiDraft({ ...aiDraft, dailyRequestLimit: Number(e.target.value) })
                    }
                    className="w-full rounded-xl border border-stone-200 px-3 py-1.5 font-mono text-xs text-stone-900"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-stone-500">
                  Tip: You can also set a hard billing cap in Google Cloud Console.
                </span>
                <button
                  type="submit"
                  className="rounded-xl bg-stone-900 px-4 py-2 text-xs font-bold text-white hover:bg-stone-800"
                >
                  {aiSavedFlash ? 'Saved!' : 'Save AI Settings'}
                </button>
              </div>
            </form>

            {recentAiUsage.length > 0 && (
              <div className="mt-3 border-t border-stone-100 pt-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                  Recent AI Activity
                </p>
                <ul className="mt-1 space-y-1 text-[11px] text-stone-600">
                  {recentAiUsage.map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{entry.summary}</span>
                      <span className="shrink-0 font-mono text-stone-500">
                        ~${entry.estimatedCostUsd.toFixed(3)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
