import { getDirIfExists, getOrCreateDir, META_DIR } from '../fs/libraryRepository';

export type AiActionKind =
  | 'image'
  | 'voiceover'
  | 'music-clip'
  | 'music-song'
  | 'smart-title'
  | 'script';

export interface AiUsageEntry {
  id: string;
  timestamp: string;
  action: AiActionKind;
  model: string;
  estimatedCostUsd: number;
  summary: string;
}

export interface AiSettings {
  apiKey: string;
  enabled: boolean;
  monthlyBudgetUsd: number;
  dailyRequestLimit: number;
}

export interface AiUsageLedger {
  version: 1;
  entries: AiUsageEntry[];
}

export interface AiBudgetStatus {
  monthKey: string;
  dayKey: string;
  monthSpentUsd: number;
  monthlyBudgetUsd: number;
  monthRemainingUsd: number;
  monthPercentUsed: number;
  todayCount: number;
  dailyRequestLimit: number;
  todayRemainingCount: number;
  isMonthlyLimitReached: boolean;
  isDailyLimitReached: boolean;
}

/**
 * Conservative upper-bound cost estimates (slightly above published Gemini API rates)
 * so actual Google Cloud credit spend always stays at or below the tracked meter.
 */
export const ESTIMATED_COST_USD: Record<AiActionKind, number> = {
  image: 0.05, // Actual ~$0.039/image on gemini-2.5-flash-image
  voiceover: 0.02, // Actual ~$0.005-$0.015 per short narration clip
  'music-clip': 0.05, // Actual ~$0.04 per 30s track on lyria-3-clip-preview
  'music-song': 0.12, // Actual ~$0.10 per full song on lyria-4
  'smart-title': 0.005, // Actual <$0.001-$0.002 for multi-frame vision JSON
  script: 0.003, // Actual <$0.001 text-only
};

const SETTINGS_STORAGE_KEY = 'campsnap_ai_settings_v1';
const LEDGER_STORAGE_KEY = 'campsnap_ai_usage_v1';
const LEDGER_FILE_NAME = 'ai-usage.json';

export const DEFAULT_AI_SETTINGS: AiSettings = {
  apiKey: '',
  enabled: true,
  monthlyBudgetUsd: 15,
  dailyRequestLimit: 15,
};

export function getMonthKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function getDayKey(date = new Date()): string {
  return `${getMonthKey(date)}-${String(date.getDate()).padStart(2, '0')}`;
}

function getSafeStorage(): Storage | null {
  try {
    if (
      typeof localStorage !== 'undefined' &&
      typeof localStorage.getItem === 'function' &&
      typeof localStorage.setItem === 'function'
    ) {
      return localStorage;
    }
  } catch {
    // Private browsing or restricted storage
  }
  return null;
}

export function loadAiSettings(): AiSettings {
  const storage = getSafeStorage();
  if (!storage) return { ...DEFAULT_AI_SETTINGS };
  try {
    const raw = storage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AI_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AiSettings>;
    return {
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      monthlyBudgetUsd:
        typeof parsed.monthlyBudgetUsd === 'number' && parsed.monthlyBudgetUsd >= 0.5
          ? parsed.monthlyBudgetUsd
          : DEFAULT_AI_SETTINGS.monthlyBudgetUsd,
      dailyRequestLimit:
        typeof parsed.dailyRequestLimit === 'number' && parsed.dailyRequestLimit >= 1
          ? Math.round(parsed.dailyRequestLimit)
          : DEFAULT_AI_SETTINGS.dailyRequestLimit,
    };
  } catch {
    return { ...DEFAULT_AI_SETTINGS };
  }
}

export function saveAiSettings(settings: AiSettings): AiSettings {
  const clean: AiSettings = {
    apiKey: settings.apiKey.trim(),
    enabled: Boolean(settings.enabled),
    monthlyBudgetUsd: Math.max(0.5, Math.min(200, Number(settings.monthlyBudgetUsd) || 15)),
    dailyRequestLimit: Math.max(1, Math.min(200, Math.round(settings.dailyRequestLimit) || 15)),
  };
  const storage = getSafeStorage();
  if (storage) {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(clean));
  }
  return clean;
}

export function loadLocalUsageLedger(): AiUsageLedger {
  const storage = getSafeStorage();
  if (!storage) return { version: 1, entries: [] };
  try {
    const raw = storage.getItem(LEDGER_STORAGE_KEY);
    if (!raw) return { version: 1, entries: [] };
    const parsed = JSON.parse(raw) as Partial<AiUsageLedger>;
    return {
      version: 1,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  } catch {
    return { version: 1, entries: [] };
  }
}

function saveLocalUsageLedger(ledger: AiUsageLedger): void {
  const storage = getSafeStorage();
  if (storage) {
    storage.setItem(LEDGER_STORAGE_KEY, JSON.stringify(ledger));
  }
}

/**
 * Loads usage ledger from .campsnap/ai-usage.json and merges with localStorage so
 * spend tracking survives browser cache clears and stays accurate across sessions.
 */
export async function syncUsageLedgerFromDisk(
  libraryRoot: FileSystemDirectoryHandle | null
): Promise<AiUsageLedger> {
  const local = loadLocalUsageLedger();
  if (!libraryRoot) return local;

  try {
    const metaDir = await getDirIfExists(libraryRoot, [META_DIR]);
    if (!metaDir) return local;
    const fh = await metaDir.getFileHandle(LEDGER_FILE_NAME, { create: false });
    const file = await fh.getFile();
    const disk = JSON.parse(await file.text()) as Partial<AiUsageLedger>;
    const diskEntries = Array.isArray(disk.entries) ? disk.entries : [];

    const byId = new Map<string, AiUsageEntry>();
    for (const e of [...diskEntries, ...local.entries]) {
      byId.set(e.id, e);
    }
    const merged: AiUsageLedger = {
      version: 1,
      entries: Array.from(byId.values()).sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    };
    saveLocalUsageLedger(merged);
    return merged;
  } catch {
    return local;
  }
}

export async function recordAiUsage(
  libraryRoot: FileSystemDirectoryHandle | null,
  entry: Omit<AiUsageEntry, 'id' | 'timestamp'>,
  now = new Date()
): Promise<AiUsageLedger> {
  const current = await syncUsageLedgerFromDisk(libraryRoot);
  const fullEntry: AiUsageEntry = {
    id: crypto.randomUUID(),
    timestamp: now.toISOString(),
    ...entry,
  };
  // Keep last 500 entries so ledger file stays lightweight
  const next: AiUsageLedger = {
    version: 1,
    entries: [fullEntry, ...current.entries].slice(0, 500),
  };
  saveLocalUsageLedger(next);

  if (libraryRoot) {
    try {
      const metaDir = await getOrCreateDir(libraryRoot, [META_DIR]);
      const fh = await metaDir.getFileHandle(LEDGER_FILE_NAME, { create: true });
      const writable = await fh.createWritable();
      await writable.write(JSON.stringify(next, null, 2));
      await writable.close();
    } catch {
      // Non-fatal; localStorage copy is already persisted
    }
  }
  return next;
}

export function computeBudgetStatus(
  settings: AiSettings,
  ledger: AiUsageLedger,
  now = new Date()
): AiBudgetStatus {
  const monthKey = getMonthKey(now);
  const dayKey = getDayKey(now);

  let monthSpentUsd = 0;
  let todayCount = 0;

  for (const entry of ledger.entries) {
    if (entry.timestamp.startsWith(monthKey)) {
      monthSpentUsd += entry.estimatedCostUsd;
    }
    if (entry.timestamp.startsWith(dayKey)) {
      todayCount += 1;
    }
  }

  monthSpentUsd = Number(monthSpentUsd.toFixed(4));
  const monthlyBudgetUsd = Math.max(0.5, settings.monthlyBudgetUsd);
  const monthRemainingUsd = Math.max(0, Number((monthlyBudgetUsd - monthSpentUsd).toFixed(4)));
  const monthPercentUsed = Math.min(100, (monthSpentUsd / monthlyBudgetUsd) * 100);
  const dailyRequestLimit = Math.max(1, settings.dailyRequestLimit);
  const todayRemainingCount = Math.max(0, dailyRequestLimit - todayCount);

  return {
    monthKey,
    dayKey,
    monthSpentUsd,
    monthlyBudgetUsd,
    monthRemainingUsd,
    monthPercentUsed,
    todayCount,
    dailyRequestLimit,
    todayRemainingCount,
    isMonthlyLimitReached: monthSpentUsd >= monthlyBudgetUsd,
    isDailyLimitReached: todayCount >= dailyRequestLimit,
  };
}

export interface BudgetCheckResult {
  allowed: boolean;
  reason?: string;
  estimatedCostUsd: number;
  status: AiBudgetStatus;
}

/**
 * Hard guardrail called BEFORE any Gemini API network request.
 */
export function checkAiBudgetBeforeCall(
  settings: AiSettings,
  ledger: AiUsageLedger,
  action: AiActionKind,
  now = new Date()
): BudgetCheckResult {
  const estimatedCostUsd = ESTIMATED_COST_USD[action];
  const status = computeBudgetStatus(settings, ledger, now);

  if (!settings.enabled) {
    return {
      allowed: false,
      reason: 'AI Studio is turned off in Settings.',
      estimatedCostUsd,
      status,
    };
  }

  if (!settings.apiKey.trim()) {
    return {
      allowed: false,
      reason: 'Add your Gemini API key in Settings → AI Studio first.',
      estimatedCostUsd,
      status,
    };
  }

  if (status.todayCount >= status.dailyRequestLimit) {
    return {
      allowed: false,
      reason: `Daily limit reached (${status.todayCount}/${status.dailyRequestLimit} AI generations today). Resets tomorrow, or adjust in Settings.`,
      estimatedCostUsd,
      status,
    };
  }

  if (status.monthSpentUsd + estimatedCostUsd > status.monthlyBudgetUsd) {
    return {
      allowed: false,
      reason: `Monthly AI spend cap reached ($${status.monthSpentUsd.toFixed(2)} / $${status.monthlyBudgetUsd.toFixed(2)}). Resets next month, or raise the cap in Settings.`,
      estimatedCostUsd,
      status,
    };
  }

  return {
    allowed: true,
    estimatedCostUsd,
    status,
  };
}
