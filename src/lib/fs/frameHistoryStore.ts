import { getDirIfExists, getOrCreateDir, META_DIR } from './libraryRepository';

const FRAME_HISTORY_FILE = 'frame-history.json';

export interface ClipFrameHistory {
  timestamps: number[];
  rolls: number;
  updatedAt: string;
}

interface FrameHistoryFile {
  version: 1;
  byClipId: Record<string, ClipFrameHistory>;
}

async function readHistoryFile(root: FileSystemDirectoryHandle): Promise<FrameHistoryFile> {
  try {
    const metaDir = await getDirIfExists(root, [META_DIR]);
    if (!metaDir) return { version: 1, byClipId: {} };
    const fh = await metaDir.getFileHandle(FRAME_HISTORY_FILE, { create: false });
    const file = await fh.getFile();
    const parsed = JSON.parse(await file.text()) as Partial<FrameHistoryFile>;
    return {
      version: 1,
      byClipId: parsed.byClipId && typeof parsed.byClipId === 'object' ? parsed.byClipId : {},
    };
  } catch {
    return { version: 1, byClipId: {} };
  }
}

async function writeHistoryFile(
  root: FileSystemDirectoryHandle,
  data: FrameHistoryFile
): Promise<void> {
  const metaDir = await getOrCreateDir(root, [META_DIR]);
  const fh = await metaDir.getFileHandle(FRAME_HISTORY_FILE, { create: true });
  const writable = await fh.createWritable();
  await writable.write(JSON.stringify(data, null, 2));
  await writable.close();
}

export async function getClipFrameHistory(
  root: FileSystemDirectoryHandle,
  clipId: string
): Promise<ClipFrameHistory> {
  const data = await readHistoryFile(root);
  return (
    data.byClipId[clipId] ?? {
      timestamps: [],
      rolls: 0,
      updatedAt: new Date().toISOString(),
    }
  );
}

export async function appendClipFrameHistory(
  root: FileSystemDirectoryHandle,
  clipId: string,
  newTimestamps: number[],
  resetBeforeAppend = false
): Promise<ClipFrameHistory> {
  const data = await readHistoryFile(root);
  const existing = resetBeforeAppend
    ? { timestamps: [], rolls: 0, updatedAt: new Date().toISOString() }
    : (data.byClipId[clipId] ?? { timestamps: [], rolls: 0, updatedAt: new Date().toISOString() });

  const merged = Array.from(
    new Set([...existing.timestamps, ...newTimestamps.map((t) => Number(t.toFixed(2)))])
  )
    .sort((a, b) => a - b)
    .slice(-200);

  const updated: ClipFrameHistory = {
    timestamps: merged,
    rolls: existing.rolls + 1,
    updatedAt: new Date().toISOString(),
  };

  data.byClipId[clipId] = updated;
  await writeHistoryFile(root, data);
  return updated;
}

export async function clearClipFrameHistory(
  root: FileSystemDirectoryHandle,
  clipId: string
): Promise<void> {
  const data = await readHistoryFile(root);
  if (clipId in data.byClipId) {
    delete data.byClipId[clipId];
    await writeHistoryFile(root, data);
  }
}
