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
  type StereoPcmBuffer,
} from './audioMixer';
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

async function resolveUniqueReelName(
  reelsDir: FileSystemDirectoryHandle,
  baseTitle: string
): Promise<string> {
  const cleanTitle = sanitizeFileName(baseTitle.trim().replace(/\s+/g, '_')) || 'CampSnap_Movie';
  const stamp = formatFileTimestamp(new Date()).slice(0, 10); // YYYY-MM-DD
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
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
 * Exports a MovieProject (trimmed & stitched clips + optional background music)
 * directly to CampSnapLibrary/reels/<name>.mp4 using WebCodecs + mediabunny.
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
    throw new Error('Add at least one clip to your movie before exporting.');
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

  // Prepare background music PCM if enabled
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

  if (signal?.aborted) throw new DOMException('Export canceled', 'AbortError');

  // Resolve source MediaItems
  const itemMap = new Map(manifest.items.map((item) => [item.id, item]));
  const totalDurationSec = getProjectTotalDuration(project.clips);

  // Create output file inside reels/
  const reelsDir = await getOrCreateDir(libraryRoot, [REELS_DIR]);
  const outputFileName = await resolveUniqueReelName(reelsDir, project.title);
  const outputHandle = await reelsDir.getFileHandle(outputFileName, { create: true });
  const writable = await outputHandle.createWritable();

  // Master render canvas
  const masterCanvas = document.createElement('canvas');
  masterCanvas.width = dims.width;
  masterCanvas.height = dims.height;
  const masterCtx = masterCanvas.getContext('2d', { alpha: false });
  if (!masterCtx) {
    await writable.abort();
    throw new Error('Could not initialize 2D render canvas.');
  }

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

  try {
    await output.start();

    let timelineOffsetSec = 0;
    let lastVideoTs = -1;

    for (let clipIdx = 0; clipIdx < project.clips.length; clipIdx++) {
      if (signal?.aborted) {
        throw new DOMException('Export canceled', 'AbortError');
      }

      const tlClip = project.clips[clipIdx];
      const mediaItem = itemMap.get(tlClip.mediaItemId);
      if (!mediaItem) {
        throw new Error(`Missing source clip in library (${tlClip.mediaItemId}).`);
      }

      const clipFile = await getMediaFile(libraryRoot, mediaItem);
      if (!clipFile) {
        throw new Error(`Could not read "${mediaItem.title}" from disk.`);
      }

      const trimStart = Math.max(0, tlClip.trimStart);
      const trimEnd = Math.max(trimStart + 0.1, tlClip.trimEnd);
      const expectedClipDuration = getClipTrimmedDuration(tlClip);

      onProgress?.({
        phase: 'rendering',
        percent: Math.min(92, Math.round(8 + (timelineOffsetSec / Math.max(0.1, totalDurationSec)) * 84)),
        statusText: `Stitching clip ${clipIdx + 1} of ${project.clips.length}: ${mediaItem.title}`,
      });

      const input = new Input({
        formats: ALL_FORMATS,
        source: new BlobSource(clipFile),
      });

      try {
        // 1. Render & encode video frames for this clip's trimmed window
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
        let lastRelEnd = 0;

        for await (const wrapped of canvasSink.canvases(trimStart, trimEnd)) {
          if (signal?.aborted) {
            throw new DOMException('Export canceled', 'AbortError');
          }

          const relTs = Math.max(0, wrapped.timestamp - trimStart);
          if (relTs >= expectedClipDuration + 0.04) break;

          const frameDur = Math.max(1 / 60, wrapped.duration || 1 / 30);
          let outTs = timelineOffsetSec + relTs;
          if (outTs <= lastVideoTs) {
            outTs = lastVideoTs + 1 / 120;
          }

          masterCtx.fillStyle = '#000000';
          masterCtx.fillRect(0, 0, dims.width, dims.height);
          masterCtx.drawImage(wrapped.canvas, 0, 0, dims.width, dims.height);

          await videoSource.add(outTs, frameDur);
          lastVideoTs = outTs;
          lastRelEnd = Math.max(lastRelEnd, relTs + frameDur);
          clipFrameCount += 1;

          // Update progress smoothly every ~10 frames
          if (clipFrameCount % 10 === 0) {
            const elapsedMovie = timelineOffsetSec + relTs;
            onProgress?.({
              phase: 'rendering',
              percent: Math.min(
                92,
                Math.round(8 + (elapsedMovie / Math.max(0.1, totalDurationSec)) * 84)
              ),
              statusText: `Rendering clip ${clipIdx + 1} of ${project.clips.length} (${mediaItem.title})...`,
            });
          }
        }

        const actualClipDur = clipFrameCount > 0 ? Math.min(expectedClipDuration, lastRelEnd) : expectedClipDuration;

        // 2. Decode original clip audio & mix with background music in ~2-second stereo chunks
        let clipPcm: StereoPcmBuffer | null = null;
        if (tlClip.volume > 0) {
          try {
            clipPcm = await decodeClipAudioSegment(input, trimStart, trimStart + actualClipDur);
          } catch {
            // If clip has no audio or undecodable audio, gracefully mix music/silence
            clipPcm = null;
          }
        }

        const mixedSegment = mixTimelineAudioSegment({
          segmentStartSec: timelineOffsetSec,
          segmentDurationSec: actualClipDur,
          totalMovieDurationSec: totalDurationSec,
          clipPcm,
          clipVolume: tlClip.volume,
          musicPcm,
          musicVolume: project.music.kind === 'none' ? 0 : project.music.volume,
          musicStartOffsetSec: project.music.startOffsetSec,
          musicLoop: project.music.loop,
          musicFadeOut: project.music.fadeOut,
        });

        // Push audio in manageable 2-second chunks so encoder stays responsive
        const chunkFrames = EXPORT_SAMPLE_RATE * 2;
        for (let offset = 0; offset < mixedSegment.left.length; offset += chunkFrames) {
          if (signal?.aborted) {
            throw new DOMException('Export canceled', 'AbortError');
          }
          const end = Math.min(mixedSegment.left.length, offset + chunkFrames);
          const slicePcm: StereoPcmBuffer = {
            sampleRate: EXPORT_SAMPLE_RATE,
            left: mixedSegment.left.subarray(offset, end),
            right: mixedSegment.right.subarray(offset, end),
          };
          await audioSource.add(stereoPcmToAudioBuffer(slicePcm));
        }

        timelineOffsetSec += actualClipDur;
      } finally {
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

    // Register finished reel in library.json with thumbnail & metadata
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
