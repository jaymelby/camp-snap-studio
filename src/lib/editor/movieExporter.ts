import {
  ALL_FORMATS,
  AudioBufferSink,
  AudioBufferSource,
  BlobSource,
  CanvasSink,
  CanvasSource,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_MEDIUM,
  StreamTarget,
} from 'mediabunny';
import type { LibraryManifest, MediaItem } from '../../types/library';
import {
  EXPORT_PRESETS,
  getClipTrimmedDuration,
  getProjectTotalDuration,
  type MovieProject,
} from '../../types/editor';
import { formatFileTimestamp, sanitizeFileName } from '../format';
import { computeFileFingerprint } from '../fs/fingerprint';
import {
  getMediaFile,
  getOrCreateDir,
  MUSIC_DIR,
  REELS_DIR,
  saveManifest,
  saveThumbnailBlob,
} from '../fs/libraryRepository';
import { extractVideoMetadata } from '../fs/videoMetadata';
import {
  EXPORT_CHANNELS,
  EXPORT_SAMPLE_RATE,
  mixTimelineAudioSegment,
  resampleToStereo,
  timeScaleStereoPcm,
  type StereoPcmBuffer,
} from './audioMixer';
import {
  applyIncomingTransition,
  applyOutgoingFadeToBlack,
  renderCreditsCard,
  renderTitleCard,
} from './cardRenderer';
import {
  applyVideoFilterPostFx,
  renderClipOverlays,
  renderPhotoSlide,
  VIDEO_FILTERS,
} from './effectsRenderer';
import { getLibraryPhotoFile, loadAiArtFile } from './projectRepository';
import { getStarterTrackPcm } from './starterTracks';

export interface MovieExportProgress {
  phase: 'preparing' | 'rendering' | 'finalizing' | 'saving';
  percent: number;
  statusText: string;
}

export interface MovieExportResult {
  manifest: LibraryManifest;
  reelItem: MediaItem;
}

const CARD_FPS = 30;
const DEFAULT_TRANSITION_SEC = 1.0;

async function resolveUniqueReelName(
  reelsDir: FileSystemDirectoryHandle,
  baseTitle: string
): Promise<string> {
  const cleanTitle = sanitizeFileName(baseTitle.trim().replace(/\s+/g, '_')) || 'CampSnap_Movie';
  const stamp = formatFileTimestamp(new Date()).slice(0, 10);
  const desired = `${stamp}_${cleanTitle}.mp4`;

  let candidate = desired;
  let counter = 1;
  while (true) {
    try {
      await reelsDir.getFileHandle(candidate, { create: false });
      candidate = `${stamp}_${cleanTitle}_${counter}.mp4`;
      counter += 1;
    } catch {
      return candidate;
    }
  }
}

async function decodeMusicFileToStereo48k(file: File): Promise<StereoPcmBuffer> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx({ sampleRate: EXPORT_SAMPLE_RATE });
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
      channels.push(decoded.getChannelData(ch));
    }
    return resampleToStereo(channels, decoded.sampleRate, EXPORT_SAMPLE_RATE);
  } finally {
    await ctx.close();
  }
}

async function decodeClipAudioSegment(
  input: Input,
  trimStart: number,
  trimEnd: number
): Promise<StereoPcmBuffer | null> {
  const audioTrack = await input.getPrimaryAudioTrack();
  if (!audioTrack) return null;

  const canDecode = await audioTrack.canDecode();
  if (!canDecode) return null;

  const durationSec = Math.max(0.05, trimEnd - trimStart);
  const totalSamples = Math.max(1, Math.round(durationSec * EXPORT_SAMPLE_RATE));
  const outLeft = new Float32Array(totalSamples);
  const outRight = new Float32Array(totalSamples);

  const sink = new AudioBufferSink(audioTrack);
  for await (const wrapped of sink.buffers(trimStart, trimEnd)) {
    const buf = wrapped.buffer;
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      channels.push(buf.getChannelData(ch));
    }
    const resampled = resampleToStereo(channels, buf.sampleRate, EXPORT_SAMPLE_RATE);
    const offsetSamples = Math.round((wrapped.timestamp - trimStart) * EXPORT_SAMPLE_RATE);

    for (let i = 0; i < resampled.left.length; i++) {
      const destIdx = offsetSamples + i;
      if (destIdx >= 0 && destIdx < totalSamples) {
        outLeft[destIdx] = resampled.left[i];
        outRight[destIdx] = resampled.right[i];
      }
    }
  }

  return {
    sampleRate: EXPORT_SAMPLE_RATE,
    left: outLeft,
    right: outRight,
  };
}

function stereoPcmToAudioBuffer(pcm: StereoPcmBuffer): AudioBuffer {
  const buffer = new AudioBuffer({
    length: Math.max(1, pcm.left.length),
    numberOfChannels: EXPORT_CHANNELS,
    sampleRate: pcm.sampleRate,
  });
  buffer.copyToChannel(new Float32Array(pcm.left), 0);
  buffer.copyToChannel(new Float32Array(pcm.right), 1);
  return buffer;
}

/**
 * Exports a MovieProject (video clips with trim/speed, title cards, scrolling end credits,
 * fade/cross-dissolve transitions, and background music) straight to CampSnapLibrary/reels/.
 */
export async function exportMovieProject(options: {
  libraryRoot: FileSystemDirectoryHandle;
  manifest: LibraryManifest;
  project: MovieProject;
  signal?: AbortSignal;
  onProgress?: (progress: MovieExportProgress) => void;
}): Promise<MovieExportResult> {
  const { libraryRoot, manifest, project, signal, onProgress } = options;

  if (project.clips.length === 0) {
    throw new Error('Add at least one clip or title card to your movie before exporting.');
  }

  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') {
    throw new Error(
      'WebCodecs is not available in this browser. Please use Google Chrome on ChromeOS Flex.'
    );
  }

  onProgress?.({
    phase: 'preparing',
    percent: 2,
    statusText: 'Checking hardware video & audio encoders...',
  });

  const dims = EXPORT_PRESETS[project.aspectPreset];
  const videoCodec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], {
    width: dims.width,
    height: dims.height,
  });
  if (!videoCodec) {
    throw new Error('No supported MP4 video encoder was found on this device.');
  }

  const audioCodec = await getFirstEncodableAudioCodec(['aac', 'opus']);
  if (!audioCodec) {
    throw new Error('No supported MP4 audio encoder was found on this device.');
  }

  // Decode optional background music track
  let musicPcm: StereoPcmBuffer | null = null;
  if (project.music.kind === 'starter' && project.music.trackId) {
    onProgress?.({
      phase: 'preparing',
      percent: 5,
      statusText: `Loading starter track "${project.music.trackName}"...`,
    });
    musicPcm = getStarterTrackPcm(project.music.trackId);
  } else if (project.music.kind === 'library' && project.music.trackId) {
    onProgress?.({
      phase: 'preparing',
      percent: 5,
      statusText: `Decoding music track "${project.music.trackName}"...`,
    });
    const musicDir = await getOrCreateDir(libraryRoot, [MUSIC_DIR]);
    const musicFh = await musicDir.getFileHandle(project.music.trackId, { create: false });
    const musicFile = await musicFh.getFile();
    musicPcm = await decodeMusicFileToStereo48k(musicFile);
  }

  // Decode optional AI Voiceover track
  let voiceoverPcm: StereoPcmBuffer | null = null;
  if (project.voiceover?.fileName) {
    try {
      onProgress?.({
        phase: 'preparing',
        percent: 6,
        statusText: `Loading voiceover "${project.voiceover.displayName}"...`,
      });
      const musicDir = await getOrCreateDir(libraryRoot, [MUSIC_DIR]);
      const voFh = await musicDir.getFileHandle(project.voiceover.fileName, { create: false });
      const voFile = await voFh.getFile();
      voiceoverPcm = await decodeMusicFileToStereo48k(voFile);
    } catch {
      voiceoverPcm = null;
    }
  }

  if (signal?.aborted) throw new DOMException('Export canceled', 'AbortError');

  const itemMap = new Map(manifest.items.map((item) => [item.id, item]));
  const totalDurationSec = getProjectTotalDuration(project.clips);

  const reelsDir = await getOrCreateDir(libraryRoot, [REELS_DIR]);
  const outputFileName = await resolveUniqueReelName(reelsDir, project.title);
  const outputHandle = await reelsDir.getFileHandle(outputFileName, { create: true });
  const writable = await outputHandle.createWritable();

  // Master canvas + snapshot canvas for cross-dissolve transitions
  const masterCanvas = document.createElement('canvas');
  masterCanvas.width = dims.width;
  masterCanvas.height = dims.height;
  const masterCtx = masterCanvas.getContext('2d', { alpha: false });
  if (!masterCtx) {
    await writable.abort();
    throw new Error('Could not initialize 2D render canvas.');
  }

  const prevFrameCanvas = document.createElement('canvas');
  prevFrameCanvas.width = dims.width;
  prevFrameCanvas.height = dims.height;
  const prevFrameCtx = prevFrameCanvas.getContext('2d', { alpha: false });
  let hasPrevFrame = false;

  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: false }),
    target: new StreamTarget(writable, { chunked: true }),
  });

  const videoSource = new CanvasSource(masterCanvas, {
    codec: videoCodec,
    quality: QUALITY_HIGH,
  });
  output.addVideoTrack(videoSource);

  const audioSource = new AudioBufferSource({
    codec: audioCodec,
    quality: QUALITY_MEDIUM,
  });
  output.addAudioTrack(audioSource);

  let finalizedCleanly = false;

  async function writeMixedAudioChunked(
    segmentStartSec: number,
    segmentDurationSec: number,
    clipPcm: StereoPcmBuffer | null,
    clipVolume: number
  ) {
    const mixed = mixTimelineAudioSegment({
      segmentStartSec,
      segmentDurationSec,
      totalMovieDurationSec: totalDurationSec,
      clipPcm,
      clipVolume,
      musicPcm,
      musicVolume: project.music.kind === 'none' ? 0 : project.music.volume,
      musicMovieStartSec: project.music.movieStartSec ?? 0,
      musicStartOffsetSec: project.music.startOffsetSec,
      musicLoop: project.music.loop,
      musicFadeOut: project.music.fadeOut,
      voiceoverPcm,
      voiceoverVolume: project.voiceover?.volume ?? 1,
      voiceoverStartSec: project.voiceover?.startAtSec ?? 0.3,
    });

    const chunkFrames = EXPORT_SAMPLE_RATE * 2;
    for (let offset = 0; offset < mixed.left.length; offset += chunkFrames) {
      if (signal?.aborted) throw new DOMException('Export canceled', 'AbortError');
      const end = Math.min(mixed.left.length, offset + chunkFrames);
      const slicePcm: StereoPcmBuffer = {
        sampleRate: EXPORT_SAMPLE_RATE,
        left: mixed.left.subarray(offset, end),
        right: mixed.right.subarray(offset, end),
      };
      await audioSource.add(stereoPcmToAudioBuffer(slicePcm));
    }
  }

  try {
    await output.start();

    let timelineOffsetSec = 0;
    let lastVideoTs = -1;

    for (let idx = 0; idx < project.clips.length; idx++) {
      if (signal?.aborted) throw new DOMException('Export canceled', 'AbortError');

      const item = project.clips[idx];
      const nextItem = project.clips[idx + 1] ?? null;
      const incomingTransition = idx === 0 ? 'none' : item.transition;
      const outgoingFadeBlack = nextItem?.transition === 'fade-black';
      const baseTransitionSec = project.transitionDurationSec ?? DEFAULT_TRANSITION_SEC;

      // ============================================================
      // BRANCH A: TITLE CARD OR SCROLLING END CREDITS
      // ============================================================
      if (item.kind === 'title' || item.kind === 'credits') {
        const cardDur = getClipTrimmedDuration(item);
        const totalFrames = Math.max(1, Math.round(cardDur * CARD_FPS));
        const frameDur = 1 / CARD_FPS;
        const inDur = Math.min(baseTransitionSec, cardDur * 0.55);
        const outDur = outgoingFadeBlack ? Math.min(baseTransitionSec * 0.6, cardDur * 0.4) : 0;

        onProgress?.({
          phase: 'rendering',
          percent: Math.min(
            92,
            Math.round(8 + (timelineOffsetSec / Math.max(0.1, totalDurationSec)) * 84)
          ),
          statusText:
            item.kind === 'title'
              ? `Rendering title card "${item.headline}"...`
              : `Rendering scrolling credits...`,
        });

        let bgBitmap: ImageBitmap | null = null;
        if (item.backgroundArtFileName) {
          try {
            const artFile = await loadAiArtFile(libraryRoot, item.backgroundArtFileName);
            if (artFile) bgBitmap = await createImageBitmap(artFile);
          } catch {
            bgBitmap = null;
          }
        }

        try {
          for (let f = 0; f < totalFrames; f++) {
            if (signal?.aborted) throw new DOMException('Export canceled', 'AbortError');
            const relTs = f * frameDur;
            const progress01 = totalFrames > 1 ? f / (totalFrames - 1) : 1;

            if (item.kind === 'title') {
              renderTitleCard(masterCtx, dims.width, dims.height, item, progress01, bgBitmap);
            } else {
              renderCreditsCard(masterCtx, dims.width, dims.height, item, progress01, bgBitmap);
            }

            if (incomingTransition !== 'none' && relTs < inDur) {
              applyIncomingTransition(
                masterCtx,
                dims.width,
                dims.height,
                incomingTransition,
                hasPrevFrame ? prevFrameCanvas : null,
                relTs / inDur
              );
            }
            if (outDur > 0 && relTs > cardDur - outDur) {
              applyOutgoingFadeToBlack(
                masterCtx,
                dims.width,
                dims.height,
                (relTs - (cardDur - outDur)) / outDur
              );
            }

            let outTs = timelineOffsetSec + relTs;
            if (outTs <= lastVideoTs) outTs = lastVideoTs + 1 / 120;
            await videoSource.add(outTs, frameDur);
            lastVideoTs = outTs;
          }
        } finally {
          bgBitmap?.close();
        }

        // Snapshot final card frame for next item's dissolve
        if (prevFrameCtx) {
          prevFrameCtx.drawImage(masterCanvas, 0, 0);
          hasPrevFrame = true;
        }

        // Mix background music seamlessly under card
        await writeMixedAudioChunked(timelineOffsetSec, cardDur, null, 0);
        timelineOffsetSec += cardDur;
        continue;
      }

      // ============================================================
      // BRANCH A2: STATIC PHOTO SLIDE (KEN BURNS + FILTER + OVERLAYS)
      // ============================================================
      if (item.kind === 'photo') {
        const photoDur = getClipTrimmedDuration(item);
        const totalFrames = Math.max(1, Math.round(photoDur * CARD_FPS));
        const frameDur = 1 / CARD_FPS;
        const inDur = Math.min(baseTransitionSec, photoDur * 0.55);
        const outDur = outgoingFadeBlack ? Math.min(baseTransitionSec * 0.6, photoDur * 0.4) : 0;

        onProgress?.({
          phase: 'rendering',
          percent: Math.min(
            92,
            Math.round(8 + (timelineOffsetSec / Math.max(0.1, totalDurationSec)) * 84)
          ),
          statusText: `Rendering photo slide "${item.displayName}"...`,
        });

        let mainBitmap: ImageBitmap | null = null;
        const overlayBitmaps = new Map<string, ImageBitmap>();
        try {
          const mainFile = await getLibraryPhotoFile(libraryRoot, item.photoFileName);
          if (mainFile) mainBitmap = await createImageBitmap(mainFile);

          for (const ov of item.overlays ?? []) {
            if (ov.kind === 'image' && ov.imageFileName && !overlayBitmaps.has(ov.imageFileName)) {
              const f = await getLibraryPhotoFile(libraryRoot, ov.imageFileName);
              if (f) overlayBitmaps.set(ov.imageFileName, await createImageBitmap(f));
            }
          }

          const lookup = (name: string) => overlayBitmaps.get(name) ?? null;

          for (let f = 0; f < totalFrames; f++) {
            if (signal?.aborted) throw new DOMException('Export canceled', 'AbortError');
            const relTs = f * frameDur;
            const progress01 = totalFrames > 1 ? f / (totalFrames - 1) : 1;

            renderPhotoSlide(
              masterCtx,
              dims.width,
              dims.height,
              mainBitmap,
              item,
              progress01,
              project.fitMode,
              lookup
            );

            if (incomingTransition !== 'none' && relTs < inDur) {
              applyIncomingTransition(
                masterCtx,
                dims.width,
                dims.height,
                incomingTransition,
                hasPrevFrame ? prevFrameCanvas : null,
                relTs / inDur
              );
            }
            if (outDur > 0 && relTs > photoDur - outDur) {
              applyOutgoingFadeToBlack(
                masterCtx,
                dims.width,
                dims.height,
                (relTs - (photoDur - outDur)) / outDur
              );
            }

            let outTs = timelineOffsetSec + relTs;
            if (outTs <= lastVideoTs) outTs = lastVideoTs + 1 / 120;
            await videoSource.add(outTs, frameDur);
            lastVideoTs = outTs;
          }
        } finally {
          mainBitmap?.close();
          for (const bmp of overlayBitmaps.values()) bmp.close();
        }

        if (prevFrameCtx) {
          prevFrameCtx.drawImage(masterCanvas, 0, 0);
          hasPrevFrame = true;
        }

        await writeMixedAudioChunked(timelineOffsetSec, photoDur, null, 0);
        timelineOffsetSec += photoDur;
        continue;
      }

      // ============================================================
      // BRANCH B: VIDEO CLIP (WITH TRIM, SPEED, FILTER, OVERLAYS & TRANSITIONS)
      // ============================================================
      const mediaItem = itemMap.get(item.mediaItemId);
      if (!mediaItem) {
        throw new Error(`Missing source clip in library (${item.mediaItemId}).`);
      }

      const clipFile = await getMediaFile(libraryRoot, mediaItem);
      if (!clipFile) {
        throw new Error(`Could not read "${mediaItem.title}" from disk.`);
      }

      const speed = item.speed || 1;
      const trimStart = Math.max(0, item.trimStart);
      const trimEnd = Math.max(trimStart + 0.1, item.trimEnd);
      const expectedOutDur = getClipTrimmedDuration(item);
      const inDur = Math.min(baseTransitionSec, expectedOutDur * 0.6);
      const outDur = outgoingFadeBlack ? Math.min(baseTransitionSec * 0.6, expectedOutDur * 0.4) : 0;

      onProgress?.({
        phase: 'rendering',
        percent: Math.min(
          92,
          Math.round(8 + (timelineOffsetSec / Math.max(0.1, totalDurationSec)) * 84)
        ),
        statusText: `Stitching item ${idx + 1} of ${project.clips.length}: ${mediaItem.title}`,
      });

      const input = new Input({
        formats: ALL_FORMATS,
        source: new BlobSource(clipFile),
      });

      // Pre-load any picture-in-picture overlay images referenced by this clip
      const clipOverlayBitmaps = new Map<string, ImageBitmap>();
      for (const ov of item.overlays ?? []) {
        if (ov.kind === 'image' && ov.imageFileName && !clipOverlayBitmaps.has(ov.imageFileName)) {
          try {
            const f = await getLibraryPhotoFile(libraryRoot, ov.imageFileName);
            if (f) clipOverlayBitmaps.set(ov.imageFileName, await createImageBitmap(f));
          } catch {
            // Skip missing overlay image
          }
        }
      }
      const overlayPhotoLookup = (name: string) => clipOverlayBitmaps.get(name) ?? null;
      const filterSpec = VIDEO_FILTERS[item.filter ?? 'none'] ?? VIDEO_FILTERS.none;

      try {
        const videoTrack = await input.getPrimaryVideoTrack();
        if (!videoTrack) {
          throw new Error(`"${mediaItem.title}" has no readable video track.`);
        }

        const canvasSink = new CanvasSink(videoTrack, {
          width: dims.width,
          height: dims.height,
          fit: project.fitMode,
          poolSize: 2,
        });

        let clipFrameCount = 0;
        let lastScaledEnd = 0;
        let lastEmittedScaledTs = -1;
        let firstRawTs: number | null = null;

        for await (const wrapped of canvasSink.canvases(trimStart, trimEnd)) {
          if (signal?.aborted) throw new DOMException('Export canceled', 'AbortError');

          if (firstRawTs === null) {
            firstRawTs = wrapped.timestamp;
          }
          const rawRelTs = Math.max(0, wrapped.timestamp - firstRawTs);
          const scaledRelTs = rawRelTs / speed;
          if (scaledRelTs >= expectedOutDur + 0.04) break;

          if (lastEmittedScaledTs >= 0 && scaledRelTs - lastEmittedScaledTs < 0.015) {
            continue;
          }

          const rawFrameDur = Math.max(1 / 60, wrapped.duration || 1 / 30);
          const scaledFrameDur = Math.max(1 / 60, rawFrameDur / speed);

          let outTs = timelineOffsetSec + scaledRelTs;
          if (outTs <= lastVideoTs) outTs = lastVideoTs + 1 / 120;

          masterCtx.fillStyle = '#000000';
          masterCtx.fillRect(0, 0, dims.width, dims.height);

          masterCtx.save();
          if (filterSpec.cssFilter !== 'none') {
            masterCtx.filter = filterSpec.cssFilter;
          }
          masterCtx.drawImage(wrapped.canvas, 0, 0, dims.width, dims.height);
          masterCtx.restore();

          // Offline post-FX (vignette / camcorder date stamp) + timed overlays
          applyVideoFilterPostFx(
            masterCtx,
            dims.width,
            dims.height,
            item.filter,
            mediaItem.capturedAt
          );
          renderClipOverlays(
            masterCtx,
            dims.width,
            dims.height,
            item.overlays,
            scaledRelTs,
            overlayPhotoLookup
          );

          if (incomingTransition !== 'none' && scaledRelTs < inDur) {
            applyIncomingTransition(
              masterCtx,
              dims.width,
              dims.height,
              incomingTransition,
              hasPrevFrame ? prevFrameCanvas : null,
              scaledRelTs / inDur
            );
          }

          if (outDur > 0 && scaledRelTs > expectedOutDur - outDur) {
            applyOutgoingFadeToBlack(
              masterCtx,
              dims.width,
              dims.height,
              (scaledRelTs - (expectedOutDur - outDur)) / outDur
            );
          }

          await videoSource.add(outTs, scaledFrameDur);
          lastVideoTs = outTs;
          lastEmittedScaledTs = scaledRelTs;
          lastScaledEnd = Math.max(lastScaledEnd, scaledRelTs + scaledFrameDur);
          clipFrameCount += 1;

          if (clipFrameCount % 10 === 0) {
            const elapsedMovie = timelineOffsetSec + scaledRelTs;
            onProgress?.({
              phase: 'rendering',
              percent: Math.min(
                92,
                Math.round(8 + (elapsedMovie / Math.max(0.1, totalDurationSec)) * 84)
              ),
              statusText: `Rendering ${idx + 1}/${project.clips.length}: ${mediaItem.title}${
                speed !== 1 ? ` (${speed}×)` : ''
              }...`,
            });
          }
        }

        if (prevFrameCtx && clipFrameCount > 0) {
          prevFrameCtx.drawImage(masterCanvas, 0, 0);
          hasPrevFrame = true;
        }

        const actualOutDur =
          clipFrameCount > 0 ? Math.min(expectedOutDur, lastScaledEnd) : expectedOutDur;

        let clipPcm: StereoPcmBuffer | null = null;
        if (item.volume > 0) {
          try {
            const rawAudio = await decodeClipAudioSegment(
              input,
              trimStart,
              trimStart + actualOutDur * speed
            );
            clipPcm = rawAudio ? timeScaleStereoPcm(rawAudio, speed) : null;
          } catch {
            clipPcm = null;
          }
        }

        await writeMixedAudioChunked(timelineOffsetSec, actualOutDur, clipPcm, item.volume);
        timelineOffsetSec += actualOutDur;
      } finally {
        for (const bmp of clipOverlayBitmaps.values()) bmp.close();
        input.dispose();
      }
    }

    onProgress?.({
      phase: 'finalizing',
      percent: 95,
      statusText: 'Finalizing MP4 movie file...',
    });

    videoSource.close();
    audioSource.close();
    await output.finalize();
    finalizedCleanly = true;

    onProgress?.({
      phase: 'saving',
      percent: 98,
      statusText: 'Adding finished movie to your library...',
    });

    const savedFile = await outputHandle.getFile();
    const fingerprint = await computeFileFingerprint(savedFile);
    const meta = await extractVideoMetadata(savedFile);
    const reelId = crypto.randomUUID();
    let thumbFileName: string | null = null;
    if (meta.thumbnailBlob) {
      thumbFileName = `${reelId}.jpg`;
      await saveThumbnailBlob(libraryRoot, thumbFileName, meta.thumbnailBlob);
    }

    const nowIso = new Date().toISOString();
    const reelItem: MediaItem = {
      id: reelId,
      kind: 'reel',
      relativePath: `${REELS_DIR}/${outputFileName}`,
      originalFileName: outputFileName,
      title: project.title.trim() || 'My Camp Snap Movie',
      fileSize: savedFile.size,
      lastModified: savedFile.lastModified,
      fingerprint,
      capturedAt: nowIso,
      importedAt: nowIso,
      durationSec: meta.durationSec || totalDurationSec,
      width: meta.width || dims.width,
      height: meta.height || dims.height,
      aspectRatio: project.aspectPreset,
      creator: project.creator,
      favorite: false,
      tags: ['movie'],
      thumbFileName,
      trashedAt: null,
      trashedFileName: null,
    };

    const nextManifest = await saveManifest(libraryRoot, {
      ...manifest,
      items: [reelItem, ...manifest.items],
    });

    onProgress?.({
      phase: 'saving',
      percent: 100,
      statusText: 'Movie saved!',
    });

    return {
      manifest: nextManifest,
      reelItem,
    };
  } catch (err) {
    if (!finalizedCleanly) {
      try {
        await output.cancel();
      } catch {
        // Ignore cancel error
      }
      try {
        await reelsDir.removeEntry(outputFileName);
      } catch {
        // Ignore cleanup error
      }
    }
    throw err;
  }
}
