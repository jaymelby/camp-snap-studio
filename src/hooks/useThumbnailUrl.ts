import { useEffect, useState } from 'react';
import { loadThumbnailFile } from '../lib/fs/libraryRepository';

const thumbCache = new Map<string, string>();
let cacheEpoch = 0;
const listeners = new Set<() => void>();

export function clearThumbnailCache(): void {
  for (const url of thumbCache.values()) {
    URL.revokeObjectURL(url);
  }
  thumbCache.clear();
  cacheEpoch += 1;
  listeners.forEach((fn) => fn());
}

export function invalidateThumbnailCache(thumbFileName: string): void {
  for (const [key, url] of thumbCache.entries()) {
    if (key.endsWith(`::${thumbFileName}`)) {
      URL.revokeObjectURL(url);
      thumbCache.delete(key);
    }
  }
  cacheEpoch += 1;
  listeners.forEach((fn) => fn());
}

export function useThumbnailUrl(
  libraryRoot: FileSystemDirectoryHandle | null,
  thumbFileName: string | null
): string | null {
  const [epoch, setEpoch] = useState(cacheEpoch);

  useEffect(() => {
    const onInvalidate = () => setEpoch(cacheEpoch);
    listeners.add(onInvalidate);
    return () => {
      listeners.delete(onInvalidate);
    };
  }, []);

  const cacheKey = libraryRoot && thumbFileName ? `${libraryRoot.name}::${thumbFileName}` : null;
  const [url, setUrl] = useState<string | null>(() =>
    cacheKey ? (thumbCache.get(cacheKey) ?? null) : null
  );

  useEffect(() => {
    if (!libraryRoot || !thumbFileName || !cacheKey) {
      setUrl(null);
      return;
    }

    const cached = thumbCache.get(cacheKey);
    if (cached) {
      setUrl(cached);
      return;
    }

    let cancelled = false;
    loadThumbnailFile(libraryRoot, thumbFileName)
      .then((file) => {
        if (cancelled || !file) return;
        const objectUrl = URL.createObjectURL(file);
        thumbCache.set(cacheKey, objectUrl);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });

    return () => {
      cancelled = true;
    };
  }, [libraryRoot, thumbFileName, cacheKey, epoch]);

  return url;
}
