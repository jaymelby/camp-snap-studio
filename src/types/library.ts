export type AspectRatioLabel = '4:3' | '16:9' | '9:16' | '1:1' | 'Other';

export type MediaKind = 'clip' | 'reel';

export interface CreatorProfile {
  id: string;
  name: string;
  color: string;
  emoji: string;
}

export interface MediaItem {
  id: string;
  kind: MediaKind;
  relativePath: string;
  originalFileName: string;
  title: string;
  fileSize: number;
  lastModified: number;
  fingerprint: string;
  capturedAt: string;
  importedAt: string;
  durationSec: number;
  width: number;
  height: number;
  aspectRatio: AspectRatioLabel;
  creator: string;
  favorite: boolean;
  tags: string[];
  thumbFileName: string | null;
  trashedAt: string | null;
  trashedFileName: string | null;
}

export interface LibraryManifest {
  version: 1;
  storageBudgetGb: number;
  creators: CreatorProfile[];
  items: MediaItem[];
  updatedAt: string;
}

export interface StorageStats {
  activeBytes: number;
  trashBytes: number;
  totalBytes: number;
  activeCount: number;
  trashCount: number;
  budgetBytes: number;
  percentUsed: number;
}

export const DEFAULT_CREATORS: CreatorProfile[] = [
  { id: 'reagan', name: 'Reagan', color: '#0d9488', emoji: '🎬' },
  { id: 'luke', name: 'Luke', color: '#2563eb', emoji: '🎥' },
  { id: 'both', name: 'Together', color: '#d97706', emoji: '✨' },
];

export const DEFAULT_STORAGE_BUDGET_GB = 90;

export function createEmptyManifest(): LibraryManifest {
  return {
    version: 1,
    storageBudgetGb: DEFAULT_STORAGE_BUDGET_GB,
    creators: DEFAULT_CREATORS.map((c) => ({ ...c })),
    items: [],
    updatedAt: new Date().toISOString(),
  };
}
