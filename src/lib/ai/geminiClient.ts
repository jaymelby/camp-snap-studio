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

export const AI_ART_PROMPTS = [
  {
    label: 'Retro Super-8 Park',
    prompt:
      'Vintage 1970s national park adventure poster illustration, warm golden hour sunlight, pine trees, starry sky, no text',
  },
  {
    label: '80s Comic Space',
    prompt:
      'Retro 1980s comic book sci-fi movie backdrop, glowing stars, colorful rocket trail, playful kid-friendly style, no text',
  },
  {
    label: 'Cozy Snow Fort',
    prompt:
      'Whimsical winter storybook illustration of a glowing snow fort under twinkling blue twilight sky, cozy warm lights, no text',
  },
  {
    label: 'Skate & Summer',
    prompt:
      'Vibrant retro California summer watercolor sunset with palm silhouettes and golden clouds, fun movie backdrop, no text',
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

  if (lowerMime.includes('audio/wav') || lowerMime.includes('audio/mpeg') || lowerMime.includes('audio/ogg')) {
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

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        inlineData?: {
          mimeType?: string;
          data?: string;
        };
      }>;
    };
  }>;
  error?: {
    message?: string;
    code?: number;
  };
}

async function callGeminiWithFallback(options: {
  apiKey: string;
  models: string[];
  body: Record<string, unknown>;
}): Promise<{ data: GeminiGenerateResponse; modelUsed: string }> {
  let lastError = 'Gemini API request failed.';

  for (const model of options.models) {
    const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(options.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options.body),
    });

    const json = (await res.json().catch(() => ({}))) as GeminiGenerateResponse;
    if (res.ok && json.candidates && json.candidates.length > 0) {
      return { data: json, modelUsed: model };
    }

    const msg = json.error?.message || `HTTP ${res.status}`;
    lastError = `${model}: ${msg}`;

    // If invalid API key or permission denied, stop immediately instead of retrying fallbacks
    if (res.status === 401 || res.status === 403) {
      throw new Error(`API key error (${msg}). Check your Gemini API key in Settings.`);
    }
  }

  throw new Error(lastError);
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
 * Lightweight API key check (lists models — $0 cost, does not count against daily limit).
 */
export async function testGeminiApiKey(apiKey: string): Promise<{ ok: boolean; message: string }> {
  const trimmed = apiKey.trim();
  if (!trimmed) return { ok: false, message: 'Enter an API key first.' };

  try {
    const res = await fetch(
      `${GEMINI_API_BASE}?pageSize=1&key=${encodeURIComponent(trimmed)}`
    );
    if (res.ok) {
      return { ok: true, message: 'Connected! Your Gemini API key is valid and ready.' };
    }
    const json = (await res.json().catch(() => ({}))) as GeminiGenerateResponse;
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
 * Generates custom kid-friendly background artwork for a Title Card or End Credits.
 */
export async function generateTitleCardArt(options: {
  libraryRoot: FileSystemDirectoryHandle | null;
  prompt: string;
  aspectRatio: ExportAspectPreset;
}): Promise<{ blob: Blob; mimeType: string; modelUsed: string }> {
  const { apiKey, estimatedCostUsd } = await assertBudgetAndGetKey(options.libraryRoot, 'image');

  const fullPrompt = `Create a vibrant, family-friendly cinematic backdrop illustration for a kids home movie title card. Leave clean visual breathing room near the center so overlaid movie title text is easy to read. Do NOT include any written words, letters, or watermarks in the image. Theme: ${options.prompt.trim()}`;

  const { data, modelUsed } = await callGeminiWithFallback({
    apiKey,
    models: ['gemini-2.5-flash-image', 'gemini-3.1-flash-image'],
    body: {
      contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
      generationConfig: {
        responseModalities: ['IMAGE', 'TEXT'],
        imageConfig: {
          aspectRatio: options.aspectRatio,
        },
      },
    },
  });

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const imgPart = parts.find((p) => p.inlineData?.data && p.inlineData?.mimeType?.startsWith('image/'));
  if (!imgPart?.inlineData?.data) {
    throw new Error('Gemini did not return an image. Try a simpler, kid-friendly description.');
  }

  const mimeType = imgPart.inlineData.mimeType || 'image/png';
  const bytes = base64ToUint8Array(imgPart.inlineData.data);
  const blob = new Blob([bytes], { type: mimeType });

  await recordAiUsage(options.libraryRoot, {
    action: 'image',
    model: modelUsed,
    estimatedCostUsd,
    summary: `Title Art: ${options.prompt.trim().slice(0, 48)}`,
  });

  return { blob, mimeType, modelUsed };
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

  const { data, modelUsed } = await callGeminiWithFallback({
    apiKey,
    models: ['gemini-2.5-flash-preview-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-preview-tts'],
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
  });

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const audioPart = parts.find((p) => p.inlineData?.data);
  if (!audioPart?.inlineData?.data) {
    throw new Error('Gemini did not return audio for that script. Try shortening your sentence.');
  }

  const wavBlob = decodeGeminiAudioToWavBlob(
    audioPart.inlineData.data,
    audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000'
  );

  await recordAiUsage(options.libraryRoot, {
    action: 'voiceover',
    model: modelUsed,
    estimatedCostUsd,
    summary: `Voiceover (${options.voiceName}): ${options.script.trim().slice(0, 42)}`,
  });

  return { wavBlob, modelUsed };
}

/**
 * Suggests a fun, kid-friendly title and 3-5 #tags using ONLY a clip's small 480px thumbnail.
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
    models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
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
              text: `Look at this video thumbnail from a kids home movie camera (current filename/title: "${options.currentTitle}"). Return strict JSON with keys "title" (a fun, punchy 2-5 word title) and "tags" (array of 3-4 short lowercase single-word tags without #). Example: {"title":"Backyard Snow Fort","tags":["snow","winter","backyard"]}`,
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
    models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    body: {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Help two siblings (Reagan, 11 and Luke, 9) make a fun Super-8 style home movie!
Movie idea: "${options.movieIdea || 'Fun family adventure'}"
Clip titles in movie: ${options.clipTitles.join(', ') || 'various clips'}
Return strict JSON with:
- "movieTitle": punchy 2-5 word movie title
- "subtitle": fun 3-6 word tagline
- "narration": a fun 1-2 sentence dramatic movie trailer voiceover script (under 30 words)
- "artPrompt": a vibrant, kid-friendly no-text illustration prompt for the title card backdrop`,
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
      'Retro golden hour adventure poster backdrop, warm cinematic colors, no text',
  };
}
