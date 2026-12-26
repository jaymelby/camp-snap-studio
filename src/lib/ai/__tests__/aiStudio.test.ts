import { describe, expect, it } from 'vitest';
import {
  checkAiBudgetBeforeCall,
  computeBudgetStatus,
  recordAiUsage,
  syncUsageLedgerFromDisk,
  type AiSettings,
  type AiUsageLedger,
} from '../budgetGuard';
import { decodeGeminiAudioToWavBlob } from '../geminiClient';
import { mixTimelineAudioSegment } from '../../editor/audioMixer';
import { MockDirectoryHandle } from '../../fs/__tests__/mockFs';

const baseSettings: AiSettings = {
  apiKey: 'AIza-test-key-1234',
  enabled: true,
  monthlyBudgetUsd: 1.0,
  dailyRequestLimit: 3,
};

describe('AI Spend Limiter & Monthly/Daily Guardrails', () => {
  it('blocks calls when disabled or missing API key', () => {
    const emptyLedger: AiUsageLedger = { version: 1, entries: [] };
    expect(
      checkAiBudgetBeforeCall({ ...baseSettings, enabled: false }, emptyLedger, 'image').allowed
    ).toBe(false);
    expect(
      checkAiBudgetBeforeCall({ ...baseSettings, apiKey: '   ' }, emptyLedger, 'image').allowed
    ).toBe(false);
  });

  it('hard-blocks before exceeding monthly USD cap and resets automatically next month', () => {
    const dec26 = new Date('2026-12-26T14:00:00Z');
    const jan01 = new Date('2027-01-01T14:00:00Z');

    const ledger: AiUsageLedger = {
      version: 1,
      entries: [
        {
          id: '1',
          timestamp: '2026-12-20T12:00:00Z',
          action: 'image',
          model: 'gemini-2.5-flash-image',
          estimatedCostUsd: 0.97,
          summary: 'Prior art',
        },
      ],
    };

    // Remaining is $0.03 -> $0.05 image MUST be blocked, $0.02 voiceover allowed
    const imageCheck = checkAiBudgetBeforeCall(baseSettings, ledger, 'image', dec26);
    expect(imageCheck.allowed).toBe(false);
    expect(imageCheck.reason).toContain('Monthly AI spend cap reached');

    const voCheck = checkAiBudgetBeforeCall(baseSettings, ledger, 'voiceover', dec26);
    expect(voCheck.allowed).toBe(true);

    // Remaining is $0.03 -> $0.05 Lyria 30s clip and $0.12 Lyria full song MUST both be blocked
    expect(checkAiBudgetBeforeCall(baseSettings, ledger, 'music-clip', dec26).allowed).toBe(false);
    expect(checkAiBudgetBeforeCall(baseSettings, ledger, 'music-song', dec26).allowed).toBe(false);

    // On Jan 1, monthly spend resets to $0 -> image is allowed again
    const janCheck = checkAiBudgetBeforeCall(baseSettings, ledger, 'image', jan01);
    expect(janCheck.allowed).toBe(true);
    expect(janCheck.status.monthSpentUsd).toBe(0);
  });

  it('hard-blocks when daily generation limit is reached and resets the next day', () => {
    const day1 = new Date('2026-12-26T15:00:00Z');
    const day2 = new Date('2026-12-27T15:00:00Z');

    const ledger: AiUsageLedger = {
      version: 1,
      entries: [
        { id: 'a', timestamp: '2026-12-26T10:00:00Z', action: 'script', model: 'm', estimatedCostUsd: 0.003, summary: '1' },
        { id: 'b', timestamp: '2026-12-26T11:00:00Z', action: 'script', model: 'm', estimatedCostUsd: 0.003, summary: '2' },
        { id: 'c', timestamp: '2026-12-26T12:00:00Z', action: 'script', model: 'm', estimatedCostUsd: 0.003, summary: '3' },
      ],
    };

    const blocked = checkAiBudgetBeforeCall(baseSettings, ledger, 'script', day1);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toContain('Daily limit reached (3/3');

    const nextDay = checkAiBudgetBeforeCall(baseSettings, ledger, 'script', day2);
    expect(nextDay.allowed).toBe(true);
    expect(nextDay.status.todayCount).toBe(0);
  });

  it('persists usage entries to .campsnap/ai-usage.json on disk and syncs cleanly', async () => {
    const mockRoot = new MockDirectoryHandle('CampSnapLibrary');
    const root = mockRoot as unknown as FileSystemDirectoryHandle;

    await recordAiUsage(
      root,
      {
        action: 'image',
        model: 'gemini-2.5-flash-image',
        estimatedCostUsd: 0.05,
        summary: 'Snow Fort Title Art',
      },
      new Date('2026-12-26T12:00:00Z')
    );

    const synced = await syncUsageLedgerFromDisk(root);
    expect(synced.entries).toHaveLength(1);
    const status = computeBudgetStatus(baseSettings, synced, new Date('2026-12-26T13:00:00Z'));
    expect(status.monthSpentUsd).toBeCloseTo(0.05, 4);
    expect(status.todayCount).toBe(1);
  });
});

describe('Gemini TTS PCM-to-WAV decoding & Voiceover Music Ducking', () => {
  it('converts 24kHz signed 16-bit LE PCM base64 from Gemini TTS into a valid 48kHz stereo WAV Blob', async () => {
    const samples = 240; // 10ms at 24kHz
    const pcmBytes = new Uint8Array(samples * 2);
    const view = new DataView(pcmBytes.buffer);
    for (let i = 0; i < samples; i++) {
      view.setInt16(i * 2, Math.round(Math.sin(i * 0.2) * 16000), true);
    }
    let binary = '';
    for (let i = 0; i < pcmBytes.length; i++) binary += String.fromCharCode(pcmBytes[i]);
    const base64 = btoa(binary);

    const wavBlob = decodeGeminiAudioToWavBlob(base64, 'audio/L16;codec=pcm;rate=24000');
    expect(wavBlob.type).toBe('audio/wav');
    const buf = await wavBlob.arrayBuffer();
    const header = new TextDecoder().decode(buf.slice(0, 12));
    expect(header.startsWith('RIFF')).toBe(true);
    expect(header.slice(8, 12)).toBe('WAVE');
    // Verify resampled 48kHz sample rate in WAV header offset 24
    const wavView = new DataView(buf);
    expect(wavView.getUint32(24, true)).toBe(48_000);
  });

  it('ducks background music to 35% while narrator voiceover plays and restores afterward', () => {
    const sampleRate = 1000;
    const musicPcm = {
      sampleRate,
      left: new Float32Array(4000).fill(0.5),
      right: new Float32Array(4000).fill(0.5),
    };
    const voPcm = {
      sampleRate,
      left: new Float32Array(1000).fill(0.3), // 1.0s narrator starting at t=1.0s
      right: new Float32Array(1000).fill(0.3),
    };

    const mixed = mixTimelineAudioSegment({
      segmentStartSec: 0,
      segmentDurationSec: 4,
      totalMovieDurationSec: 10,
      clipPcm: null,
      clipVolume: 0,
      musicPcm,
      musicVolume: 1.0,
      musicStartOffsetSec: 0,
      musicLoop: false,
      musicFadeOut: false,
      voiceoverPcm: voPcm,
      voiceoverVolume: 1.0,
      voiceoverStartSec: 1.0,
      sampleRate,
    });

    // t = 0.2s (before voiceover): full music 0.5
    expect(mixed.left[200]).toBeCloseTo(0.5, 3);
    // t = 1.5s (during voiceover): voiceover 0.3 + ducked music (0.5 * 0.35 = 0.175) = 0.475
    expect(mixed.left[1500]).toBeCloseTo(0.475, 3);
    // t = 3.0s (after voiceover + 0.25s ramp): full music 0.5 again
    expect(mixed.left[3000]).toBeCloseTo(0.5, 3);
  });
});
