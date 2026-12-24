import { AlertTriangle, Film, FolderOpen, HardDrive, ShieldCheck } from 'lucide-react';
import { isFileSystemAccessSupported } from '../lib/fs/handleStore';

interface SetupScreenProps {
  savedFolderName: string | null;
  errorMessage: string | null;
  onReconnectSaved: () => Promise<void>;
  onChooseNewFolder: () => Promise<void>;
}

export function SetupScreen({
  savedFolderName,
  errorMessage,
  onReconnectSaved,
  onChooseNewFolder,
}: SetupScreenProps) {
  const supported = isFileSystemAccessSupported();

  return (
    <div className="flex min-h-screen flex-col bg-[#faf7f2]">
      {/* Film strip accent */}
      <div className="h-2.5 w-full bg-stone-900">
        <div className="film-strip-bar h-full w-full" />
      </div>

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-5 py-12">
        <div className="w-full rounded-3xl border border-stone-200 bg-white p-7 shadow-sm sm:p-10">
          {/* Logo */}
          <div className="flex items-center gap-3.5">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-stone-900 text-amber-400 shadow-md">
              <Film className="h-7 w-7" />
            </div>
            <div>
              <span className="rounded-md bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-amber-800">
                Reagan &amp; Luke&apos;s Creator Studio
              </span>
              <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-stone-900 sm:text-3xl">
                Camp Snap 8 Studio
              </h1>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-stone-600">
            Pull MP4 videos off your Camp Snap 8 camera, save them straight onto your ChromeOS Flex
            mini PC, safely clear the camera for your next shoot, and watch your library anytime —
            even offline.
          </p>

          {!supported && (
            <div className="mt-5 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
              <div>
                <p className="font-bold">Chrome or ChromeOS Required</p>
                <p className="mt-0.5 text-xs">
                  This app uses the File System Access API to save videos directly to your computer.
                  Please open it in Google Chrome on your ChromeOS Flex mini PC.
                </p>
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-medium text-red-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <p>{errorMessage}</p>
            </div>
          )}

          {/* Reconnect Banner if we remember their previous folder */}
          {savedFolderName && supported && (
            <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/80 p-5">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                Welcome Back
              </p>
              <p className="mt-1 text-sm text-stone-800">
                Reconnect your video library folder{' '}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono font-bold text-stone-900">
                  {savedFolderName}
                </code>{' '}
                in one click:
              </p>
              <div className="mt-4 flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={onReconnectSaved}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-extrabold text-stone-950 shadow-xs transition hover:bg-amber-400"
                >
                  <FolderOpen className="h-4 w-4" />
                  Open {savedFolderName}
                </button>
                <button
                  type="button"
                  onClick={onChooseNewFolder}
                  className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 hover:bg-stone-50"
                >
                  Pick a Different Folder
                </button>
              </div>
            </div>
          )}

          {/* First-Time Setup */}
          {!savedFolderName && supported && (
            <div className="mt-6 space-y-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-stone-900">
                    <HardDrive className="h-4 w-4 text-amber-600" />
                    100% Local on Your Mini PC
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-stone-600">
                    Videos stay in a normal folder inside <strong>My Files</strong> (like{' '}
                    <code className="font-mono">CampSnapLibrary</code>). Nothing is ever uploaded to
                    the cloud.
                  </p>
                </div>
                <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-stone-900">
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    Verified Copy Before Delete
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-stone-600">
                    Every clip is checked byte-for-byte on your mini PC before you clear it off the
                    Camp Snap 8.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onChooseNewFolder}
                className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-amber-500 px-6 py-4 text-base font-extrabold text-stone-950 shadow-sm transition hover:bg-amber-400 active:scale-[0.99]"
              >
                <FolderOpen className="h-5 w-5" />
                Choose Your Video Library Folder
              </button>
              <p className="text-center text-xs text-stone-500">
                Tip: Create a folder called <code className="font-mono">CampSnapLibrary</code>{' '}
                inside <strong>My Files</strong>, select it, and click <strong>Edit files</strong>.
                Install this app from Chrome&apos;s address bar so it remembers your folder
                automatically!
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
