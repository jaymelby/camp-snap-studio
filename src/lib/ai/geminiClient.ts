import type { ExportAspectPreset } from '../../types/editor';
import {
  encodeStereoPcmToWavBlob,
  EXPORT_SAMPLE_RATE,
  resampleToStereo,
} from '../editor/audioMixer';
import {
  checkAiBudgetBeforeCall,
  loadAiSettings,
  recordAiUsage,
  syncUsageLedgerFromDisk,
  type AiActionKind,
} from './budgetGuard';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface VoiceOption {
  id: string;
  label: string;
  vibe: string;
}

export const VOICEOVER_VOICES: VoiceOption[] = [
  { id: 'Orus', label: 'Orus (Movie Trailer)', vibe: 'Deep dramatic cinema narrator' },
  { id: 'Kore', label: 'Kore (Storyteller)', vibe: 'Clear, warm documentary voice' },
  { id: 'Puck', label: 'Puck (Fun & Upbeat)', vibe: 'Playful, energetic narrator' },
  { id: 'Aoede', label: 'Aoede (Adventure)', vibe: 'Bright, expressive storyteller' },
];

export const AI_MUSIC_PRESETS = [
  {
    label: 'Sunny Surf Rock',
    prompt: 'Upbeat sunny acoustic surf-rock groove with electric guitar and energetic drums, 122 BPM',
  },
  {
    label: 'Snow Day Lo-Fi',
    prompt: 'Cozy warm lo-fi chillhop beat with soft Rhodes electric piano and gentle vinyl crackle, 86 BPM',
  },
  {
    label: 'Epic Adventure',
    prompt: 'Heroic cinematic movie orchestra with soaring strings, brass fanfare, and exciting adventure percussion',
  },
  {
    label: '8-Bit Arcade',
    prompt: 'Playful retro chiptune arcade synth melody with bouncy bassline and cheerful video game rhythm, 128 BPM',
  },
  {
    label: 'Acoustic Roadtrip',
    prompt: 'Cheerful indie folk acoustic guitar strumming, clapping rhythm, and bright ukulele roadtrip feel',
  },
  {
    label: 'Spooky Mystery',
    prompt: 'Playful spooky Halloween mystery soundtrack with pizzicato strings, sneaky marimba, and theremin',
  },
];

export const AI_ART_PROMPTS = [
  {
    label: 'Retro Super-8 Park',
    prompt:
      'Vintage 1970s national park adventure poster illustration, warm golden hour sunlight, pine trees, starry sky, scenic landscape, no text',
  },
  {
    label: '80s Comic Space',
    prompt:
      'Retro 1980s comic book sci-fi space backdrop, glowing galaxies, colorful planets, bright rocket trail across deep blue cosmos, bold cel-shaded illustration, no text',
  },
  {
    label: 'Cozy Snow Fort',
    prompt:
      'Whimsical winter storybook illustration of a glowing snow castle under a twinkling blue twilight sky, warm lantern light, snowy pine forest, no text',
  },
  {
    label: 'Skate & Summer',
    prompt:
      'Vibrant retro California summer watercolor sunset with palm silhouettes, neon pastel clouds, ocean horizon, sunny movie backdrop, no text',
  },
];

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Converts raw Gemini TTS response bytes (either L16 PCM 24kHz or standard audio container)
 * into a browser-playable stereo 48kHz WAV Blob.
 */
export function decodeGeminiAudioToWavBlob(base64Data: string, mimeType: string): Blob {
  const rawBytes = base64ToUint8Array(base64Data);
  const lowerMime = mimeType.toLowerCase();

  if (
    lowerMime.includes('audio/wav') ||
    lowerMime.includes('audio/mpeg') ||
    lowerMime.includes('audio/ogg')
  ) {
    return new Blob([rawBytes], { type: mimeType });
  }

  // Default Gemini TTS format: signed 16-bit little-endian PCM (audio/L16;codec=pcm;rate=24000)
  const rateMatch = /rate=(\d+)/i.exec(mimeType);
  const srcRate = rateMatch ? Number(rateMatch[1]) : 24_000;

  const sampleCount = Math.floor(rawBytes.byteLength / 2);
  const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, sampleCount * 2);
  const monoFloat = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    monoFloat[i] = view.getInt16(i * 2, true) / 32768;
  }

  const stereo48k = resampleToStereo([monoFloat], srcRate, EXPORT_SAMPLE_RATE);
  return encodeStereoPcmToWavBlob(stereo48k);
}

interface GeminiInlineData {
  mimeType?: string;
  mime_type?: string;
  data?: string;
}

interface GeminiPart {
  text?: string;
  inlineData?: GeminiInlineData;
  inline_data?: GeminiInlineData;
}

interface GeminiGenerateResponse {
  candidates?: Array<{
    finishReason?: string;
    finishMessage?: string;
    content?: {
      parts?: GeminiPart[];
    };
  }>;
  promptFeedback?: {
    blockReason?: string;
    blockReasonMessage?: string;
  };
  error?: {
    message?: string;
    code?: number;
  };
}

function getPartInlineData(part: GeminiPart): { mimeType: string; data: string } | null {
  const inline = part.inlineData ?? part.inline_data;
  if (!inline?.data) return null;
  return {
    mimeType: inline.mimeType ?? inline.mime_type ?? '',
    data: inline.data,
  };
}

function describeMissingMediaResponse(model: string, data: GeminiGenerateResponse): string {
  const blockReason = data.promptFeedback?.blockReason;
  if (blockReason) {
    return `${model} blocked prompt (${blockReason}${
      data.promptFeedback?.blockReasonMessage ? `: ${data.promptFeedback.blockReasonMessage}` : ''
    })`;
  }
  const cand = data.candidates?.[0];
  const finishReason = cand?.finishReason;
  const textReply = cand?.content?.parts
    ?.map((p) => p.text)
    .filter(Boolean)
    .join(' ')
    .trim();

  if (finishReason && finishReason !== 'STOP') {
    return `${model} stopped (${finishReason}${
      cand?.finishMessage ? `: ${cand.finishMessage}` : ''
    })`;
  }
  if (textReply) {
    return `${model} replied with text instead of media: "${textReply.slice(0, 120)}"`;
  }
  return `${model} returned an empty response`;
}

async function callGeminiWithFallback(options: {
  apiKey: string;
  models: string[];
  body: Record<string, unknown>;
  validateResponse?: (data: GeminiGenerateResponse) => boolean;
}): Promise<{ data: GeminiGenerateResponse; modelUsed: string }> {
  const errors: string[] = [];

  for (const model of options.models) {
    const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(options.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options.body),
    });

    const json = (await res.json().catch(() => ({}))) as GeminiGenerateResponse;

    if (res.status === 401 || res.status === 403) {
      const msg = json.error?.message || `HTTP ${res.status}`;
      throw new Error(`API key error (${msg}). Check your Gemini API key in Settings.`);
    }

    if (res.ok && json.candidates && json.candidates.length > 0) {
      if (!options.validateResponse || options.validateResponse(json)) {
        return { data: json, modelUsed: model };
      }
      errors.push(describeMissingMediaResponse(model, json));
      continue;
    }

    if (res.ok && json.promptFeedback?.blockReason) {
      errors.push(describeMissingMediaResponse(model, json));
      continue;
    }

    const msg = json.error?.message || `HTTP ${res.status}`;
    errors.push(`${model}: ${msg}`);
  }

  throw new Error(errors.join(' | ') || 'Gemini API request failed.');
}

async function assertBudgetAndGetKey(
  libraryRoot: FileSystemDirectoryHandle | null,
  action: AiActionKind
): Promise<{ apiKey: string; estimatedCostUsd: number }> {
  const settings = loadAiSettings();
  const ledger = await syncUsageLedgerFromDisk(libraryRoot);
  const check = checkAiBudgetBeforeCall(settings, ledger, action);
  if (!check.allowed) {
    throw new Error(check.reason || 'AI budget limit reached.');
  }
  return { apiKey: settings.apiKey, estimatedCostUsd: check.estimatedCostUsd };
}

/**
 * Lightweight API key check (lists available models — $0 cost, does not count against daily limit).
 */
export async function testGeminiApiKey(apiKey: string): Promise<{ ok: boolean; message: string }> {
  const trimmed = apiKey.trim();
  if (!trimmed) return { ok: false, message: 'Enter an API key first.' };

  try {
    const res = await fetch(
      `${GEMINI_API_BASE}?pageSize=100&key=${encodeURIComponent(trimmed)}`
    );
    const json = (await res.json().catch(() => ({}))) as {
      models?: Array<{ name?: string }>;
      error?: { message?: string };
    };
    if (res.ok) {
      const names = (json.models ?? [])
        .map((m) => (m.name || '').replace(/^models\//, ''))
        .filter(Boolean);
      const imageModels = names.filter((n) => n.includes('image') || n.includes('banana'));
      const ttsModels = names.filter((n) => n.includes('tts'));
      const musicModels = names.filter((n) => n.includes('lyria'));
      const detail = [
        imageModels.length > 0 ? `Image: ${imageModels.slice(0, 2).join(', ')}` : null,
        ttsModels.length > 0 ? `TTS: ${ttsModels.slice(0, 2).join(', ')}` : null,
        musicModels.length > 0 ? `Music: ${musicModels.slice(0, 2).join(', ')}` : null,
      ]
        .filter(Boolean)
        .join(' · ');

      return {
        ok: true,
        message: detail
          ? `Connected! Available models — ${detail}`
          : 'Connected! Your Gemini API key is valid and ready.',
      };
    }
    return {
      ok: false,
      message: json.error?.message || `Key check failed (HTTP ${res.status}).`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Network error — are you online?',
    };
  }
}

/**
 * Generates custom background artwork for a Title Card or End Credits.
 */
export async function generateTitleCardArt(options: {
  libraryRoot: FileSystemDirectoryHandle | null;
  prompt: string;
  aspectRatio: ExportAspectPreset;
}): Promise<{ blob: Blob; mimeType: string; modelUsed: string }> {
  const { apiKey, estimatedCostUsd } = await assertBudgetAndGetKey(options.libraryRoot, 'image');

  // Avoid trigger words ("kids", etc.) and keep prompt clean, purely visual, and descriptive
  const fullPrompt = `Generate a vibrant illustrated cinematic background scene for a home movie title screen. Keep the center visually calm so overlaid title text is easy to read. No letters, words, logos, or watermarks. Scene: ${options.prompt.trim()}`;

  const hasImagePart = (data: GeminiGenerateResponse): boolean => {
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    return parts.some((p) => {
      const inline = getPartInlineData(p);
      return Boolean(inline && (!inline.mimeType || inline.mimeType.startsWith('image/')));
    });
  };

  const imageModels = [
    'gemini-2.5-flash-image',
    'gemini-3.1-flash-image',
    'gemini-3.1-flash-lite-image',
    'gemini-nano-banana-3',
  ];

  // Try image-only modality first so Gemini doesn't reply with text instead of an image
  let result: { data: GeminiGenerateResponse; modelUsed: string };
  try {
    result = await callGeminiWithFallback({
      apiKey,
      models: imageModels,
      body: {
        contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
        generationConfig: {
          responseModalities: ['IMAGE'],
          imageConfig: {
            aspectRatio: options.aspectRatio,
          },
        },
      },
      validateResponse: hasImagePart,
    });
  } catch (firstErr) {
    // Fallback without imageConfig in case an older preview model rejects imageConfig
    try {
      result = await callGeminiWithFallback({
        apiKey,
        models: imageModels,
        body: {
          contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
          generationConfig: {
            responseModalities: ['IMAGE', 'TEXT'],
          },
        },
        validateResponse: hasImagePart,
      });
    } catch {
      throw firstErr;
    }
  }

  const parts = result.data.candidates?.[0]?.content?.parts ?? [];
  const imgInline = parts
    .map(getPartInlineData)
    .find((inline) => inline && (!inline.mimeType || inline.mimeType.startsWith('image/')));

  if (!imgInline?.data) {
    throw new Error(describeMissingMediaResponse(result.modelUsed, result.data));
  }

  const mimeType = imgInline.mimeType || 'image/png';
  const bytes = base64ToUint8Array(imgInline.data);
  const blob = new Blob([bytes], { type: mimeType });

  await recordAiUsage(options.libraryRoot, {
    action: 'image',
    model: result.modelUsed,
    estimatedCostUsd,
    summary: `Title Art: ${options.prompt.trim().slice(0, 48)}`,
  });

  return { blob, mimeType, modelUsed: result.modelUsed };
}

/**
 * Generates a spoken movie-trailer narration / voiceover WAV clip using Gemini TTS.
 */
export async function generateVoiceoverWav(options: {
  libraryRoot: FileSystemDirectoryHandle | null;
  script: string;
  voiceName: string;
  styleDirection: string;
}): Promise<{ wavBlob: Blob; modelUsed: string }> {
  const { apiKey, estimatedCostUsd } = await assertBudgetAndGetKey(options.libraryRoot, 'voiceover');

  const promptText = options.styleDirection.trim()
    ? `${options.styleDirection.trim()}: "${options.script.trim()}"`
    : options.script.trim();

  const hasAudioPart = (data: GeminiGenerateResponse): boolean => {
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    return parts.some((p) => Boolean(getPartInlineData(p)?.data));
  };

  const { data, modelUsed } = await callGeminiWithFallback({
    apiKey,
    models: [
      'gemini-2.5-flash-preview-tts',
      'gemini-3.8-flash-lite-tts',
      'gemini-3.8-flash-tts',
      'gemini-3.1-flash-tts-preview',
    ],
    body: {
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: options.voiceName || 'Orus',
            },
          },
        },
      },
    },
    validateResponse: hasAudioPart,
  });

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const audioInline = parts.map(getPartInlineData).find((inline) => Boolean(inline?.data));
  if (!audioInline?.data) {
    throw new Error(describeMissingMediaResponse(modelUsed, data));
  }

  const wavBlob = decodeGeminiAudioToWavBlob(
    audioInline.data,
    audioInline.mimeType || 'audio/L16;codec=pcm;rate=24000'
  );

  await recordAiUsage(options.libraryRoot, {
    action: 'voiceover',
    model: modelUsed,
    estimatedCostUsd,
    summary: `Voiceover (${options.voiceName}): ${options.script.trim().slice(0, 42)}`,
  });

  return { wavBlob, modelUsed };
}

export type MusicGenerationMode = 'clip' | 'song';

/**
 * Generates an on-demand custom soundtrack via Google Lyria (lyria-3-clip-preview for 30s loops,
 * lyria-4 / lyria-3.5 for full-length songs), returning a browser-playable MP3/WAV Blob.
 */
export async function generateAiMusicTrack(options: {
  libraryRoot: FileSystemDirectoryHandle | null;
  prompt: string;
  mode: MusicGenerationMode;
  instrumentalOnly: boolean;
}): Promise<{ audioBlob: Blob; mimeType: string; fileExtension: string; modelUsed: string }> {
  const action: AiActionKind = options.mode === 'song' ? 'music-song' : 'music-clip';
  const { apiKey, estimatedCostUsd } = await assertBudgetAndGetKey(options.libraryRoot, action);

  const trimmed = options.prompt.trim();
  const fullPrompt = options.instrumentalOnly
    ? `${trimmed}. Instrumental soundtrack only, no vocals, no lyrics.`
    : trimmed;

  const hasAudioPart = (data: GeminiGenerateResponse): boolean => {
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    return parts.some((p) => Boolean(getPartInlineData(p)?.data));
  };

  const models =
    options.mode === 'song'
      ? ['lyria-4', 'lyria-3.5', 'lyria-3-pro-preview', 'lyria-3-clip-preview']
      : ['lyria-3-clip-preview', 'lyria-3.5', 'lyria-4'];

  const { data, modelUsed } = await callGeminiWithFallback({
    apiKey,
    models,
    body: {
      contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
      generationConfig: {
        responseModalities: ['AUDIO', 'TEXT'],
      },
    },
    validateResponse: hasAudioPart,
  });

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const audioInline = parts.map(getPartInlineData).find((inline) => Boolean(inline?.data));
  if (!audioInline?.data) {
    throw new Error(describeMissingMediaResponse(modelUsed, data));
  }

  const rawMime = (audioInline.mimeType || 'audio/mpeg').toLowerCase();
  let audioBlob: Blob;
  let fileExtension = '.mp3';
  let finalMime = rawMime;

  if (rawMime.includes('audio/l16') || rawMime.includes('pcm')) {
    audioBlob = decodeGeminiAudioToWavBlob(audioInline.data, rawMime);
    fileExtension = '.wav';
    finalMime = 'audio/wav';
  } else {
    const bytes = base64ToUint8Array(audioInline.data);
    audioBlob = new Blob([bytes], { type: rawMime });
    fileExtension = rawMime.includes('wav') ? '.wav' : rawMime.includes('ogg') ? '.ogg' : '.mp3';
  }

  await recordAiUsage(options.libraryRoot, {
    action,
    model: modelUsed,
    estimatedCostUsd,
    summary: `AI Music (${options.mode === 'song' ? 'Full' : '30s'}): ${trimmed.slice(0, 38)}`,
  });

  return { audioBlob, mimeType: finalMime, fileExtension, modelUsed };
}

/**
 * Suggests a fun title and 3-5 #tags using ONLY a clip's small 480px thumbnail.
 */
export async function suggestClipTitleAndTags(options: {
  libraryRoot: FileSystemDirectoryHandle | null;
  thumbnailFile: Blob;
  currentTitle: string;
}): Promise<{ title: string; tags: string[]; modelUsed: string }> {
  const { apiKey, estimatedCostUsd } = await assertBudgetAndGetKey(
    options.libraryRoot,
    'smart-title'
  );

  const bytes = new Uint8Array(await options.thumbnailFile.arrayBuffer());
  const base64 = uint8ArrayToBase64(bytes);

  const { data, modelUsed } = await callGeminiWithFallback({
    apiKey,
    models: ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-flash-latest'],
    body: {
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: options.thumbnailFile.type || 'image/jpeg',
                data: base64,
              },
            },
            {
              text: `Look at this video thumbnail from a home movie camera (current filename/title: "${options.currentTitle}"). Return strict JSON with keys "title" (a fun, punchy 2-5 word title) and "tags" (array of 3-4 short lowercase single-word tags without #). Example: {"title":"Backyard Snow Fort","tags":["snow","winter","backyard"]}`,
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
      },
    },
  });

  const text = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text ?? '{}';
  const parsed = JSON.parse(text) as { title?: string; tags?: string[] };

  const title =
    typeof parsed.title === 'string' && parsed.title.trim()
      ? parsed.title.trim()
      : options.currentTitle;
  const tags = Array.isArray(parsed.tags)
    ? parsed.tags
        .map((t) => String(t).toLowerCase().replace(/[^a-z0-9-]/g, ''))
        .filter(Boolean)
        .slice(0, 5)
    : [];

  await recordAiUsage(options.libraryRoot, {
    action: 'smart-title',
    model: modelUsed,
    estimatedCostUsd,
    summary: `Smart Title: ${title}`,
  });

  return { title, tags, modelUsed };
}

export interface MultiFrameAnalysisResult {
  title: string;
  tags: string[];
  summary: string;
  bestFrameIndex: number;
  modelUsed: string;
}

/**
 * Analyzes up to 20 evenly sampled low-res JPEG filmstrip frames from a clip so Gemini understands
 * the full action, recommends a crisp cover frame, and suggests a punchy title + #tags.
 */
export async function analyzeClipFramesWithGemini(options: {
  libraryRoot: FileSystemDirectoryHandle | null;
  frames: Blob[];
  currentTitle: string;
  onPhase?: (message: string) => void;
}): Promise<MultiFrameAnalysisResult> {
  if (options.frames.length === 0) {
    throw new Error('No frames available to analyze.');
  }

  const { apiKey, estimatedCostUsd } = await assertBudgetAndGetKey(
    options.libraryRoot,
    'smart-title'
  );

  const selectedFrames = options.frames.slice(0, 20);
  const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
  for (let i = 0; i < selectedFrames.length; i++) {
    options.onPhase?.(`Preparing frame ${i + 1} of ${selectedFrames.length}...`);
    const frame = selectedFrames[i];
    const bytes = new Uint8Array(await frame.arrayBuffer());
    imageParts.push({
      inlineData: {
        mimeType: frame.type || 'image/jpeg',
        data: uint8ArrayToBase64(bytes),
      },
    });
  }

  options.onPhase?.(`Uploading ${imageParts.length} frames to Gemini...`);

  const { data, modelUsed } = await callGeminiWithFallback({
    apiKey,
    models: ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-flash-latest'],
    body: {
      contents: [
        {
          role: 'user',
          parts: [
            ...imageParts,
            {
              text: `These ${imageParts.length} frames are sampled chronologically (index 0 to ${
                imageParts.length - 1
              }) from one home-movie video clip (current title: "${
                options.currentTitle
              }"). Return strict JSON with:
- "title": fun, punchy 2-5 word title capturing what happens across the clip
- "tags": array of 3-5 short lowercase single-word tags (no #)
- "summary": 1 short sentence describing the scene
- "bestFrameIndex": integer 0..${
                imageParts.length - 1
              } for the clearest, sharpest, most interesting frame to use as the video cover thumbnail`,
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
      },
    },
  });

  const text = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text ?? '{}';
  const parsed = JSON.parse(text) as Partial<{
    title: string;
    tags: string[];
    summary: string;
    bestFrameIndex: number;
  }>;

  const title =
    typeof parsed.title === 'string' && parsed.title.trim()
      ? parsed.title.trim()
      : options.currentTitle;
  const tags = Array.isArray(parsed.tags)
    ? parsed.tags
        .map((t) => String(t).toLowerCase().replace(/[^a-z0-9-]/g, ''))
        .filter(Boolean)
        .slice(0, 6)
    : [];
  const summary =
    typeof parsed.summary === 'string' && parsed.summary.trim() ? parsed.summary.trim() : '';
  const rawBest =
    typeof parsed.bestFrameIndex === 'number' ? Math.round(parsed.bestFrameIndex) : 0;
  const bestFrameIndex = Math.max(0, Math.min(imageParts.length - 1, rawBest));

  await recordAiUsage(options.libraryRoot, {
    action: 'smart-title',
    model: modelUsed,
    estimatedCostUsd,
    summary: `${imageParts.length}-Frame Review: ${title}`,
  });

  return { title, tags, summary, bestFrameIndex, modelUsed };
}

/**
 * Text-only creative assistant: turns a list of clip titles into a movie title + short trailer narration.
 */
export async function brainstormTrailerScript(options: {
  libraryRoot: FileSystemDirectoryHandle | null;
  movieIdea: string;
  clipTitles: string[];
}): Promise<{ movieTitle: string; subtitle: string; narration: string; artPrompt: string }> {
  const { apiKey, estimatedCostUsd } = await assertBudgetAndGetKey(options.libraryRoot, 'script');

  const { data, modelUsed } = await callGeminiWithFallback({
    apiKey,
    models: ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-flash-latest'],
    body: {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Help Reagan and Luke make a fun Super-8 style home movie!
Movie idea: "${options.movieIdea || 'Fun family adventure'}"
Clip titles in movie: ${options.clipTitles.join(', ') || 'various clips'}
Return strict JSON with:
- "movieTitle": punchy 2-5 word movie title
- "subtitle": fun 3-6 word tagline
- "narration": a fun 1-2 sentence dramatic movie trailer voiceover script (under 30 words)
- "artPrompt": a vibrant scenic illustration prompt for the title card backdrop (no text, no people)`,
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
      },
    },
  });

  const text = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text ?? '{}';
  const parsed = JSON.parse(text) as Partial<{
    movieTitle: string;
    subtitle: string;
    narration: string;
    artPrompt: string;
  }>;

  await recordAiUsage(options.libraryRoot, {
    action: 'script',
    model: modelUsed,
    estimatedCostUsd,
    summary: `Trailer Ideas: ${(parsed.movieTitle || options.movieIdea).slice(0, 42)}`,
  });

  return {
    movieTitle: parsed.movieTitle?.trim() || 'The Great Adventure',
    subtitle: parsed.subtitle?.trim() || 'A Reagan & Luke Production',
    narration:
      parsed.narration?.trim() ||
      'This season, get ready for an unforgettable adventure filmed on Camp Snap 8!',
    artPrompt:
      parsed.artPrompt?.trim() ||
      'Retro golden hour adventure poster backdrop, warm cinematic colors, scenic landscape, no text',
  };
}
