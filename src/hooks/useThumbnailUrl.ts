import { useEffect, useState } from 'react';
import { loadThumbnailFile } from '../lib/fs/libraryRepository';

const thumbCache = new Map<string, string>();

export function clearThumbnailCache(): void {
  for (const url of thumbCache.values()) {
    URL.revokeObjectURL(url);
  }
  thumbCache.clear();
}

export function useThumbnailUrl(
  libraryRoot: FileSystemDirectoryHandle | null,
  thumbFileName: string | null
): string | null {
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
  }, [libraryRoot, thumbFileName, cacheKey]);

  return url;
}
